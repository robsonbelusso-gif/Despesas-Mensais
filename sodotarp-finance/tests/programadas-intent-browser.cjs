// Actual Programadas page, synthetic local records only; no external network or payments.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
 for(const width of [320,390,1280])for(const space of ['pessoal','casal']){
  const ctx=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block',locale:'pt-BR'});
  await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.hostname!=='finance.test')return r.abort();const f=u.pathname.slice(1)||'index.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});const a=path.resolve(root,f);if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return r.fulfill({status:404,body:''});await r.fulfill({path:a});});
  await ctx.addInitScript(({space})=>{if(!sessionStorage.getItem('programadas-fixture')){localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('programadas-fixture','yes');}},{space});
  const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.dismiss());
  const sel=id=>p.locator('#'+id),intent=sel('conta-intencao'),save=sel('conta-submit-btn'),cat=sel('f-conta-gasto-categoria');
  const go=async page=>{await p.goto('https://finance.test/'+page,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto);};
  const storage=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('seiva-casal-contas-v1')||'[]'));
  const ledger=()=>p.evaluate(()=>['seiva-casal-contas-pag-v1','seiva-casal-pessoal-v1','seiva-casal-novos-v1'].map(k=>localStorage.getItem(k)));
  const size=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  const type=(id)=>sel('f-conta-'+id).inputValue();
  const fill=async(name,amount,month='2027-01')=>{await sel('f-conta-desc').fill(name);await sel('f-conta-total').fill(amount);await cat.selectOption('Casa');await sel('f-conta-forma').selectOption('Pix');await sel('f-conta-dia').fill('31');await sel('f-conta-inicio').fill(month);if(space==='casal')await sel('f-conta-split').fill('35');};
  const finish=async(n)=>{await save.click();await p.waitForFunction(n=>JSON.parse(localStorage.getItem('seiva-casal-contas-v1')||'[]').length===n,n);await p.waitForFunction(()=>document.getElementById('conta-intencao').value==='');assert.equal(await cat.inputValue(),'');};
  await go('despesas-fixas.html');await size();assert.equal(await sel('despesas-cadastradas').evaluate(e=>e.compareDocumentPosition(document.getElementById('cadastro-conta'))&Node.DOCUMENT_POSITION_FOLLOWING),4);
  await p.getByRole('link',{name:'Nova despesa',exact:true}).click();assert.equal(new URL(p.url()).hash,'#cadastro-conta');assert.equal(await intent.inputValue(),'');assert.equal(await intent.evaluate(e=>e.required),true);assert.equal(await sel('conta-classificacao').getAttribute('open'),null);
  await intent.focus();await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement.id),'f-conta-desc');await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement.id),'f-conta-total');
  const ledgerBefore=await ledger();await fill('Tentativa sem tipo','42,00');await save.click();assert.equal((await storage()).length,0);assert.equal(await intent.evaluate(e=>e.validity.valueMissing),true);await sel('conta-cancel-edit').click();
  await intent.selectOption('fixed');assert.equal(await type('classe'),'Fixa');assert.equal(await type('categoria'),'Única');assert.match(await sel('conta-valor-label').innerText(),/mensal/i);assert.equal(await sel('conta-recorrente-row').isVisible(),false);assert.equal(await sel('f-conta-parcelas-row').isVisible(),false);
  await fill('Fixa fictícia','100,00');
  // Simulate a missing/stale presentation helper; form must fail closed, not create a default recurring bill.
  await p.evaluate(()=>{window.fixtureConfirm=FinanceProgramadasUX.confirmed;FinanceProgramadasUX.confirmed=()=>false;});await save.click();assert.match(await sel('conta-msg').innerText(),/Escolha o tipo/);assert.equal((await storage()).length,0);await p.evaluate(()=>{FinanceProgramadasUX.confirmed=fixtureConfirm;});
  await finish(1);
  await intent.selectOption('variable');assert.equal(await type('classe'),'Variável');assert.equal(await type('categoria'),'Única');assert.equal(await sel('f-conta-recorrente').isChecked(),true);assert.match(await sel('conta-valor-label').innerText(),/inicial/i);
  await fill('Variável fictícia','120,00');assert.match(await sel('conta-recorrente-nota').innerText(),/Fevereiro de 2027/i);await finish(2);
  await intent.selectOption('single');assert.equal(await type('classe'),'Extra');assert.equal(await type('categoria'),'Única');assert.equal(await sel('f-conta-recorrente').isChecked(),false);await fill('Única fictícia','80,00');await finish(3);
  await intent.selectOption('installment');assert.equal(await type('classe'),'Extra');assert.equal(await type('categoria'),'Parcelado');assert.match(await sel('conta-valor-label').innerText(),/total da compra/i);assert.equal(await sel('f-conta-parcelas-row').isVisible(),true);assert.equal(await sel('conta-compra-fields').isVisible(),true);
  await fill('Parcelada fictícia','100,00');await sel('f-conta-parcelas').fill('3');await p.locator('.installment-schedule summary').click();assert.match(await p.locator('.installment-schedule').innerText(),/31\/01\/2027.*33,33.*28\/02\/2027.*33,33.*31\/03\/2027.*33,34/s);if(process.env.PROGRAMADAS_SCREENSHOTS)await p.screenshot({path:'/tmp/programadas-intencao-'+width+'-'+space+'.png',fullPage:true});await finish(4);
  const rows=await storage();assert.equal(rows.length,4);
  const fixed=rows.find(c=>c.descricao==='Fixa fictícia'),variable=rows.find(c=>c.descricao==='Variável fictícia'),single=rows.find(c=>c.descricao==='Única fictícia'),installment=rows.find(c=>c.descricao==='Parcelada fictícia');
  assert.deepEqual([fixed.classe,fixed.categoria,fixed.valor_total,fixed.recorrencia_variavel_desde],['Fixa','Única',100,null]);
  assert.deepEqual([variable.classe,variable.categoria,variable.valor_total,variable.recorrencia_variavel_desde],['Variável','Única',120,'2027-02']);
  assert.deepEqual([single.classe,single.categoria,single.valor_total,single.recorrencia_variavel_desde],['Extra','Única',80,null]);
  assert.deepEqual([installment.classe,installment.categoria,installment.valor_total,installment.parcelas_total,installment.valor_parcela,installment.recorrencia_variavel_desde,installment.compra_lancamento_id],['Extra','Parcelado',100,3,33.33,null,null]);assert.ok(rows.every(c=>c.split_pct===(space==='casal'?35:50)));
  // Preserve prior classifications: an old Variável avulsa stays Variável, not remapped to Extra.
  await p.evaluate(id=>{const c=contas.find(c=>c.id===id);c.classe='Variável';Store.contas.find(c=>c.id===id).classe='Variável';renderMonthlyAccounts();},single.id);
  const card=p.locator('.monthly-account-card').filter({hasText:'Única fictícia'});await card.getByRole('button',{name:'Editar',exact:true}).click();assert.equal(await intent.inputValue(),'single');assert.equal(await intent.isDisabled(),true);assert.equal(await type('classe'),'Variável');assert.equal(await sel('conta-classificacao').getAttribute('open'),'');
  await sel('f-conta-desc').fill('Única fictícia revisada');await save.click();await p.waitForFunction(()=>JSON.parse(localStorage.getItem('seiva-casal-contas-v1')||'[]').some(c=>c.descricao==='Única fictícia revisada'));assert.equal((await storage()).find(c=>c.id===single.id).classe,'Variável');
  const fixedCard=p.locator('.monthly-account-card').filter({hasText:'Fixa fictícia'});await fixedCard.getByRole('button',{name:'Editar',exact:true}).click();assert.equal(await intent.inputValue(),'fixed');assert.equal(await intent.isDisabled(),true);assert.equal(await sel('conta-fixa-vigencia-row').isVisible(),true);await sel('f-conta-total').fill('101,00');assert.equal(await sel('f-conta-fixa-vigencia').evaluate(e=>e.required),true);await sel('conta-cancel-edit').click();assert.equal((await storage()).find(c=>c.id===fixed.id).valor_total,100);
  await intent.selectOption('installment');await sel('f-conta-forma').selectOption('Crédito');assert.match(await sel('conta-pagamento-label').innerText(),/Cartão/);assert.equal(await sel('conta-cartao-ajuda').isVisible(),true);assert.equal(await sel('conta-ciclo-cartao').isVisible(),true);await sel('f-conta-forma').selectOption('Pix');assert.equal(await sel('conta-cartao-ajuda').isVisible(),false);assert.equal(await sel('conta-ciclo-cartao').isVisible(),false);await sel('conta-cancel-edit').click();
  // Existing manual controls remain available, and changing only the choices makes no persistent data mutation.
  await intent.selectOption('single');await p.locator('#conta-classificacao summary').click();await sel('f-conta-classe').selectOption('Variável');assert.equal(await intent.inputValue(),'single');await sel('f-conta-recorrente').check();assert.equal(await intent.inputValue(),'variable');await sel('conta-cancel-edit').click();assert.equal(await intent.inputValue(),'');assert.equal((await storage()).length,4);
  await go('despesas-fixas.html?fixture=reload#cadastro-conta');assert.equal(await intent.inputValue(),'');assert.equal(await intent.isDisabled(),false);await size();
  const anchor=await sel('cadastro-conta').evaluate(e=>({top:e.getBoundingClientRect().top,scroll:scrollY}));assert.ok(anchor.scroll>0&&anchor.top<844,JSON.stringify(anchor));
  if(process.env.PROGRAMADAS_SCREENSHOTS)await p.screenshot({path:'/tmp/programadas-anchor-'+width+'-'+space+'.png'});
  assert.deepEqual(await ledger(),ledgerBefore,'no expense or payment records changed');
  assert.deepEqual(errors,[]);console.log('PASS',width,space,'four explicit types, conditional labels/fields, no implicit commitment, exact amounts/recurrence, preserved legacy type and split, calendar, no payment/ledger changes');await ctx.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
