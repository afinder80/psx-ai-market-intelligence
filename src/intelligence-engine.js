// Phase 3: deterministic research ranking, never an order or probability model.
import {validateBars,indicators,config,syntheticBars} from './quant-engine.js';
export const weights=Object.freeze({trend:30,momentum:15,volume:15,sector:20,sentiment:20});
const DAY=86400000, HOUR=3600000, MAX_AGE=7*DAY, NEWS_AGE=7*DAY;
const clamp=(n,a=-1,b=1)=>Math.max(a,Math.min(b,n));
function assert(ok,msg){if(!ok)throw Error(msg);}
function text(v,max=300){assert(typeof v==='string'&&v.trim()&&v.length<=max,'Missing/invalid text');return v.trim();}
function timestamp(v){
  assert(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(v),'Timestamp must include timezone');
  const n=Date.parse(v);assert(Number.isFinite(n),'Invalid timestamp');return n;
}
function url(v){
  const u=new URL(text(v,2000));assert(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password,'Invalid source URL');
  u.hash='';for(const k of [...u.searchParams.keys()])if(k.startsWith('utm_')||['fbclid','gclid'].includes(k))u.searchParams.delete(k);u.searchParams.sort();return u.href;
}
function symbol(v){const s=text(v,40).toUpperCase();assert(/^[A-Z0-9][A-Z0-9._-]*$/.test(s),'Invalid symbol');return s;}
function num(v,lo,hi,name){assert(typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi,'Invalid '+name);return v;}
function item(v,kind){
  assert(v&&typeof v==='object', 'Invalid evidence');
  const published=timestamp(v.publishedAt),available=timestamp(v.availableAt);
  assert(available>=published,'Evidence availability precedes publication');
  const category=text(v.category,30);assert(['official','reported','rumor'].includes(category),'Invalid evidence category');
  const method=text(v.method,30);assert(['human','external-ai'].includes(method),'Invalid sentiment method');
  const score=num(v.tone,-1,1,'tone');
  return {symbol:symbol(v.symbol),storyId:text(v.storyId,100).toLowerCase(),source:text(v.source,200),url:url(v.url),title:text(v.title,500),publishedAt:v.publishedAt,availableAt:v.availableAt,published,available,category,method,tone:score,rationale:text(v.rationale,1000),assessmentModel:method==='external-ai'?text(v.assessmentModel,100):null,kind};
}
function market(raw,cutoff){
  const s=symbol(raw.symbol),sector=text(raw.sector,150).toUpperCase(),source=text(raw.source,200),sourceUrl=url(raw.sourceUrl),known=timestamp(raw.availableAt);
  assert(Array.isArray(raw.bars)&&raw.bars.length>=35&&raw.bars.length<=5000,s+': require 35–5000 daily bars');
  assert(raw.bars.every(b=>typeof (b.time??b.date)==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(b.time??b.date)),s+': use daily YYYY-MM-DD dates');
  const all=validateBars(raw.bars,'daily');
  // The package certifies a single availability time for this history. Date-only bars
  // become eligible after the end of their Pakistan calendar day (conservative).
  const lastKnown=all.at(-1).ts+19*HOUR;
  assert(known>=lastKnown,s+': dataset availability precedes last completed day');
  assert(known<=cutoff,s+': dataset not yet available at cutoff');
  const b=all.at(-1), age=cutoff-lastKnown;
  const base={symbol:s,sector,source,sourceUrl,availableAt:raw.availableAt,barDate:b.time,barCount:all.length,price:b.close,volume:b.volume,stale:age>MAX_AGE};
  const ind=indicators(all,config({maxPrice:0})).at(-1);
  const prev=all.at(-2),start=all.at(-6);
  const ret5=(b.close/start.close-1)*100,change=(b.close/prev.close-1)*100;
  const ratio=ind.avgVolume>0?b.volume/ind.avgVolume:null;
  const trend=ind.fast!==null&&ind.slow!==null?clamp((ind.fast/ind.slow-1)/0.04):null;
  const rsi=ind.rsi,macd=ind.macd,macdSignal=ind.macdSignal;
  const momentum=rsi!==null&&macd!==null&&macdSignal!==null?clamp((clamp((rsi-50)/25)+clamp((macd-macdSignal)/b.close/0.02))/2):null;
  const volume=ratio===null?null:Math.sign(change)*clamp((ratio-1)/2,0,1);
  return {...base,ret5,returnStart:start.time,change,ratio,trend,momentum,volumeFactor:volume,emaFast:ind.fast,emaSlow:ind.slow,rsi,macd,macdSignal,observedLow:ind.observedLow,observedHigh:ind.observedHigh};
}
function sentimentFor(rows,cutoff){
  const eligible=rows.filter(e=>e.available<=cutoff&&e.published<=cutoff&&cutoff-e.published<=NEWS_AGE);
  // Keep one assessment per story or URL (earliest observable version). A syndicated
  // story must share storyId; independence is not inferred from differing domains.
  eligible.sort((a,b)=>a.available-b.available||a.url.localeCompare(b.url)||a.storyId.localeCompare(b.storyId));
  // Connected components across both identifiers avoid double-counting chained copies.
  const ids=new Map(),urls=new Map(),parent=eligible.map((_,i)=>i);
  const root=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
  const join=(a,b)=>{parent[root(b)]=root(a);};
  eligible.forEach((e,i)=>{if(ids.has(e.storyId))join(i,ids.get(e.storyId));if(urls.has(e.url))join(i,urls.get(e.url));ids.set(e.storyId,i);urls.set(e.url,i);});
  const groups=new Map();
  eligible.forEach((e,i)=>{const k=root(i);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(e);});
  const unique=[...groups.values()].map(group=>{
    const first=group[0],ties=group.filter(e=>e.available===first.available);
    const conflict=ties.some(e=>e.tone!==first.tone||e.category!==first.category);
    return {...first,conflict,copyCount:group.length,rumorMention:group.some(e=>e.category==='rumor'),alternatives:group.slice(1)};
  });
  let sum=0,total=0;
  for(const e of unique){if(e.category==='rumor'||e.conflict)continue;
    const w=(e.category==='official'?1:0.5)*Math.pow(0.5,(cutoff-e.published)/(3*DAY));
    total+=w;sum+=w*e.tone;
  }
  return {value:total?sum/total:null,evidence:unique,duplicates:eligible.length-unique.length,excluded:rows.length-eligible.length,rumors:unique.filter(e=>e.rumorMention).length,conflicts:unique.filter(e=>e.conflict).length,scored:unique.filter(e=>e.category!=='rumor'&&!e.conflict).length};
}
export function analyze(input,{synthetic=false,now=Date.now()}={}){
  assert(input&&typeof input==='object','Invalid package');
  synthetic=synthetic||input.dataType==='synthetic'||(Array.isArray(input.instruments)&&input.instruments.some(x=>x?.source==='Generated synthetic data'));
  const cutoff=timestamp(input.asOf);assert(cutoff<=now+300000,'Future analysis cutoff');
  assert(Array.isArray(input.instruments)&&input.instruments.length>0&&input.instruments.length<=100,'Use 1–100 instruments');
  assert(Array.isArray(input.evidence)&&input.evidence.length<=2000,'Use 0–2000 evidence items');
  const instruments=input.instruments.map(x=>market(x,cutoff)),seen=new Set();
  for(const m of instruments){assert(!seen.has(m.symbol),'Duplicate instrument '+m.symbol);seen.add(m.symbol);}
  const evidence=input.evidence.map(x=>item(x,synthetic?'synthetic':'user-imported'));
  for(const e of evidence)assert(seen.has(e.symbol),'Evidence symbol absent from instrument list: '+e.symbol);
  const rows=instruments.map(m=>{
    const peers=instruments.filter(p=>p.symbol!==m.symbol&&p.sector===m.sector&&!p.stale&&p.barDate===m.barDate&&p.returnStart===m.returnStart&&p.volume>0);
    const peerReturn=peers.length>=2?peers.reduce((a,p)=>a+p.ret5,0)/peers.length:null;
    const sector=peerReturn===null?null:clamp(peerReturn/8);
    const news=sentimentFor(evidence.filter(e=>e.symbol===m.symbol),cutoff);
    const factors={trend:m.trend,momentum:m.momentum,volume:m.volumeFactor,sector,sentiment:news.value};
    const contributions=Object.entries(weights).map(([name,weight])=>({name,weight,value:factors[name],points:factors[name]===null?null:weight*factors[name]/2}));
    const coverage=contributions.reduce((a,f)=>a+(f.value===null?0:f.weight),0);
    const volumeSpike=m.ratio!==null&&m.ratio>=2;
    const priceSpike=Math.abs(m.change)>=3;
    const flags=[];
    if(m.stale)flags.push('Stale daily history at cutoff');
    if(m.volume<=0)flags.push('No volume in last bar');
    if(volumeSpike)flags.push('Unusual volume >= 2x prior 20-day average');
    if(news.rumors)flags.push('Unverified rumor evidence; rumor records excluded from sentiment score');
    if(news.conflicts)flags.push('Conflicting simultaneous duplicate assessments; withheld from sentiment score');
    if(volumeSpike&&priceSpike&&news.scored===0)flags.push('Unexplained price/volume anomaly; cause unknown, not proof of speculation');
    if(peers.length<2)flags.push('Insufficient comparable sector peers');
    if(!news.scored)flags.push('No eligible non-rumor sentiment evidence');
    const eligible=!m.stale&&m.volume>0&&coverage>=65;
    // Missing factors are neutral, not reweighted; coverage is not confidence.
    const score=eligible?clamp(50+contributions.reduce((a,f)=>a+(f.points??0),0),0,100):null;
    return {...m,peerReturn,peers:peers.map(p=>p.symbol),news,contributions,coverage,score,flags,eligible,smallTicket:m.price<=50};
  }).sort((a,b)=>(b.score??-1)-(a.score??-1)||a.symbol.localeCompare(b.symbol));
  return {version:'3.0.0',mode:synthetic?'SYNTHETIC DEMONSTRATION':'USER-IMPORTED / UNVERIFIED',asOf:input.asOf,weights,rows,notes:['Heuristic research score, not calibrated probability or buy/sell advice.','All user-supplied source claims and AI annotations are unverified.','Sector is equal-weight mean of at least two comparable peers, not exchange sector index.','Historical cutoff is based on asserted data availability; no verified point-in-time feed.']};
}
export function demoPackage(){
  const base=syntheticBars(120);
  const instruments=['DEMO-A','DEMO-B','DEMO-C','DEMO-D'].map((s,k)=>({
    symbol:s,sector:k===3?'DEMO POWER':'DEMO BANKS',source:'Generated synthetic data',sourceUrl:'https://example.invalid/synthetic',
    availableAt:new Date(Date.parse(base.at(-1).time+'T00:00:00Z')+20*HOUR).toISOString(),
    bars:base.map((b,i)=>{const f=1+k*.08+(k===1?-1:1)*i*.0005;return {...b,open:b.open*f,high:b.high*f,low:b.low*f,close:b.close*f,volume:b.volume*(i===base.length-1&&k===0?3:1)};})
  }));
  const asOf=instruments[0].availableAt;
  const evidence=[{symbol:'DEMO-A',storyId:'demo-1',source:'Synthetic bulletin',url:'https://example.invalid/story1',title:'Fictional positive business update',publishedAt:asOf,availableAt:asOf,category:'official',method:'human',tone:0.7,rationale:'Synthetic positive annotation, not actual news'},{symbol:'DEMO-A',storyId:'demo-2',source:'Synthetic rumor',url:'https://example.invalid/story2',title:'Fictional unconfirmed market rumor',publishedAt:asOf,availableAt:asOf,category:'rumor',method:'human',tone:1,rationale:'Excluded from directional score'}];
  return {dataType:'synthetic',asOf,instruments,evidence};
}
