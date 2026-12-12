import {applyDefaults} from './workspace-config.js';
import {analyzeRisk,analyzeModel,demoRisk,defaultLimits} from './risk-engine.js';
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const f=n=>n==null?'—':n.toLocaleString('en-US',{maximumFractionDigits:2});
let draft=demoRisk(),modelRecord=null,result=null,model=null,modelProblem='',fileId=0,modelId=0;
const names={singlePct:'Single name %',sectorPct:'Sector %',liquidationDays:'Liquidation days',participationPct:'ADV participation %',var95Pct:'VaR 95% NAV',es95Pct:'ES 95% NAV',stressPct:'Stress loss % NAV',volatilityPct:'Annual volatility %',correlation:'Max pairwise correlation',modelDrawdownPct:'Model drawdown %',modelRejectPct:'Model rejection %',modelDegradationPct:'Model degradation pp',staleDays:'Max age days'};
$('limits').innerHTML=Object.entries(defaultLimits).map(([k,v])=>'<label>'+esc(names[k])+'<input id="lim-'+k+'" type="number" step="any" value="'+v+'"></label>').join('');
const opts=()=>Object.fromEntries(Object.keys(defaultLimits).map(k=>[k,Number($('lim-'+k).value)]));
const cells=a=>'<tr>'+a.map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>';
function download(name,obj){const u=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
function invalidate(){result=null;model=null;$('output').hidden=true;$('export').disabled=true;$('error').textContent='';}
function register(){
 if(!result)return;const rows=[...result.breaches,...(model?.breaches||[]),...(!model?[{id:'MODEL-DATA',category:'Model',actual:null,limit:0,unit:'flag',status:'UNAVAILABLE',detail:modelProblem||'No verified local replay audit supplied'}]:[])];
 const shown=$('breachOnly').checked?rows.filter(r=>r.status!=='PASS'):rows;
 $('breaches').innerHTML=shown.map(r=>'<tr>'+[r.id,r.category,f(r.actual),f(r.limit),r.unit].map(v=>'<td>'+esc(v)+'</td>').join('')+'<td class="'+(r.status==='BREACH'?'risk-breach':r.status==='PASS'?'risk-pass':'risk-missing')+'">'+esc(r.status)+'</td><td>'+esc(r.detail)+'</td></tr>').join('')||'<tr><td colspan="7">No matching controls.</td></tr>';
 return {rows,status:rows.some(r=>r.status==='BREACH')?'BREACH':rows.some(r=>r.status==='UNAVAILABLE')?'INCOMPLETE':'WITHIN ILLUSTRATIVE LIMITS'};
}
function render(){
 const r=result,m=r.metrics,c=r.currency,reg=register(),money=n=>n==null?'—':c+' '+f(n);
 $('notice').textContent=r.operational.mode+' — historical diagnostic only; sources unverified, execution disabled.';
 $('meta').textContent='As of '+r.asOf+' | '+r.holdings.length+' holdings | '+r.dates.length+' aligned daily returns | '+reg.status;
 const a=[['NAV',money(r.nav)],['Cash',money(r.cash)],['VaR 95%',money(m.var95)],['ES 95%',money(m.es95)],['VaR 99%',money(m.var99)],['ES 99%',money(m.es99)],['Annual volatility',m.volatilityPct===null?'—':f(m.volatilityPct)+'%'],['Breaches',reg.rows.filter(x=>x.status==='BREACH').length],['Unavailable',reg.rows.filter(x=>x.status==='UNAVAILABLE').length]];
 $('metrics').innerHTML=a.map(([k,v])=>'<div class="metric"><small>'+esc(k)+'</small><strong>'+esc(v)+'</strong></div>').join('');
 $('op').textContent='Operational: source claims unverified | historical cutoff age '+f(Math.max(...r.holdings.map(h=>h.ageDays)))+' days | age today '+f(r.operational.currentAgeDays)+' days | live connection not checked | '+(r.operational.staleAtCutoff?'STALE: return metrics withheld':'Within historical age policy')+' | execution disabled';
 const bar=(name,pct,cls='')=>'<div class="allocation-row"><span>'+esc(name)+'</span><div class="allocation-track"><div class="allocation-bar '+cls+'" style="width:'+Math.max(0,Math.min(100,pct))+'%"></div></div><b>'+f(pct)+'%</b></div>';
 $('allocation').innerHTML=[...r.sectors.map(s=>bar(s.sector,s.weightPct)),bar('Cash',r.cashPct)].join('');
 $('holdings').innerHTML=r.holdings.map(h=>'<tr>'+[h.symbol,h.sector,money(h.value),f(h.weightPct),f(h.avgVolume),money(h.avgTurnover),f(h.daysToLiquidate),f(h.volatilityPct),h.barDate+' / '+h.availableAt].map(v=>'<td>'+esc(v)+'</td>').join('')+'<td><a href="'+esc(h.sourceUrl)+'" rel="noopener noreferrer" target="_blank">'+esc(h.source)+'</a></td></tr>').join('');
 $('correlations').innerHTML='<table class="heat"><thead><tr><th>Symbol</th>'+r.holdings.map(h=>'<th>'+esc(h.symbol)+'</th>').join('')+'</tr></thead><tbody>'+r.matrix.map((row,i)=>'<tr><th>'+esc(r.holdings[i].symbol)+'</th>'+row.map(v=>'<td style="background:'+(v===null?'#f0f2f4':v>=0?'rgba(35,127,117,'+(Math.abs(v)*.35)+')':'rgba(185,87,80,'+(Math.abs(v)*.35)+')')+'">'+f(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
 $('stress').innerHTML=r.scenarios.map(s=>bar(s.name,s.lossPct,'stress-bar')).join('');
 $('scenarios').innerHTML=r.scenarios.map(s=>cells([s.name,money(s.pnl),f(s.lossPct),money(s.postStressNAV)])).join('');
 $('model').textContent=model?'Reconciled '+model.mode+' | '+model.observations+' sessions | early return '+f(model.earlyReturnPct)+'% | recent return '+f(model.recentReturnPct)+'% | degradation '+f(model.degradation)+' pp | rejection rate '+f(model.rejectPct)+'% | max drawdown '+f(model.maxDrawdown)+'% | halt '+(model.halt||'none'):'Model metrics unavailable: '+(modelProblem||'import a Phase 5 audit JSON')+'. No model-performance claim.';
 $('output').hidden=false;$('export').disabled=false;
}
function run(){invalidate();try{result=analyzeRisk(draft,{limits:opts()});modelProblem='';if(modelRecord){try{model=analyzeModel(modelRecord,opts());}catch(e){modelProblem=e.message;}}$('modelError').textContent=modelProblem;render();}catch(e){invalidate();$('error').textContent=e.message;$('notice').textContent='Analysis withheld: invalid portfolio or limits.';}}
$('demo').onclick=()=>{fileId++;draft=demoRisk();$('file').value='';run();};
$('file').onchange=async()=>{const id=++fileId,file=$('file').files[0];if(!file)return;invalidate();try{if(file.size>8_000_000)throw Error('Portfolio exceeds 8 MB');const x=JSON.parse(await file.text());if(id!==fileId)return;draft=x;run();}catch(e){if(id===fileId){draft=null;$('error').textContent=e.message;$('notice').textContent='Portfolio import failed; select a valid package.';}}};
$('modelFile').onchange=async()=>{const id=++modelId,file=$('modelFile').files[0];if(!file)return;modelRecord=null;invalidate();try{if(file.size>12_000_000)throw Error('Audit exceeds 12 MB');const x=JSON.parse(await file.text());if(id!==modelId)return;modelRecord=x;run();}catch(e){if(id===modelId){run();modelProblem=e.message;$('modelError').textContent=e.message;if(result)render();}}};
$('clearModel').onclick=()=>{modelId++;modelRecord=null;$('modelFile').value='';run();};
$('limits').onchange=invalidate;$('run').onclick=run;$('breachOnly').onchange=register;
$('template').onclick=()=>download('samawat-SYNTHETIC-risk.json',demoRisk());
$('export').onclick=()=>{if(result){const reg=register();download('samawat-risk-report.json',{portfolio:result,model,consolidatedLimits:reg.rows,status:reg.status,modelProblem});}};
applyDefaults('risk',document,localStorage);
run();
