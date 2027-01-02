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
   window.Store={space:{tipo:'pessoal',workspaceId:'fixture'},uid:'fictional',_readFailed:false,_isRemote:()=>true};window.Auth={getUserId:()=> 'fictional',isEnabled:()=>true};window.financeRecentMerchantNames=current=>current.uid==='fictional'&&current.workspace==='fixture'&&current.type==='pessoal'?['Loja Azul']:[];
   const card={id:'fictional-card',nome:'C6 Teste',banco:'C6 Bank'};
   window.entryCardPolicySnapshot=()=>({mode:'legacy'});window.entryCardsInCurrentSpace=()=>[card];window.entryCardByLabel=label=>label===card.nome?card:null;window.entryCardForPolicy=(_policy,c)=>c===card;window.syncManualExpenseChoices=()=>{};
   document.querySelector('#f-cartao').innerHTML='<option value="">Escolha</option><option>C6 Teste</option>';
   window.manualEntryAmount=value=>value ? Number(value.replace(',','.')) : NaN;
   window.validExpenseCategory=value=>['Mercado','Padaria'].includes(value);window.manualEntryDate=value=>/^2027-01-02$/.test(value);
   window.nomesDoEspaco=['Teste'];
   window.brl=value=>Number(value).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
   document.querySelector('#f-categoria').innerHTML='<option value="">Escolha</option><option>Mercado</option><option>Padaria</option>';
   document.querySelector('#f-pessoa').innerHTML='<option>Teste</option>';
   document.querySelector('#f-data').value='2027-01-02';
   window.submits=0;document.querySelector('#gasto-form').addEventListener('submit',e=>{e.preventDefault();window.submits++});
  });
  await page.addScriptTag({path:root+'/voice.js'});
  assert(await page.evaluate(()=>window.FinanceQuickEntry.init()));
  await page.locator('#quick-voice-open').click();
  const phrase=page.locator('#quick-native-phrase'),apply=page.locator('#quick-native-apply');
  await phrase.fill('10,88 crédito Loja Azul padaria');await apply.click();
  await page.waitForFunction(()=>document.querySelector('#f-local').value==='Loja Azul');
  assert.equal(await page.locator('#f-valor').inputValue(),'10,88');
  assert.equal(await page.locator('#f-categoria').inputValue(),'Padaria');
  assert.equal(await page.locator('#f-pagamento').inputValue(),'Crédito');
  assert.equal(await page.locator('#f-cartao').inputValue(),'');
  assert((await page.locator('#quick-summary-warnings').textContent()).includes('forma de pagamento sugerida pelo contexto'));
  assert.equal(await page.locator('#quick-summary-confirm').isEnabled(),false);
  assert.equal(await page.evaluate(()=>window.submits),0);
  await page.locator('#quick-native-toggle').click();
  await phrase.fill('padaria Loja Azul 12,34 crédito');await apply.click();
  await page.waitForFunction(()=>document.querySelector('#f-valor').value==='12,34');
  assert.equal(await page.locator('#f-local').inputValue(),'Loja Azul');
  assert.equal(await page.locator('#f-categoria').inputValue(),'Padaria');
  assert.equal(await page.locator('#f-pagamento').inputValue(),'Crédito');
  assert.equal(await page.locator('#f-cartao').inputValue(),'');
  assert.equal(await page.locator('#quick-summary-confirm').isEnabled(),false);
  assert.equal(await page.evaluate(()=>window.submits),0);
  assert.deepEqual(errors,[]);await page.close();console.log('PASS WebKit width '+width);
 }
 }finally{await browser.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
