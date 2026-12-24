// Cloudflare Pages static-header fixture, no credentials or external network.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const lines=fs.readFileSync(path.join(root,'_headers'),'utf8').split(/\r?\n/).filter(Boolean);
assert.deepEqual(lines,['/*',"  Content-Security-Policy: frame-ancestors 'none'",'  X-Frame-Options: DENY']);
const headers=Object.fromEntries(lines.slice(1).map(line=>{const i=line.indexOf(':');return [line.slice(0,i).trim(),line.slice(i+1).trim()]}));
const files=fs.readdirSync(root).filter(s=>s.endsWith('.html')).sort();
assert.equal(files.length,16);
for(const f of files)assert.doesNotMatch(fs.readFileSync(path.join(root,f),'utf8'),/<(?:iframe|frame)\b/i);
const routes=[...files,'','login','relatorio'];
const origin='https://finance.test',external='https://frame.test';
function fileName(u){const f=u.pathname.slice(1);if(f==='')return 'index.html';if(!f.includes('.')&&files.includes(f+'.html'))return f+'.html';return f;}
async function provision(browser,mode,width){
 const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block',locale:'pt-BR'});const unexpected=[];
 await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());
  if((u.origin===origin||u.origin===external)&&u.pathname==='/__frame-fixture'){
   const target=u.searchParams.get('target');assert.ok(target.startsWith(origin+'/'));return route.fulfill({contentType:'text/html',body:`<title>Fixture</title><iframe src="${target}"></iframe>`});
  }
  if(u.origin!==origin||req.method()!=='GET'){unexpected.push({method:req.method(),origin:u.origin});return route.abort();}
  const name=fileName(u),a=path.resolve(root,name);
  if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return route.fulfill({status:404,body:''});
  const h=mode==='baseline'?{}:mode==='csp'?{'Content-Security-Policy':headers['Content-Security-Policy']}:mode==='xfo'?{'X-Frame-Options':headers['X-Frame-Options']}:headers;
  if(name==='config.js')return route.fulfill({headers:h,contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});
  return route.fulfill({headers:h,path:a});
 });
 const page=await context.newPage();await page.clock.install({time:new Date('2026-12-23T12:00:00Z')});page.on('dialog',d=>d.dismiss());return {context,page,unexpected};
}
async function snapshot(page){return page.evaluate(()=>({title:document.title,page:document.body.dataset.page||'',headers:[...document.querySelectorAll('h1')].map(x=>x.textContent.trim()),scripts:[...document.scripts].map(x=>x.getAttribute('src')).filter(Boolean),css:[...document.querySelectorAll('link[rel=stylesheet]')].map(x=>[x.getAttribute('href'),!!x.sheet]),body:document.body.className,appReady:typeof appPronto==='undefined'?null:appPronto,auth:typeof Auth,install:!!document.querySelector('[data-install-app]'),manifest:document.querySelector('link[rel=manifest]')?.getAttribute('href')??null}));}
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});try{
 let pages=0,frames=0;
 // Top-level parity with actual HTML, styles and scripts under both modes.
 for(const width of [390,1280]){
  const before=await provision(browser,'baseline',width),after=await provision(browser,'full',width);
  try{for(const route of routes){const url=origin+'/'+route+'?verify=fixture';const b=await before.page.goto(url,{waitUntil:'load'}),a=await after.page.goto(url,{waitUntil:'load'});
   assert.equal(b.status(),200,route);assert.equal(a.status(),200,route);assert.equal(a.headers()['content-security-policy'],headers['Content-Security-Policy']);assert.equal(a.headers()['x-frame-options'],'DENY');
   await Promise.all([before.page.clock.runFor(100),after.page.clock.runFor(100)]);
   const old=await snapshot(before.page),next=await snapshot(after.page);assert.deepEqual(next,old,`${route} ${width}`);pages++;
  }
  for(const x of [before,after]){assert.equal(x.unexpected.length,0,'no outbound network or writes');const m=await x.page.goto(origin+'/manifest.json');assert.equal(m.status(),200);const data=JSON.parse(await x.page.locator('body').innerText());assert.equal(data.display,'standalone');assert.equal(data.icons.length,2);}
 }finally{await before.context.close();await after.context.close();}
 }
 // Independently test both browser protections, then their combination, from a different origin and same origin; baseline permits actual app load.
 for(const mode of ['baseline','csp','xfo','full']){
  const x=await provision(browser,mode,390);try{for(const host of [external,origin]){for(const route of ['login.html','index.html']){
    const original=origin+'/'+route;const msgs=[],failed=[];let listener=msg=>msgs.push(msg.text()),failure=req=>{if(req.url()===original)failed.push(req.failure()?.errorText||'')};x.page.on('console',listener);x.page.on('requestfailed',failure);
    await x.page.goto(host+'/__frame-fixture?target='+encodeURIComponent(original),{waitUntil:'load'});
    const iframe=x.page.frameLocator('iframe');
    if(mode==='baseline'){await iframe.locator('body').waitFor({state:'attached'});assert.equal(await iframe.locator('html').count(),1);assert.ok((await iframe.locator('title').textContent()).length>0);}
    else {const frame=x.page.frames().find(f=>f!==x.page.mainFrame());assert.ok(!frame||frame.url()!==original,`${mode} ${host} ${route}: loaded unauthorized frame`);assert.ok(msgs.some(m=>/frame-ancestors|X-Frame-Options|refused to display|Refused to frame/i.test(m))||failed.some(m=>/ERR_BLOCKED_BY_RESPONSE/i.test(m)),`${mode} no frame-block browser evidence; statuses ${JSON.stringify(failed)}`);}
    x.page.off('console',listener);x.page.off('requestfailed',failure);frames++;
   }}assert.equal(x.unexpected.length,0);
  }finally{await x.context.close();}
 }
 console.log(`PASS ${pages} top-level baseline/candidate parity pairs (16 pages, root and aliases, two widths), manifest, ${frames} frame cases baseline/independent policies/combined, zero outbound.`);
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
