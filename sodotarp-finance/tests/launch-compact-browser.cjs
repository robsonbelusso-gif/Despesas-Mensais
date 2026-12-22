// Actual Lançar page, synthetic local records only; every external request blocked.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
 for(const width of [320,390,1280])for(const space of ['pessoal','casal']){
  const ctx=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
  await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.hostname!=='finance.test')return r.abort();const f=u.pathname.slice(1)||'index.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});const a=path.resolve(root,f);if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return r.fulfill({status:404,body:''});await r.fulfill({path:a});});
  const other=space==='casal'?'pessoal':'casal';
  await ctx.addInitScript(({space})=>{if(!sessionStorage.getItem('launch-fixture')){localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('launch-fixture','yes');}},{space});
  const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  const sel=id=>p.locator('#'+id),focus=()=>p.evaluate(()=>document.activeElement.id);
  await p.goto('https://finance.test/lancar.html');await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto);
  assert.equal(await sel('f-categoria').inputValue(),'');assert.equal(await sel('launch-shortcuts').isVisible(),true);
  assert.equal(await p.locator('#launch-shortcuts details[open]').count(),0);
  const ids=['f-valor','f-local','f-categoria','f-pagamento','f-data','f-pessoa'];
  const rects=await p.evaluate(ids=>ids.map(id=>{const r=document.getElementById(id).getBoundingClientRect();return {top:r.top,left:r.left,right:r.right};}),ids);
  for(let i=1;i<rects.length;i++)assert.ok(rects[i].top>rects[i-1].top||Math.abs(rects[i].top-rects[i-1].top)<2&&rects[i].left>rects[i-1].left,JSON.stringify({width,rects}));
  assert.ok(rects.every(r=>r.right<=width+1));assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  assert.ok(await sel('f-valor').evaluate(e=>e.getBoundingClientRect().bottom<innerHeight-64),'amount above footer');
  if(process.env.LAUNCH_SCREENSHOTS)await p.screenshot({path:'/tmp/finance-launch-compact-'+width+'-'+space+'.png',fullPage:true});
  await sel('f-valor').focus();for(const id of ids.slice(1,5)){await p.keyboard.press('Tab');assert.equal(await focus(),id);}
  await sel('f-valor').fill('35,40');await sel('f-local').fill('Rascunho fixture');await sel('f-categoria').selectOption('Mercado');
  // An intentional space switch keeps the draft fields but retains existing card/person scope guards.
  await p.locator('[data-espaco="'+other+'"]').click();await p.waitForFunction(target=>appPronto&&spaceTipo===target,other);
  assert.equal(await sel('f-valor').inputValue(),'35,40');assert.equal(await sel('f-local').inputValue(),'Rascunho fixture');assert.equal(await sel('f-categoria').inputValue(),'Mercado');
  await p.locator('[data-espaco="'+space+'"]').click();await p.waitForFunction(target=>appPronto&&spaceTipo===target,space);
  assert.equal(await sel('f-local').inputValue(),'Rascunho fixture');
  // Fictitious favorite fills only the form. No remote preference writes.
  await p.evaluate(()=>{financePreferences={favoritos:[{id:'test',local:'Mercado favorito fixture',valor:25,categoria:'Mercado'}]};renderFavorites();});
  await p.locator('.favorite-panel summary').click();await p.getByRole('button',{name:/Mercado favorito fixture/}).click();assert.equal(await sel('f-local').inputValue(),'Mercado favorito fixture');assert.equal(await focus(),'f-valor');assert.equal(await p.locator('.favorite-panel').getAttribute('open'),null);
  await p.locator('#finance-voice summary').click();await sel('finance-voice-text').fill('45,90 compra fictícia via crédito');await p.locator('#finance-voice [data-apply]').click();
  assert.equal(await sel('f-local').inputValue(),'compra fictícia');assert.equal(await sel('f-pagamento').inputValue(),'Crédito');assert.equal(await sel('gasto-cartao-field').isVisible(),true);assert.equal(await focus(),'f-valor');
  await p.locator('.launch-telegram summary').click();assert.equal(await sel('btn-tg-lancar').getAttribute('href'),'https://t.me/sodotarpfinance_bot');assert.equal(await sel('btn-tg-lancar').isVisible(),true);assert.equal(await sel('f-local').inputValue(),'compra fictícia');
  assert.deepEqual(errors,[]);console.log('PASS',width,space,'primary DOM/visual/tab order, draft survives space switch, shortcuts collapsed, fixture favorite and voice credit control, Telegram link');await ctx.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
