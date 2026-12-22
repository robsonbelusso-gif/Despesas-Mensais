// Actual Histórico page, local synthetic records only; external requests blocked.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const fixture=(space,id,date,category,method,local,amount,historical=false)=>({id,data:date,local,categoria:category,pagamento:method,espaco:space,valor:amount,cartao:'Não se aplica',pessoa:'Usuário',origem:'App',kind:'expense',historico:historical});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
 for(const width of [320,390,1280])for(const space of ['pessoal','casal']){
  const ctx=await browser.newContext({viewport:{width,height:844},acceptDownloads:true,serviceWorkers:'block'});
  await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.hostname!=='finance.test')return r.abort();const f=u.pathname.slice(1)||'index.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});const a=path.resolve(root,f);if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return r.fulfill({status:404,body:''});await r.fulfill({path:a});});
  const other=space==='casal'?'pessoal':'casal',key=space==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1',otherKey=other==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1';
  const arr=[fixture(space,'one','2026-12-20','Mercado','Pix','Mercado fixture A',45),fixture(space,'two','2026-12-21','Casa','Dinheiro','Casa fixture B',80),fixture(space,'three','2026-11-19','Mercado','Pix','Mercado fixture C',60,true)];
  await ctx.addInitScript(({space,key,arr,otherKey,otherArr})=>{if(!sessionStorage.getItem('history-fixture')){localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('history-fixture','yes');localStorage.setItem(key,JSON.stringify(arr));localStorage.setItem(otherKey,JSON.stringify(otherArr));}},{space,key,arr,otherKey,otherArr:[fixture(other,'other','2026-10-01','Animais','Pix','Outro espaço',555)]});
  const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.dismiss());
  const sel=id=>p.locator('#'+id),count=()=>p.locator('.expense-item').count(),data=()=>p.evaluate(({key,otherKey})=>[localStorage.getItem(key),localStorage.getItem(otherKey)],{key,otherKey});
  await p.goto('https://finance.test/lancamentos.html');await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto);
  const before=await data();assert.equal(await count(),3);assert.equal(await p.locator('#history-advanced[open],#history-totals[open],#history-data-tools[open]').count(),0);assert.equal(await sel('f-pessoa').isVisible(),false);assert.equal(await sel('history-trash-open').isVisible(),false);
  const actual=await p.evaluate(()=>({w:innerWidth,scroll:document.documentElement.scrollWidth,top:document.querySelector('.expense-item').getBoundingClientRect().top}));assert.ok(actual.scroll<=actual.w+2,JSON.stringify(actual));
  if(process.env.HISTORY_SCREENSHOTS)await p.screenshot({path:'/tmp/finance-history-compact-'+width+'-'+space+'.png',fullPage:true});
  await sel('f-mes').focus();await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement.id),'f-busca');await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement.id),'f-categoria-f');
  await sel('f-mes').selectOption('2026-12');assert.equal(await count(),2);
  await sel('f-busca').fill('Mercado fixture A');assert.equal(await count(),1);await sel('f-busca').fill('');
  await sel('f-categoria-f').selectOption('Mercado');assert.equal(await count(),1);
  await p.locator('#history-advanced summary').click();await sel('f-pagamento-f').selectOption('Dinheiro');assert.equal(await count(),0);assert.match(await sel('history-advanced-count').innerText(),/1 ativo/);
  await p.locator('#history-advanced summary').click();assert.equal(await sel('history-advanced-count').isVisible(),true);
  await sel('history-clear-filters').click();assert.equal(await count(),3);assert.equal(await sel('history-advanced-count').isVisible(),false);
  await p.locator('#history-advanced summary').click();await sel('history-record-type').selectOption('historico');assert.equal(await count(),1);await sel('history-record-type').selectOption('todos');
  await sel('history-sort').selectOption('oldest');assert.match(await p.locator('.expense-day-heading').first().innerText(),/19\/11\/2026/);
  await sel('history-jump').selectOption('2026-12-21');await sel('history-jump-go').click();assert.equal(await p.evaluate(()=>document.activeElement.dataset.expenseDay),'2026-12-21');
  await sel('history-clear-filters').click();assert.equal(await count(),3);assert.equal(await sel('history-sort').inputValue(),'recent');
  await p.locator('#history-totals summary').click();assert.match(await sel('list-expense-totals').innerText(),/185,00/);
  await p.locator('#history-data-tools > summary').click();const [d]=await Promise.all([p.waitForEvent('download'),sel('history-export-results').click()]);assert.match(fs.readFileSync(await d.path(),'utf8'),/Mercado fixture A/);
  await p.locator('#history-delete-tools summary').click();await sel('btn-limpar-novos').click();await sel('history-bulk-dialog').waitFor();await sel('history-bulk-cancel').click();assert.deepEqual(await data(),before,'cancel bulk deletion');
  await p.locator('#history-data-tools > summary').click();await p.locator('details[data-expense-id="one"] summary').click();assert.equal(await p.locator('[data-edit="one"]').isVisible(),true);assert.equal(await p.locator('[data-repeat="one"]').isVisible(),true);
  await p.locator('[data-del="one"]').click();assert.equal(await count(),3);assert.deepEqual(await data(),before,'cancel single deletion');
  await p.locator('[data-espaco="'+other+'"]').click();await p.waitForFunction(target=>appPronto&&spaceTipo===target,other);
  assert.equal(await count(),1);assert.equal(await sel('f-mes').inputValue(),'todos');assert.equal(await sel('f-mes').locator('option[value="2026-10"]').count(),1);assert.equal(await sel('f-mes').locator('option[value="2026-12"]').count(),0);assert.deepEqual(await data(),before);
  // Enable only synthetic auth for the real existing recycle dialog, no backend.
  const target=await p.evaluate(()=>{window.fixtureTrashCalls=[];Auth.getUserId=()=> 'fixture-user';Auth.client=async()=>({rpc:async(name,args)=>{fixtureTrashCalls.push({name,args});return {data:[],error:null};}});FinanceTools.init();FinanceReliability.init();initHistoryTrashShortcut();return Store.space.workspaceId;});
  await p.locator('#history-data-tools > summary').click();assert.equal(await sel('history-trash-open').isVisible(),true);await sel('history-trash-open').click();
  await p.locator('#finance-trash').getByText('Nenhum item disponível para recuperar.').waitFor();
  assert.deepEqual(await p.evaluate(()=>fixtureTrashCalls),[{name:'finance_lixeira',args:{p_workspace:target}}]);
  await p.locator('#finance-trash').getByRole('button',{name:'Fechar'}).click();assert.equal(await p.evaluate(()=>document.activeElement.id),'history-trash-open');
  assert.deepEqual(await data(),before);
  assert.deepEqual(errors,[]);console.log('PASS',width,space,'compact primary and advanced filters, active count, reset, totals, day jump, CSV, safe cancellation, separate workspace');await ctx.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
