// Real Histórico UI with local and explicitly simulated remote Store. No network.
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const row=(id,space,historico=false)=>({id,espaco:space,data:'2026-12-18',local:'Fixture '+id,valor:10,pagamento:'Pix',cartao:'Não se aplica',categoria:'Mercado',pessoa:'Pessoa fictícia',kind:'expense',origem:'App',historico});
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});try{
for(const width of [320,390,1280])for(const space of ['pessoal','casal']){
 const ctx=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
 await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.hostname!=='finance.test')return r.abort();const f=u.pathname.slice(1)||'index.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});const abs=path.resolve(root,f);if(!abs.startsWith(root+'/')||!fs.existsSync(abs)||!fs.statSync(abs).isFile())return r.fulfill({status:404});if(u.pathname==='/lancamentos.html'&&u.searchParams.get('mixed')==='1'){
 const html=fs.readFileSync(abs,'utf8').replace(/<p class="muted" id="history-bulk-status"[\s\S]*?<\/dialog>/,'<button class="btn-ghost" id="btn-limpar-novos" type="button">Apagar lançamentos novos</button>');
 return r.fulfill({contentType:'text/html',body:html});
 }await r.fulfill({path:abs});});
 const other=space==='casal'?'pessoal':'casal',key=space==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1',otherKey=other==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1';
 await ctx.addInitScript(({space,key,otherKey,records,others})=>{if(!sessionStorage.getItem('bulk-init')){localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);localStorage.setItem(key,JSON.stringify(records));localStorage.setItem(otherKey,JSON.stringify(others));sessionStorage.setItem('bulk-init','1');}},{space,key,otherKey,records:[row('a',space),{...row('b',space),data:'2026-10-10'},row('historic',space,true)],others:[row('other',other)]});
 const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto('https://finance.test/lancamentos.html');await p.waitForFunction(()=>appPronto);
 const btn=p.locator('#btn-limpar-novos'),dlg=p.locator('#history-bulk-dialog'),typed=p.locator('#history-bulk-confirm'),submit=p.locator('#history-bulk-submit'),cancel=p.locator('#history-bulk-cancel'),state=()=>p.evaluate(({key,otherKey})=>[JSON.parse(localStorage.getItem(key)),JSON.parse(localStorage.getItem(otherKey))],{key,otherKey});
 await p.locator('#history-data-tools > summary').click();await p.locator('#history-delete-tools summary').click();
 const before=await state();assert.equal(await btn.isEnabled(),true);
 // Mixed cache: old HTML has the original enabled bulk button but absent
 // dialog/form. New JavaScript must disable it and keep filtering alive.
 await p.goto('https://finance.test/lancamentos.html?mixed=1');await p.waitForFunction(()=>appPronto);
 await p.locator('#history-data-tools > summary').click();await p.locator('#history-delete-tools summary').click();
 assert.equal(await btn.isDisabled(),true);assert.equal(await dlg.count(),0);assert.match(await p.locator('#history-bulk-status').innerText(),/Atualize a página/);
 await p.evaluate(()=>{window.mixedClearCalls=0;Store.clear=async()=>{mixedClearCalls++;throw Error("fallback delete must never run")};document.querySelector('#btn-limpar-novos').dispatchEvent(new MouseEvent('click',{bubbles:true}));});
 await p.locator('#f-busca').fill('Fixture a');assert.equal(await p.locator('.expense-item').count(),1);assert.equal(await p.evaluate(()=>mixedClearCalls),0);assert.deepEqual(await state(),before);
 await p.goto('https://finance.test/lancamentos.html');await p.waitForFunction(()=>appPronto);
 await p.locator('#history-data-tools > summary').click();await p.locator('#history-delete-tools summary').click();assert.equal(await btn.isEnabled(),true);
 // Filter does not narrow deletion selection; review still counts both records.
 await p.locator('#f-busca').fill('Fixture a');await btn.press('Enter');await dlg.waitFor();assert.match(await dlg.innerText(),/2 registro\(s\) a apagar/);assert.match(await dlg.innerText(),space==='pessoal'?/Espaço: Pessoal/:/Espaço: Casal/);
 const box=await dlg.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+1);
 assert.equal(await submit.isDisabled(),true);await typed.fill('apagar');assert.equal(await submit.isDisabled(),true);await typed.fill('APAGAR');assert.equal(await submit.isEnabled(),true);await p.keyboard.press('Escape');await dlg.waitFor({state:'hidden'});assert.deepEqual(await state(),before);assert.equal(await p.evaluate(()=>document.activeElement.id),'btn-limpar-novos');
 await btn.click();await typed.fill('APAGAR');await cancel.click();assert.deepEqual(await state(),before);
 // Simulate a workspace identity change while the dialog is up.
 await btn.click();await typed.fill('APAGAR');await p.evaluate(()=>{window.oldSpace=Store.space;Store.space={...Store.space,workspaceId:'foreign-fixture'};});
 await submit.click();await dlg.waitFor({state:'hidden'});assert.match(await p.locator('#history-bulk-status').innerText(),/Nenhuma exclusão/);assert.deepEqual(await state(),before);
 await p.evaluate(()=>{Store.space=oldSpace;render();});
 // Simulate a concurrent visible record alteration, disallow stale review.
 await btn.click();await typed.fill('APAGAR');await p.evaluate(()=>{novos[0].valor=999;});await submit.click();await dlg.waitFor({state:'hidden'});assert.deepEqual(await state(),before);
 await p.evaluate(()=>{novos[0].valor=10;render();});
 // Linked scheduled expenses are blocked rather than calling broad delete.
 await p.evaluate(()=>{contas=[{id:'linked',compra_lancamento_id:'a'}];renderHistoryBulkDelete();});assert.equal(await btn.isDisabled(),true);assert.match(await p.locator('#history-bulk-status').innerText(),/vínculos|mudaram|vincul/);
 await p.evaluate(()=>{contas=[];delete document.querySelector('#btn-limpar-novos').dataset.result;renderHistoryBulkDelete();});
 await btn.click();await typed.fill('APAGAR');await submit.click();await dlg.waitFor({state:'hidden'});
 const after=await state();assert.deepEqual(after[0].map(t=>t.id),['historic']);assert.deepEqual(after[1],before[1]);assert.equal(await btn.isDisabled(),true);
 // Remote fixture: retain another person's row and archive; preserve existing SQL predicate.
 await p.evaluate(space=>{
  const workspace='fixture-remote',uid='actor';Store.space={tipo:space,workspaceId:workspace};Store.uid=uid;Store.configured=true;Store._isRemote=()=>true;Store._readFailed=false;Store._pendingWrites=0;Store.status='sync';Auth.getUserId=()=>uid;
  const base={espaco:space,workspace_id:workspace,data:'2026-12-18',local:'Synthetic',valor:10,pagamento:'Pix',categoria:'Casa',kind:'expense',origem:'App'};
  const rows=[{...base,id:'own',user_id:uid,historico:false},{...base,id:'partner',user_id:'other',historico:false},{...base,id:'old',user_id:uid,historico:true}];
  window.bulkRemote={rows,calls:[],deny:true};
  Store.ping=async()=>true;Store.refreshAll=async()=>({novos:structuredClone(rows),metas:{},fixas:[],cartoes:[],contas:[],contasPag:[],entradas:[]});
  Store._ensureClient=async()=>({from(table){const filters=[];const q={delete(){return q;},eq(k,v){filters.push([k,v]);return q;},then(ok,fail){bulkRemote.calls.push({table,filters:structuredClone(filters)});if(!bulkRemote.deny)for(let i=rows.length-1;i>=0;i--)if(filters.every(([k,v])=>rows[i][k]===v))rows.splice(i,1);return Promise.resolve({error:null}).then(ok,fail)}};return q;}});
  Store.saveLocalNovos=()=>{};novos=structuredClone(rows);contas=[];Store.reconciliacoes=[];delete document.querySelector('#btn-limpar-novos').dataset.result;renderHistoryBulkDelete();
 },space);
 await btn.click();await dlg.waitFor();assert.match(await dlg.innerText(),/1 registro\(s\) a apagar; 2 registro\(s\) a preservar/);
 await typed.fill('APAGAR');await submit.click();await dlg.waitFor({state:'hidden'});assert.match(await p.locator('#history-bulk-status').innerText(),/Não consegui confirmar/);
 assert.equal(await p.evaluate(()=>bulkRemote.rows.length),3);
 await p.evaluate(()=>{bulkRemote.deny=false;});
 await btn.click();await dlg.waitFor();await typed.fill('APAGAR');await submit.click();await dlg.waitFor({state:'hidden'});
 assert.deepEqual(await p.evaluate(()=>bulkRemote.rows.map(x=>x.id)),['partner','old']);assert.deepEqual(await p.evaluate(()=>bulkRemote.calls[0].filters),[['workspace_id','fixture-remote'],['historico',false],['user_id','actor']]);
 assert.match(await p.locator('#history-bulk-status').innerText(),/não constam mais/);assert.deepEqual(errors,[]);
 await ctx.close();console.log('PASS bulk '+width+' '+space+' cancel keyboard, exact scope, stale data, linked block, historic/other kept, remote denied false-success avoided');
}
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1});
