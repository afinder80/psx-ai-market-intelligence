import test from 'node:test';
import assert from 'node:assert/strict';
import {tailRisk,correlation,analyzeRisk,analyzeModel,demoRisk} from '../src/risk-engine.js';
import {prepare,initial,transition,demoReplay} from '../src/replay-engine.js';
const now=Date.parse('2026-12-12T00:00:00Z'),run=(p=demoRisk(),limits={})=>analyzeRisk(p,{now,limits});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8, a+' != '+b);
test('historical VaR and fractional ES, sample floor and signed losses',()=>{
 const a=tailRisk(Array.from({length:100},(_,i)=>i+1),.95);assert.equal(a.var,95);near(a.es,98);
 const b=tailRisk(Array.from({length:110},(_,i)=>i+1),.95);assert.equal(b.var,105);near(b.es,(106+107+108+109+110+105*.5)/5.5); 
 assert.equal(tailRisk(Array(99).fill(1),.95).var,null);
 assert.equal(tailRisk(Array(499).fill(1),.99).es,null);
 near(tailRisk(Array(500).fill(-2),.99).es,-2);
});
test('correlation positive, negative and constant series',()=>{near(correlation([1,2,3],[2,4,6]),1);near(correlation([1,2,3],[3,2,1]),-1);assert.equal(correlation([1,1,1],[1,2,3]),null);});
test('NAV, weights, sector and stress arithmetic',()=>{
 const p=demoRisk(),r=run(p);near(r.nav,r.cash+r.marketValue);near(r.holdings.reduce((a,h)=>a+h.weightPct,0)+r.cashPct,100);
 near(r.sectors.reduce((a,s)=>a+s.value,0),r.marketValue);near(r.scenarios[0].pnl,-.1*r.marketValue);near(r.scenarios[1].postStressNAV,r.nav-.25*r.marketValue);
 const biggest=r.holdings.reduce((a,b)=>a.value>b.value?a:b);near(r.scenarios[3].pnl,-.3*biggest.value);
 const h=r.holdings[0],raw=p.instruments[0];near(h.avgVolume,raw.bars.slice(-20).reduce((a,b)=>a+b.volume,0)/20);near(h.daysToLiquidate,h.quantity/(h.avgVolume*.1));
 assert.ok(r.metrics.var95!==null&&r.metrics.var99!==null);assert.ok(r.metrics.es95>=r.metrics.var95-1e-8);assert.equal(r.operational.mode,'SYNTHETIC DEMONSTRATION');
});
test('portfolio historical loss series uses current weights and cash dilution',()=>{
 const p=demoRisk(),r=run(p),h=p.instruments;const expected=h.reduce((a,x,i)=>a+r.holdings[i].value/r.nav*(x.bars[1].close/x.bars[0].close-1),0);near(r.portfolioReturns[0],expected);
 const a=tailRisk(r.portfolioReturns.map(v=>-v*r.nav),.95);near(r.metrics.var95,a.var);near(r.metrics.es95,a.es);
});
test('stale cutoff withholds return metrics and flags operational breach',()=>{
 const p=demoRisk();p.asOf=new Date(Date.parse(p.asOf)+8*86400000).toISOString();const r=run(p);assert.equal(r.metrics.var95,null);assert.equal(r.metrics.volatilityPct,null);assert.equal(r.matrix[0][0],null);assert.ok(r.breaches.some(x=>x.id==='DATA-AGE'&&x.status==='BREACH'));
});
test('zero ADV gives unavailable liquidity, zero volume flags',()=>{
 const p=demoRisk();p.instruments[0].bars.forEach(b=>b.volume=0);const r=run(p);assert.equal(r.holdings[0].daysToLiquidate,null);assert.equal(r.breaches.find(x=>x.id==='LIQ:DEMO-BANK-A').status,'UNAVAILABLE');assert.equal(r.breaches.find(x=>x.id==='ZERO-VOLUME').status,'BREACH');
});
test('reject misaligned, duplicate, future, mixed-currency, missing provenance and invalid limits',()=>{
 for(const change of [p=>p.instruments[1].bars.shift(),p=>p.instruments.push(p.instruments[0]),p=>p.asOf='2027-01-01T00:00:00Z',p=>p.instruments[0].currency='USD',p=>p.instruments[0].sourceUrl='javascript:alert(1)',p=>p.instruments[0].availableAt='2024-01-01T00:00:00Z',p=>p.instruments[0].quantity=-1]){const p=demoRisk();change(p);assert.throws(()=>run(p));}
 assert.throws(()=>run(demoRisk(),{participationPct:0}));
});
test('limit thresholds and no execution',()=>{
 const r=run(demoRisk(),{singlePct:1,sectorPct:1,stressPct:1});assert.ok(r.breaches.filter(x=>x.category==='Concentration').every(x=>x.status==='BREACH'));assert.equal(r.operational.realExecution,'DISABLED');assert.equal(r.status,'BREACH');
});
test('model audit requires reconciliation; descriptive monitoring and short window unavailable',()=>{
 const input=demoReplay(),options={minScore:0},p=prepare(input,options);let state=initial(p);state=transition(p,state,'step');const small=analyzeModel({input,options,state});assert.equal(small.degradation,null);assert.equal(small.reconciled,true);
 while(state.cursor<p.dates.length&&!state.halt)state=transition(p,state,'step');
 const r=analyzeModel({input,options,state});assert.equal(r.observations,state.reports.length);near(r.maxDrawdown,Math.max(...state.reports.map(x=>x.drawdownPct)));
 if(r.observations>=60)near(r.degradation,r.earlyReturnPct-r.recentReturnPct);
 assert.throws(()=>analyzeModel({input,options,state:{...state,cash:state.cash+1}}),/reconciliation/);
});
