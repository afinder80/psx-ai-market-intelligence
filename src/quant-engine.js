// Research-only deterministic long-only backtester. No network or order APIs.
export const defaults=Object.freeze({fast:9,slow:21,mode:'ema',capital:50000,riskPct:1,stopPct:2,targetPct:4,feeBps:15,slipBps:10,allocationPct:25,volumeCapPct:1,splitPct:70,maxPrice:50,rsiMin:45,rsiMax:70,volumeMultiple:1.2,useVWAP:false,timeframe:'daily',currency:'PKR'});
function assert(ok,msg){if(!ok)throw Error(msg);}
function numeric(v,name){assert(v!==null&&v!==undefined&&String(v).trim()!==''&&typeof v!=='boolean',name+' missing');const n=Number(v);assert(Number.isFinite(n),name+' invalid');return n;}
function parseTime(t,timeframe){
  const s=String(t||'').trim();
  if(timeframe==='daily'&&/^\d{4}-\d{2}-\d{2}$/.test(s)){
    const n=Date.parse(s+'T00:00:00Z');assert(Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===s,'Invalid date '+s);return n;
  }
  assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(s),'Intraday timestamps need timezone; use ISO 8601');
  const n=Date.parse(s);assert(Number.isFinite(n),'Invalid time '+s);return n;
}
export function validateBars(raw,timeframe='daily'){
  assert(Array.isArray(raw)&&raw.length>=2,'At least two bars required');
  assert(raw.length<=50000,'Maximum 50,000 bars per run');
  const rows=raw.map((r,i)=>{
    const time=String(r.time??r.date??'').trim(),ts=parseTime(time,timeframe);
    const b={time,ts};for(const k of ['open','high','low','close','volume'])b[k]=numeric(r[k],'Row '+(i+1)+' '+k);
    assert(b.open>0&&b.high>0&&b.low>0&&b.close>0&&b.volume>=0&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&b.high>=b.low,'Invalid OHLCV row '+(i+1));
    if(i)assert(ts>parseTime(raw[i-1].time??raw[i-1].date,timeframe),'Bars must be strictly chronological with no duplicates');
    return b;
  });return rows;
}
export function parseCSV(text,timeframe='daily'){
  // Strict comma-delimited OHLCV; no embedded commas/quotes except quoted fields.
  const lines=String(text).replace(/^\uFEFF/,'').trim().split(/\r?\n/).filter(x=>x.trim());
  const split=s=>s.split(',').map(x=>x.trim().replace(/^"|"$/g,''));
  const head=split(lines.shift()||'').map(x=>x.toLowerCase());
  assert(new Set(head).size===head.length,'Duplicate CSV headers');
  const required=['open','high','low','close','volume'];
  const timeKey=head.includes('time')?'time':head.includes('date')?'date':head.includes('timestamp')?'timestamp':null;
  assert(timeKey&&required.every(k=>head.includes(k)),'CSV columns: time,date or timestamp plus open,high,low,close,volume');
  const rows=lines.map((line,i)=>{const cols=split(line);assert(cols.length===head.length,'Malformed CSV row '+(i+2));const r={time:cols[head.indexOf(timeKey)]};for(const k of required)r[k]=cols[head.indexOf(k)];return r;});
  return validateBars(rows,timeframe);
}
export function config(input={}){
  const c={...defaults,...input};
  for(const k of ['fast','slow','capital','riskPct','stopPct','targetPct','feeBps','slipBps','allocationPct','volumeCapPct','splitPct','maxPrice','rsiMin','rsiMax','volumeMultiple'])c[k]=numeric(c[k],k);
  assert(Number.isInteger(c.fast)&&Number.isInteger(c.slow)&&c.fast>=2&&c.slow>c.fast&&c.slow<=200,'EMA periods: 2 <= fast < slow <= 200');
  assert(c.capital>0&&c.capital<=1e12,'Capital must be positive');
  assert(c.riskPct>0&&c.riskPct<=100&&c.stopPct>0&&c.stopPct<100&&c.targetPct>0&&c.targetPct<=100,'Invalid risk/stop/target percentages');
  assert(c.feeBps>=0&&c.feeBps<=500&&c.slipBps>=0&&c.slipBps<=500,'Costs must be 0–500 basis points');
  assert(c.allocationPct>0&&c.allocationPct<=100&&c.volumeCapPct>0&&c.volumeCapPct<=100&&c.splitPct>=50&&c.splitPct<=90&&c.maxPrice>=0,'Invalid limits or split');
  assert(c.rsiMin>=0&&c.rsiMax<=100&&c.rsiMin<c.rsiMax&&c.volumeMultiple>=0,'Invalid filter thresholds');
  assert(['ema','filtered'].includes(c.mode)&&['daily','intraday'].includes(c.timeframe)&&['PKR','USD'].includes(c.currency),'Invalid mode/timeframe/currency');
  assert(!(c.useVWAP&&(c.timeframe!=='intraday'||c.mode!=='filtered')),'VWAP filter requires intraday filtered strategy');
  return c;
}
export function ema(values,p){
  const out=Array(values.length).fill(null);let sum=0,count=0,prev=null;
  for(let i=0;i<values.length;i++){const v=values[i];if(v===null){sum=0;count=0;prev=null;continue;}
    if(prev===null){sum+=v;count++;if(count===p)prev=sum/p;}else prev+=(v-prev)*2/(p+1);out[i]=prev;}return out;
}
export function rsi(values,p=14){
  const out=Array(values.length).fill(null);let g=0,l=0;
  for(let i=1;i<values.length;i++){const d=values[i]-values[i-1],up=Math.max(d,0),down=Math.max(-d,0);
    if(i<=p){g+=up/p;l+=down/p;}else{g=(g*(p-1)+up)/p;l=(l*(p-1)+down)/p;}
    if(i>=p)out[i]=l===0?(g===0?50:100):100-100/(1+g/l);
  }return out;
}
const pktDate=ts=>new Date(ts+5*3600000).toISOString().slice(0,10);
export function indicators(bars,c){
  const closes=bars.map(b=>b.close),fast=ema(closes,c.fast),slow=ema(closes,c.slow),rs=rsi(closes);
  const e12=ema(closes,12),e26=ema(closes,26),macd=e12.map((v,i)=>v===null||e26[i]===null?null:v-e26[i]),sig=ema(macd,9);
  let cumPV=0,cumVol=0,day='',volumeSum=0,runningLow=Infinity,runningHigh=-Infinity;
  return bars.map((b,i)=>{
    const d=pktDate(b.ts);if(d!==day){day=d;cumPV=0;cumVol=0;}
    cumPV+=(b.high+b.low+b.close)/3*b.volume;cumVol+=b.volume;
    const avgVolume=i>=20?volumeSum/20:null;
    volumeSum+=b.volume;if(i>=20)volumeSum-=bars[i-20].volume;
    runningLow=Math.min(runningLow,b.low);runningHigh=Math.max(runningHigh,b.high);
    const ready=i>0&&fast[i]!==null&&slow[i]!==null&&fast[i-1]!==null&&slow[i-1]!==null;
    const up=ready&&fast[i]>slow[i]&&fast[i-1]<=slow[i-1],down=ready&&fast[i]<slow[i]&&fast[i-1]>=slow[i-1];
    const vwap=c.timeframe==='intraday'&&cumVol>0?cumPV/cumVol:null;
    const filters=rs[i]!==null&&rs[i]>=c.rsiMin&&rs[i]<=c.rsiMax&&macd[i]!==null&&sig[i]!==null&&macd[i]>sig[i]&&avgVolume!==null&&avgVolume>0&&b.volume>=avgVolume*c.volumeMultiple&&(!c.useVWAP||(vwap!==null&&b.close>vwap));
    return {fast:fast[i],slow:slow[i],rsi:rs[i],macd:macd[i],macdSignal:sig[i],avgVolume,vwap,observedLow:runningLow,observedHigh:runningHigh,up,down,entry:up&&(c.mode==='ema'||filters)&&b.volume>0&&(c.maxPrice===0||b.close<=c.maxPrice)};
  });
}
function segment(bars,ind,c,start,end){
  const fee=c.feeBps/10000,slip=c.slipBps/10000;let cash=c.capital,pos=null,pending=null,peak=c.capital,maxDD=0,exposure=0;
  const trades=[],equity=[],rejections={priceOrVolume:0,size:0},events=[];
  const sell=(i,raw,reason)=>{
    const fill=raw*(1-slip),proceeds=fill*pos.qty,exitFee=proceeds*fee;
    cash+=proceeds-exitFee;
    const gross=(raw-pos.raw)*pos.qty,fees=pos.entryFee+exitFee,slippage=((pos.fill-pos.raw)+(raw-fill))*pos.qty,net=proceeds-exitFee-pos.cost;
    trades.push({signalTime:pos.signalTime,entryTime:pos.time,exitTime:bars[i].time,quantity:pos.qty,entryPrice:pos.fill,exitPrice:fill,gross,fees,slippage,net,reason});
    events.push({i,type:'exit',price:fill,reason});pos=null;
  };
  for(let i=start;i<end;i++){
    const b=bars[i];
    if(pending==='exit'&&pos&&b.volume>0){sell(i,b.open,'EMA reversal');pending=null;}
    else if(pending==='entry'&&!pos){
      pending=null;const prior=bars[i-1],fill=b.open*(1+slip);
      if(b.volume<=0||(c.maxPrice>0&&fill>c.maxPrice)){rejections.priceOrVolume++;}
      else{
        const stop=fill*(1-c.stopPct/100),estimatedExit=stop*(1-slip);
        const perShareRisk=fill*(1+fee)-estimatedExit*(1-fee);
        const qty=Math.floor(Math.min(cash*c.riskPct/100/perShareRisk,cash*c.allocationPct/100/(fill*(1+fee)),cash/(fill*(1+fee)),prior.volume*c.volumeCapPct/100));
        if(qty>0){const entryFee=qty*fill*fee,cost=qty*fill+entryFee;cash-=cost;pos={qty,raw:b.open,fill,stop,target:fill*(1+c.targetPct/100),cost,entryFee,time:b.time,signalTime:prior.time};events.push({i,type:'entry',price:fill});}else rejections.size++;
      }
    }
    if(pos){
      exposure++;
      if(b.volume>0){
        if(b.open<=pos.stop)sell(i,b.open,'Gap through stop');
        else if(b.open>=pos.target)sell(i,b.open,'Gap above target');
        else if(b.low<=pos.stop)sell(i,pos.stop,'Stop loss');
        else if(b.high>=pos.target)sell(i,pos.target,'Take profit');
      }
    }
    // Preplanned liquidation at last available tradable bar is not assumed.
    // Only liquidate at the actual final bar if it has nonzero volume.
    if(i===end-1&&pos&&b.volume>0)sell(i,b.close,'End of segment');
    if(i<end-1){
      if(pos&&ind[i].down)pending='exit';
      else if(!pos&&ind[i].entry)pending='entry';
    }
    const value=cash+(pos?b.close*(1-slip)*pos.qty*(1-fee):0);
    peak=Math.max(peak,value);maxDD=Math.max(maxDD,(peak-value)/peak);
    equity.push({time:b.time,value});
  }
  const last=equity.at(-1)?.value??c.capital,wins=trades.filter(t=>t.net>0),losses=trades.filter(t=>t.net<0);
  const sum=(arr,key)=>arr.reduce((a,t)=>a+t[key],0),profit=sum(wins,'net'),loss=-sum(losses,'net');
  let returns=[],prev=c.capital;for(const e of equity){returns.push(e.value/prev-1);prev=e.value;}
  const mean=returns.reduce((a,v)=>a+v,0)/returns.length,sd=returns.length>1?Math.sqrt(returns.reduce((a,v)=>a+(v-mean)**2,0)/(returns.length-1)):0;
  return {start:bars[start].time,end:bars[end-1].time,barCount:end-start,equity,trades,events,rejections,openPosition:pos?{qty:pos.qty,entryTime:pos.time}:null,metrics:{initialCapital:c.capital,endingEquity:last,netPnL:last-c.capital,returnPct:100*(last/c.capital-1),closedNet:sum(trades,'net'),grossPnL:sum(trades,'gross'),fees:sum(trades,'fees'),slippage:sum(trades,'slippage'),maxDrawdownPct:100*maxDD,trades:trades.length,wins:wins.length,losses:losses.length,winRate:trades.length?100*wins.length/trades.length:null,profitFactor:loss>0?profit/loss:null,profitFactorNote:loss===0&&profit>0?'No losing trades; ratio undefined':null,avgNetTrade:trades.length?sum(trades,'net')/trades.length:null,sharpeDaily:c.timeframe==='daily'&&sd>0?mean/sd*Math.sqrt(252):null,exposurePct:100*exposure/(end-start)}};
}
export function backtest(raw,input={}){
  const c=config(input),bars=validateBars(raw,c.timeframe),split=Math.floor(bars.length*c.splitPct/100);
  assert(split>=Math.max(c.slow+1,c.mode==='filtered'?35:0)&&bars.length-split>=10,'Insufficient bars for indicator warmup and at least 10 holdout bars');
  const ind=indicators(bars,c);
  // Independent cash and flat starting position for both periods. Past bars only warm up holdout indicators.
  const training=segment(bars,ind,c,0,split),holdout=segment(bars,ind,c,split,bars.length);
  return {config:c,bars,indicators:ind,split,training,holdout,range:{low:Math.min(...bars.map(b=>b.low)),high:Math.max(...bars.map(b=>b.high)),lifetimeLow:null,lifetimeHigh:null}};
}
export function syntheticBars(n=300){
  const out=[];let prev=18;const start=Date.UTC(2024,0,1);
  for(let i=0,j=0;i<n;j++){const d=new Date(start+j*86400000);if(d.getUTCDay()===0||d.getUTCDay()===6)continue;
    const close=18+0.018*i+2.8*Math.sin(i/11)+0.55*Math.sin(i/3.2),open=prev+0.08*Math.sin(i*2),high=Math.max(open,close)+0.19,low=Math.min(open,close)-0.19;
    out.push({time:d.toISOString().slice(0,10),open,high,low,close,volume:Math.round(120000+30000*Math.sin(i/5)+50000*(i%17===0))});prev=close;i++;
  }return out;
}
