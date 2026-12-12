// Phase 1: distinguish recent data from a successful HTTP reload.
// Conservative configurable age policy; not an exchange trading-calendar service.
export function stamp(value) {
  if (typeof value !== 'string' || !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const n=Date.parse(value);return Number.isFinite(n)?n:null;
}
export function freshness(value,now=Date.now()) {
  const time=stamp(value);
  const local=new Date(now+5*3600000);
  const weekday=local.getUTCDay(),hour=local.getUTCHours();
  const session=weekday>=1&&weekday<=5&&hour>=9&&hour<16;
  const limit=(session?45/60:96)*3600000;
  return time!==null&&time<=now+300000&&now-time<=limit;
}
export function dedupe(rows=[]) {
  const map=new Map();
  for(const row of rows){
    if(!row||typeof row!=='object')continue;
    const symbol=String(row.symbol??'').trim().toUpperCase();
    if(!symbol)continue;
    const prior=map.get(symbol);
    if(!prior || (stamp(row.quoteAsOf||row.verifiedAt)??-Infinity)>(stamp(prior.quoteAsOf||prior.verifiedAt)??-Infinity))map.set(symbol,{...row,symbol});
  }
  return [...map.values()];
}
export const quoteFields=['price','change','open','high','low','dayHigh','dayLow','previousClose','ldcp','volume','pointChange','tactical','entryQuality','medium','long','conviction','confidence'];
export function blankQuote(row){
  const out={...row,state:'STALE / NO QUOTE',risk:'DO NOT USE',paperSignal:false,liveEligible:false};
  for(const k of quoteFields)out[k]=null;
  return out;
}
export function numberOrNull(value){
  if(value==null||typeof value==='boolean'||String(value).trim()==='')return null;
  const n=Number(value);return Number.isFinite(n)?n:null;
}
export function cleanQuote(row,asOf,now=Date.now()){
  const quoteAsOf=row.quoteAsOf||row.verifiedAt||asOf;
  const out={...row,quoteAsOf};
  for(const k of quoteFields)out[k]=numberOrNull(row[k]);
  out.dayHigh=out.dayHigh??out.high;out.dayLow=out.dayLow??out.low;
  out.previousClose=out.previousClose??out.ldcp;
  for(const k of ['open','high','low','dayHigh','dayLow','previousClose','ldcp'])if(out[k]!=null&&out[k]<=0)out[k]=null;
  if(out.volume!=null&&out.volume<0)out.volume=null;
  if(out.dayHigh!=null&&out.dayLow!=null&&out.dayHigh<out.dayLow){out.dayHigh=null;out.dayLow=null;out.high=null;out.low=null;}
  if(!out.historicalSource){out.lowestValue=null;out.highestValue=null;}
  if(!freshness(quoteAsOf,now)||out.price==null||out.price<=0)return blankQuote(out);
  // Phase 1 is data-only. Existing model scores are not validated.
  for(const k of ['tactical','entryQuality','medium','long','conviction','confidence'])out[k]=null;
  return {...out,state:'UNSCORED',risk:'DATA ONLY',paperSignal:false,liveEligible:false};
}
