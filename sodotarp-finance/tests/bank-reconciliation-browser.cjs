'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const source=path.resolve(__dirname,'..'),id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const A=id(1),C=id(2),S=id(3),P1=id(4),P2=id(5),C1=id(6),esc=s=>"'"+s.replaceAll("'","''")+"'";
async function database(){
 const db=new PGlite();
 await db.exec(`create schema auth;create role anon nologin;create role authenticated nologin;create role service_role nologin;
 create table auth.sessions(id uuid primary key,user_id uuid not null,not_after timestamptz);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql as $$select current_setting('request.jwt.claims',true)::jsonb$$;
 create function public.finance_access_allowed() returns boolean language sql as $$select auth.uid()='${A}'::uuid$$;
 create function public.is_workspace_member(w uuid) returns boolean language sql as $$select auth.uid()='${A}'::uuid and w='${C}'::uuid$$;
 insert into auth.sessions values ('${S}','${A}',null);grant usage on schema public to authenticated,anon,service_role;`);
 await db.exec(fs.readFileSync(path.join(source,'sql/candidates/bank-reconciliation-staging.sql'),'utf8'));
 await db.exec(`set role authenticated;set request.jwt.claim.sub='${A}';set request.jwt.claims=${esc(JSON.stringify({role:'authenticated',session_id:S}))};`);
 const rpc=async(name,p)=>{try{
  const query=name==='finance_bank_read'?'select public.finance_bank_read($1::uuid,$2::uuid) data':name==='finance_bank_command'?'select public.finance_bank_command($1::uuid,$2::uuid,$3::bigint,$4::uuid,$5::jsonb) data':null;
  if(!query)throw Error('Unexpected RPC: '+name);
  const values=[p.p_workspace,p.p_actor];if(name==='finance_bank_command')values.push(p.p_revision,p.p_request,JSON.stringify(p.p_event));
  return {data:(await db.query(query,values)).rows[0].data,error:null};
 }catch(e){return {error:{code:e.code,message:e.message},data:null};}};
 const day=(await rpc('finance_bank_read',{p_workspace:A,p_actor:A})).data.asOf;
 const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-3);const earlier=d.toISOString().slice(0,10);
 const apply=async(w,r,k,event)=>{const result=await rpc('finance_bank_command',{p_workspace:w,p_actor:A,p_revision:r,p_request:k,p_event:event});assert.equal(result.error,null);return result.data;};
 await apply(A,0,P1,{kind:'account',name:'Banco pessoal'});await apply(A,1,P2,{kind:'account',name:'Carteira pessoal'});
 await apply(A,2,id(20),{kind:'observe',accountId:P1,date:earlier,amount:100000});await apply(A,3,id(21),{kind:'observe',accountId:P2,date:earlier,amount:5000});
 await apply(C,0,C1,{kind:'account',name:'Conta conjunta'});await apply(C,1,id(22),{kind:'observe',accountId:C1,date:earlier,amount:230000});
 return {db,rpc,day};
}
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
 for(const width of [320,390,1280]){
  const fixture=await database(),ctx=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block',locale:'pt-BR'});
  let leak=[],errors=[],calls=[],lost=false,holdRead=false,held=null,release=null;
  await ctx.route('**/*',async r=>{const url=new URL(r.request().url());if(url.hostname!=='finance.test'){leak.push(url.origin);return r.abort();}
   const f=url.pathname.slice(1)||'cartoes.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={BANK_RECONCILIATION_ENABLED:true};'});
   if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});
   const p=path.resolve(source,f);if(!p.startsWith(source+'/')||!fs.existsSync(p)||!fs.statSync(p).isFile())return r.fulfill({status:404,body:''});await r.fulfill({path:p});});
  await ctx.exposeBinding('fixtureBankRpc',async(_,name,p)=>{
   calls.push({name,p});const result=await fixture.rpc(name,p);
   if(lost&&name==='finance_bank_command'){lost=false;return {data:null,error:{message:'simulated connection loss'}};}
   if(holdRead&&name==='finance_bank_read'&&p.p_workspace===A){holdRead=false;return await new Promise(resolve=>{held=result;release=()=>resolve(held);});}
   return result;
  });
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.dismiss());
  await page.goto('https://finance.test/cartoes.html');await page.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto);
  assert.equal(await page.locator('#bank-reconciliation').isVisible(),false);assert.equal(calls.length,0);
  // Actual Finance entry page. Bootstrap isolated authenticated Store/Auth facades only after local app boot.
  await page.evaluate(({A,C})=>{
   Auth.isEnabled=()=>true;Auth.getUserId=()=>A;Auth.client=async()=>({rpc:(name,p)=>window.fixtureBankRpc(name,p)});
   Auth.casalMemberNames=async()=>['Pessoa fictícia','Outra pessoa'];
   Store.space={tipo:'pessoal',workspaceId:A};spaceTipo='pessoal';
   const empty={novos:[],metas:{},fixas:[],cartoes:[],contas:[],contasPag:[],entradas:[]};
   Store.switchSpace=async tipo=>{Store.space={tipo,workspaceId:tipo==='pessoal'?A:C};return empty;};
   render();
  },{A,C});
  const n=id=>page.locator('#'+id);
  assert.equal(await n('bank-reconciliation').isVisible(),true);
  assert.equal(calls.length,0);
  await n('bank-reconciliation-title').click();await n('bank-total').waitFor({state:'visible'});
  assert.match(await n('bank-total').innerText(),/1\.050,00/);
  const selectTransfer=async()=>{await n('bank-action').selectOption('transfer');await n('bank-from').selectOption(P1);await n('bank-to').selectOption(P2);await n('bank-amount').fill('100,00');await n('bank-description').fill('Transferência fictícia');};
  await selectTransfer();await n('bank-form').getByRole('button',{name:'Revisar'}).click();
  assert.equal(calls.filter(x=>x.name==='finance_bank_command').length,0);
  await n('bank-cancel').click();assert.match(await n('bank-total').innerText(),/1\.050,00/);
  await n('bank-form').getByRole('button',{name:'Revisar'}).click();lost=true;await n('bank-confirm').click();
  await page.getByRole('button',{name:'Reverificar o mesmo registro'}).waitFor();
  await n('bank-confirm').click();await page.getByText('Registro confirmado. O relatório do Finance não foi alterado.').waitFor();
  const writes=calls.filter(x=>x.name==='finance_bank_command');assert.equal(writes.length,2);assert.deepEqual(writes[0].p,writes[1].p);
  assert.match(await n('bank-total').innerText(),/1\.050,00/);
  assert.match(await n('bank-accounts').getByRole('heading',{name:'Banco pessoal'}).locator('..').innerText(),/900,00/);
  // Delayed old-space response cannot leak after real navigation handler switches workspace.
  holdRead=true;await n('bank-load').click();for(let i=0;i<100&&!release;i++)await new Promise(r=>setTimeout(r,10));assert.ok(release);
  const scope=page.locator('[data-espaco="casal"]').first();await scope.click();
  await n('bank-accounts').getByRole('heading',{name:'Conta conjunta'}).waitFor();
  release();await page.waitForTimeout(80);
  assert.equal(await n('bank-accounts').getByRole('heading',{name:'Banco pessoal'}).count(),0);
  assert.match(await n('bank-total').innerText(),/2\.300,00/);
  await n('bank-action').selectOption('account');await n('bank-name').fill('Fictícia nova');await n('bank-form').getByRole('button',{name:'Revisar'}).click();
  await n('bank-confirm').click();await page.getByText('Registro confirmado. O relatório do Finance não foi alterado.').waitFor();
  assert.equal(await n('bank-total').innerText(),'Estimativa incompleta');
  assert.equal(await n('bank-review').isVisible(),false);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  assert.deepEqual(errors,[]);assert.deepEqual(leak,[]);
  // Remove feature gate and render: no cached amounts remain visible or in DOM.
  await page.evaluate(()=>{window.SEIVA_CONFIG.BANK_RECONCILIATION_ENABLED=false;render()});assert.equal(await n('bank-reconciliation').isVisible(),false);assert.equal(await n('bank-accounts').textContent(),'');
  console.log('PASS '+width+'px actual Cartões page, exact PGlite RPCs: no access before gate, review/cancel, lost response retry identical, atomic transfer, late scope response blocked, unknown balance, flag purge, no external network');
  await ctx.close();await fixture.db.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
