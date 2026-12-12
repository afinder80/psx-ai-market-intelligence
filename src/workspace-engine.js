import {dedupe,cleanQuote,freshness} from './data-quality.js';
import {analyzeRisk,analyzeModel,demoRisk} from './risk-engine.js';
import {validateSettings} from './workspace-config.js';
export const modules=[['index.html','Market scanner','Published PSX reference and private market import'],['research.html','Strategy & backtesting','EMA, technical filters and historical holdout'],['intelligence.html','AI intelligence','Evidence, sentiment and explainable scores'],['broker.html','Broker & portfolio','Read-only IBKR imports and mock ledger'],['replay.html','Automated simulation','Historical replay, reports and emergency stop'],['risk.html','Risk management','VaR, ES, stress, concentration and limits']];
const alert=(id,status,detail,scope)=>({id,status,detail,scope});
export function marketHealth(snapshot,universe,now=Date.now()){
 const m=snapshot?.meta||{},raw=Array.isArray(snapshot?.stocks)?snapshot.stocks:[],u=Array.isArray(universe?.stocks)?universe.stocks:[];
 const recent=dedupe(raw).filter(r=>m.stockDataFresh!==false&&cleanQuote(r,m.lastSuccessfulRefresh,now).price!==null);
 const quotes=recent.length,reference=dedupe(u),refs=reference.length,covered=new Set(recent.map(r=>r.symbol)),matched=reference.filter(r=>covered.has(r.symbol)).length,feed=m.authorizedFeedConnected===true;
 const snapshotRecent=freshness(m.lastSuccessfulRefresh,now);
 const alerts=[
  alert('MARKET-FEED',feed?'PASS':'UNAVAILABLE',feed?'Snapshot metadata says authorized feed connected; current connection not independently verified':'Authorized feed not configured or not evidenced','Published PSX'),
  alert('MARKET-FRESHNESS',snapshotRecent&&quotes>0?'PASS':'BREACH',quotes+' recent priced symbols under Phase 1 age policy','Published PSX'),
  alert('MARKET-COVERAGE',refs>0&&matched===refs?'PASS':'UNAVAILABLE',matched+' matched recent quotes / '+refs+' reference symbols; '+quotes+' total recent quotes','Published PSX')
 ];
 return {refs,quotes,matched,snapshotRows:dedupe(raw).length,asOf:m.lastSuccessfulRefresh??null,provider:m.dataProvider||m.source||'Unknown',feed,alerts};
}
export function executive({snapshot=null,universe=null,portfolio=null,replay=null,settings={},now=Date.now()}={}){
 const s=validateSettings(settings),market=marketHealth(snapshot,universe,now),alerts=[...market.alerts];
 let risk=null,model=null;
 if(portfolio){try{risk=analyzeRisk(portfolio,{now,limits:s.risk});alerts.push(...risk.breaches.map(r=>alert(r.id,r.status,r.detail,risk.operational.mode+' portfolio')));}catch(e){alerts.push(alert('RISK-IMPORT','UNAVAILABLE',e.message,'Portfolio'));}}
 else alerts.push(alert('RISK-DATA','UNAVAILABLE','No portfolio package selected','Portfolio'));
 if(replay){try{model=analyzeModel(replay,s.risk);alerts.push(...model.breaches.map(r=>alert(r.id,r.status,r.detail,model.mode+' replay')));}catch(e){alerts.push(alert('REPLAY-INTEGRITY','BREACH',e.message,'Local replay'));}}
 else alerts.push(alert('REPLAY-DATA','UNAVAILABLE','No local browser replay or imported audit','Local replay'));
 alerts.push(alert('IBKR-LIVE','UNAVAILABLE','Read-only adapter not connected from this dashboard','System'),alert('AI-LIVE','UNAVAILABLE','No automated news retrieval or model inference','System'),alert('EXECUTION','PASS','No broker order-transmission path enabled','System'));
 const counts={breaches:alerts.filter(a=>a.status==='BREACH').length,unavailable:alerts.filter(a=>a.status==='UNAVAILABLE').length,passed:alerts.filter(a=>a.status==='PASS').length};
 return {version:7,mode:'RESEARCH ONLY',checkedAt:new Date(now).toISOString(),settings:s,market,risk,model,alerts,counts,status:counts.breaches?'BREACH':counts.unavailable?'INCOMPLETE':'WITHIN ILLUSTRATIVE LIMITS',execution:'DISABLED'};
}
export {demoRisk};
