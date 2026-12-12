import {config} from './quant-engine.js';
import {defaultLimits} from './risk-engine.js';
export const KEY='samawat-workspace-v7';
export const commonDefaults=Object.freeze({capital:50000,mode:'ema',riskPct:1,minScore:55,minCoverage:65,dailyLossPct:3,maxDrawdownPct:10});
export function validateSettings(raw={}){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid workspace configuration');
 if(raw.version!==undefined&&raw.version!==7)throw Error('Workspace configuration version mismatch');
 const trading={...commonDefaults,...raw.trading},risk={...defaultLimits,...raw.risk};
 const bound=(v,a,b,k)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<a||v>b)throw Error('Invalid '+k);return v;};
 for(const k of Object.keys(commonDefaults))if(k!=='mode'){
  const ranges={capital:[1,1e7],riskPct:[.01,5],minScore:[0,100],minCoverage:[65,100],dailyLossPct:[.1,20],maxDrawdownPct:[.1,50]};
  bound(trading[k],...ranges[k],k);
 }
 config({capital:trading.capital,mode:trading.mode,riskPct:trading.riskPct,currency:'PKR'});
 for(const k of Object.keys(defaultLimits))bound(risk[k],k==='correlation'?0:.01,k==='correlation'?1:k==='liquidationDays'?365:k==='staleDays'?30:100,k);
 return {version:7,trading:Object.fromEntries(Object.keys(commonDefaults).map(k=>[k,trading[k]])),risk:Object.fromEntries(Object.keys(defaultLimits).map(k=>[k,risk[k]])),execution:'DISABLED'};
}
export function readSettings(storage){
 const raw=storage.getItem(KEY);return validateSettings(raw===null?{}:JSON.parse(raw));
}
export function writeSettings(storage,raw){const s=validateSettings(raw);storage.setItem(KEY,JSON.stringify(s));return s;}
export function applyDefaults(page,doc,storage){
 try{
  const s=readSettings(storage),entries=page==='risk'?Object.entries(s.risk).map(([k,v])=>['lim-'+k,v]):Object.entries(s.trading).filter(([k])=>page==='replay'||['capital','mode','riskPct'].includes(k));
  for(const [k,v] of entries){const e=doc.getElementById(k);if(e)e.value=String(v);}
  return true;
 }catch(e){const n=doc.createElement('p');n.setAttribute('role','alert');n.textContent='Shared configuration unavailable: '+e.message+'. Page defaults retained; review settings before running.';doc.querySelector('main')?.prepend(n);return false;}
}
