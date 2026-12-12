import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSettings,readSettings,writeSettings,applyDefaults} from '../src/workspace-config.js';
import {executive,marketHealth,demoRisk,modules} from '../src/workspace-engine.js';
import {prepare,initial,transition,demoReplay} from '../src/replay-engine.js';
import fs from 'node:fs';
const now=Date.parse('2026-12-12T00:00:00Z');
test('shared configuration whitelists defaults, rejects unsafe values and never enables execution',()=>{
 const storage={value:null,getItem(){return this.value;},setItem(k,v){this.value=v;}};
 const s=writeSettings(storage,{trading:{capital:12345,riskPct:2},risk:{singlePct:20},execution:'LIVE'});
 assert.equal(s.execution,'DISABLED');assert.equal(readSettings(storage).trading.capital,12345);
 assert.throws(()=>validateSettings({trading:{riskPct:9}}));assert.throws(()=>validateSettings({risk:{correlation:2}}));
 const el={value:''},doc={getElementById:k=>k==='capital'?el:null};assert.equal(applyDefaults('research',doc,storage),true);assert.equal(el.value,'12345');
});
test('actual repository snapshots do not imply current market or licensed feed',()=>{
 const snapshot=JSON.parse(fs.readFileSync('data/market.json')),universe=JSON.parse(fs.readFileSync('data/universe.json'));const r=marketHealth(snapshot,universe,now);
 assert.equal(r.quotes,0);assert.ok(r.refs>0);assert.ok(r.alerts.some(a=>a.id==='MARKET-FRESHNESS'&&a.status==='BREACH'));
});
test('executive integrates portfolio and reconciled replay without mixing balances',()=>{
 const input=demoReplay(),options={minScore:0},p=prepare(input,options);let state=initial(p);for(let i=0;i<4;i++)state=transition(p,state,'step');
 const r=executive({portfolio:demoRisk(),replay:{input,options,state},settings:{risk:{singlePct:1}},now});
 assert.equal(r.execution,'DISABLED');assert.equal(r.model.observations,4);assert.equal(r.risk.operational.mode,'SYNTHETIC DEMONSTRATION');assert.ok(r.alerts.some(a=>a.id.startsWith('NAME:')&&a.status==='BREACH'));assert.equal(r.counts.breaches,r.alerts.filter(a=>a.status==='BREACH').length);
 const bad=executive({replay:{input,options,state:{...state,cash:state.cash+1}},now});assert.equal(bad.model,null);assert.ok(bad.alerts.some(a=>a.id==='REPLAY-INTEGRITY'&&a.status==='BREACH'));
});
test('missing data not a passing result, navigation targets exist',()=>{const r=executive({now});assert.equal(r.risk,null);assert.equal(r.model,null);assert.ok(r.counts.unavailable>0);assert.equal(r.market.quotes,0);for(const [p] of modules){assert.ok(fs.existsSync(p));assert.ok(fs.readFileSync(p,'utf8').includes('workspace.html'));}});

test('coverage matches symbol identity rather than counts',()=>{const snapshot={meta:{lastSuccessfulRefresh:'2026-12-11T20:00:00Z'},stocks:[{symbol:'A',price:1},{symbol:'X',price:2}]},universe={stocks:[{symbol:'A'},{symbol:'B'}]};const r=marketHealth(snapshot,universe,now);assert.equal(r.quotes,2);assert.equal(r.matched,1);assert.equal(r.alerts.find(a=>a.id==='MARKET-COVERAGE').status,'UNAVAILABLE');});
