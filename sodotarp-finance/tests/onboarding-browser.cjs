// Actual local app entry points, synthetic storage only; every external request blocked.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const record=(space)=>({id:'fixture-expense',local:'Mercado fictício',categoria:'Mercado',espaco:space,data:'2026-12-20',valor:42.5,pagamento:'Pix',cartao:'Não se aplica',pessoa:'Pessoa fictícia',origem:'App',kind:'expense',historico:false});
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
   const key=space==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1';
   await ctx.addInitScript(({space})=>{if(!sessionStorage.getItem('onboarding-fixture')){localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('onboarding-fixture','yes');}},{space});
   const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   const go=async(route)=>{await page.goto('https://finance.test/'+route);await page.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto,{timeout:15000});};
   await go('index.html');
   assert.equal(await page.locator('#tour-overlay').count(),0,'no automatic tour');
   await page.locator('#primeiros-passos').waitFor({state:'visible'});
   assert.equal(await page.locator('#onboarding-list li').count(),5);
   assert.equal(await page.locator('#dashboard-visuals').isVisible(),false);
   assert.equal(await page.locator('#onboarding-empty').isVisible(),true);
   assert.equal(await page.locator('#dashboard-planned-totals .kpi').count()>0,true);
   assert.match(await page.locator('#onboarding-list li').nth(1).innerText(),space==='pessoal'?/Cadastre suas entradas/:/Cadastre entradas no Pessoal/);
   const edge=await page.evaluate(()=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth,list:document.querySelector('#onboarding-list').getBoundingClientRect().right}));assert.ok(edge.scroll<=edge.viewport+2&&edge.list<=edge.viewport+2,JSON.stringify(edge));
   const before=await page.evaluate(key=>localStorage.getItem(key),key);
   await page.locator('#onboarding-dismiss').click();
   const separate=await page.evaluate(()=>{const base={space:'casal',workspace:'another-fixture',user:'other-fixture',ready:true,linked:true,counts:{}};return [FinanceOnboarding.model(base).guide,FinanceOnboarding.model({...base,ready:false}).guide,FinanceOnboarding.model({...base,ready:false}).empty,FinanceOnboarding.model({...base,linked:false}).guide,FinanceOnboarding.model({...base,linked:false}).empty]});
   assert.deepEqual(separate,[true,false,false,false,false],'other-space independence and unconfirmed/offline or unlinked guard');
   assert.equal(await page.locator('#primeiros-passos').isVisible(),false);assert.equal(await page.locator('#onboarding-empty').isVisible(),true);
   await go('index.html');assert.equal(await page.locator('#primeiros-passos').isVisible(),false,'dismissal persists');
   await page.locator('#onboarding-reopen').click();await page.locator('#primeiros-passos').waitFor();assert.equal(await page.evaluate(()=>document.activeElement.id),'onboarding-heading');
   await page.locator('#onboarding-done').click();assert.equal(await page.locator('#primeiros-passos').isVisible(),false);
   assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),before,'no financial storage writes');
   await go('ajuda.html');
   assert.equal(await page.locator('#tour-overlay').count(),0);
   await page.locator('#btn-ver-tour').click();await page.locator('#tour-overlay').waitFor();
   assert.match(await page.locator('#tour-overlay').innerText(),/Passo 1 de 32/);
   assert.equal(await page.locator('#tour-overlay[role=dialog][aria-modal=true]').count(),1);
   await page.locator('#tour-pular').focus();await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'tour-proximo');
   await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'tour-pular');
   await page.keyboard.press('Escape');assert.equal(await page.locator('#tour-overlay').count(),0);assert.equal(await page.evaluate(()=>document.activeElement.id),'btn-ver-tour');
   await page.locator('#btn-ver-tour').click();await page.locator('#tour-proximo').click();await page.waitForURL('**/index.html?tour=1');await page.locator('#tour-overlay').waitFor();assert.match(await page.locator('#tour-overlay').innerText(),/Passo 2 de 32/);await page.locator('#tour-pular').click();
   assert.equal(await page.locator('#tour-overlay').count(),0);
   await go('ajuda.html');await page.getByRole('link',{name:'Retomar primeiros passos'}).click();await page.locator('#primeiros-passos').waitFor();
   // Inject fictitious populated storage solely as fixture, then reload.
   await page.evaluate(({key,record})=>{localStorage.setItem(key,JSON.stringify([record]));for(let i=localStorage.length-1;i>=0;i--){const k=localStorage.key(i);if(k.startsWith('sodotarp-finance-first-steps-v1:'))localStorage.removeItem(k);}},{key,record:record(space)});
   await go('index.html');
   assert.equal(await page.locator('#primeiros-passos').isVisible(),false,'existing populated workspace skips checklist');
   assert.equal(await page.locator('#onboarding-empty').isVisible(),false);
   assert.equal(await page.locator('#dashboard-visuals').isVisible(),true);
   await page.locator('#dashboard-category').selectOption('Mercado');
   assert.equal(await page.locator('#dashboard-visuals').isVisible(),true);
   // Checklist is always accessible explicitly, no changes to financial data.
   await go('index.html#primeiros-passos');await page.locator('#primeiros-passos').waitFor();
   assert.equal(await page.locator('#primeiros-passos').isVisible(),true);
   assert.equal(await page.locator('#onboarding-list li').nth(3).getAttribute('data-done'),'true');
   assert.deepEqual(errors,[]);
   console.log('PASS viewport',width,space,'empty/populated, checklist, dismissal, restart, tour, focus, category');await ctx.close();
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
