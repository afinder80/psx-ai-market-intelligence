import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {command} from '../scripts/replay-runner.mjs';
test('local runner persists across calls, stop survives, reports regenerate, refuses reset',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'samawat-test-'));
 try{
  const a=command(dir,'init-demo');assert.equal(a.processed,0);
  const b=command(dir,'step');assert.equal(b.processed,1);assert.equal(command(dir,'status').historicalDate,b.historicalDate);
  command(dir,'stop');assert.equal(command(dir,'step').processed,1);assert.equal(command(dir,'status').stopped,true);
  command(dir,'resume');assert.equal(command(dir,'step').processed,2);assert.throws(()=>command(dir,'init-demo'));
  const saved=JSON.parse(fs.readFileSync(path.join(dir,'state.json'),'utf8'));saved.state.cash++;fs.writeFileSync(path.join(dir,'state.json'),JSON.stringify(saved));
  assert.throws(()=>command(dir,'step'),/mismatch/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('exclusive lock prevents simultaneous write',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'samawat-lock-'));
 try{fs.writeFileSync(path.join(dir,'runner.lock'),'');assert.throws(()=>command(dir,'init-demo'),/locked/);assert.equal(fs.existsSync(path.join(dir,'state.json')),false);}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
});
