const {webkit}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const html=fs.readFileSync(root+'/lancar.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
(async()=>{const browser=await webkit.launch({headless:true});try{
 for(const width of [320,390,1280]){
  const page=await browser.newPage({viewport:{width,height:850}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url()==='https://fixture.invalid/lancar.html?atalho=1'?r.fulfill({contentType:'text/html',body:html}):r.abort());
  await page.goto('https://fixture.invalid/lancar.html?atalho=1');
  await page.evaluate(()=>{
   window.appPronto=true;window.atualizando=false;window.HAS_STORE=true;window.spaceTipo='pessoal';
   window.Store={space:{tipo:'pessoal',workspaceId:'fixture'},uid:'fictional'};
   const card={id:'fictional-card',nome:'C6 Teste',banco:'C6 Bank'};
   window.entryCardPolicySnapshot=()=>({mode:'legacy'});window.entryCardsInCurrentSpace=()=>[card];window.entryCardByLabel=label=>label===card.nome?card:null;window.entryCardForPolicy=(_policy,c)=>c===card;window.syncManualExpenseChoices=()=>{};
   document.querySelector('#f-cartao').innerHTML='<option value="">Escolha</option><option>C6 Teste</option>';
   window.manualEntryAmount=value=>value ? Number(value.replace(',','.')) : NaN;
   window.manualEntryDate=value=>/^2027-01-02$/.test(value);
   window.nomesDoEspaco=['Teste'];
   window.brl=value=>Number(value).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
   document.querySelector('#f-categoria').innerHTML='<option value="">Escolha</option><option>Mercado</option>';
   document.querySelector('#f-pessoa').innerHTML='<option>Teste</option>';
   document.querySelector('#f-data').value='2027-01-02';
   window.submits=0;document.querySelector('#gasto-form').addEventListener('submit',e=>{e.preventDefault();window.submits++});
  });
  await page.addScriptTag({path:root+'/voice.js'});
  assert(await page.evaluate(()=>window.FinanceQuickEntry.init()));
  await page.locator('#quick-voice-open').click();
  const phrase=page.locator('#quick-native-phrase'),apply=page.locator('#quick-native-apply');
  await phrase.fill('10 reais Bonno, talvez crédito C6 categoria Mercado');await apply.click();
  await page.waitForFunction(()=>document.querySelector('#quick-native-status').textContent.includes('Nenhum campo foi preenchido.'));
  for(const id of ['f-valor','f-local','f-pagamento','f-cartao'])assert.equal(await page.locator('#'+id).inputValue(),'');
  assert.equal(await page.evaluate(()=>window.submits),0);
  await phrase.fill('10 reais, Loja Talvez, crédito C6');await apply.click();
  await page.waitForFunction(()=>document.querySelector('#f-valor').value!=='');
  assert.equal(await page.locator('#f-valor').inputValue(),'10,00');assert.equal(await page.locator('#f-local').inputValue(),'Loja Talvez');
  assert.equal(await page.locator('#f-pagamento').inputValue(),'Crédito');assert.equal(await page.locator('#f-cartao').inputValue(),'C6 Teste');assert.equal(await page.evaluate(()=>window.submits),0);
  await page.locator('#quick-native-toggle').click();
  await phrase.fill('10 reais Bonno, não foi o cartão de crédito C6 categoria Mercado');await apply.click();
  await page.waitForFunction(()=>document.querySelector('#quick-native-status').textContent.includes('Nenhum campo foi preenchido.'));
  for(const id of ['f-valor','f-local','f-pagamento','f-cartao'])assert.equal(await page.locator('#'+id).inputValue(),'');
  assert.equal(await page.evaluate(()=>window.submits),0);
  assert.deepEqual(errors,[]);await page.close();console.log('PASS WebKit width '+width);
 }
 }finally{await browser.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
