import {applyDefaults} from './workspace-config.js';
import {backtest,parseCSV,syntheticBars,defaults} from './quant-engine.js';
const $=id=>document.getElementById(id);
let raw=syntheticBars(),csvText=null,source='Synthetic fixture',result=null;
const money=(v,c)=>v==null?'—':c+' '+v.toLocaleString('en-US',{maximumFractionDigits:2});
const fmt=v=>v==null?'—':v.toLocaleString('en-US',{maximumFractionDigits:2});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function settings(){const c={};for(const k of Object.keys(defaults)){const e=$(k);if(e)c[k]=e.type==='checkbox'?e.checked:e.type==='number'?Number(e.value):e.value;}return c;}
function invalidate(){result=null;$('results').hidden=true;$('export').disabled=true;$('error').textContent='';}
function draw(el,series,markers=[],yLabel=''){
  const values=series.flatMap(s=>s.data.filter(v=>v!==null)).concat(markers.map(m=>m.price));if(!values.length){el.textContent='No chart data';return;}
  const lo=Math.min(...values),hi=Math.max(...values),span=hi-lo||1,n=Math.max(...series.map(s=>s.data.length)),x=i=>65+i/Math.max(1,n-1)*825,y=v=>235-(v-lo)/span*195;
  let svg='<svg viewBox="0 0 920 270" role="img" aria-label="'+esc(yLabel)+'">';
  for(let j=0;j<=4;j++){const v=lo+span*j/4,yy=y(v);svg+='<line x1="65" x2="890" y1="'+yy+'" y2="'+yy+'" stroke="#dce4eb"/><text x="59" y="'+(yy+4)+'" text-anchor="end" font-size="10">'+esc(fmt(v))+'</text>';}
  let legendX=70;
  for(const s of series){let path='',last=false;for(let i=0;i<s.data.length;i++){const v=s.data[i];if(v===null){last=false;continue;}path+=(last?' L':' M')+x(i).toFixed(2)+' '+y(v).toFixed(2);last=true;}svg+='<path d="'+path+'" fill="none" stroke="'+s.color+'" stroke-width="2"/><text x="'+legendX+'" y="18" fill="'+s.color+'" font-size="12">'+esc(s.label)+'</text>';legendX+=155;}
  for(const m of markers)svg+='<circle cx="'+x(m.i)+'" cy="'+y(m.price)+'" r="4" fill="'+(m.type==='entry'?'#137753':'#bc3939')+'"><title>'+esc(m.type+' '+fmt(m.price))+'</title></circle>';
  el.innerHTML=svg+'</svg>';
}
function display(r){
  const c=r.config.currency, a=r.training,b=r.holdout;
  $('provenance').textContent=source+' | '+$('symbol').value+' | '+r.bars.length+' bars | '+r.bars[0].time+' → '+r.bars.at(-1).time+' | holdout '+b.start+' → '+b.end;
  const keys=[['Net P&L','netPnL',true],['Ending equity','endingEquity',true],['Return %','returnPct'],['Max drawdown %','maxDrawdownPct'],['Trades','trades'],['Win rate %','winRate'],['Profit factor','profitFactor'],['Fees','fees',true],['Slippage','slippage',true],['Gross realized P&L','grossPnL',true],['Avg net trade','avgNetTrade',true],['Daily Sharpe (0 risk-free)','sharpeDaily'],['Exposure %','exposurePct']];
  $('metrics').innerHTML=keys.map(([label,key,m])=>'<div class="metric"><small>'+esc(label)+'</small><strong>'+esc(m?money(b.metrics[key],c):fmt(b.metrics[key]))+'</strong><small>Development: '+esc(m?money(a.metrics[key],c):fmt(a.metrics[key]))+'</small></div>').join('');
  $('range').textContent='Imported range: '+fmt(r.range.low)+' – '+fmt(r.range.high)+' | Verified lifetime low/high: unavailable';
  $('limits').textContent='Holdout rejections: '+(b.rejections.priceOrVolume+b.rejections.size)+' | Open at end: '+(b.openPosition?'Yes (marked, not realized)':'No')+(b.metrics.profitFactorNote?' | '+b.metrics.profitFactorNote:'');
  draw($('equity'),[{data:b.equity.map(e=>e.value),label:'Holdout equity',color:'#155c70'}],[],'Holdout equity');
  const start=Math.max(r.split,r.bars.length-160),sl=r.bars.slice(start),inds=r.indicators.slice(start);
  draw($('chart'),[{data:sl.map(x=>x.close),label:'Close',color:'#20374c'},{data:inds.map(x=>x.fast),label:'Fast EMA',color:'#c07822'},{data:inds.map(x=>x.slow),label:'Slow EMA',color:'#3079b0'}],b.events.filter(e=>e.i>=start).map(e=>({...e,i:e.i-start})),'Close and moving averages');
  $('journal').innerHTML=b.trades.length?b.trades.map(t=>'<tr>'+[t.signalTime,t.entryTime,t.exitTime,t.quantity,fmt(t.entryPrice),fmt(t.exitPrice),fmt(t.gross),fmt(t.fees),fmt(t.slippage),fmt(t.net),t.reason].map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="11">No closed holdout trades.</td></tr>';
  $('results').hidden=false;$('export').disabled=false;
}
function run(){invalidate();try{const c=settings();if(csvText!==null)raw=parseCSV(csvText,c.timeframe);if(csvText===null&&c.timeframe!=='daily')throw Error('Synthetic fixture is daily; choose daily or import intraday CSV');result=backtest(raw,c);display(result);}catch(e){$('error').textContent=e.message;}}
$('demo').addEventListener('click',()=>{csvText=null;raw=syntheticBars();source='Synthetic fixture';$('symbol').value='SYNTHETIC';$('timeframe').value='daily';$('file').value='';$('notice').textContent='Synthetic fixture selected. No actual market performance, broker connection or real orders.';run();});
$('file').addEventListener('change',async()=>{const file=$('file').files[0];if(!file)return;invalidate();try{if(file.size>10_000_000)throw Error('CSV exceeds 10 MB');csvText=await file.text();source='User-imported, unverified CSV: '+file.name;$('symbol').value=file.name.replace(/\.csv$/i,'');$('notice').textContent='Private user file; provenance, corporate actions and completeness are not independently verified. Research only.';run();}catch(e){csvText=null;raw=syntheticBars();source='Synthetic fixture';$('notice').textContent='Import failed; synthetic fixture restored. No real market data.';$('error').textContent=e.message;}});
$('run').addEventListener('click',run);
$('config').addEventListener('change',invalidate);$('symbol').addEventListener('input',invalidate);
$('export').addEventListener('click',()=>{if(!result)return;const cols=['signalTime','entryTime','exitTime','quantity','entryPrice','exitPrice','gross','fees','slippage','net','reason'];const rows=[['dataset','segment',...cols],...['training','holdout'].flatMap(s=>result[s].trades.map(t=>[source,s,...cols.map(k=>t[k])]))];const safe=v=>{let s=String(v??'');if(typeof v==='string'&&/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};const blob=new Blob([rows.map(r=>r.map(safe).join(',')).join('\n')],{type:'text/csv'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='samawat-research-journal.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
applyDefaults('research',document,localStorage);
run();
