import test from 'node:test';
import assert from 'node:assert/strict';
import {stamp,freshness,dedupe,cleanQuote,numberOrNull} from '../src/data-quality.js';
import {historyStatsBySymbol} from '../src/history-store.js';
const now=Date.parse('2026-12-11T05:00:00Z');
test('missing, naive, stale and future timestamps fail closed',()=>{
  assert.equal(stamp('2026-12-11'),null);
  assert.equal(stamp('2026-12-11T10:00:00'),null);
  assert.equal(freshness('2026-12-11T04:00:00Z',now),false);
  assert.equal(freshness('2026-12-11T06:00:00Z',now),false);
  assert.equal(freshness('2026-12-11T04:30:00Z',now),true);
});
test('normalize and dedupe symbols',()=>assert.equal(dedupe([{symbol:' a '},{symbol:'A'}]).length,1));
test('stale quote blanked but sourced lifetime retained',()=>{
  const row=cleanQuote({symbol:'A',price:5,tactical:99,lowestValue:1,highestValue:9,historicalSource:'test'},'2026-09-22T04:00:00Z',now);
  assert.equal(row.price,null);assert.equal(row.tactical,null);assert.equal(row.lowestValue,1);assert.equal(row.paperSignal,false);
});
test('canonical OHLC and disabled scores',()=>{
  const row=cleanQuote({price:5,high:6,dayHigh:7,low:4,previousClose:5,confidence:99},'2026-12-11T04:30:00Z',now);
  assert.equal(row.dayHigh,7);assert.equal(row.dayLow,4);assert.equal(row.confidence,null);
});
test('missing numbers not zero, real zero volume accepted',()=>{
  for(const v of [null,'',undefined,' ',false])assert.equal(numberOrNull(v),null);
  const row=historyStatsBySymbol({sessions:[{date:'2026-12-11',stocks:[{symbol:'A',volume:null,low:null,high:10,price:5}]},{date:'2026-12-10',stocks:[{symbol:'A',volume:0,low:3,high:null,price:5}]}]}).get('A');
  assert.equal(row.availableLow,3);assert.equal(row.availableHigh,10);assert.equal(row.avgVolSessions,1);assert.equal(row.avgVol30,0);
});

test('invalid session range and negative volume are withheld',()=>{
  const row=cleanQuote({price:5,open:0,dayHigh:3,dayLow:8,volume:-1},'2026-12-11T04:30:00Z',now);
  assert.equal(row.open,null);assert.equal(row.dayHigh,null);assert.equal(row.dayLow,null);assert.equal(row.volume,null);
});
