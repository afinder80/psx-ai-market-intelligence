#!/usr/bin/env node
// Local scheduler target. Independent from browser storage; never contacts a broker.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {prepare,initial,transition,reconcile,demoReplay,VERSION} from '../src/replay-engine.js';
const root=path.join(os.homedir(),'.samawat-private','replay-v5');
const require=(v,m)=>{if(!v)throw Error(m);};
function atomic(file,obj){
 const tmp=file+'.tmp-'+process.pid;
 try{fs.writeFileSync(tmp,JSON.stringify(obj,null,2)+'\n',{mode:0o600,flag:'wx'});fs.renameSync(tmp,file);}
 finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
export function command(dir,cmd,{input=null,options={},now=Date.now()}={}){
 require(['init-demo','init-file','step','status','stop','resume'].includes(cmd),'Unknown command');
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const file=path.join(dir,'state.json'),lock=path.join(dir,'runner.lock');
 let fd;
 try{fd=fs.openSync(lock,'wx',0o600);}catch(e){if(e.code==='EEXIST')throw Error('Runner locked; verify no process is active before manually removing stale lock');throw e;}
 try{
  let record,p;
  if(cmd.startsWith('init-')){
   require(!fs.existsSync(file),'Existing journal retained; archive directory manually before starting another');
   const raw=cmd==='init-demo'?demoReplay():input;
   p=prepare(raw,options,now);record={version:VERSION,input:raw,options,state:initial(p)};
   atomic(file,record);
  }else{
   record=JSON.parse(fs.readFileSync(file,'utf8'));require(record.version===VERSION,'Version mismatch');
   p=prepare(record.input,record.options,now);const check=reconcile(p,record.state);require(check.ok,check.reason);
   if(cmd!=='status'){
    const next=transition(p,record.state,cmd);
    if(next!==record.state){record={...record,state:next};atomic(file,record);}
   }
  }
  const s=record.state;
  const report={mode:p.mode,symbol:p.settings.symbol,observedAt:new Date(now).toISOString(),historicalDate:s.reports.at(-1)?.date??null,processed:s.cursor-p.warmup,remaining:p.dates.length-s.cursor,stopped:s.stopped,halt:s.halt,report:s.reports.at(-1)??null,decision:s.decisions.at(-1)??null,orders:s.orders.length,monetaryUnit:'integer paisa (PKR /100)',reconciled:true};
  // The journal is authoritative; regenerate the derived report even after a previous write failure.
  atomic(path.join(dir,'latest-report.json'),report);
  return report;
 }finally{fs.closeSync(fd);fs.unlinkSync(lock);}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [cmd,file,configFile]=process.argv.slice(2);
  const read=p=>{require(fs.statSync(p).size<=4_000_000,'Input exceeds 4 MB');return JSON.parse(fs.readFileSync(p,'utf8'));};
  const input=cmd==='init-file'?read(file):null;
  const options=configFile?read(configFile):{};
  console.log(JSON.stringify(command(root,cmd,{input,options}),null,2));
 }catch(e){console.error('Replay runner failed:',e.message);process.exitCode=1;}
}
