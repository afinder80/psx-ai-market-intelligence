import {applyDefaults} from './workspace-config.js';
import {prepare,initial,transition,reconcile,demoReplay,VERSION} from './replay-engine.js';
const $=id=>document.getElementById(id),KEY='samawat-replay-v5',LOCK='samawat-replay-v5-write';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>n==null?'—':(n/100).toLocaleString('en-US',{maximumFractionDigits:2});
const cells=a=>'<tr>'+a.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>';
let draft=demoReplay(),record=null,p=null,timer=null,busy=false,locked=false,fileId=0,integrity=true;
function pause(){if(timer!==null)clearInterval(timer);timer=null;}
function status(msg){$('status').textContent=msg;}
function failure(e){pause();integrity=false;$('error').textContent=e.message;render();}
function save(next){localStorage.setItem(KEY,JSON.stringify(next));record=next;}
function options(){const c={};for(const k of ['symbol','mode','capital','minScore','minCoverage','riskPct','dailyLossPct','maxDrawdownPct'])c[k]=['symbol','mode'].includes(k)?$(k).value:Number($(k).value);return c;}
function restore(){const text=localStorage.getItem(KEY);if(!text)return;const r=JSON.parse(text);if(r.version!==VERSION)throw Error('Stored replay version mismatch');const plan=prepare(r.input,r.options);const check=reconcile(plan,r.state);if(!check.ok)throw Error(check.reason);record=r;p=plan;draft=r.input;for(const [k,v] of Object.entries(r.options))if($(k))$(k).value=v;integrity=true;}
function render(){
 const s=record?.state,ready=locked&&integrity&&!!s&&!busy,ended=!!s&&s.cursor>=p.dates.length;
 $('start').disabled=!locked||busy;$('step').disabled=!ready||s.stopped||!!s.halt||ended;$('auto').disabled=$('step').disabled||timer!==null;$('pause').disabled=timer===null;$('stop').disabled=!ready||s.stopped||!!s.halt||ended;$('resume').disabled=!ready||!s.stopped||!!s.halt||ended;
 if(!s)return;$('output').hidden=false;
 const last=s.reports.at(-1),d=s.decisions.at(-1);
 if(s.stopped||s.halt||ended){pause();$('pause').disabled=true;$('auto').disabled=true;}
 $('provenance').textContent=p.mode+' | '+p.settings.symbol+' | '+(s.cursor-p.warmup)+' / '+(p.dates.length-p.warmup)+' bars processed | '+(timer!==null?'Scheduled replay active':'Timer paused');
 const metrics=[['Equity PKR',fmt(last?.equity??s.initialCash)],['Cash PKR',fmt(s.cash)],['Total P&L',fmt(last?.totalPnL??0)],['Drawdown',((last?.drawdownPct??0).toFixed(2))+'%'],['Position',s.position?.qty??0],['State',s.halt?'RISK HALT':s.stopped?'STOPPED':ended?'COMPLETE':'READY']];
 $('metrics').innerHTML=metrics.map(([k,v])=>'<div class="metric"><small>'+esc(k)+'</small><strong>'+esc(v)+'</strong></div>').join('');
 $('lastDecision').textContent=d?d.date+' | '+d.decision+' | score '+(d.score?.toFixed(2)??'withheld')+' | coverage '+d.coverage+'% | '+d.flags.join('; '):'No replay decisions yet.';
 $('reconcile').textContent=integrity?'Persistence and deterministic replay validated on restore/export; incremental transitions committed locally.':'Integrity failure: processing blocked.';
 $('reports').innerHTML=s.reports.slice(-30).reverse().map(r=>cells([r.date,fmt(r.equity),fmt(r.cash),fmt(r.dailyPnL),fmt(r.totalPnL),r.drawdownPct.toFixed(2),r.positionQty,r.filled,r.rejected])).join('');
 $('orders').innerHTML=s.orders.slice(-50).reverse().map(o=>cells([o.id,o.signalDate,o.date,o.side,o.qty,fmt(o.fill),fmt(o.fee),o.status,o.reason])).join('');
 if(s.halt)status('Risk halt: '+s.halt+'; start a new replay to reset. Holdings are not liquidated.');
}
function mutate(a){if(!locked||!integrity||busy||!record)return;busy=true;try{const next=transition(p,record.state,a);if(next!==record.state)save({...record,state:next});}catch(e){failure(e);}finally{busy=false;render();}}
function download(name,text,type){const u=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
$('demo').onclick=()=>{fileId++;draft=demoReplay();$('symbol').value='DEMO-A';$('file').value='';status('Synthetic package selected; start a new run to apply.');};
$('file').onchange=async()=>{const id=++fileId,f=$('file').files[0];if(!f)return;try{if(f.size>4_000_000)throw Error('Package exceeds 4 MB');const x=JSON.parse(await f.text());if(id!==fileId)return;draft=x;$('symbol').value=x.instruments?.[0]?.symbol??'';status('Private package selected; validation occurs at start.');}catch(e){if(id===fileId)$('error').textContent=e.message;}};
$('template').onclick=()=>download('samawat-SYNTHETIC-replay.json',JSON.stringify(demoReplay(),null,2),'application/json');
$('start').onclick=()=>{if(!locked||busy)return;if((record||!integrity)&&!confirm('Replace the existing local replay and journal? Export first if needed.'))return;pause();try{const c=options(),plan=prepare(draft,c),next={version:VERSION,input:draft,options:c,state:initial(plan)};save(next);p=plan;integrity=true;$('error').textContent='';status('New replay saved.');render();}catch(e){failure(e);}};
$('step').onclick=()=>mutate('step');
$('auto').onclick=()=>{if($('auto').disabled)return;timer=setInterval(()=>mutate('step'),Number($('interval').value));status('Scheduled historical replay running while this page is open.');render();};
$('pause').onclick=()=>{pause();status('Timer paused.');render();};
$('stop').onclick=()=>{pause();mutate('stop');if(integrity&&record?.state.stopped)status('Emergency stop saved; no automatic liquidation.');};
$('resume').onclick=()=>mutate('resume');
$('audit').onclick=()=>{if(!record)return;const r=reconcile(p,record.state);if(!r.ok){failure(Error(r.reason));return;}download('samawat-replay-audit.json',JSON.stringify({...record,reconciliation:r},null,2),'application/json');};
$('daily').onclick=()=>{if(!record)return;const r=reconcile(p,record.state);if(!r.ok){failure(Error(r.reason));return;}const keys=['date','equity','cash','dailyPnL','totalPnL','drawdownPct','positionQty','filled','rejected','halt'];const monetary=new Set(['equity','cash','dailyPnL','totalPnL']);const lines=[keys.join(','),...record.state.reports.map(r=>keys.map(k=>monetary.has(k)?(r[k]/100).toFixed(2):r[k]??'').join(','))];download('samawat-replay-daily.csv',lines.join('\n'),'text/csv');};
window.addEventListener('pagehide',pause);
applyDefaults('replay',document,localStorage);
if(navigator.locks){navigator.locks.request(LOCK,{ifAvailable:true},async lock=>{if(!lock){status('Another tab owns the replay. Close it and reload.');return;}locked=true;try{restore();status(record?'Restored local journal; timer paused.':'Ready to start a local replay.');}catch(e){failure(e);}render();await new Promise(()=>{});}).catch(failure);}
else{status('Web Locks unavailable: use a supported browser on localhost. Writes disabled.');render();}
