// Phase 5: point-in-time, deterministic historical simulation. No network/order APIs.
import {validateBars,indicators,config,syntheticBars} from './quant-engine.js';
import {analyze} from './intelligence-engine.js';
export const VERSION='5.0.0';
const DAY=86400000,HOUR=3600000;
const ok=(v,m)=>{if(!v)throw Error(m);};
const number=(v,min,max,k)=>{ok(typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max,'Invalid '+k);return v;};
const stamp=v=>{ok(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(v),'Timestamp with timezone required');const n=Date.parse(v);ok(Number.isFinite(n),'Invalid timestamp');return n;};
const dayCut=d=>Date.parse(d+'T00:00:00Z')+20*HOUR;
const cents=n=>Math.round(n*100);
const copy=x=>structuredClone(x);
export function prepare(input,options={},now=Date.now()){
  ok(input&&Array.isArray(input.instruments)&&input.instruments.length>=3&&input.instruments.length<=10,'Require 3–10 comparable instruments');
  ok(Array.isArray(input.evidence)&&input.evidence.length<=1000,'Evidence limit 1000');
  const synthetic=input.dataType==='synthetic'||input.instruments.some(x=>x.source==='Generated synthetic data');
  const c=config({...options,timeframe:'daily',currency:'PKR',useVWAP:false});
  ok(c.capital<=1e7&&c.riskPct<=5&&c.allocationPct<=100&&c.volumeCapPct<=10,'Replay capital/risk/liquidity limit exceeded');
  const settings={...c,symbol:String(options.symbol||input.instruments[0].symbol).trim().toUpperCase(),minScore:number(options.minScore??55,0,100,'minimum score'),minCoverage:number(options.minCoverage??65,65,100,'coverage'),dailyLossPct:number(options.dailyLossPct??3,.1,20,'daily loss'),maxDrawdownPct:number(options.maxDrawdownPct??10,.1,50,'drawdown')};
  const instruments=input.instruments.map(x=>{
    ok(Array.isArray(x.bars)&&x.bars.length>=40&&x.bars.length<=500,'Require 40–500 daily bars per instrument');
    ok(x.bars.every(b=>/^\d{4}-\d{2}-\d{2}$/.test(b.time??b.date)),'Daily dates only');
    const bars=validateBars(x.bars,'daily').map((b,i)=>{
      const known=stamp(x.bars[i].availableAt),cut=dayCut(b.time);
      ok(known>=cut-HOUR&&known<=cut&&cut<=now,'Each daily bar must be available between 19:00–20:00 UTC on its date, and not future');
      ok(b.high<=1e6&&b.low>=.01&&b.volume<=1e12,'Bar outside replay numeric limits');
      return {...b,availableAt:new Date(known).toISOString()};
    });
    return {symbol:String(x.symbol).trim().toUpperCase(),sector:x.sector,source:x.source,sourceUrl:x.sourceUrl,bars};
  });
  const dates=instruments[0].bars.map(b=>b.time);
  ok(instruments.every(x=>x.bars.length===dates.length&&x.bars.every((b,i)=>b.time===dates[i])),'All instruments must share identical chronological dates');
  const target=instruments.find(x=>x.symbol===settings.symbol);ok(target,'Target symbol absent');
  const warmup=Math.max(35,c.slow+1);ok(dates.length>warmup,'Insufficient bars after warmup');
  const evidence=copy(input.evidence);
  // Validate all provenance once, including records outside the final cutoff.
  function packageAt(i){return {dataType:synthetic?'synthetic':'user-imported',asOf:new Date(dayCut(dates[i])).toISOString(),instruments:instruments.map(x=>({...x,availableAt:x.bars[i].availableAt,bars:x.bars.slice(0,i+1)})),evidence};}
  analyze(packageAt(dates.length-1),{synthetic,now});
  return {version:VERSION,mode:synthetic?'SYNTHETIC REPLAY':'USER-IMPORTED / UNVERIFIED HISTORICAL REPLAY',synthetic,settings,dates,warmup,instruments,evidence,target,packageAt,ind:indicators(target.bars,c)};
}
export function initial(p){
  return {version:VERSION,cursor:p.warmup,cash:cents(p.settings.capital),initialCash:cents(p.settings.capital),position:null,pending:null,halt:null,stopped:false,peak:cents(p.settings.capital),orders:[],decisions:[],reports:[],actions:[]};
}
function equity(s,close,c){
  if(!s.position)return s.cash;
  const fill=Math.floor(close*100*(1-c.slipBps/10000)),value=fill*s.position.qty,fee=Math.ceil(value*c.feeBps/10000);
  return s.cash+value-fee;
}
export function transition(p,previous,action){
  ok(previous.version===VERSION,'State version mismatch');
  const s=copy(previous),c=p.settings;
  ok(['step','stop','resume'].includes(action),'Invalid action');
  if(action==='stop'){if(s.stopped||s.halt||s.cursor>=p.dates.length)return previous;s.stopped=true;if(s.pending?.side==='BUY')s.pending=null;s.actions.push(action);return s;}
  if(action==='resume'){ok(!s.halt,'Risk halt cannot resume; create a new replay');if(!s.stopped||s.cursor>=p.dates.length)return previous;s.stopped=false;s.actions.push(action);return s;}
  if(s.stopped||s.halt||s.cursor>=p.dates.length)return previous;
  const i=s.cursor,b=p.target.bars[i],prior=p.target.bars[i-1],priorEquity=s.reports.at(-1)?.equity??s.initialCash;
  const feeRate=c.feeBps/10000,slip=c.slipBps/10000;
  const add=(side,qty,fill,fee,status,reason,signalDate,net=0)=>s.orders.push({id:p.target.symbol+'-'+b.time+'-'+side+'-'+s.orders.length,date:b.time,side,qty,fill,fee,status,reason,signalDate,net});
  const sell=(raw,reason,signalDate)=>{
    const pos=s.position,fill=Math.floor(raw*100*(1-slip)),gross=pos.qty*fill,fee=Math.ceil(gross*feeRate);
    s.cash+=gross-fee;add('SELL',pos.qty,fill,fee,'FILLED',reason,signalDate,gross-fee-pos.cost);s.position=null;s.pending=null;
  };
  if(s.pending?.side==='SELL'&&s.position&&b.volume>0)sell(b.open,'EMA reversal',s.pending.signalDate);
  else if(s.pending?.side==='BUY'&&!s.position){
    const pending=s.pending;s.pending=null;
    const fill=Math.ceil(b.open*100*(1+slip)),stop=fill*(1-c.stopPct/100),stopFill=Math.floor(stop*(1-slip));
    const riskPer=fill*(1+feeRate)-stopFill*(1-feeRate);
    const qty=Math.floor(Math.min(s.cash*c.riskPct/100/riskPer,s.cash*c.allocationPct/100/(fill*(1+feeRate)),s.cash/(fill*(1+feeRate)),prior.volume*c.volumeCapPct/100));
    const amount=fill*qty,fee=Math.ceil(amount*feeRate);
    if(b.volume<=0||qty<=0||amount+fee>s.cash||fill<1||(c.maxPrice>0&&fill/100>c.maxPrice))add('BUY',Math.max(0,qty),null,0,'REJECTED','Liquidity, price cap or cash constraint',pending.signalDate);
    else{s.cash-=amount+fee;s.position={qty,fill,cost:amount+fee,stop:stop/100,target:fill*(1+c.targetPct/100)/100,entryDate:b.time};add('BUY',qty,fill,fee,'FILLED','Prior close signal + intelligence gate',pending.signalDate);}
  }
  if(s.position&&b.volume>0){
    const pos=s.position;
    if(b.open<=pos.stop)sell(b.open,'Gap through stop',pos.entryDate);
    else if(b.open>=pos.target)sell(b.open,'Gap above target',pos.entryDate);
    else if(b.low<=pos.stop)sell(pos.stop,'Stop loss',pos.entryDate);
    else if(b.high>=pos.target)sell(pos.target,'Take profit',pos.entryDate);
  }
  const mark=equity(s,b.close,c);s.peak=Math.max(s.peak,mark);
  const daily=priorEquity>0?100*(mark/priorEquity-1):0,drawdown=100*(1-mark/s.peak);
  if(daily<=-c.dailyLossPct||drawdown>=c.maxDrawdownPct){s.halt=daily<=-c.dailyLossPct?'Daily loss limit':'Maximum drawdown limit';s.pending=null;}
  const intel=analyze(p.packageAt(i),{synthetic:p.synthetic}).rows.find(r=>r.symbol===c.symbol);
  const ind=p.ind[i],gate=intel.score!==null&&intel.score>=c.minScore&&intel.coverage>=c.minCoverage&&intel.news.conflicts===0&&intel.news.rumors===0;
  let decision='NO SIGNAL';
  if(s.halt)decision='RISK HALT';
  else if(s.position&&ind.down){s.pending={side:'SELL',signalDate:b.time};decision='EXIT QUEUED';}
  else if(!s.position&&ind.entry){
    if(gate&&i<p.dates.length-1){s.pending={side:'BUY',signalDate:b.time};decision='ENTRY QUEUED';}
    else decision='ENTRY BLOCKED';
  }
  // No liquidation at a fictitious future price; end-of-data positions stay marked.
  if(i===p.dates.length-1)s.pending=null;
  s.decisions.push({date:b.time,cutoff:p.packageAt(i).asOf,decision,emaEntry:ind.entry,emaDown:ind.down,score:intel.score,coverage:intel.coverage,gate,flags:intel.flags,contributions:intel.contributions,evidence:intel.news.evidence.map(e=>({storyId:e.storyId,url:e.url,source:e.source,publishedAt:e.publishedAt,availableAt:e.availableAt,conflict:e.conflict,category:e.category})),source:intel.source,sourceUrl:intel.sourceUrl});
  s.reports.push({date:b.time,equity:mark,cash:s.cash,dailyPnL:mark-priorEquity,totalPnL:mark-s.initialCash,drawdownPct:drawdown,positionQty:s.position?.qty??0,filled:s.orders.filter(o=>o.date===b.time&&o.status==='FILLED').length,rejected:s.orders.filter(o=>o.date===b.time&&o.status==='REJECTED').length,halt:s.halt});
  s.cursor++;s.actions.push(action);
  return s;
}
export function reconcile(p,state){
  try{
    ok(Array.isArray(state.actions)&&state.actions.length<=3000,'Action journal limit');
    let replay=initial(p);for(const a of state.actions)replay=transition(p,replay,a);
    const same=JSON.stringify(replay)===JSON.stringify(state);
    return {ok:same,reason:same?'Deterministic replay matches journal, cash, position and reports':'Replay mismatch'};
  }catch(e){return {ok:false,reason:e.message};}
}
export function demoReplay(){
  const base=syntheticBars(160);
  return {dataType:'synthetic',instruments:['DEMO-A','DEMO-B','DEMO-C'].map((symbol,k)=>({symbol,sector:'DEMO SECTOR',source:'Generated synthetic data',sourceUrl:'https://example.invalid/replay',bars:base.map((b,i)=>{const f=1+k*.06;return {...b,open:b.open*f,high:b.high*f,low:b.low*f,close:b.close*f,availableAt:new Date(dayCut(b.time)-HOUR/2).toISOString()};})})),evidence:base.filter((_,i)=>i%5===0).map((b,i)=>({symbol:'DEMO-A',storyId:'fiction-'+i,source:'Synthetic bulletin',url:'https://example.invalid/fiction/'+i,title:'Fictional positive update',publishedAt:new Date(dayCut(b.time)-HOUR).toISOString(),availableAt:new Date(dayCut(b.time)-HOUR/2).toISOString(),category:'official',method:'human',tone:.8,rationale:'Generated solely for software replay'}))};
}
