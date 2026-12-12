import {initial,applyOrder,portfolio,reconcile,fixture,validateSnapshot} from './mock-broker.js';
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const usd=c=>c==null?'—':(c/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
const cells=r=>'<tr>'+r.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>';
let state=initial(),seq=0,readSeq=0;
function render(){
 const p=portfolio(state),r=reconcile(state);
 $('metrics').innerHTML=Object.entries({Cash:p.cash,'Market value':p.marketValue,Equity:p.equity,'Realized P&L':p.realized,'Unrealized P&L':p.unrealized,Fees:p.fees}).map(([k,v])=>'<div class="metric"><small>'+esc(k)+'</small><strong>'+usd(v)+'</strong></div>').join('');
 $('positions').innerHTML=Object.entries(state.positions).map(([s,p])=>cells([s,p.qty,usd(p.cost),usd(fixture[s]*p.qty)])).join('')||'<tr><td colspan="4">No positions.</td></tr>';
 $('orders').innerHTML=state.orders.slice().reverse().map(o=>cells([o.id,o.symbol,o.side,o.qty,usd(o.fill),usd(o.fee),o.reason||o.status,usd(o.realized)])).join('')||'<tr><td colspan="8">No orders.</td></tr>';
 $('recon').textContent=r.ok?'PASS — replayed ledger matches cash, holdings and P&L.':'FAIL — reconciliation mismatch; simulation locked.';
 $('simulate').disabled=!r.ok;
}
$('simulate').addEventListener('click',()=>{try{state=applyOrder(state,{id:'SIM-'+(++seq),symbol:$('symbol').value,side:$('side').value,qty:Number($('qty').value)});const o=state.orders.at(-1);$('msg').textContent=o.id+' '+o.status+(o.reason?' — '+o.reason:' at '+usd(o.fill));render();}catch(e){$('msg').textContent=e.message;}});
$('reset').addEventListener('click',()=>{state=initial();seq=0;$('msg').textContent='Synthetic account reset.';render();});
$('audit').addEventListener('click',()=>{const blob=new Blob([JSON.stringify({state,portfolio:portfolio(state),reconciliation:reconcile(state)},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='samawat-SYNTHETIC-audit.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
$('snapshot').addEventListener('change',async()=>{const id=++readSeq,file=$('snapshot').files[0];$('ibdetails').hidden=true;if(!file){$('ibstatus').textContent='No snapshot imported.';return;}try{if(file.size>10000000)throw Error('File too large');const x=validateSnapshot(JSON.parse(await file.text()));if(id!==readSeq)return;$('ibstatus').textContent='Imported, unverified read-only snapshot | '+x.accountMasked+' | observed '+x.observedAt+' | age '+Math.max(0,Math.round((Date.now()-Date.parse(x.observedAt))/60000))+' minutes. Not a live connection.';$('balances').innerHTML=x.balances.map(b=>cells([b.tag,b.value,b.currency])).join('');$('ibpositions').innerHTML=x.positions.map(p=>cells([p.symbol,p.securityType,p.quantity,p.averageCost,p.currency])).join('')||'<tr><td colspan="5">No reported positions.</td></tr>';$('historyInfo').textContent='History export: '+String(x.historySymbol??'unknown')+' | '+(Array.isArray(x.history)?x.history.length:0)+' bars reported. Import separate CSV into Strategy Lab.';$('ibdetails').hidden=false;}catch(e){if(id===readSeq)$('ibstatus').textContent='Import withheld: '+e.message;}});
render();
