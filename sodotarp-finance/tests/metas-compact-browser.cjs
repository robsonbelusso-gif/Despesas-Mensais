// Actual metas.html, synthetic local fixtures only; all external requests blocked.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  for(const width of [320,390,1280])for(const space of ['pessoal','casal']){
   const ctx=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
   await ctx.route('**/*',async r=>{
    const u=new URL(r.request().url());if(u.hostname!=='finance.test')return r.abort();
    const f=u.pathname.slice(1)||'index.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});
    const a=path.resolve(root,f);if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return r.fulfill({status:404,body:''});await r.fulfill({path:a});
   });
   const other=space==='pessoal'?'casal':'pessoal',txKey=space==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1',metaKey='seiva-casal-metas-v1';
   const day=new Date().toISOString().slice(0,10);
   await ctx.addInitScript(({space,other,metaKey,txKey,day})=>{if(!sessionStorage.getItem('metas-fixture')){localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('metas-fixture','yes');localStorage.setItem(metaKey,JSON.stringify({[space]:{},[other]:{Mercado:345}}));localStorage.setItem(txKey,JSON.stringify([{id:'expense-fixture',local:'Mercado fictício',categoria:'Mercado',espaco:space,data:day,valor:85,pagamento:'Pix',cartao:'Não se aplica',pessoa:'Pessoa fictícia',origem:'App',kind:'expense',historico:false}]));}},{space,other,metaKey,txKey,day});
   const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   const go=async()=>{await page.goto('https://finance.test/metas.html');await page.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto);};
   const visible=page.locator('.budget-card:visible');
   const input=c=>page.locator('.meta-input[data-cat="'+c+'"]');
   const filter=page.locator('#budget-filter'), picker=page.locator('#budget-open-add'),save=page.locator('#btn-salvar-metas');
   const checkWidth=async()=>{const sizes=await page.evaluate(()=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth,controls:[...document.querySelectorAll('#budget-summary,#budget-add-panel,#metas-list .budget-card')].filter(n=>!n.hidden).map(n=>n.getBoundingClientRect().right)}));assert.ok(sizes.scroll<=sizes.viewport+2&&sizes.controls.every(x=>x<=sizes.viewport+2),JSON.stringify(sizes));};
   const snapshot=()=>page.evaluate(({metaKey,txKey})=>({meta:JSON.parse(localStorage.getItem(metaKey)),tx:localStorage.getItem(txKey)}),{metaKey,txKey});
   const configure=async(category,search)=>{await picker.click();assert.equal(await page.locator('#budget-add-panel').isVisible(),true);await page.locator('#budget-search').fill(search);await page.locator('#budget-category').selectOption(category);await page.locator('#budget-add').click();assert.equal(await input(category).isVisible(),true);assert.equal(await input(category).evaluate(e=>e===document.activeElement),true);};
   await go();assert.equal(await visible.count(),0);assert.match(await page.locator('#budget-empty').innerText(),/Nenhum limite cadastrado/);assert.equal(await save.isVisible(),false);await checkWidth();
   const before=await snapshot();if(process.env.METAS_SCREENSHOTS)await page.screenshot({path:'/tmp/metas-compact-empty-'+width+'-'+space+'.png',fullPage:true});
   await configure('Mercado','merc');await input('Mercado').fill('100,00');await save.click();await page.getByText('Limites salvos.',{exact:false}).waitFor();assert.equal(await visible.count(),1);assert.equal(await input('Mercado').inputValue(),'100,00');
   assert.equal(await visible.first().getAttribute('data-state'),'warn');assert.match(await page.locator('#budget-summary').innerText(),/1 em alerta/);await checkWidth();
   await configure('Casa','casa');await input('Casa').fill('0,00');await save.click();await page.getByText('Limites salvos.',{exact:false}).waitFor();assert.equal(await visible.count(),2);
   await filter.selectOption('alerts');assert.equal(await visible.count(),1);
   await filter.selectOption('all');assert.ok(await visible.count()>10);await filter.selectOption('defined');assert.equal(await visible.count(),2);
   await input('Mercado').fill('80,00');await save.click();await page.getByText('Limites salvos.',{exact:false}).waitFor();assert.equal(await page.locator('.budget-card[data-state="over"]:visible').count(),1);
   await input('Casa').fill('');await save.click();await page.getByText('Limites salvos.',{exact:false}).waitFor();assert.equal(await visible.count(),1);
   await go();assert.equal(await visible.count(),1);assert.equal(await input('Mercado').inputValue(),'80,00');assert.equal(await input('Casa').isVisible(),false);
   const after=await snapshot();assert.deepEqual(after.meta,{[space]:{Mercado:80},[other]:{Mercado:345}});assert.equal(after.tx,before.tx);
   await page.evaluate(({metaKey,space})=>{const data=JSON.parse(localStorage.getItem(metaKey));data[space]['Categoria histórica']=17.25;localStorage.setItem(metaKey,JSON.stringify(data));},{metaKey,space});
   await go();assert.equal(await visible.count(),2);assert.equal(await input('Categoria histórica').inputValue(),'17,25');assert.deepEqual(errors,[]);
   await checkWidth();if(process.env.METAS_SCREENSHOTS)await page.screenshot({path:'/tmp/metas-compact-ready-'+width+'-'+space+'.png',fullPage:true});console.log('PASS  '+width+' '+space+'  empty, populated, search, add, edit, remove, zero limit, alerts, save/reload, separate spaces, no expense changes');await ctx.close();
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
