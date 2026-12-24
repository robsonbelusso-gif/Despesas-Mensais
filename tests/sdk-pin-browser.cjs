// No production config, credentials or network: verified registry UMD served by
// route interception and app entry points served from their local source.
const { chromium }=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const origin='https://finance.test',cdn='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js';
const expected='sha384-8iyj9fdzaHyaEbnrpV+/XO7DfQDpyCLUCXjvf8ZUSCdo2V6Tl2aFEkgp+PKsaN+p';
const artifact=fs.readFileSync(process.env.SDK_VERIFIED_UMD);
assert.equal('sha384-'+crypto.createHash('sha384').update(artifact).digest('base64'),expected);
// Every shipped HTML route referencing either loader gets a fresh cache key.
let entrypoints=0;
for(const f of fs.readdirSync(root).filter(f=>f.endsWith('.html'))){
 const refs=fs.readFileSync(path.join(root,f),'utf8').match(/(?:auth|store)\.js\?v=[^" ]+/g)||[];
 if(!refs.length)continue;entrypoints++;for(const ref of refs)assert.match(ref,/-sdkpin1$/);
}
assert.equal(entrypoints,15);
const config='window.SEIVA_CONFIG={SUPABASE_URL:"https://database.invalid",SUPABASE_ANON_KEY:"fixture-only",AUTH_ENABLED:true};';
const mutated=Buffer.concat([Buffer.from('window.BAD_SCRIPT_EXECUTED=true;\n'),artifact]);
const html='<!doctype html><script src="config.js"></script><script src="store.js"></script><script src="auth.js"></script>';
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try{for(const width of [320,390,1280]){
 for(const who of ['Auth','Store'])for(const mode of ['verified','mutated','offline','cors-denied']){
  const ctx=await browser.newContext({viewport:{width,height:844},locale:'pt-BR',serviceWorkers:'block'});const requests=[],external=[];
  await ctx.route('**/*',async r=>{const u=new URL(r.request().url());
   if(u.href===cdn){requests.push(r.request().url());if(mode==='offline')return r.abort();return r.fulfill({contentType:'application/javascript',headers:mode==='cors-denied'?{'access-control-allow-origin':'https://other.invalid'}:{'access-control-allow-origin':'*'},body:mode==='mutated'?mutated:artifact});}
   if(u.origin!==origin){external.push(u.origin);return r.abort();}
   if(u.pathname==='/fixture.html')return r.fulfill({contentType:'text/html',body:html});
   if(u.pathname==='/config.js')return r.fulfill({contentType:'application/javascript',body:config});
   const file=path.resolve(root,u.pathname.slice(1));if(!file.startsWith(root+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile())return r.fulfill({status:404,body:''});return r.fulfill({path:file});
  });const p=await ctx.newPage();await p.goto(origin+'/fixture.html');
  const actual=await p.evaluate(async who=>{try{await (who==='Auth'?Auth:Store)._loadClientScript();return {ok:true};}catch(e){return {ok:false,error:e.message}}},who);
  assert.equal(actual.ok,mode==='verified',width+' '+who+' '+mode);
  assert.equal(await p.evaluate(()=>!!window.BAD_SCRIPT_EXECUTED),false);
  assert.deepEqual(requests,[cdn]);assert.deepEqual(external,[]);
  const attrs=await p.evaluate(url=>{const el=[...document.scripts].find(e=>e.src===url);return el&&[el.integrity,el.crossOrigin];},cdn);assert.deepEqual(attrs,[expected,'anonymous']);
  if(mode==='verified'){
    assert.equal(await p.evaluate(()=>typeof window.supabase?.createClient),'function');
    // Exercise the real SDK on fake origin, no persisted session or credentials.
    assert.equal(await p.evaluate(async()=>{const c=await Auth.client();const s=await c.auth.getSession();return s.data.session===null && !s.error;}),true);
    assert.equal(await p.evaluate(async()=>{await Store._ensureClient();return Auth._client===Store.client}),true);assert.deepEqual(requests,[cdn]);
  }else assert.equal(await p.evaluate(()=>typeof window.supabase),'undefined');
  await ctx.close();
 }
 // Mixed cache: a new loader can coexist with an old counterpart and share
 // the verified SDK. This does NOT protect a genuinely old loader running
 // first: old cached pages are outside the new pin guarantee.
 for(const fresh of ['Auth','Store']){
  const stale=fresh==='Auth'?'store.js':'auth.js',ctx=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'}),requests=[];
  await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.href===cdn){requests.push('pin');return r.fulfill({contentType:'application/javascript',headers:{'access-control-allow-origin':'*'},body:artifact});}if(u.origin!==origin){requests.push('unverified');return r.abort();}
   if(u.pathname==='/fixture.html')return r.fulfill({contentType:'text/html',body:html});if(u.pathname==='/config.js')return r.fulfill({contentType:'application/javascript',body:config});
   const file=path.resolve(root,u.pathname.slice(1));if(!file.startsWith(root+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile())return r.fulfill({status:404,body:''});
   if(u.pathname==='/'+stale){const source=fs.readFileSync(file,'utf8').replace(cdn,'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js').replace(/^.*s\.(?:integrity|crossOrigin) = .*;\n/gm,'');return r.fulfill({contentType:'application/javascript',body:source});}
   return r.fulfill({path:file});});
  const p=await ctx.newPage();await p.goto(origin+'/fixture.html');
  await p.evaluate(async fresh=>{await (fresh==='Auth'?Auth:Store)._loadClientScript();await (fresh==='Auth'?Store:Auth)._loadClientScript();},fresh);
  assert.deepEqual(requests,['pin']);await ctx.close();
 }
 // Actual login page successfully loads the original official SDK in a fresh
 // browser, and does not need an outbound database call for empty session.
 const ctx=await browser.newContext({viewport:{width,height:844},locale:'pt-BR',serviceWorkers:'block'}),external=[],loaded=[];
 await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.href===cdn){loaded.push(u.href);return r.fulfill({contentType:'application/javascript',headers:{'access-control-allow-origin':'*'},body:artifact});}if(u.origin!==origin){external.push(u.origin);return r.abort();}
 const f=u.pathname.slice(1)||'index.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:config});if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});const file=path.resolve(root,f);if(!file.startsWith(root+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile())return r.fulfill({status:404,body:''});return r.fulfill({path:file});});
 const p=await ctx.newPage();await p.goto(origin+'/login.html');await p.waitForFunction(()=>!document.querySelector('#form-entrar button[type=submit]').disabled);assert.equal(await p.locator('#form-entrar').isVisible(),true);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),true);assert.deepEqual(loaded,[cdn]);assert.deepEqual(external,[]);await ctx.close();
 console.log('PASS',width,'8 loader groups: exact official SDK, SRI mismatch, offline, CORS; actual login, shared client, no external network');
 }
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
