#!/usr/bin/env python3
"""Local, read-only TWS paper session exporter. Never submits or cancels orders."""
import argparse
import csv
import json
import math
import os
import re
import sys
import threading
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

PAPER_PORTS = {7497, 4002}
TAGS = "NetLiquidation,TotalCashValue,AvailableFunds,BuyingPower"
ACCOUNT_RE = re.compile(r"DU[0-9]+")
SYMBOL_RE = re.compile(r"[A-Z][A-Z0-9. -]{0,14}")

def validate_connection(port, account, client_id):
    if port not in PAPER_PORTS or not ACCOUNT_RE.fullmatch(account or ""):
        raise ValueError("Only standard paper ports (7497/4002) and an explicit DU paper account are accepted")
    if not isinstance(client_id, int) or not 1 <= client_id <= 9999:
        raise ValueError("Client ID must be 1–9999")

def verify_accounts(accounts, expected):
    # Strict one-account policy; a DU identifier and port are safeguards, not
    # cryptographic proof of session type. No account/order requests before this check.
    if set(accounts) != {expected}:
        raise RuntimeError("Unexpected managed account(s); disconnect and verify paper login")

def finite(v):
    n = float(v)
    if not math.isfinite(n) or abs(n) > 1e20:
        raise ValueError("Missing or invalid numeric response")
    return n

def historical_rows(raw, today):
    rows = []
    seen = set()
    for r in raw:
        day = datetime.strptime(str(r["date"]), "%Y%m%d").date()
        if day >= today:
            continue  # conservatively exclude today's possibly incomplete daily bar
        if day in seen:
            raise ValueError("Duplicate historical date")
        seen.add(day)
        row = {"date":day.isoformat(), **{k:finite(r[k]) for k in ("open","high","low","close","volume")}}
        if min(row[k] for k in ("open","high","low","close")) <= 0 or row["volume"] < 0 or row["high"] < max(row["open"],row["close"]) or row["low"] > min(row["open"],row["close"]):
            raise ValueError("Invalid historical OHLCV")
        rows.append(row)
    if not rows:
        raise RuntimeError("No completed daily bars received")
    return sorted(rows,key=lambda r:r["date"])

def collect(client, account, symbol, timeout=30):
    """Client protocol; injectable fake for offline testing."""
    try:
        client.start(timeout)
        verify_accounts(client.accounts, account)
        balances = client.summary(account, timeout)
        positions = client.positions_for(account, timeout)
        bars = client.history(symbol, timeout)
        if not balances:
            raise RuntimeError("Account summary unavailable")
        return {"schema":"samawat-ibkr-readonly-v1","mode":"IBKR PAPER SESSION - READ ONLY",
                "accountMasked":"DU…"+account[-3:],"observedAt":datetime.now(timezone.utc).isoformat(),
                "source":"IBKR TWS API / local paper session", "balances":balances,
                "positions":positions,"historySymbol":symbol,
                "history":historical_rows(bars,datetime.now(ZoneInfo("America/New_York")).date()),
                "limitations":["Account and position snapshots are not simultaneous.","Prices are historical, not live quotes.","Historical volume units and corporate-action handling depend on IBKR data settings.","Account session identity is user-confirmed, not independently certified."]}
    finally:
        client.close()

def make_client(port, client_id):
    # Official API SDK is optional; no network dependency in CI or mock mode.
    try:
        from ibapi.client import EClient
        from ibapi.wrapper import EWrapper
        from ibapi.contract import Contract
    except ImportError as exc:
        raise RuntimeError("Install the official IBKR Python TWS API SDK first") from exc

    class ReadClient(EWrapper, EClient):
        def __init__(self):
            EClient.__init__(self,self)
            self.accounts=[]
            self.ready=threading.Event()
            self.account_event=threading.Event()
            self.position_event=threading.Event()
            self.history_event=threading.Event()
            self.errors=[]
            self.balances=[]
            self.position_rows=[]
            self.bars=[]
            self.thread=None

        def managedAccounts(self, accountsList):
            self.accounts=[a.strip() for a in accountsList.split(",") if a.strip()]
            self.ready.set()

        def error(self, reqId, *args):
            # Support old and new SDK callback signatures.
            code = args[0] if len(args) <= 3 else args[1]
            try: code=int(code)
            except (TypeError,ValueError): code=-1
            if code in {2104,2106,2107,2108,2158}: return
            self.errors.append((reqId,code))
            if reqId==101:self.account_event.set()
            if reqId==102:self.history_event.set()
            if code in {502,504,1100,1300}:
                for event in (self.ready,self.account_event,self.position_event,self.history_event):event.set()

        def connectionClosed(self):
            self.errors.append((-1,504))
            for event in (self.ready,self.account_event,self.position_event,self.history_event):event.set()

        def wait(self,event,timeout,label,req_id=None):
            if not event.wait(timeout):raise TimeoutError(label+" timed out")
            bad=[code for req,code in self.errors if req in {-1,req_id} or code in {502,504,1100,1300}]
            if bad:raise RuntimeError(label+" failed; IBKR codes "+str(bad))

        def start(self,timeout):
            self.connect("127.0.0.1",port,clientId=client_id)
            self.thread=threading.Thread(target=self.run,daemon=True)
            self.thread.start()
            self.wait(self.ready,timeout,"Managed accounts")

        def accountSummary(self,reqId,account,tag,value,currency):
            if reqId==101 and tag in TAGS.split(","):
                self.balances.append((account,{"tag":tag,"value":str(value),"currency":str(currency)}))

        def accountSummaryEnd(self,reqId):
            if reqId==101:self.account_event.set()

        def summary(self,account,timeout):
            self.reqAccountSummary(101,"All",TAGS)
            try:
                self.wait(self.account_event,timeout,"Account summary",101)
                return [r for a,r in self.balances if a==account]
            finally:self.cancelAccountSummary(101)

        def position(self,account,contract,position,avgCost):
            self.position_rows.append((account,{"symbol":contract.symbol,"conId":contract.conId,
                "securityType":contract.secType,"currency":contract.currency,"exchange":contract.exchange,
                "quantity":str(position),"averageCost":str(avgCost)}))

        def positionEnd(self):self.position_event.set()

        def positions_for(self,account,timeout):
            self.reqPositions()
            try:
                self.wait(self.position_event,timeout,"Positions")
                return [r for a,r in self.position_rows if a==account]
            finally:self.cancelPositions()

        def historicalData(self,reqId,bar):
            if reqId==102:self.bars.append({"date":bar.date,**{k:str(getattr(bar,k)) for k in ("open","high","low","close","volume")}})

        def historicalDataEnd(self,reqId,start,end):
            if reqId==102:self.history_event.set()

        def history(self,symbol,timeout):
            c=Contract();c.symbol=symbol;c.secType="STK";c.exchange="SMART";c.currency="USD"
            self.reqHistoricalData(102,c,"","1 Y","1 day","TRADES",1,1,False,[])
            try:self.wait(self.history_event,timeout,"Historical bars",102);return list(self.bars)
            finally:self.cancelHistoricalData(102)

        def close(self):
            self.disconnect()
            if self.thread and self.thread.is_alive():self.thread.join(timeout=2)

    return ReadClient()

def write_private(path, writer):
    path=Path(path)
    path.parent.mkdir(parents=True,exist_ok=True)
    fd,tmp=tempfile.mkstemp(dir=path.parent,prefix=".samawat-")
    try:
        with os.fdopen(fd,"w",encoding="utf-8",newline="") as f:writer(f)
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--port",type=int,default=7497)
    p.add_argument("--account",required=True,help="Explicit paper account DU identifier (local only)")
    p.add_argument("--client-id",type=int,default=47)
    p.add_argument("--symbol",default="SPY")
    p.add_argument("--confirm-paper-readonly",action="store_true")
    args=p.parse_args()
    validate_connection(args.port,args.account,args.client_id)
    if not args.confirm_paper_readonly:raise ValueError("Confirm TWS paper login and Read-Only API enabled")
    symbol=args.symbol.strip().upper()
    if not SYMBOL_RE.fullmatch(symbol):raise ValueError("Invalid US stock/ETF symbol")
    result=collect(make_client(args.port,args.client_id),args.account,symbol)
    # Fixed private directory outside the public repository by design.
    out=Path.home()/".samawat-private"
    write_private(out/"ibkr-snapshot.json",lambda f:json.dump(result,f,indent=2,allow_nan=False))
    def write_csv(f):
        w=csv.DictWriter(f,fieldnames=["date","open","high","low","close","volume"]);w.writeheader();w.writerows(result["history"])
    write_private(out/"ibkr-history.csv",write_csv)
    print("Read-only export saved in",out,"; import manually. Never commit exports.")
if __name__=="__main__":
    try:main()
    except Exception as exc:
        print("IBKR export failed:",exc,file=sys.stderr);sys.exit(1)
