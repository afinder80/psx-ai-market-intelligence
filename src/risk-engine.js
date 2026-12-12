// Research-only portfolio risk diagnostics, no execution or broker/network access.
import {validateBars,syntheticBars} from './quant-engine.js';
import {prepare,reconcile} from './replay-engine.js';
const DAY=86400000;
const check=(x,m)=>{if(!x)throw Error(m);};
const num=(x,a,b,k)=>{check(typeof x==='number'&&Number.isFinite(x)&&x>=a&&x<=b,'Invalid '+k);return x;};
const txt=(x,k,max=200)=>{check(typeof x==='string'&&x.trim()&&x.length<=max,'Invalid '+k);return x.trim();};
const stamp=x=>{check(typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(x),'Timestamp with timezone required');const t=Date.parse(x);check(Number.isFinite(t),'Invalid timestamp');return t;};
const sourceURL=x=>{const u=new URL(txt(x,'source URL',2000));check(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password,'Invalid source URL');return u.href;};
const mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
const variance=x=>x.length<2?null:x.reduce((s,v)=>s+(v-mean(x))**2,0)/(x.length-1);
export const defaultLimits=Object.freeze({singlePct:35,sectorPct:50,liquidationDays:5,participationPct:10,var95Pct:3,es95Pct:5,stressPct:15,volatilityPct:35,correlation:0.85,modelDrawdownPct:10,modelRejectPct:20,modelDegradationPct:5,staleDays:7});
function limits(input){const l={...defaultLimits,...input};for(const k of Object.keys(defaultLimits)){const cap=k==='correlation'?1:k==='liquidationDays'?365:k==='staleDays'?30:100;l[k]=num(l[k],k==='correlation'?0:.01,cap,k);}return l;}
export function tailRisk(losses,confidence){
 check(confidence===.95||confidence===.99,'Supported confidence: 95%,99%');
 check(Array.isArray(losses)&&losses.every(Number.isFinite),'Invalid losses');
 const n=losses.length,tail=n*(1-confidence);
 // Require at least five effective tail observations; avoid false precision.
 if(n<60||tail+1e-9<5)return {confidence,n,effectiveTail:tail,var:null,es:null,reason:'Insufficient sample for five effective tail observations'};
 const sorted=[...losses].sort((a,b)=>a-b);
 const rank=Math.ceil(confidence*n-1e-10),v=sorted[rank-1];
 const count=Math.floor(tail+1e-9),fraction=Math.max(0,tail-count);
 let sum=0;for(let i=0;i<count;i++)sum+=sorted[n-1-i];
 if(fraction>1e-9)sum+=fraction*sorted[n-1-count];
 return {confidence,n,effectiveTail:tail,var:v,es:sum/tail,reason:null};
}
export function correlation(a,b){
 check(a.length===b.length&&a.length>=2&&a.every(Number.isFinite)&&b.every(Number.isFinite),'Invalid correlation series');
 const ma=mean(a),mb=mean(b);let cross=0,va=0,vb=0;
 for(let i=0;i<a.length;i++){const x=a[i]-ma,y=b[i]-mb;cross+=x*y;va+=x*x;vb+=y*y;}
 return va>0&&vb>0?Math.max(-1,Math.min(1,cross/Math.sqrt(va*vb))):null;
}
function breach(id,category,actual,limit,unit,detail){
 return {id,category,actual,limit,unit,status:actual===null?'UNAVAILABLE':actual>limit?'BREACH':'PASS',detail};
}
function instrument(x,cut,currency){
 const symbol=txt(x.symbol,'symbol',40).toUpperCase();check(/^[A-Z0-9][A-Z0-9._-]*$/.test(symbol),'Invalid symbol');
 const sector=txt(x.sector,'sector').toUpperCase();check(x.currency===currency,'Mixed currency requires external FX conversion');
 const quantity=num(x.quantity,1,1e8,'quantity');check(Number.isInteger(quantity),'Whole shares only');
 const source=txt(x.source,'source'),sourceUrl=sourceURL(x.sourceUrl),available=stamp(x.availableAt);
 check(available<=cut,'History unavailable at cutoff');
 check(Array.isArray(x.bars)&&x.bars.length>=21&&x.bars.length<=1500,'Require 21–1500 daily bars');
 check(x.bars.every(b=>typeof (b.time??b.date)==='string'&&/^\d{4}-\d\d-\d\d$/.test(b.time??b.date)),'Daily dates required');
 const bars=validateBars(x.bars,'daily');check(bars.every(b=>b.high<=1e7&&b.low>=.0001&&b.volume<=1e12),'OHLCV outside supported limits');
 const last=bars.at(-1),complete=last.ts+DAY;check(available>=complete,'History available before conservative UTC day end');
 const value=last.close*quantity,avgVolume=mean(bars.slice(-20).map(b=>b.volume)),avgTurnover=mean(bars.slice(-20).map(b=>b.volume*b.close));
 const returns=bars.slice(1).map((b,i)=>b.close/bars[i].close-1);
 return {symbol,sector,quantity,currency,source,sourceUrl,availableAt:x.availableAt,barDate:last.time,ageDays:(cut-complete)/DAY,price:last.close,value,avgVolume,avgTurnover,latestVolume:last.volume,bars,returns};
}
export function analyzeRisk(input,{now=Date.now(),limits:overrides={}}={}){
 check(input&&typeof input==='object','Invalid package');
 const cut=stamp(input.asOf);check(cut<=now,'Future risk cutoff');
 const currency=txt(input.currency,'currency');check(['PKR','USD'].includes(currency),'PKR or USD only');
 const cash=num(input.cash,0,1e12,'cash'),l=limits(overrides);
 check(Array.isArray(input.instruments)&&input.instruments.length>=1&&input.instruments.length<=20,'Require 1–20 long positions');
 const ins=input.instruments.map(x=>instrument(x,cut,currency)),seen=new Set();
 for(const x of ins){check(!seen.has(x.symbol),'Duplicate symbol');seen.add(x.symbol);}
 const dates=ins[0].bars.map(b=>b.time);
 check(ins.every(x=>x.bars.length===dates.length&&x.bars.every((b,i)=>b.time===dates[i])),'All holdings must have identical aligned daily dates; no forward fill');
 const marketValue=ins.reduce((s,x)=>s+x.value,0),nav=cash+marketValue;
 check(nav>0&&Number.isFinite(nav),'Invalid portfolio NAV');
 const holdings=ins.map(x=>{const {bars,returns,...r}=x;return {...r,weightPct:100*x.value/nav,daysToLiquidate:x.avgVolume>0?x.quantity/(x.avgVolume*l.participationPct/100):null,volatilityPct:Math.sqrt(variance(returns)*252)*100};});
 const sectors=Object.entries(holdings.reduce((o,h)=>{o[h.sector]=(o[h.sector]||0)+h.value;return o;},Object.create(null))).map(([sector,value])=>({sector,value,weightPct:100*value/nav})).sort((a,b)=>b.value-a.value||a.sector.localeCompare(b.sector));
 const stale=holdings.some(h=>h.ageDays>l.staleDays),noRecentVolume=holdings.some(h=>h.latestVolume<=0);
 const portfolioReturns=dates.slice(1).map((_,i)=>ins.reduce((s,x)=>s+x.value/nav*x.returns[i],0));
 const losses=portfolioReturns.map(r=>-r*nav);
 const risk=stale?{var95:null,es95:null,var99:null,es99:null,volatilityPct:null,tail95:null,tail99:null}:null;
 const a=tailRisk(losses,.95),b=tailRisk(losses,.99);
 const metrics=risk||{var95:a.var,es95:a.es,var99:b.var,es99:b.es,volatilityPct:Math.sqrt(variance(portfolioReturns)*252)*100,tail95:a,tail99:b};
 const matrix=ins.map(x=>ins.map(y=>stale?null:correlation(x.returns,y.returns)));
 const maxCorr=matrix.flatMap((r,i)=>r.slice(i+1)).filter(v=>v!==null);
 const largest=[...holdings].sort((a,b)=>b.value-a.value||a.symbol.localeCompare(b.symbol))[0],topSector=sectors[0];
 const scenarios=[{name:'Broad equity selloff',shock:()=>-.10},{name:'Severe equity selloff',shock:()=>-.25},{name:'Largest sector shock',shock:h=>h.sector===topSector.sector?-.25:-.05},{name:'Largest holding shock',shock:h=>h.symbol===largest.symbol?-.30:0}].map(s=>{
   const pnl=holdings.reduce((a,h)=>a+h.value*s.shock(h),0);
   return {name:s.name,pnl,lossPct:-100*pnl/nav,postStressNAV:nav+pnl};
 });
 const rows=[
  ...holdings.map(h=>breach('NAME:'+h.symbol,'Concentration',h.weightPct,l.singlePct,'% NAV','Single name '+h.symbol)),
  ...sectors.map(s=>breach('SECTOR:'+s.sector,'Concentration',s.weightPct,l.sectorPct,'% NAV','Sector '+s.sector)),
  ...holdings.map(h=>breach('LIQ:'+h.symbol,'Liquidity',h.daysToLiquidate,l.liquidationDays,'days','Average-volume participation proxy; no fill guarantee')),
  breach('VAR95','Market',metrics.var95===null?null:100*metrics.var95/nav,l.var95Pct,'% NAV','One-day historical VaR 95%'),
  breach('ES95','Market',metrics.es95===null?null:100*metrics.es95/nav,l.es95Pct,'% NAV','One-day historical ES 95%'),
  breach('VAR99-DATA','Data quality',metrics.var99===null?null:0,0,'flag','99% tail sample availability; not a VaR limit'),
  breach('VOL','Market',metrics.volatilityPct,l.volatilityPct,'% annualized','Daily return sample volatility, sqrt(252)'),
  breach('CORR','Diversification',maxCorr.length?Math.max(...maxCorr):null,l.correlation,'Pearson r','Maximum pairwise positive correlation'),
  ...scenarios.map((s,i)=>breach('STRESS:'+i,'Stress',s.lossPct,l.stressPct,'% NAV',s.name)),
  breach('DATA-AGE','Operational',Math.max(...holdings.map(h=>h.ageDays)),l.staleDays,'calendar days','At historical cutoff, not current time'),
  breach('ZERO-VOLUME','Operational',noRecentVolume?1:0,0,'flag','Latest bar has zero trading volume')
 ];
 const synthetic=input.dataType==='synthetic'||ins.some(x=>x.source==='Generated synthetic data'||x.symbol.startsWith('DEMO-'));
 const operational={sourceVerification:'UNVERIFIED',mode:synthetic?'SYNTHETIC DEMONSTRATION':'USER-IMPORTED / UNVERIFIED',currentAgeDays:(now-(ins[0].bars.at(-1).ts+DAY))/DAY,staleAtCutoff:stale,realExecution:'DISABLED',liveConnectivity:'NOT CHECKED',dataAlignment:'PASS',latestVolume:noRecentVolume?'ZERO VOLUME FLAG':'NONZERO'};
 return {version:'6.0.0',asOf:input.asOf,currency,nav,cash,marketValue,cashPct:100*cash/nav,holdings,sectors,metrics,matrix,portfolioReturns:stale?[]:portfolioReturns,dates:dates.slice(1),scenarios,limits:l,breaches:rows,operational,status:rows.some(r=>r.status==='BREACH')?'BREACH':rows.some(r=>r.status==='UNAVAILABLE')?'INCOMPLETE':'WITHIN ILLUSTRATIVE LIMITS',notes:['Current holdings and cash applied to aligned historical returns, static weights, one-day horizon.','Signed loss quantiles; negative loss is gain, not a guaranteed outcome.','No FX, options, margin, transaction costs, corporate-action validation, or regulatory capital calculation.','Diagnostic only; not wired to execution or live risk limits.']};
}
export function analyzeModel(record,overrides={}){
 const l=limits(overrides);
 check(record&&record.input&&record.options&&record.state,'Replay audit record required');
 const p=prepare(record.input,record.options),audit=reconcile(p,record.state);
 check(audit.ok,'Replay reconciliation failed: '+audit.reason);
 const s=record.state,r=s.reports,returns=r.map((x,i)=>{const prev=r[i-1]?.equity??s.initialCash;return prev>0?x.equity/prev-1:null;});
 const valid=returns.every(x=>x!==null&&Number.isFinite(x));
 const window=30;
 const early=valid&&returns.length>=60?returns.slice(0,window).reduce((a,b)=>a*(1+b),1)-1:null;
 const recent=valid&&returns.length>=60?returns.slice(-window).reduce((a,b)=>a*(1+b),1)-1:null;
 const rejected=s.orders.filter(o=>o.status==='REJECTED').length;
 const maxDrawdown=r.length?Math.max(...r.map(x=>x.drawdownPct)):null;
 const rejectPct=s.orders.length?100*rejected/s.orders.length:null;
 const degradation=early===null?null:100*(early-recent);
 const rows=[breach('MODEL-DD','Model',maxDrawdown,l.modelDrawdownPct,'%','Maximum historical replay drawdown'),breach('MODEL-REJECT','Operational',rejectPct,l.modelRejectPct,'%','Simulated order rejection rate'),breach('MODEL-DRIFT','Model',degradation,l.modelDegradationPct,'percentage points','First vs latest nonoverlapping 30-session compounded return difference'),breach('MODEL-HALT','Operational',s.halt||s.stopped?1:0,0,'flag',s.halt||'Manual stop or no halt')];
 return {mode:p.mode,reconciled:true,observations:r.length,firstDate:r[0]?.date??null,lastDate:r.at(-1)?.date??null,maxDrawdown,rejectPct,earlyReturnPct:early===null?null:100*early,recentReturnPct:recent===null?null:100*recent,degradation,halt:s.halt,stopped:s.stopped,breaches:rows,notes:['Reconciled local replay, not independent validation.','Return deterioration is a descriptive alert, not statistical drift or proof of predictive performance.','No model observation if no replay supplied.']};
}
export function demoRisk(){
 const base=syntheticBars(530),asOf=new Date(Date.parse(base.at(-1).time+'T00:00:00Z')+DAY+HOUR()).toISOString();
 function HOUR(){return 3600000;}
 return {dataType:'synthetic',currency:'PKR',cash:10000,asOf,instruments:[{symbol:'DEMO-BANK-A',sector:'BANKS',quantity:1000},{symbol:'DEMO-BANK-B',sector:'BANKS',quantity:600},{symbol:'DEMO-POWER',sector:'POWER',quantity:400}].map((x,k)=>({...x,currency:'PKR',source:'Generated synthetic data',sourceUrl:'https://example.invalid/risk',availableAt:asOf,bars:base.map((b,i)=>{const f=1+k*.13+.035*Math.sin(i/(7+k*5)+k);return {...b,open:b.open*f,high:b.high*f,low:b.low*f,close:b.close*f,volume:k===2?Math.round(b.volume/1000):b.volume};})}))};
}
