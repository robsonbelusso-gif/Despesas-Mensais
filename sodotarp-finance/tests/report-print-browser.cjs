// Actual Report/Dashboard/Card pages. Synthetic local fixtures, external requests blocked.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright'),os=require('node:os'),{execFileSync}=require('node:child_process');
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
  const transactions=[tx(space,'Pix fictício','2026-12-04',100,'Pix','',{categoria:'Mercado',pessoa:'Usuário'}),tx(space,'Compra próxima fatura','2026-12-21',50,'Crédito','Cartão ciclo',{fatura_confirmada_mes:'2027-01'}),tx(space,'Compra mês atual','2026-12-02',30,'Crédito','Cartão ciclo',{fatura_confirmada_mes:'2026-12'}),tx(space,'Compra sem ciclo','2026-12-05',7,'Crédito','Cartão sem ciclo'),tx(space,'Compra antiga','2026-11-03',25,'Crédito','Cartão ciclo',{fatura_confirmada_mes:'2026-11'}),tx(space,'Compra parcelada vinculada','2026-12-19',90,'Crédito','Cartão ciclo'),tx(space,'Registro correspondente','2026-12-10',25,'Pix')];
  const cards=[card(space,'card-cycle','Cartão ciclo',20,19),card(space,'card-unknown','Cartão sem ciclo'),card(other,'other-card','Cartão outro espaço',15,2)];
  const bills=[{id:'program',espaco:space,descricao:'Programada fictícia',categoria_gasto:'Casa',classe:'Fixa',categoria:'Única',valor_parcela:20,valor_total:20,inicio_mes:'2026-12',dia:15,forma_pagamento:'Crédito',conta_pagamento:'Cartão ciclo',ativa:true},{id:'paid',espaco:space,descricao:'Baixa fictícia',categoria_gasto:'Casa',classe:'Extra',categoria:'Única',valor_parcela:40,valor_total:40,inicio_mes:'2026-12',dia:15,forma_pagamento:'Pix',ativa:true},{id:'linked',espaco:space,descricao:'Compra parcelada vinculada',categoria_gasto:'Casa',classe:'Extra',categoria:'Parcelado',valor_parcela:30,valor_total:90,parcelas_total:3,parcelas:3,inicio_mes:'2027-01',dia:19,forma_pagamento:'Crédito',conta_pagamento:'Cartão ciclo',compra_lancamento_id:'Compra parcelada vinculada',data_gasto:'2026-12-19',ativa:true},{id:'matched',espaco:space,descricao:'Registro correspondente',categoria_gasto:'Casa',classe:'Extra',categoria:'Única',valor_parcela:25,valor_total:25,inicio_mes:'2026-12',dia:10,forma_pagamento:'Pix',ativa:true}];
  const payments=[{id:'payment',conta_id:'paid',espaco:space,mes:'2026-12',valor_pago:40,forma_registrada:'Pix',pago_em:'2026-11-30T12:00:00Z'},{id:'payment-match',conta_id:'matched',espaco:space,mes:'2026-12',valor_pago:25,forma_registrada:'Pix',pago_em:'2026-12-10T12:00:00Z'}];
  await ctx.addInitScript(({space,key,transactions,otherkey,otherTx,cards,bills,payments})=>{if(!sessionStorage.getItem('scope-fixture')){localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('scope-fixture','yes');localStorage.setItem(key,JSON.stringify(transactions));localStorage.setItem(otherkey,JSON.stringify(otherTx));localStorage.setItem('seiva-casal-cartoes-v1',JSON.stringify(cards));localStorage.setItem('seiva-casal-contas-v1',JSON.stringify(bills));localStorage.setItem('seiva-casal-contas-pag-v1',JSON.stringify(payments));}},{space,key,transactions,otherkey,otherTx:[tx(other,'Gasto outro espaço','2026-12-03',555,'Crédito','Cartão outro espaço')],cards,bills,payments});
  const p=await ctx.newPage(),errors=[];const external=[];p.on('request',r=>{if(new URL(r.url()).hostname!=='finance.test')external.push(r.url());});p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.dismiss());
  await p.clock.install({time:new Date('2026-12-22T12:00:00Z')});
  const sel=id=>p.locator('#'+id),go=async page=>{await p.goto('https://finance.test/'+page,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto);};
  const snapshot=()=>p.evaluate(({key,otherkey})=>[key,otherkey,'seiva-casal-cartoes-v1','seiva-casal-contas-v1','seiva-casal-contas-pag-v1'].map(k=>localStorage.getItem(k)),{key,otherkey});
  const size=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));

  await go('relatorio.html?mes=2026-12');const before=await snapshot();await size();
  const print=sel('report-print'),doc=sel('report-print-document');
  assert.equal(await print.isVisible(),true);assert.ok((await print.boundingBox()).height>=44);
  assert.equal(await doc.isVisible(),false);
  await p.evaluate(()=>{window.__prints=0;window.print=()=>{window.__prints++;window.dispatchEvent(new Event('beforeprint'));};});
  const renderPrint=async()=>{await print.click();return await doc.textContent();};
  let value=await renderPrint();assert.equal(await p.evaluate(()=>window.__prints),1);
  assert.match(value,/Espaço: Pessoal|Espaço: Casal/);assert.ok(value.includes('Espaço: '+(space==='pessoal'?'Pessoal':'Casal')));
  assert.match(value,/342,00/);assert.match(value,/25,00/);assert.match(value,/Todos os pagamentos/);
  assert.equal(await doc.locator('.print-details tbody tr').count(),7);
  assert.doesNotMatch(value,/Gasto outro espaço|Cartão outro espaço/);
  assert.equal(await doc.getByText('Gastos por pessoa',{exact:true}).count(),space==='casal'?1:0);
  assert.equal(await doc.getByText('Por cartão ou conta',{exact:true}).count(),1);
  assert.equal(await doc.getByText('Por pagamento',{exact:true}).count(),1);
  assert.equal(await doc.getByText('Gastos por classe',{exact:true}).count(),1);
  assert.equal(await doc.getByText('Evolução diária',{exact:true}).count(),1);
  // Use native print styles, regardless of the selected screen view.
  await p.emulateMedia({media:'print'});
  assert.equal(await doc.isVisible(),true);assert.equal(await p.locator('main').isVisible(),false);
  assert.equal(await p.locator('body > header').isVisible(),false);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await p.emulateMedia({media:'screen'});
  await p.evaluate(()=>window.dispatchEvent(new Event('afterprint')));assert.equal(await doc.textContent(),'');
  await sel('dash-categoria').selectOption('Casa');await sel('dash-pagamento').selectOption('Crédito');
  await sel('report-detail-order').selectOption('amount');
  // Toggle a table on screen; PDF always exports all tables.
  await p.locator('[data-dashboard-chart="payment"] button[data-dashboard-mode="table"]').click();
  value=await renderPrint();
  assert.match(value,/Categoria: Casa/);assert.match(value,/Pagamento: Crédito/);assert.match(value,/Maior valor primeiro/);
  assert.match(value,/177,00/);assert.equal(await doc.locator('.print-details tbody tr').count(),4);
  assert.doesNotMatch(value,/Pix fictício|Baixa fictícia|Registro correspondente|Gasto outro espaço/);
  assert.equal(await doc.locator('.print-details tbody tr').first().locator('td').first().textContent(),'Compra parcelada vinculada');
  // Verify the exported document with browser-generated PDF, no services or credentials.
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'finance-report-pdf-')),file=path.join(dir,'report.pdf');
  await p.emulateMedia({media:"print"});await p.pdf({path:file,preferCSSPageSize:true,printBackground:true});
  await p.emulateMedia({media:"screen"});const extracted=execFileSync('pdftotext',[file,'-'],{encoding:'utf8'});
  assert.match(extracted,/Sodotarp Finance — Relatório/);assert.match(extracted,/177,00/);assert.match(extracted,/Compra parcelada\s+vinculada/);
  assert.doesNotMatch(extracted,/Gasto outro espaço|Pix fictício|Baixa fictícia/);
  const info=execFileSync('pdfinfo',[file],{encoding:'utf8'});assert.match(info,/Page size:\s+59[45]\.\d+ x 841\.\d+ pts \(A4\)/);
  if(process.env.PDF_EVIDENCE){fs.copyFileSync(file,process.env.PDF_EVIDENCE+'/'+space+'-'+width+'.pdf');}
  fs.rmSync(dir,{recursive:true,force:true});
  await sel('dash-cartao').selectOption('Cartão sem ciclo');value=await renderPrint();
  assert.match(value,/Cartão ou conta: Cartão sem ciclo/);assert.match(value,/R\$\s+7,00/);assert.equal(await doc.locator('.print-details tbody tr').count(),1);
  assert.doesNotMatch(value,/Compra próxima fatura/);
  await sel('dash-cartao').selectOption('');
  if(space==='casal'){
    await p.evaluate(()=>{nomesDoEspaco=['Usuário'];render();});
    await sel('dash-pessoa').selectOption('Usuário');
    await p.locator('.report-person-filter summary').click();
    await p.locator('[data-periodo="mes-anterior"]').click();
    value=await renderPrint();assert.match(value,/Pessoa \/ rateio: Usuário/);assert.match(value,/Novembro de 2026 · R\$\s+25,00 · Recorte exclusivo desta seção/);
    assert.equal(await doc.locator('.print-details tbody tr').count(),4);
    await sel('report-people-use-report-month').click();await sel('dash-pessoa').selectOption('');
  }
  // Changing filters and month must rebuild the document; no stale previous values.
  await sel('dash-categoria').selectOption('Mercado');value=await renderPrint();assert.match(value,/Nenhum gasto corresponde/);assert.match(value,/0,00/);assert.doesNotMatch(value,/Compra próxima fatura/);
  await sel('report-clear-filters').click();await sel('f-mes-rel').selectOption('2026-11');value=await renderPrint();assert.match(value,/Novembro de 2026/i);assert.match(value,/Compra antiga/);assert.doesNotMatch(value,/Compra próxima fatura/);
  await sel('f-mes-rel').selectOption('2026-12');await p.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
  const switched=space==='pessoal'?'casal':'pessoal';
  await p.locator('button[data-espaco="'+switched+'"]').first().click();await p.waitForFunction(s=>appPronto&&spaceTipo===s,switched);
  value=await renderPrint();assert.match(value,/Gasto outro espaço/);assert.match(value,/555,00/);assert.doesNotMatch(value,/Compra próxima fatura|Pix fictício/);
  // Startup/switch/refresh failures cannot print a previous snapshot.
  await p.evaluate(()=>{appPronto=false;window.dispatchEvent(new Event('beforeprint'));});
  assert.match(await doc.textContent(),/Relatório indisponível/);assert.doesNotMatch(await doc.textContent(),/555,00|Gasto outro espaço/);
  await p.evaluate(()=>{appPronto=true;Store.status='partial';window.dispatchEvent(new Event('beforeprint'));});
  assert.match(await doc.textContent(),/Relatório indisponível/);
  await p.evaluate(()=>{Store.status='local';window.dispatchEvent(new Event('afterprint'));});
  assert.equal(await doc.textContent(),'');assert.deepEqual(await snapshot(),before);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log('PASS',width,space,'A4 PDF, all filtered sections, screen state, month, mixed scope, stale data guard, no writes or network');await ctx.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
