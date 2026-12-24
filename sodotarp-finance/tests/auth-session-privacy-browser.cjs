// Actual app routes with a fully synthetic Supabase provider; no backend/production.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),origin='https://finance.test';
const config=String.raw`
const user={id:'fixture-user',email:'fixture@example.invalid',user_metadata:{nome:'Pessoa fictícia'}};
const session={user,access_token:'fixture-only'};
let listeners=[],signOutResult='success',signOutCalls=0,events=[];
const current=()=>localStorage.getItem('fixture-auth-state')==='signed-out'?null:session;
const broadcast=new BroadcastChannel('fixture-sdk');
const emit=(event,data)=>{events.push(event);for(const listener of listeners)listener(event,data);};
broadcast.onmessage=()=>emit('SIGNED_OUT',null);
window.sdkEmit=emit;window.sdkMode=(m)=>signOutResult=m;window.sdkStats=()=>({calls:signOutCalls,events});
const fixtureClient={auth:{
getSession:async()=>({data:{session:current()}}),
onAuthStateChange:fn=>{listeners.push(fn);queueMicrotask(()=>fn('INITIAL_SESSION',current()));return {data:{subscription:{unsubscribe(){listeners=listeners.filter(f=>f!==fn)}}}};},
signOut:async()=>{signOutCalls++;if(signOutResult==='error')return {error:{status:503}};if(signOutResult==='error-cleared'){localStorage.setItem('fixture-auth-state','signed-out');return {error:{status:503}};}if(signOutResult==='throw')throw new Error('offline');
localStorage.setItem('fixture-auth-state','signed-out');emit('SIGNED_OUT',null);broadcast.postMessage('signed-out');return {error:null};}
},rpc:async(name)=>name==='finance_termos_status'?{data:{version:'fixture',conteudo:'Termos fictícios',accepted_at:'2026-12-23'}}:{data:[]},
from:table=>{const q={select(){return q},eq(){return q},in(){return q},limit(){return q},order(){return q},gte(){return q},lte(){return q},is(){return q},maybeSingle:async()=>({data:null}),then(resolve,reject){const data=table==='workspace_members'?[{workspace_id:'fake-couple',user_id:user.id,nome:'Pessoa fictícia',papel:'admin'}]:table==='workspaces'?[{id:'fake-couple',nome:'Casal fictício'}]:[];return Promise.resolve({data}).then(resolve,reject)}};return q;}};
window.supabase={createClient:()=>fixtureClient};window.SEIVA_CONFIG={SUPABASE_URL:'https://db.invalid',SUPABASE_ANON_KEY:'fixture-only',AUTH_ENABLED:true,OWNER_USER_IDS:[user.id]};
`;
const storeFixture=String.raw`
Store._loadSpaceData=async function(space){this._setStatus('sync');return {novos:[{id:'synthetic',data:'2026-12-23',pessoa:'Pessoa fictícia',origem:'App',pagamento:'Pix',local:'TRANSAÇÃO PRIVADA FICTÍCIA '+space.tipo,valor:123.45,categoria:'Casa',kind:'expense',espaco:space.tipo,workspace_id:space.workspaceId,user_id:'fixture-user'}],metas:{},fixas:[],cartoes:[],contas:[],contasPag:[],entradas:[],reconciliacoes:[]}};
Store.loadContasAll=async function(){return this.contasPorEspaco={pessoal:{contas:[],pagamentos:[],entradas:[]},casal:{contas:[],pagamentos:[],entradas:[]}}};
`;
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try{for(const width of [390,1280]){
const c=await browser.newContext({viewport:{width,height:844},locale:'pt-BR',serviceWorkers:'block'}),external=[];
await c.route('**/*',async r=>{const u=new URL(r.request().url());
if(u.origin!==origin||r.request().method()!=='GET'){external.push([u.origin,r.request().method()]);return r.abort();}
const f=u.pathname.slice(1)||'index.html';
if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:config});
if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});
const file=path.resolve(root,f);if(!file.startsWith(root+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile())return r.fulfill({status:404,body:''});
if(f==='store.js')return r.fulfill({contentType:'application/javascript',body:fs.readFileSync(file,'utf8')+'\n'+storeFixture});
return r.fulfill({path:file});});
await c.addInitScript(()=>{localStorage.setItem('sodotarp-finance-tour-v7:fixture-user','visto');localStorage.setItem('fixture-cache-preserve','synthetic-private-cache');});
const a=await c.newPage(),b=await c.newPage(),errors=[];
for(const p of [a,b]){p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.dismiss());}
const go=async(p,route,space)=>{await p.goto(origin+'/'+route,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto);if(space)await p.evaluate(s=>{if(spaceTipo!==s)document.querySelector('[data-espaco="'+s+'"]').click()},space);await p.waitForFunction(s=>appPronto&&spaceTipo===s,space);};
await go(a,'lancar.html','pessoal');await go(b,'lancamentos.html','casal');
const privateText=b.getByText('TRANSAÇÃO PRIVADA FICTÍCIA casal',{exact:true}).first();
await privateText.waitFor();
if(!process.env.BASELINE){
 // Check persisted-history concealment and fresh guard; synthetic lifecycle
 // only, not a physical browser BFCache measurement.
 await b.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
 assert.equal(await privateText.isVisible(),false);
 assert.equal(await b.evaluate(()=>document.body.inert),true);
 await Promise.all([b.waitForNavigation({waitUntil:'domcontentloaded'}),b.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})))]);
 await b.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto);
 assert.equal(await privateText.isVisible(),true);
}
await a.locator('#f-local').fill('rascunho privado fictício');
if(!process.env.BASELINE){
await a.evaluate(()=>{sdkEmit('INITIAL_SESSION',null);sdkEmit('TOKEN_REFRESHED',{user:{id:'fixture-user'},access_token:'fixture-refresh'})});
assert.equal(await a.locator('#f-local').inputValue(),'rascunho privado fictício');
for(const mode of ['error','throw']){
 await a.evaluate(m=>sdkMode(m),mode);await a.locator('.finance-header-signout').click();
 await a.waitForTimeout(120);
 assert.match(a.url(),/lancar.html/);assert.equal(await a.locator('#f-local').inputValue(),'rascunho privado fictício');
 assert.equal(await privateText.isVisible(),true);
}
}
await a.evaluate(()=>sdkMode('success'));await a.locator('.finance-header-signout').click();
await a.waitForURL('**/login.html');
if(process.env.BASELINE){
 await b.waitForTimeout(250);assert.equal(await privateText.isVisible(),true);assert.match(b.url(),/lancamentos.html/);
 console.log('BASELINE: after confirmed provider SIGNED_OUT in both tabs, prior private history remains visible',width);
}else{
 await b.waitForURL('**/login.html');assert.equal(await privateText.count(),0);
 assert.equal(await b.evaluate(()=>localStorage.getItem('fixture-cache-preserve')),'synthetic-private-cache');assert.equal(await b.evaluate(()=>localStorage.getItem('fixture-auth-state')),'signed-out');
 // Direct reopen of private route after signout must not render a previous session.
 await b.goto(origin+'/lancamentos.html',{waitUntil:'domcontentloaded'});await b.waitForURL('**/login.html?*');assert.equal(await privateText.count(),0);
 // Even with an error and no SDK broadcast, explicit fresh local
 // session absence on the initiating tab must retire the private UI.
 await b.evaluate(()=>localStorage.removeItem('fixture-auth-state'));
 await go(b,'lancar.html','casal');await b.evaluate(()=>sdkMode('error-cleared'));
 await b.locator('.finance-header-signout').click();await b.waitForURL('**/login.html');
 assert.equal(await b.locator('#f-local').count(),0);
 console.log('PASS',width,'confirmed logout across two actual private routes/scopes, failures preserve drafts, refresh ignored, persisted recovery, cache unchanged, explicit local absence after error guarded');
}
assert.deepEqual(external,[]);assert.deepEqual(errors,[]);await c.close();
}}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
