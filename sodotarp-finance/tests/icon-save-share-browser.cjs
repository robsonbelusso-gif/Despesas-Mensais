const {webkit}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const raw=fs.readFileSync(path.resolve(__dirname,'../index.html'),'utf8');
const html=raw.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
const script=[...raw.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(x=>x[1].includes('Local, progressively enhanced static icon viewer'))[1];
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XGNkAAAAASUVORK5CYII=','base64');
(async()=>{const browser=await webkit.launch({headless:true});try{
 for(const width of [320,390,1280]){
  const page=await browser.newPage({viewport:{width,height:850},userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15'});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url()==='https://fixture.invalid/'?r.fulfill({contentType:'text/html',body:html}):r.request().url()==='https://fixture.invalid/icons/registrar-gasto-recibo-mais.png'?r.fulfill({contentType:'image/png',body:png}):r.abort());
  await page.goto('https://fixture.invalid/');
  await page.evaluate(()=>{const owner=document.querySelector('#quick-entry-announcement');owner.hidden=false;document.body.inert=false;window.shares=[];Object.defineProperty(navigator,'canShare',{value:({files})=>files.length===1&&files[0].type==='image/png',configurable:true});Object.defineProperty(navigator,'share',{value:({files})=>{window.shares.push([files[0].name,files[0].type,files[0].size]);return Promise.resolve()},configurable:true});});
  await page.addScriptTag({content:script});
  const opener=page.locator('#quick-icon-open'),dialog=page.locator('#quick-icon-dialog'),save=page.locator('#quick-icon-save'),close=page.locator('#quick-icon-close');
  await opener.click();await page.waitForFunction(()=>!document.querySelector('#quick-icon-save').disabled);
  assert(await dialog.isVisible());assert.equal(await dialog.locator('a[target="_blank"]').count(),0);assert.equal(await page.evaluate(()=>shares.length),0);
  await save.click();await page.waitForFunction(()=>window.shares.length===1);
  assert.deepEqual(await page.evaluate(()=>shares[0]),['Registrar-Gasto.png','image/png',png.length]);assert(await dialog.isVisible());assert.equal(page.url(),'https://fixture.invalid/');
  await close.click();assert(!(await dialog.isVisible()));assert.equal(await page.evaluate(()=>document.activeElement.id),'quick-icon-open');
  await page.evaluate(()=>Object.defineProperty(navigator,'share',{value:()=>Promise.reject(new DOMException('Canceled','AbortError')),configurable:true}));
  await opener.click();await page.waitForFunction(()=>!document.querySelector('#quick-icon-save').disabled);await save.click();await page.waitForFunction(()=>!document.querySelector('#quick-icon-save').disabled);
  assert.equal(await page.locator('#quick-icon-save-status').textContent(),'');assert(await dialog.isVisible());assert.equal(page.url(),'https://fixture.invalid/');await close.click();
  await page.evaluate(()=>Object.defineProperty(navigator,'canShare',{value:()=>false,configurable:true}));
  await opener.click();await page.waitForFunction(()=>document.querySelector('#quick-icon-save-status').textContent.includes('Toque e segure'));
  assert(await save.isDisabled());assert(await dialog.locator('img').isVisible());assert.equal(page.url(),'https://fixture.invalid/');await close.click();assert.deepEqual(errors,[]);
  await page.close();console.log('PASS WebKit iPhone share/cancel/fallback width '+width);
 }
 const desktop=await browser.newPage({viewport:{width:1280,height:850},acceptDownloads:true,userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'});
 await desktop.route('**/*',r=>r.request().url()==='https://fixture.invalid/'?r.fulfill({contentType:'text/html',body:html}):r.request().url()==='https://fixture.invalid/icons/registrar-gasto-recibo-mais.png'?r.fulfill({contentType:'image/png',body:png}):r.abort());
 await desktop.goto('https://fixture.invalid/');await desktop.evaluate(()=>{document.querySelector('#quick-entry-announcement').hidden=false;document.body.inert=false;Object.defineProperty(navigator,'canShare',{value:()=>false,configurable:true});});await desktop.addScriptTag({content:script});await desktop.locator('#quick-icon-open').click();await desktop.waitForFunction(()=>!document.querySelector('#quick-icon-save').disabled);
 const d=desktop.waitForEvent('download');await desktop.locator('#quick-icon-save').click();assert.equal((await d).suggestedFilename(),'Registrar-Gasto.png');assert.equal(desktop.url(),'https://fixture.invalid/');assert(await desktop.locator('#quick-icon-dialog').isVisible());await desktop.close();
 console.log('PASS WebKit desktop download stays in dialog');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
