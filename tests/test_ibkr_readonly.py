import sys
import unittest
from datetime import date
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
import ibkr_readonly as ib

class Fake:
    def __init__(self,accounts=("DU123456",)):
        self.accounts=list(accounts);self.calls=[]
    def start(self,t):self.calls.append("start")
    def summary(self,a,t):self.calls.append("summary");return [{"tag":"NetLiquidation","value":"2000","currency":"USD"}]
    def positions_for(self,a,t):self.calls.append("positions");return []
    def history(self,s,t):self.calls.append("history");return [{"date":"20240102","open":10,"high":12,"low":9,"close":11,"volume":100}]
    def close(self):self.calls.append("close")

class ReadOnlyTests(unittest.TestCase):
    def test_ports_and_account_gate(self):
        ib.validate_connection(7497,"DU123456",47)
        ib.validate_connection(4002,"DU123456",47)
        for port,acct in [(7496,"DU123456"),(4001,"DU123456"),(7497,"U123456"),(7497,"")]:
            with self.assertRaises(ValueError):ib.validate_connection(port,acct,47)
    def test_account_mismatch_no_requests(self):
        for accounts in [("U123456",),("DU000000",),("DU123456","U123456")]:
            f=Fake(accounts)
            with self.assertRaises(RuntimeError):ib.collect(f,"DU123456","SPY")
            self.assertEqual(f.calls,["start","close"])
    def test_export_mock_read_only_calls(self):
        f=Fake();out=ib.collect(f,"DU123456","SPY")
        self.assertEqual(f.calls,["start","summary","positions","history","close"])
        self.assertEqual(out["accountMasked"],"DU…456")
        self.assertEqual(out["history"][0]["date"],"2024-01-02")
        self.assertNotIn("DU123456",str(out))
    def test_cleanup_on_failure(self):
        f=Fake()
        def fail(*args):raise TimeoutError("test")
        f.history=fail
        with self.assertRaises(TimeoutError):ib.collect(f,"DU123456","SPY")
        self.assertEqual(f.calls[-1],"close")
    def test_completed_history_validation(self):
        r={"date":"20240102","open":10,"high":12,"low":9,"close":11,"volume":100}
        self.assertEqual(len(ib.historical_rows([r,{**r,"date":"20240103"}],date(2024,1,3))),1)
        for rows in [[r,r],[{**r,"volume":-1}],[{**r,"high":8}],[{**r,"close":float("nan")}]]:
            with self.assertRaises(ValueError):ib.historical_rows(rows,date(2024,1,3))
if __name__=="__main__":unittest.main()
