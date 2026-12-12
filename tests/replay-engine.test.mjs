import test from 'node:test';
import assert from 'node:assert/strict';
import {prepare,initial,transition,reconcile,demoReplay} from '../src/replay-engine.js';
const make=(options={},pkg=demoReplay())=>prepare(pkg,{minScore:0,...options});
const run=p=>{let s=initial(p);while(s.cursor<p.dates.length&&!s.halt&&!s.stopped)s=transition(p,s,'step');return s;};
test('deterministic replay, next-bar fills, daily reporting and reconciliation',()=>{
 const p=make(),s=run(p);assert.deepEqual(s,run(p));assert.ok(s.orders.some(o=>o.side==='BUY'&&o.status==='FILLED'));assert.equal(s.reports.length,s.cursor-p.warmup);assert.ok(reconcile(p,s).ok);
 for(const o of s.orders.filter(o=>o.side==='BUY'))assert.equal(p.dates.indexOf(o.date),p.dates.indexOf(o.signalDate)+1);
 for(let i=0;i<s.reports.length;i++){const r=s.reports[i],prior=s.reports[i-1]?.equity??s.initialCash;assert.equal(r.dailyPnL,r.equity-prior);assert.equal(r.totalPnL,r.equity-s.initialCash);assert.ok(r.cash>=0);}
 assert.equal(transition(p,s,'step'),s);
});
test('future evidence excluded; changing future bars cannot rewrite first decision',()=>{
 const p=make(),a=transition(p,initial(p),'step'),raw=demoReplay(),future=raw.evidence.at(-1);future.tone=-1;const b=raw.instruments[0].bars.at(-1);b.close*=1.1;b.high=Math.max(b.high,b.close);const q=make({},raw),s=transition(q,initial(q),'step');assert.deepEqual(a,s);
 assert.ok(a.decisions[0].evidence.every(e=>Date.parse(e.availableAt)<=Date.parse(a.decisions[0].cutoff)));
});
test('score gate blocks entries and rumor blocks otherwise eligible gate',()=>{
 const p=make({minScore:100}),s=run(p);assert.equal(s.orders.length,0);assert.ok(s.decisions.some(d=>d.decision==='ENTRY BLOCKED'));
 const raw=demoReplay(),d=raw.instruments[0].bars[35].availableAt;raw.evidence.push({symbol:'DEMO-A',storyId:'rumor',source:'fake',url:'https://example.invalid/rumor',title:'rumor',publishedAt:d,availableAt:d,category:'rumor',method:'human',tone:1,rationale:'test'});
 const q=make({},raw),a=transition(q,initial(q),'step');assert.equal(a.decisions[0].gate,false);
});
test('emergency stop cancels entry, is idempotent, and explicit resume advances',()=>{
 const p=make();let s=initial(p);while(!s.pending&&s.cursor<p.dates.length)s=transition(p,s,'step');assert.equal(s.pending.side,'BUY');s=transition(p,s,'stop');assert.equal(s.pending,null);assert.equal(transition(p,s,'stop'),s);assert.equal(transition(p,s,'step'),s);s=transition(p,s,'resume');assert.equal(s.stopped,false);assert.ok(reconcile(p,s).ok);
});
test('risk halt cannot be resumed and preserves ledger',()=>{
 const raw=demoReplay(),p=make({dailyLossPct:.1,maxDrawdownPct:.1},raw),s=run(p);assert.ok(s.halt);assert.equal(transition(p,s,'step'),s);assert.throws(()=>transition(p,s,'resume'));assert.ok(reconcile(p,s).ok);
});
test('tamper, invalid timestamps, nonaligned dates and excessive risk rejected',()=>{
 const p=make(),s=transition(p,initial(p),'step');assert.equal(reconcile(p,{...s,cash:s.cash+1}).ok,false);const raw=demoReplay();raw.instruments[0].bars[0].availableAt='2024-01-01T00:00:00Z';assert.throws(()=>make({},raw));const bad=demoReplay();bad.instruments[1].bars.splice(5,1);assert.throws(()=>make({},bad));assert.throws(()=>make({riskPct:6}));
});
test('zero volume next bar rejects entry without negative cash',()=>{
 const p=make(),s=run(p),buy=s.orders.find(o=>o.side==='BUY'&&o.status==='FILLED');assert.ok(buy);const raw=demoReplay(),b=raw.instruments[0].bars.find(x=>x.time===buy.date);b.volume=0;const q=make({},raw),r=run(q);assert.ok(r.orders.some(o=>o.date===buy.date&&o.status==='REJECTED'));assert.ok(reconcile(q,r).ok);
});
