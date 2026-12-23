// Real entry points, fictitious records only; all external requests blocked.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const record=(id,local,categoria,espaco)=>({id,local,categoria,espaco,data:'2026-12-01',valor:42.50,pagamento:'Pix',cartao:'Não se aplica',pessoa:espaco==='pessoal'?'Usuário':'Pessoa teste',origem:'App',kind:'expense',historico:false});
const initial=[record('old','Compra anterior','Categoria histórica','pessoal'),record('repeat','Repetir mercado','Mercado','pessoal'),record('formula','  =1+1; "texto"\ncontinua','Outros','pessoal')];
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
 for(const width of [320,390,1280])for(const space of ['pessoal','casal']){
  const c=await b.newContext({viewport:{width,height:844},acceptDownloads:true,serviceWorkers:'block'});
  await c.route('**/*',async r=>{const u=new URL(r.request().url());if(u.hostname!=='finance.test')return r.abort();const f=u.pathname.slice(1)||'index.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});const a=path.resolve(root,f);if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return r.fulfill({status:404,body:''});await r.fulfill({path:a});});
  const records=initial.map(t=>({...t,espaco:space,pessoa:space==='pessoal'?'Usuário':'Pessoa teste'}));
  const key=space==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1';
  await c.addInitScript(({space,key,records})=>{if(!sessionStorage.getItem('integrity-test-init')){localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);localStorage.setItem(key,JSON.stringify(records));localStorage.setItem('seiva-casal-ultimo-uso-v1',JSON.stringify({categoria:'Animais'}));localStorage.setItem('sodotarp-finance-tour-v7:local','visto');sessionStorage.setItem('integrity-test-init','yes');}},{space,key,records});
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
  const go=async page=>{await p.goto('https://finance.test/'+page);await p.locator('#page-loading').waitFor({state:'detached'});await p.waitForTimeout(120);if(space==='casal')await p.evaluate(()=>{nomesDoEspaco=['Pessoa teste'];fillPessoaOptions();});};
  const storage=async()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)||'[]'),key);
  const count=async()=> (await storage()).length;
  const select=p.locator('#f-categoria');
  await go('lancar.html');assert.equal(await select.inputValue(),'');assert.equal(await select.evaluate(e=>e.required),true);
  await p.locator('#f-valor').fill('95,50');await p.locator('#f-local').fill('Compra sem categoria');await p.locator('#f-pagamento').selectOption('Pix');await p.locator('#gasto-form button[type=submit]').click();assert.equal(await count(),3);
  assert.equal(await select.evaluate(e=>e.validity.valueMissing),true);
  await select.selectOption('Mercado');await p.locator('#gasto-form button[type=submit]').click();await p.waitForFunction(()=>document.querySelector('#form-msg').textContent.includes('Gasto lançado'));assert.equal(await count(),4);assert.equal((await storage()).find(t=>t.local==='Compra sem categoria').categoria,'Mercado');assert.equal(await select.inputValue(),'');
  await go('lancar.html?repetir=repeat');assert.equal(await select.inputValue(),'Mercado');assert.equal(await p.locator('#f-pagamento').inputValue(),'');await p.locator('#f-pagamento').selectOption('Pix');await p.locator('#gasto-form button[type=submit]').click();await p.waitForFunction(()=>document.querySelector('#form-msg').textContent.includes('Gasto lançado'));assert.equal(await count(),5);assert.equal(await select.inputValue(),'');
  await go('lancar.html?edit=old');assert.equal(await select.inputValue(),'Categoria histórica');await p.locator('#f-local').fill('Nome atualizado');await p.locator('#gasto-form button[type=submit]').click();await p.waitForURL('**/lancamentos.html');assert.equal((await storage()).find(t=>t.id==='old').categoria,'Categoria histórica');assert.equal(await count(),5);
  await go('lancar.html');await p.locator('#f-valor').fill('2');await p.locator('#f-local').fill('Transferência teste');await p.locator('#f-pagamento').selectOption('Pix');await select.selectOption('Outros');await p.locator('#f-interna').check();await p.locator('#gasto-form button[type=submit]').click();await p.waitForTimeout(200);assert.equal((await storage()).find(t=>t.local==='Transferência teste').kind,'internal_transfer');assert.equal(await select.inputValue(),'');
  // Favorito preenchido sem cartão/pagamento nem salvar automaticamente, inclusive antigos inválidos.
  await p.evaluate(()=>{financePreferences={favoritos:[{id:'fav-valid',local:'Favorito mercado',valor:20,categoria:'Mercado'},{id:'fav-legacy',local:'Favorito sem categoria',valor:20,categoria:'Categoria antiga'}]};renderFavorites();});
  await p.locator('.favorite-panel summary').click();await p.getByRole('button',{name:/Favorito mercado ·/}).click();assert.equal(await select.inputValue(),'Mercado');assert.equal(await p.locator('#f-pagamento').inputValue(),'');
  await p.locator('.favorite-panel summary').click();await p.getByRole('button',{name:/Favorito sem categoria ·/}).click();assert.equal(await select.inputValue(),'');
  assert.equal(await count(),6);
  await p.locator('#finance-voice summary').click();await p.locator('#finance-voice-text').fill('45,90 mercado');await p.locator('#finance-voice [data-apply]').click();assert.equal(await p.locator('#f-local').inputValue(),'mercado');assert.equal(await select.inputValue(),'');assert.equal(await count(),6);
  await go('despesas-fixas.html');await p.locator('#conta-intencao').selectOption('fixed');const accountCat=p.locator('#f-conta-gasto-categoria');assert.equal(await accountCat.inputValue(),'');
  await p.locator('#f-conta-desc').fill('Conta teste');await p.locator('#f-conta-total').fill('180,00');await p.locator('#f-conta-forma').selectOption('Pix');await p.locator('#f-conta-dia').fill('10');await p.locator('#conta-submit-btn').click();assert.equal(await accountCat.evaluate(e=>e.validity.valueMissing),true);
  const billStorage=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('seiva-casal-contas-v1')||'[]'));
  assert.equal((await billStorage()).length,0);await accountCat.selectOption('Casa');if(space==='casal')await p.locator('#f-conta-split').fill('35');await p.locator('#conta-submit-btn').click();await p.waitForTimeout(250);const bills=await billStorage();assert.equal(bills.length,1);assert.equal(bills[0].categoria_gasto,'Casa');if(space==='casal')assert.equal(bills[0].split_pct,35);assert.equal(await accountCat.inputValue(),'');
  await p.getByRole('button',{name:'Editar',exact:true}).first().click();assert.equal(await accountCat.inputValue(),'Casa');await p.locator('#conta-cancel-edit').click();assert.equal(await accountCat.inputValue(),'');
  // Simular um cadastro histórico que preserva sua categoria não listada.
  await p.evaluate(()=>{contas[0].categoria_gasto='Categoria de conta antiga';Store.contas[0].categoria_gasto='Categoria de conta antiga';renderMonthlyAccounts();});
  await p.getByRole('button',{name:'Editar',exact:true}).first().click();assert.equal(await accountCat.inputValue(),'Categoria de conta antiga');await p.locator('#f-conta-desc').fill('Conta editada');await p.locator('#conta-submit-btn').click();await p.waitForTimeout(200);assert.equal((await billStorage())[0].categoria_gasto,'Categoria de conta antiga');assert.equal(await accountCat.inputValue(),'');
  await go('lancamentos.html');
  await p.locator('#history-data-tools > summary').click();
  for(const id of ['history-export-results','btn-export-todos','btn-export-novos']){
   const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#'+id).click()]);const content=fs.readFileSync(await d.path(),'utf8');assert.ok(content.includes('"'+"'"+'  =1+1; ""texto""\ncontinua"'),id);assert.ok(content.includes(';42,50;'));
  }
  const csv=await p.evaluate(async()=>{const parse=FinanceCSV.parse;const lines='data;descricao;valor;categoria;pagamento;cartao\n2030-01-01;Futuro;10;Mercado;Pix;\n2026-02-30;Invalid;10;Casa;Pix;\n2026-12-01;Crédito sem cartão;10;Mercado;Crédito;\n2026-12-01;Cartão desconhecido;10;Mercado;Crédito;Inexistente\n2026-12-01;Legado;10;;;\n2026-12-01;Débito sem conta;10;Casa;Débito;\n2026-12-01;Pix incorreto;10;Casa;Pix;Inexistente';return FinanceCSV.validateCards(parse(lines));});
  assert.match(csv[0].error,/futura/);assert.match(csv[1].error,/inválida/);assert.match(csv[2].error,/cartão/);assert.match(csv[3].error,/cartão/);assert.equal(csv[4].error,'');assert.equal(csv[4].tx.pagamento,'Não informado');assert.equal(csv[4].tx.categoria,'Outros');assert.equal(csv[5].error,'');assert.match(csv[6].error,/não deve indicar cartão/);
  // Prévia real da importação: simula o identificador em uma instância local,
  // sem tocar um servidor. Nenhum botão de importar é acionado.
  await p.evaluate(()=>{Store.uid='fixture';cartoes=[{id:'fake-card',nome:'Cartão fixture',workspace_id:Store.space.workspaceId}];});
  await p.locator('#csv-import summary').click();
  const buffer=Buffer.from('data;descricao;valor;categoria;pagamento;cartao\n2026-12-01;Crédito válido;10;Mercado;Crédito;Cartão fixture\n2030-01-01;Futuro;10;Mercado;Pix;\n2026-12-01;Crédito desconhecido;10;Mercado;Crédito;Outro cartão\n2026-12-01;Histórico antigo;10;;;');
  await p.locator('#csv-import input[type=file]').setInputFiles({name:'teste.csv',mimeType:'text/csv',buffer});
  await p.locator('#csv-import [data-preview] input').last().waitFor();const controls=p.locator('#csv-import [data-preview] input');
  assert.equal(await controls.count(),4);assert.equal(await controls.nth(0).isChecked(),true);assert.equal(await controls.nth(1).isDisabled(),true);assert.equal(await controls.nth(2).isDisabled(),true);assert.equal(await controls.nth(3).isChecked(),true);
  assert.match(await p.locator('#csv-import [data-preview]').innerText(),/Histórico antigo.*Outros · Não informado/s);
  // Invalid quoted number must never leave an earlier preview eligible to save.
  const beforeMalformed=await storage();
  await p.locator('#csv-import input[type=file]').setInputFiles({name:'malformado.csv',mimeType:'text/csv',buffer:Buffer.from('data;descricao;valor;categoria;pagamento;cartao\n2026-12-01;Teste;"10"0;Mercado;Pix;')});
  await p.locator('#csv-import [data-status]').getByText(/fechamento de aspas/i).waitFor();
  assert.equal(await controls.count(),0);assert.equal(await p.locator('#csv-import [data-save]').isDisabled(),true);
  assert.deepEqual(await storage(),beforeMalformed);
  await p.locator('#csv-import input[type=file]').setInputFiles({name:'corrigido.csv',mimeType:'text/csv',buffer:Buffer.from('data;descricao;valor;categoria;pagamento;cartao\n2026-12-01;"Compra; válida";"12,50"  ;Mercado;Pix;')});
  await controls.first().waitFor();assert.equal(await controls.count(),1);assert.equal(await controls.first().isChecked(),true);assert.match(await p.locator('#csv-import [data-preview]').innerText(),/Compra; válida.*12,50/s);
  assert.deepEqual(await storage(),beforeMalformed);
  assert.deepEqual(errors,[]);console.log('PASS',width,space,'categoria, repetição, edição histórica, transferência, favoritos, programada, CSV');await c.close();
 }
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
