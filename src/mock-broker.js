// Isolated browser simulation. No IBKR credentials, sockets, fetch, or order API.
export const fixture=Object.freeze({DEMO_US_A:2530,DEMO_US_B:4875,DEMO_US_C:10420});
const LIMIT=1e9, FEE=15, SLIP=10;
function require(ok,msg){if(!ok)throw Error(msg);}
function integer(n,min,max,name){require(Number.isSafeInteger(n)&&n>=min&&n<=max,'Invalid '+name);return n;}
export function initial(cashCents=200000){
  integer(cashCents,1,LIMIT,'starting cash');
  return {schema:'samawat-mock-v1',mode:'SYNTHETIC LOCAL SIMULATION',initialCash:cashCents,cash:cashCents,positions:{},orders:[]};
}
export function applyOrder(state,request){
  require(state.mode==='SYNTHETIC LOCAL SIMULATION','Mock state required');
  const {id,symbol,side,qty}=request;
  require(typeof id==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(id),'Invalid request ID');
  require(Object.hasOwn(fixture,symbol),'Synthetic symbol required');
  require(side==='BUY'||side==='SELL','Invalid side');
  integer(qty,1,10000,'quantity');
  const prior=state.orders.find(o=>o.id===id);
  if(prior){require(prior.symbol===symbol&&prior.side===side&&prior.qty===qty,'Duplicate ID with changed payload');return state;}
  const s=structuredClone(state);
  const quote=fixture[symbol],fill=side==='BUY'?Math.ceil(quote*(10000+SLIP)/10000):Math.floor(quote*(10000-SLIP)/10000);
  const amount=fill*qty,fee=Math.ceil(amount*FEE/10000),p=s.positions[symbol]||{qty:0,cost:0};
  let reason=null,realized=0;
  if(side==='BUY'){
    if(amount+fee>s.cash)reason='Insufficient cash';
    else{p.qty+=qty;p.cost+=amount+fee;s.cash-=amount+fee;s.positions[symbol]=p;}
  }else{
    if(qty>p.qty)reason='Insufficient shares; short selling disabled';
    else{const allocated=qty===p.qty?p.cost:Math.floor(p.cost*qty/p.qty);realized=amount-fee-allocated;s.cash+=amount-fee;p.qty-=qty;p.cost-=allocated;if(p.qty)s.positions[symbol]=p;else delete s.positions[symbol];}
  }
  s.orders.push({id,symbol,side,qty,quote,fill:reason?null:fill,fee:reason?0:fee,status:reason?'REJECTED':'FILLED',reason,realized:reason?0:realized});
  return s;
}
export function portfolio(s){
  let marketValue=0,cost=0;for(const [symbol,p] of Object.entries(s.positions)){marketValue+=fixture[symbol]*p.qty;cost+=p.cost;}
  const realized=s.orders.reduce((a,o)=>a+o.realized,0);
  return {cash:s.cash,marketValue,equity:s.cash+marketValue,realized,unrealized:marketValue-cost,fees:s.orders.reduce((a,o)=>a+o.fee,0)};
}
export function reconcile(s){
  try{
    let replay=initial(s.initialCash);
    for(const o of s.orders)replay=applyOrder(replay,o);
    const actual=portfolio(s);
    const samePositions=JSON.stringify(Object.entries(replay.positions).sort())===JSON.stringify(Object.entries(s.positions).sort());
    const ledgerMatches=replay.cash===s.cash&&samePositions&&JSON.stringify(replay.orders)===JSON.stringify(s.orders);
    const pnlMatches=actual.equity-s.initialCash===actual.realized+actual.unrealized;
    return {ok:ledgerMatches&&pnlMatches,ledgerMatches,pnlMatches,expectedCash:replay.cash,actualCash:s.cash};
  }catch(e){return {ok:false,reason:e.message};}
}
export function validateSnapshot(x){
  require(x?.schema==='samawat-ibkr-readonly-v1'&&x.mode==='IBKR PAPER SESSION - READ ONLY','Invalid read-only export');
  require(typeof x.observedAt==='string'&&Number.isFinite(Date.parse(x.observedAt))&&Date.parse(x.observedAt)<=Date.now()+300000,'Invalid snapshot time');
  require(Array.isArray(x.balances)&&x.balances.length<=100&&Array.isArray(x.positions)&&x.positions.length<=5000,'Invalid portfolio arrays');
  require(typeof x.accountMasked==='string'&&/^DU…[0-9]{3}$/.test(x.accountMasked),'Masked account required');
  for(const b of x.balances)require(typeof b.tag==='string'&&typeof b.value==='string'&&typeof b.currency==='string'&&b.value.trim()!==''&&Number.isFinite(Number(b.value)),'Invalid balance');
  for(const p of x.positions)require(typeof p.symbol==='string'&&typeof p.quantity==='string'&&p.quantity.trim()!==''&&Number.isFinite(Number(p.quantity))&&typeof p.currency==='string','Invalid position');
  return x; // imported file provenance is user-asserted; never drives mock execution
}
