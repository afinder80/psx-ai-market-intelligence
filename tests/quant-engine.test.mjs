import test from 'node:test';
import assert from 'node:assert/strict';
import {ema,rsi,config,parseCSV,validateBars,indicators,backtest,syntheticBars} from '../src/quant-engine.js';
test('EMA seeded by SMA; RSI flat is 50',()=>{assert.deepEqual(ema([1,2,3,4,5],3),[null,null,2,3,4]);assert.equal(rsi(Array(20).fill(5))[14],50);});
test('CSV validation rejects missing, duplicated, nonchronological and invalid OHLCV',()=>{
 const h='date,open,high,low,close,volume\n',a='2024-01-01,5,6,4,5,100\n',b='2024-01-02,5,6,4,5,0';
 assert.equal(parseCSV(h+a+b).length,2);
 for(const row of ['2024-01-01,5,6,4,5,100','2023-12-31,5,6,4,5,100','2024-01-02,,6,4,5,100','2024-01-02,5,3,4,5,100','2024-01-02,5,6,4,5,-1'])assert.throws(()=>parseCSV(h+a+row));
 assert.throws(()=>parseCSV(h+a+b,'intraday'));
});
test('config bounds and VWAP requirements',()=>{assert.throws(()=>config({fast:21,slow:9}));assert.throws(()=>config({riskPct:-1}));assert.throws(()=>config({useVWAP:true}));});
test('indicator values do not depend on future bars',()=>{
 const raw=syntheticBars(),c=config({mode:'filtered'});const a=indicators(validateBars(raw),c),b=indicators(validateBars(raw.slice(0,150)),c);assert.deepEqual(a.slice(0,150),b);
});
test('deterministic separate holdout and next-bar fills',()=>{
 const raw=syntheticBars(),r=backtest(raw);assert.deepEqual(r,backtest(raw));assert.equal(r.split,210);assert.equal(r.holdout.barCount,90);
 const ix=new Map(r.bars.map((b,i)=>[b.time,i]));let count=0;
 for(const s of [r.training,r.holdout]){for(const t of s.trades){count++;assert.equal(ix.get(t.entryTime),ix.get(t.signalTime)+1);assert.ok(t.entryTime>=s.start);assert.ok(t.exitTime<=s.end);assert.ok(t.quantity>0);assert.ok(Math.abs(t.gross-t.fees-t.slippage-t.net)<1e-7);}
 assert.ok(Math.abs(s.metrics.netPnL-s.metrics.closedNet)<1e-7);assert.ok(s.metrics.maxDrawdownPct>=0);assert.equal(s.openPosition,null);}
 assert.ok(count>0);assert.equal(r.range.lifetimeLow,null);
});
test('training is unaffected by holdout prices',()=>{
 const raw=syntheticBars(),a=backtest(raw),changed=raw.map((b,i)=>i<a.split?b:{...b,open:b.open*2,high:b.high*2,low:b.low*2,close:b.close*2});assert.deepEqual(backtest(changed).training,a.training);
});
test('no qualifying entries, no invented performance',()=>{
 const r=backtest(syntheticBars(),{maxPrice:1});for(const s of [r.training,r.holdout]){assert.equal(s.metrics.trades,0);assert.equal(s.metrics.netPnL,0);assert.equal(s.metrics.winRate,null);assert.equal(s.metrics.profitFactor,null);}
});
test('zero volume caps and flat start',()=>{const r=backtest(syntheticBars().map(b=>({...b,volume:0})));assert.equal(r.training.metrics.trades+r.holdout.metrics.trades,0);});
test('stop gets priority if both touched on entry bar',()=>{
 const raw=syntheticBars(),a=backtest(raw),entry=a.training.events.find(e=>e.type==='entry');assert.ok(entry);
 raw[entry.i]={...raw[entry.i],high:raw[entry.i].open*1.2,low:raw[entry.i].open*.8};
 const b=backtest(raw),t=b.training.trades.find(t=>t.entryTime===raw[entry.i].time);assert.equal(t.reason,'Stop loss');assert.equal(t.entryTime,t.exitTime);
});
test('session VWAP resets by PKT date',()=>{const r=[{time:'2024-01-01T10:00:00+05:00',open:5,high:5,low:5,close:5,volume:10},{time:'2024-01-01T10:05:00+05:00',open:7,high:7,low:7,close:7,volume:10},{time:'2024-01-02T10:00:00+05:00',open:9,high:9,low:9,close:9,volume:20}];const a=indicators(validateBars(r,'intraday'),config({timeframe:'intraday',mode:'filtered',useVWAP:true}));assert.deepEqual(a.map(x=>x.vwap),[5,6,9]);});
