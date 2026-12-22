// Actual login.html, fully mocked auth provider; no real accounts, emails or external requests.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const config=String.raw`
window.fixtureCalls=[];window.fixturePending={};window.fixtureMode=new URLSearchParams(location.search).get('fixture')||'normal';
const session={user:{id:'fixture-user'},access_token:'fixture-token'};
const defer=(name,args)=>{fixtureCalls.push([name,args]);return new Promise(resolve=>fixturePending[name]=resolve);};
window.supabase={createClient:()=>({auth:{
 getSession:()=>defer('session',null),
 signInWithPassword:args=>defer('login',{email:args.email}),
 resetPasswordForEmail:(email,opts)=>defer('recovery',{email,redirectTo:opts.redirectTo}),
 resend:args=>defer('resend',args),
 updateUser:()=>defer('update',null),
}})};
window.SEIVA_CONFIG=fixtureMode==='disabled'?{}:{SUPABASE_URL:'https://db.invalid',SUPABASE_ANON_KEY:'fixture-only',AUTH_ENABLED:true};
`;
const suffix=String.raw`Auth._go=url=>{window.fixtureNext=url};`;
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 for(const width of [320,390,1280]){
  const ctx=await browser.newContext({viewport:{width,height:844},locale:'pt-BR',serviceWorkers:'block'});
  await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.hostname!=='finance.test')return r.abort();const f=u.pathname.slice(1)||'index.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:config});if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});const a=path.resolve(root,f);if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return r.fulfill({status:404,body:''});if(f==='auth.js')return r.fulfill({contentType:'application/javascript',body:fs.readFileSync(a,'utf8')+'\n'+suffix});await r.fulfill({path:a});});
  const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.clock.install();
  const sel=id=>p.locator('#'+id),msg=sel('login-msg'),enter=p.locator('#form-entrar button[type=submit]'),recover=p.locator('#form-recuperar button[type=submit]'),update=p.locator('#form-nova-senha button[type=submit]');
  const waitCall=name=>p.waitForFunction(name=>typeof fixturePending[name]==='function',name);
  const respond=async(name,result)=>{await waitCall(name);await p.evaluate(({name,result})=>{const done=fixturePending[name];delete fixturePending[name];done(result);},{name,result});};
  const count=name=>p.evaluate(name=>fixtureCalls.filter(([n])=>n===name).length,name);
  const next=()=>p.evaluate(()=>window.fixtureNext||null);
  let navigation=0;const go=async q=>{const u=new URL('https://finance.test/login.html'+q);u.searchParams.set('fixture_run',String(++navigation));await p.goto(u.href,{waitUntil:'domcontentloaded'});};
  const size=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  const settle=async(result={data:{session:null}})=>{await respond('session',result);await enter.waitFor({state:'visible'});await p.waitForFunction(()=>!document.querySelector('#form-entrar button[type=submit]').disabled);};
  const clickTwice=async(id,button)=>{await button.click();await waitCall(id==='form-entrar'?'login':id==='form-recuperar'?'recovery':'update');await p.evaluate(id=>document.getElementById(id).dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})),id);};
  const prepare=async(password='fixture-password')=>{await sel('login-email').fill('fixture@example.invalid');await sel('login-senha').fill(password);};
  await go('?fixture=disabled');assert.equal(await sel('login-off').isVisible(),true);assert.equal(await sel('login-forms').isVisible(),false);assert.equal(await count('session'),0);
  await go('?next=contas.html');
  await waitCall('session');assert.equal(await enter.isDisabled(),true);assert.match(await msg.innerText(),/Verificando sessão/);await settle();
  assert.equal(await msg.isVisible(),false);assert.equal(await p.locator('#form-criar').count(),0);assert.equal(await p.getByText('Conhecer a demonstração').isVisible(),true);
  await prepare();await p.locator('#form-entrar .password-toggle').click();assert.equal(await sel('login-senha').getAttribute('type'),'text');await p.locator('#form-entrar .password-toggle').click();
  const generic=[];
  for(const code of ['invalid_credentials','email_not_confirmed','user_not_found','over_request_rate_limit']){
    await clickTwice('form-entrar',enter);assert.equal(await enter.isDisabled(),true);assert.equal(await sel('reenviar-confirmacao').isDisabled(),true);assert.equal(await sel('esqueci-senha').isDisabled(),true);assert.equal(await sel('form-entrar').getAttribute('aria-busy'),'true');
    await respond('login',{error:{code,status:code==='over_request_rate_limit'?429:400,message:'RAW_PROVIDER_'+code}});
    await p.waitForFunction(()=>!document.querySelector('#form-entrar button[type=submit]').disabled);generic.push(await msg.innerText());
    assert.match(generic.at(-1),/Confira e-mail e senha/);assert.doesNotMatch(generic.at(-1),/RAW_PROVIDER/);assert.equal(await msg.getAttribute('class'),'err');assert.equal(await sel('login-senha').inputValue(),'fixture-password');
  }
  assert.equal(new Set(generic).size,1);assert.equal(await count('login'),4);assert.equal(await next(),null);await size();
  if(process.env.LOGIN_SCREENSHOTS)await p.screenshot({path:'/tmp/finance-login-feedback-'+width+'.png',fullPage:true});
  await clickTwice('form-entrar',enter);await respond('login',{error:{status:503,message:'RAW_STACK'}});await p.waitForFunction(()=>!document.querySelector('#form-entrar button[type=submit]').disabled);assert.match(await msg.innerText(),/conectar agora/);
  await clickTwice('form-entrar',enter);await respond('login',{data:{session:{user:{id:'fixture'}}}});await p.waitForFunction(()=>!document.querySelector('#form-entrar button[type=submit]').disabled);assert.match(await msg.innerText(),/concluir o login/);assert.equal(await next(),null);
  // Resend and recovery display identical messages for account-specific rejection and success.
  const notices=[];
  for(const result of [{},{error:{status:404,code:'user_not_found',message:'RAW_PRIVATE'}},{error:{status:429,code:'over_email_send_rate_limit'}}]){
   await sel('reenviar-confirmacao').click();await waitCall('resend');await p.evaluate(()=>document.getElementById('reenviar-confirmacao').dispatchEvent(new Event('click')));
   await respond('resend',result);await p.waitForFunction(()=>!document.getElementById('reenviar-confirmacao').disabled);notices.push(await msg.innerText());
  }
  assert.equal(new Set(notices).size,1);assert.equal(await count('resend'),3);
  await sel('esqueci-senha').click();assert.equal(await sel('recuperar-email').inputValue(),'fixture@example.invalid');assert.equal(await sel('form-entrar').isVisible(),false);assert.equal(await p.getByText('Conhecer a demonstração').isVisible(),false);
  const recoveryNotices=[];
  for(const result of [{},{error:{status:400,code:'user_not_found'}},{error:{code:'user_not_found'}},{error:{status:429,code:'over_email_send_rate_limit'}}]){
   await clickTwice('form-recuperar',recover);assert.equal(await sel('voltar-login').isDisabled(),true);await respond('recovery',result);await p.waitForFunction(()=>!document.querySelector('#form-recuperar button[type=submit]').disabled);recoveryNotices.push(await msg.innerText());
  }
  assert.equal(new Set(recoveryNotices).size,1);assert.equal(await count('recovery'),4);
  assert.equal(await p.evaluate(()=>fixtureCalls.find(([n])=>n==='recovery')[1].redirectTo),'https://finance.sodotarp.com.br/login?recuperacao=1');
  await clickTwice('form-recuperar',recover);await respond('recovery',{error:{status:503}});await p.waitForFunction(()=>!document.querySelector('#form-recuperar button[type=submit]').disabled);assert.match(await msg.innerText(),/Confira a conexão/);
  await sel('voltar-login').click();assert.equal(await sel('form-entrar').isVisible(),true);assert.equal(await sel('login-email').inputValue(),'fixture@example.invalid');
  await clickTwice('form-entrar',enter);await respond('login',{data:{session:{user:{id:'fixture-user'},access_token:'fixture-token'}}});await p.waitForFunction(()=>window.fixtureNext);assert.equal(await next(),'contas.html');assert.equal(await enter.isDisabled(),true);
  // Initial session feedback, allowlisted redirect, and malformed session cannot redirect.
  await go('?erro=verificar');await settle({error:{status:503}});assert.match(await msg.innerText(),/verificar sua sessão/);assert.equal(await next(),null);
  await go('?next=https://evil.invalid');await respond('session',{data:{session:{user:{id:'fixture-user'},access_token:'fixture-token'}}});await p.waitForFunction(()=>window.fixtureNext);assert.equal(await next(),'index.html');
  await go('?next=cartoes.html');await settle({data:{session:{access_token:'fixture-token'}}});assert.match(await msg.innerText(),/verificar sua sessão/);assert.equal(await next(),null);
  // A stalled SDK session check releases the form in a bounded time. A stale
  // response cannot redirect, reset feedback, unlock an in-flight login or replace its session.
  await go('?next=metas.html');await waitCall('session');assert.equal(await enter.isDisabled(),true);
  await p.clock.fastForward(12001);assert.equal(await enter.isDisabled(),false);assert.match(await msg.innerText(),/verificar sua sessão agora/);
  await prepare();await clickTwice('form-entrar',enter);
  await respond('session',{data:{session:{user:{id:'stale-user'},access_token:'stale-token'}}});
  await p.waitForTimeout(100);assert.equal(await next(),null);assert.equal(await enter.isDisabled(),true);assert.match(await msg.innerText(),/Entrando/);
  assert.equal(await p.evaluate(()=>Auth._session),null);
  await respond('login',{data:{session:{user:{id:'fresh-user'},access_token:'fresh-token'}}});await p.waitForFunction(()=>window.fixtureNext);assert.equal(await next(),'metas.html');assert.equal(await p.evaluate(()=>Auth._session.user.id),'fresh-user');
  // Invalid, mismatched and unavailable recovery callbacks must never enable password updates.
  await go('?recuperacao=1');assert.match(await msg.innerText(),/inválido ou expirado/);assert.equal(await sel('form-nova-senha').isVisible(),false);assert.equal(await count('session'),0);assert.equal(await count('update'),0);
  await go('?recuperacao=1#type=recovery&access_token=fixture-token');await respond('session',{data:{session:{user:{id:'fixture-user'},access_token:'other-token'}}});await p.getByText('Voltar ao login',{exact:true}).waitFor();assert.match(await msg.innerText(),/inválido ou expirado/);assert.equal(await sel('form-nova-senha').isVisible(),false);
  await go('?recuperacao=1#type=recovery&access_token=fixture-token');await respond('session',{error:{status:503}});await p.getByText('Voltar ao login',{exact:true}).waitFor();assert.match(await msg.innerText(),/Confira a conexão/);assert.equal(await count('update'),0);
  await go('?recuperacao=1#type=recovery&access_token=fixture-token');await respond('session',{data:{session:{user:{id:'fixture-user'},access_token:'fixture-token'}}});await sel('form-nova-senha').waitFor();assert.equal(new URL(p.url()).hash,'');await size();
  await sel('nova-senha').fill('fixture-new');await sel('confirmar-nova-senha').fill('fixture-other');await update.click();assert.match(await msg.innerText(),/não coincidem/);assert.equal(await count('update'),0);
  await sel('confirmar-nova-senha').fill('fixture-new');
  for(const error of [{code:'same_password'},{code:'weak_password'},{status:503}]){
   await clickTwice('form-nova-senha',update);await respond('update',{error});await p.waitForFunction(()=>!document.querySelector('#form-nova-senha button[type=submit]').disabled);assert.equal(await sel('nova-senha').inputValue(),'fixture-new');
   assert.match(await msg.innerText(),error.code==='same_password'?/diferente/:error.code==='weak_password'?/forte/:/conexão/);
  }
  assert.equal(await count('update'),3);await clickTwice('form-nova-senha',update);await respond('update',{});await p.waitForFunction(()=>window.fixtureNext);assert.equal(await next(),'index.html');assert.equal(await count('update'),4);assert.equal(await sel('nova-senha').inputValue(),'');
  assert.deepEqual(errors,[]);await ctx.close();console.log('PASS '+width+' login, recovery, resend, new password, exact token, invalid/malformed session, connection errors, double submission, no enumeration, no external network');
 }
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
