import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
const server=spawn('python',['scripts/launch_workspace.py','--no-browser','--port','8765'],{stdio:'inherit'});
let browser;
try{
 for(let i=0;i<50;i++){try{if((await fetch('http://127.0.0.1:8765/workspace.html')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true});const context=await browser.newContext(),page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const base='http://127.0.0.1:8765/';
 await page.goto(base+'workspace.html');await page.locator('#checked').filter({hasText:'Checked'}).waitFor();
 await page.click('#demo');assert.match(await page.locator('#diagnostics').innerText(),/SYNTHETIC DEMONSTRATION/);
 await page.fill('#cfg-capital','12345');await page.locator('#settings button[type=submit]').click();assert.match(await page.locator('#configStatus').innerText(),/Saved/);
 await page.goto(base+'research.html');assert.equal(await page.locator('#capital').inputValue(),'12345');await page.locator('#results').waitFor({state:'visible'});
 await page.goto(base+'intelligence.html');await page.locator('#results').waitFor({state:'visible'});
 await page.goto(base+'broker.html');await page.click('#simulate');assert.match(await page.locator('#recon').innerText(),/PASS/);
 await page.goto(base+'replay.html');await page.locator('#start').waitFor();await page.click('#start');await page.click('#step');await page.click('#stop');assert.match(await page.locator('#metrics').innerText(),/STOPPED/);
 await page.goto(base+'workspace.html');await page.click('#localReplay');assert.match(await page.locator('#diagnostics').innerText(),/SYNTHETIC REPLAY/);
 await page.goto(base+'risk.html');await page.locator('#output').waitFor({state:'visible'});
 await page.goto(base+'index.html');await page.locator('#dataset').filter({hasText:/checked|failed/i}).waitFor();
 assert.deepEqual(errors,[]);console.log('Browser smoke passed: all seven pages, shared settings, mock order, replay stop and dashboard readback.');
}finally{if(browser)await browser.close();server.kill();}
