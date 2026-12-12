import test from 'node:test';
import assert from 'node:assert/strict';
import {initial,applyOrder,portfolio,reconcile,validateSnapshot} from '../src/mock-broker.js';
const order=(id,side='BUY',qty=1,symbol='DEMO_US_A')=>({id,side,qty,symbol});
test('buy, partial sell, full close and integer accounting reconcile',()=>{
 let s=applyOrder(initial(),order('1','BUY',5));assert.equal(s.positions.DEMO_US_A.qty,5);assert.equal(s.orders[0].fill,2533);assert.equal(s.orders[0].fee,19);
 s=applyOrder(s,order('2','SELL',2));assert.equal(s.positions.DEMO_US_A.qty,3);assert.ok(reconcile(s).ok);
 s=applyOrder(s,order('3','SELL',3));assert.equal(s.positions.DEMO_US_A,undefined);assert.equal(portfolio(s).unrealized,0);assert.equal(portfolio(s).equity-s.initialCash,portfolio(s).realized);assert.ok(reconcile(s).ok);
});
test('insufficient cash and short sales rejected without financial mutation',()=>{let s=initial(100);s=applyOrder(s,order('1'));s=applyOrder(s,order('2','SELL'));assert.equal(s.cash,100);assert.deepEqual(s.positions,{});assert.ok(s.orders.every(o=>o.status==='REJECTED'));assert.ok(reconcile(s).ok);});
test('duplicate request id is idempotent, changed payload rejected',()=>{const s=applyOrder(initial(),order('x'));assert.equal(applyOrder(s,order('x')),s);assert.throws(()=>applyOrder(s,order('x','BUY',2)));});
test('real ticker, fraction and malformed IDs rejected',()=>{for(const o of [order('x','BUY',1,'AAPL'),order('x','BUY',.5),order('!')])assert.throws(()=>applyOrder(initial(),o));});
test('tampered balances or fills fail reconciliation',()=>{const s=applyOrder(initial(),order('x'));assert.equal(reconcile({...s,cash:s.cash+1}).ok,false);const t=structuredClone(s);t.orders[0].fee++;assert.equal(reconcile(t).ok,false);});
test('read-only snapshot import validation and mock isolation',()=>{const s=initial(),x={schema:'samawat-ibkr-readonly-v1',mode:'IBKR PAPER SESSION - READ ONLY',observedAt:'2024-01-01T00:00:00Z',accountMasked:'DU…123',balances:[{tag:'NetLiquidation',value:'2000',currency:'USD'}],positions:[]};assert.equal(validateSnapshot(x),x);assert.throws(()=>validateSnapshot({...x,accountMasked:'DU1234567'}));assert.throws(()=>validateSnapshot({...x,balances:[{tag:'cash',value:'NaN',currency:'USD'}]}));assert.equal(s.cash,200000);});
