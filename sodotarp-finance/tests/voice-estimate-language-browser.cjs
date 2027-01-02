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
   window.entryCardPolicySnapshot=()=>({mode:'legacy'});window.entryCardsInCurrentSpace=()=>[];window.entryCardByLabel=()=>null;window.entryCardForPolicy=()=>false;window.syncManualExpenseChoices=()=>{};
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
  await phrase.fill('dez reais, aproximadamente, Bonno, pix, pessoal');await apply.click();
  await page.waitForFunction(()=>document.querySelector('#quick-native-status').textContent.includes('Nenhum campo foi preenchido.'));
  assert.equal(await page.locator('#f-valor').inputValue(),'');assert.equal(await page.locator('#f-local').inputValue(),'');assert.equal(await page.evaluate(()=>window.submits),0);
  await phrase.fill('10,50, Por Aí Turismo, pix, pessoal');await apply.click();
  await page.waitForFunction(()=>document.querySelector('#f-valor').value!==''||document.querySelector('#quick-native-status').textContent.includes('não consegui'));
  assert.equal(await page.locator('#f-valor').inputValue(),'10,50');assert.equal(await page.locator('#f-local').inputValue(),'Por Aí Turismo');assert.equal(await page.evaluate(()=>window.submits),0);
  assert.deepEqual(errors,[]);await page.close();console.log('PASS WebKit width '+width);
 }
 }finally{await browser.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
