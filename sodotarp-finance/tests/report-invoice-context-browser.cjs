// Actual Report/Dashboard/Card pages. Synthetic local fixtures, external requests blocked.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const tx=(space,id,data,value,payment,card='',extra={})=>({id,data,valor:value,local:id,categoria:'Casa',pagamento:payment,cartao:card,pessoa:'Usuário',espaco:space,kind:'expense',origem:'App',...extra});
const card=(space,id,name,closing=null,due=null)=>({id,espaco:space,nome:name,banco:'Banco fictício',pessoa:'Usuário',fechamento_dia:closing,vencimento_dia:due});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
 for(const width of [320,390,1280])for(const space of ['pessoal','casal']){
  const ctx=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block',locale:'pt-BR'});
  await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.hostname!=='finance.test')return r.abort();const f=u.pathname.slice(1)||'index.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});const a=path.resolve(root,f);if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return r.fulfill({status:404,body:''});await r.fulfill({path:a});});
  const other=space==='pessoal'?'casal':'pessoal',key=space==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1',otherkey=other==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1';
  const transactions=[tx(space,'Pix fictício','2026-12-04',100,'Pix'),tx(space,'Compra próxima fatura','2026-12-21',50,'Crédito','Cartão ciclo',{fatura_confirmada_mes:'2027-01'}),tx(space,'Compra mês atual','2026-12-02',30,'Crédito','Cartão ciclo',{fatura_confirmada_mes:'2026-12'}),tx(space,'Compra sem ciclo','2026-12-05',7,'Crédito','Cartão sem ciclo'),tx(space,'Compra antiga','2026-11-03',25,'Crédito','Cartão ciclo',{fatura_confirmada_mes:'2026-11'}),tx(space,'Compra parcelada vinculada','2026-12-19',90,'Crédito','Cartão ciclo'),tx(space,'Registro correspondente','2026-12-10',25,'Pix')];
  const cards=[card(space,'card-cycle','Cartão ciclo',20,19),card(space,'card-unknown','Cartão sem ciclo'),card(other,'other-card','Cartão outro espaço',15,2)];
  const bills=[{id:'program',espaco:space,descricao:'Programada fictícia',categoria_gasto:'Casa',classe:'Fixa',categoria:'Única',valor_parcela:20,valor_total:20,inicio_mes:'2026-12',dia:15,forma_pagamento:'Crédito',conta_pagamento:'Cartão ciclo',ativa:true},{id:'paid',espaco:space,descricao:'Baixa fictícia',categoria_gasto:'Casa',classe:'Extra',categoria:'Única',valor_parcela:40,valor_total:40,inicio_mes:'2026-12',dia:15,forma_pagamento:'Pix',ativa:true},{id:'linked',espaco:space,descricao:'Compra parcelada vinculada',categoria_gasto:'Casa',classe:'Extra',categoria:'Parcelado',valor_parcela:30,valor_total:90,parcelas_total:3,parcelas:3,inicio_mes:'2027-01',dia:19,forma_pagamento:'Crédito',conta_pagamento:'Cartão ciclo',compra_lancamento_id:'Compra parcelada vinculada',data_gasto:'2026-12-19',ativa:true},{id:'matched',espaco:space,descricao:'Registro correspondente',categoria_gasto:'Casa',classe:'Extra',categoria:'Única',valor_parcela:25,valor_total:25,inicio_mes:'2026-12',dia:10,forma_pagamento:'Pix',ativa:true}];
  const payments=[{id:'payment',conta_id:'paid',espaco:space,mes:'2026-12',valor_pago:40,forma_registrada:'Pix',pago_em:'2026-11-30T12:00:00Z'},{id:'payment-match',conta_id:'matched',espaco:space,mes:'2026-12',valor_pago:25,forma_registrada:'Pix',pago_em:'2026-12-10T12:00:00Z'}];
  await ctx.addInitScript(({space,key,transactions,otherkey,otherTx,cards,bills,payments})=>{if(!sessionStorage.getItem('scope-fixture')){localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('scope-fixture','yes');localStorage.setItem(key,JSON.stringify(transactions));localStorage.setItem(otherkey,JSON.stringify(otherTx));localStorage.setItem('seiva-casal-cartoes-v1',JSON.stringify(cards));localStorage.setItem('seiva-casal-contas-v1',JSON.stringify(bills));localStorage.setItem('seiva-casal-contas-pag-v1',JSON.stringify(payments));}},{space,key,transactions,otherkey,otherTx:[tx(other,'Gasto outro espaço','2026-12-03',555,'Crédito','Cartão outro espaço')],cards,bills,payments});
  const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.dismiss());
  await p.clock.install({time:new Date('2026-12-22T12:00:00Z')});
  const sel=id=>p.locator('#'+id),go=async page=>{await p.goto('https://finance.test/'+page,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto);};
  const snapshot=()=>p.evaluate(({key,otherkey})=>[key,otherkey,'seiva-casal-cartoes-v1','seiva-casal-contas-v1','seiva-casal-contas-pag-v1'].map(k=>localStorage.getItem(k)),{key,otherkey});
  const size=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await go('relatorio.html?mes=2026-12');const before=await snapshot();
  assert.match(await sel('rel-total').innerText(),/342,00/);assert.match(await sel('rel-ant').innerText(),/25,00/);
  assert.match(await p.locator('.report-clean-head').innerText(),/Compras e despesas registradas/);
  assert.equal(await sel('report-open-commitments').getAttribute('href'),'index.html?resumo=2026-12#dashboard-monthly');
  assert.equal(await sel('report-open-accounts').getAttribute('href'),'contas.html?mes=2026-12');
  assert.equal(await p.locator('#dashboard-filters').isVisible(),true);assert.equal(await sel('dash-categoria').isVisible(),true);
  const payment=p.locator('.report-detail-row').filter({hasText:'Baixa fictícia'});assert.match(await payment.innerText(),/competência/);assert.match(await payment.innerText(),/40,00/);assert.match(await payment.innerText(),/não identifica quem pagou/);
  const purchase=p.locator('.report-detail-row').filter({hasText:'Compra próxima fatura'});assert.match(await purchase.innerText(),/Lançado em 21\/12\/2026/);assert.match(await purchase.innerText(),/não comprova quitação/);
  const parcelada=p.locator('.report-detail-row').filter({hasText:'Compra parcelada vinculada'});assert.equal(await parcelada.count(),1);assert.match(await parcelada.innerText(),/Compra vinculada às parcelas/);assert.match(await parcelada.innerText(),/90,00/);
  const correspondente=p.locator('.report-detail-row').filter({hasText:'Registro correspondente'});assert.equal(await correspondente.count(),1);assert.match(await correspondente.innerText(),/correspondente à baixa · contado uma vez/);
  await sel('dash-pagamento').selectOption('Crédito');assert.match(await sel('rel-total').innerText(),/177,00/);await sel('report-clear-filters').click();assert.match(await sel('rel-total').innerText(),/342,00/);await size();
  if(process.env.CONTEXT_SCREENSHOTS)await p.screenshot({path:'/tmp/finance-context-report-'+width+'-'+space+'.png'});
  await sel('report-open-commitments').click();await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto&&document.getElementById('dashboard-planned-month')?.value==='2026-12');
  assert.equal(await sel('dashboard-scope-label').innerText(),'Compromissos e pagamentos do mês');assert.equal(await sel('dashboard-open-report').getAttribute('href'),'relatorio.html?mes=2026-12');
  // Assert dashboard amount maps exactly to its unchanged model rather than compare report totals.
  const summary=await p.evaluate(()=>{const m='2026-12',input=overviewProjectionInput(m),projection=buildDashboardProjection(input);const status=dashboardMonthPayments({...input,today:todayISO(),decisions:Store.reconciliacoes||[],workspaceId:Store.space?.workspaceId});return [brl((projection.month.cents-projection.month.sharedCents)/100),brl(status.paid/100),brl(status.open/100)];});
  for(const [index,name]of ['spend-total','outflow','due'].entries())assert.equal(await p.locator('[data-overview="'+name+'"] .value').innerText(),summary[index]);
  assert.notEqual(summary[0],await p.evaluate(()=>brl(realizedMonth('2026-12').total)));await size();
  await go('cartoes.html');const invoices=sel('invoice-list'),wallet=sel('wallet-details');
  assert.equal(await wallet.getAttribute('open'),null);assert.equal(await sel('cartao-form').isVisible(),false);
  assert.match(await sel('invoice-overview').innerText(),/quitação da fatura não é confirmada/);
  const cycle=invoices.locator('.invoice-card').filter({has:p.getByRole('heading',{name:'Cartão ciclo',exact:true})});
  assert.equal(await cycle.locator('[data-invoice-month="2026-12"]').isVisible(),true);assert.equal(await cycle.locator('[data-invoice-month="2027-01"]').isVisible(),true);
  assert.equal(await cycle.locator('[data-invoice-month="2026-11"]').isVisible(),false);assert.equal(await cycle.locator('[data-invoice-month="2027-02"]').isVisible(),false);
  assert.match(await cycle.locator('[data-invoice-month="2026-12"]').innerText(),/50,00/);assert.match(await cycle.locator('[data-invoice-month="2027-01"]').innerText(),/100,00/);
  assert.match(await invoices.locator('.invoice-card').filter({hasText:'Cartão sem ciclo'}).innerText(),/Sem ciclo completo/);assert.doesNotMatch(await invoices.innerText(),/Cartão outro espaço/);
  assert.match(await sel('invoice-review-list summary').innerText(),/Compras para conferir/);await size();
  if(process.env.CONTEXT_SCREENSHOTS)await p.screenshot({path:'/tmp/finance-context-cards-'+width+'-'+space+'.png',fullPage:true});
  await cycle.getByText('Vencimentos anteriores',{exact:false}).click();assert.equal(await cycle.locator('[data-invoice-month="2026-11"]').isVisible(),true);
  await cycle.getByText('Outros vencimentos futuros',{exact:false}).click();assert.equal(await cycle.locator('[data-invoice-month="2027-02"]').isVisible(),true);
  await sel('invoice-next-month').click();await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto&&document.querySelector('#invoice-next-month')?.getAttribute('aria-current')==='page');assert.match(await invoices.innerText(),/Compra próxima fatura/);
  assert.equal(await invoices.locator('[data-invoice-month="2026-12"]').count(),0);
  await p.locator('#invoice-month-selector summary').click();await sel('invoice-month-input').fill('2026-11');await p.locator('#invoice-month-selector button[type=submit]').click();await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto&&document.querySelector('[data-invoice-month="2026-11"]'));assert.match(await invoices.innerText(),/Compra antiga/);
  await sel('invoice-wallet-link').click();assert.equal(await wallet.getAttribute('open'),'');assert.equal(await sel('cartao-form').isVisible(),true);assert.equal(await sel('cartoes-list').locator('.payment-account-card').count(),2);
  await p.getByRole('button',{name:'Editar Cartão ciclo',exact:true}).click();assert.equal(await sel('f-cartao-nome').inputValue(),'Cartão ciclo');assert.equal(await sel('f-cartao-fechamento').inputValue(),'20');assert.equal(await sel('cartao-cancel').isVisible(),true);await sel('cartao-cancel').click();
  await go('cartoes.html?editCard=card-cycle');assert.equal(await wallet.getAttribute('open'),'');assert.equal(await sel('f-cartao-nome').inputValue(),'Cartão ciclo');await size();
  await go('cartoes.html#invoice-settings');assert.equal(await wallet.getAttribute('open'),'');assert.equal(await sel('invoice-settings').isVisible(),true);
  await go('cartoes.html?visao=compras&fatura=2026-12&espaco='+space+'&resumo=2026-12');assert.equal(await sel('invoice-movements').isVisible(),true);assert.equal(await sel('invoice-overview').isVisible(),false);assert.equal(await wallet.isVisible(),false);assert.match(await sel('invoice-movements-body').innerText(),/não confirma quitação/);
  assert.deepEqual(await snapshot(),before);
  await go('cartoes.html#carteira');assert.equal(await wallet.getAttribute('open'),'');await p.evaluate(()=>{nomesDoEspaco=['Usuário'];fillCartaoPessoaOptions();});
  await sel('f-cartao-nome').fill('Cartão novo fictício');await sel('f-cartao-banco').fill('Banco fictício');await sel('f-cartao-pessoa').selectOption('Usuário');await sel('f-cartao-fechamento').fill('20');await sel('cartao-submit').click();assert.match(await sel('cartoes-msg').innerText(),/fechamento e vencimento juntos/);assert.deepEqual(await snapshot(),before);
  await sel('f-cartao-vencimento').fill('19');await sel('cartao-submit').click();await p.waitForFunction(()=>JSON.parse(localStorage.getItem('seiva-casal-cartoes-v1')).some(c=>c.nome==='Cartão novo fictício'));
  const edited=await snapshot();assert.deepEqual(edited.slice(0,2),before.slice(0,2));assert.deepEqual(edited.slice(3),before.slice(3));assert.ok(JSON.parse(edited[2]).some(c=>c.nome==='Cartão novo fictício'&&c.fechamento_dia===20&&c.vencimento_dia===19&&c.espaco===space));
  // Empty workspace fixture, not a user workspace: registration is still reachable.
  await p.evaluate(({key,otherkey})=>[key,otherkey,'seiva-casal-cartoes-v1','seiva-casal-contas-v1','seiva-casal-contas-pag-v1'].forEach(k=>localStorage.removeItem(k)),{key,otherkey});
  await go('cartoes.html?fixture=empty');assert.match(await invoices.innerText(),/Sem faturas identificadas/);assert.equal(await wallet.getAttribute('open'),null);await sel('invoice-wallet-link').click();assert.equal(await sel('cartao-form').isVisible(),true);await size();
  assert.deepEqual(errors,[]);console.log('PASS',width,space,'report scope and filter totals, dashboard values unchanged, current/next invoices incl passed due date, earlier/future collapsed, estimated/no cycle, wallet edit/cancel/anchors and synthetic registration, no expense/payment writes');await ctx.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
