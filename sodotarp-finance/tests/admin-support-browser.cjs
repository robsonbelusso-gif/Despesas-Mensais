const fs=require('fs'),path=require('path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');const screenshots=process.env.QA_SCREENSHOTS; if(screenshots)fs.mkdirSync(screenshots,{recursive:true});
const base=String.raw`
window.auditRpcCalls=[];window.auditAuthCalls=[];
const fakeUser={id:'fake-user',email:'fixture@example.invalid',user_metadata:{nome:'Pessoa fictícia'}};
window.fixtureClient={auth:{getSession:async()=>({data:{session:null}}),
 signInWithPassword:async({email,password})=>{auditAuthCalls.push(['login',email]);return password==='fixture-ok' ? {data:{session:{user:fakeUser,access_token:'fixture-token'}}}:{error:{code:'invalid_credentials',message:'Invalid login credentials'}};},
 resetPasswordForEmail:async(email,options)=>{auditAuthCalls.push(['reset',email,options.redirectTo]);return {};},
 resend:async(x)=>{auditAuthCalls.push(['resend',x.email]);return {};}
 }};
window.supabase={createClient:()=>window.fixtureClient};window.SEIVA_CONFIG={SUPABASE_URL:'https://db.invalid',SUPABASE_ANON_KEY:'fake-only',AUTH_ENABLED:true};
`;
const support=String.raw`
const ticket={id:'fake-ticket',number:1,title:'Dúvida de teste',description:'Uma descrição de teste sintética.',user_id:'fake-user',user_email:'fixture@example.invalid',screen:'dashboard',scope:'tela',kind:'duvida',status:'aguardando_validacao',created_at:'2026-12-20T10:00:00Z',updated_at:'2026-12-20T10:00:00Z',admin_updated_at:'2026-12-20T10:00:00Z',user_updated_at:'2026-12-20T10:00:00Z',user_read_at:null,admin_read_at:null};
const tickets=[ticket],messages=[{ticket_id:ticket.id,from_admin:true,created_at:'2026-12-20T10:00:00Z',body:'Resposta sintética.'}],improvements=[];
const users=Array.from({length:27},(_,i)=>({user_id:i===0?'fake-user':'fake-'+i,email:'fixture-'+i+'@example.invalid',nome:i===12?'João Exercício':i===14?'<b>Teste seguro</b>':'Pessoa '+i,plano:i%2?'casal':'individual',status:['trial','ativa','bloqueada','cancelada','desconhecida'][i%5],trial_fim:i%2?'2027-01-22':'2025-01-22',acesso_ate:i%2?'2027-01-31':'2025-01-31',created_at:'2026-12-20',pagamento_pendente:i%4===0,plano_solicitado:'individual'}));
window.fixtureClient.from=table=>{let filters=[],head=false;const q={select(_,opt){head=!!opt?.head;return q},order(){return q},limit(){return q},eq(k,v){filters.push(x=>x[k]===v);return q},is(k,v){return q.eq(k,v)},in(k,v){filters.push(x=>v.includes(x[k]));return q},then(resolve,reject){let result=(table==='finance_support_tickets'?tickets:table==='finance_support_messages'?messages:table==='finance_support_improvements'?improvements:[]).filter(x=>filters.every(f=>f(x)));return Promise.resolve(head?{count:result.length}:{data:result}).then(resolve,reject)},maybeSingle:async()=>({data:null})};return q};
window.fixtureClient.rpc=async(name,arg)=>{auditRpcCalls.push([name,arg]);
 if(name==='finance_termos_status')return {data:{version:'fixture-v1',conteudo:'Termo fictício',accepted_at:'2026-12-20'}};
 if(name==='admin_listar_assinaturas')return {data:users};
 if(name==='admin_confirmar_pagamento'||name==='admin_gerenciar_usuario')return {data:null};
 if(name==='admin_aceites_termos')return {data:users.map(u=>({user_id:u.user_id,version:'fake-version',accepted_at:'2026-12-20'}))};
 if(name==='admin_confirmacoes_email')return {data:users.map((u,i)=>({user_id:u.user_id,email_confirmado_em:i%2?'2026-12-20':null,ultimo_acesso_em:null}))};
 if(name==='support_create'){if(!['dashboard','lancamentos','relatorio','metas','fixas','contas','cartoes','lancar','bot','ajuda','outro'].includes(arg.p_screen)||arg.p_scope==='visual'&&(!arg.p_visual||arg.p_visual.length>120))return {error:Error('legacy SQL constraint')};const row={...ticket,id:'fake-ticket-created',number:2,status:'aberta',title:arg.p_title,description:arg.p_description,kind:arg.p_kind,screen:arg.p_screen,scope:arg.p_scope,visual:arg.p_visual};tickets.unshift(row);return {data:row.id}}
 if(name==='support_reply'){messages.push({ticket_id:arg.p_ticket,created_at:'2026-12-22T12:00:00Z',body:arg.p_body,from_admin:false});return {}}
 if(name==='support_status'||name==='support_user_resolution'){tickets.find(t=>t.id===arg.p_ticket).status=arg.p_status||(arg.p_action==='reabrir'?'em_analise':'resolvida');return {}}
 if(name==='support_make_improvement'){improvements.push({id:'fake-imp',ticket_id:arg.p_ticket,title:'Melhoria teste',description:'Descrição teste',status:'planejada',priority:'normal'});return {}}
 if(name==='support_update_improvement'){Object.assign(improvements.find(t=>t.id===arg.p_id),{status:arg.p_status,priority:arg.p_priority});return {}}
 return {data:[]}
};
window.SEIVA_CONFIG={OWNER_USER_IDS:location.pathname.startsWith('/admin')&&!location.search.includes('restrito=1')?['fake-user']:[]};
`;
const authAppend=String.raw`
if(document.body.dataset.page==='login'){Auth._go=url=>{window.auditNext=url};}
else {Auth._session={user:fakeUser};Auth._sessionLoaded=true;Auth.client=async()=>window.fixtureClient;}
`;
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage'],headless:true});try{
for(const width of [320,390,1280]){
 const ctx=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
 await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.hostname!=='finance.test')return r.abort();const f=u.pathname.slice(1)||'index.html';
 if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:base+support});
 if(f==='auth.js')return r.fulfill({contentType:'application/javascript',body:fs.readFileSync(path.join(root,f),'utf8')+'\n'+authAppend});
 if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});
 const abs=path.resolve(root,f);if(!abs.startsWith(root+'/')||!fs.existsSync(abs)||!fs.statSync(abs).isFile())return r.fulfill({status:404,body:''});await r.fulfill({path:abs})});
 await ctx.addInitScript(()=>localStorage.setItem('sodotarp-finance-tour-v7:local','visto'));
 const p=await ctx.newPage(),errors=[];let acceptDialog=false;p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>acceptDialog?d.accept():d.dismiss());
 const go=async name=>{await p.goto('https://finance.test/'+name,{waitUntil:'domcontentloaded'});await p.waitForTimeout(200);if(await p.locator('#page-loading').count())await p.locator('#page-loading').waitFor({state:'detached',timeout:5000}).catch(()=>{});};
 await go('admin.html');const rows=p.locator('#admin-list .admin-row');await rows.first().waitFor();assert.equal(await rows.count(),10);
 assert.match(await p.locator('#admin-results').innerText(),/1–10 de 27/);assert.match(await p.locator('#admin-directory').innerText(),/assinaturas em pausa/);
 assert.equal(await rows.first().locator('[data-user-action]').count(),0);if(screenshots)await p.screenshot({path:path.join(screenshots,'admin-'+width+'.png')});
 const countBefore=await p.evaluate(()=>auditRpcCalls.filter(([n])=>n==='admin_listar_assinaturas').length);
 await p.locator('#admin-next').press('Enter');assert.match(await p.locator('#admin-results').innerText(),/11–20 de 27/);
 await p.locator('#admin-next').click();assert.equal(await rows.count(),7);assert.equal(await p.locator('#admin-next').isDisabled(),true);
 await p.locator('#admin-prev').click();await p.locator('#admin-search').fill('joao exercicio');assert.equal(await rows.count(),1);assert.match(await rows.first().innerText(),/João Exercício/);
 await p.locator('#admin-search').fill('fixture-14@');assert.equal(await rows.count(),1);assert.match(await rows.first().innerText(),/<b>Teste seguro<\/b>/);assert.equal(await rows.first().locator('strong b').count(),0);
 await p.locator('#admin-search').fill('not present');assert.equal(await rows.count(),0);assert.match(await p.locator('#admin-results').innerText(),/Nenhum/);
 await p.locator('#admin-clear').click();assert.equal(await p.evaluate(()=>document.activeElement.id),'admin-search');
 await p.locator('#admin-status').selectOption('trial');assert.equal(await rows.count(),6);
 await p.locator('#admin-access').selectOption('vencido');assert.equal(await rows.count(),2);
 await p.locator('#admin-clear').click();await p.locator('#admin-payment').selectOption('pendente');assert.equal(await rows.count(),7);
 assert.equal(await p.evaluate(()=>auditRpcCalls.filter(([n])=>n==='admin_listar_assinaturas').length),countBefore);
 // Cancel confirmation and then simulated confirm: actions remain exactly scoped.
 await p.locator('#admin-search').fill('fixture-4@');assert.equal(await rows.count(),1);
 await p.locator('[data-confirm]').click();await p.waitForTimeout(100);assert.equal(await p.evaluate(()=>auditRpcCalls.filter(([n])=>n==='admin_confirmar_pagamento').length),0);
 acceptDialog=true;await p.locator('[data-confirm]').click();await p.waitForTimeout(140);assert.deepEqual(await p.evaluate(()=>auditRpcCalls.filter(([n])=>n==='admin_confirmar_pagamento').at(-1)),['admin_confirmar_pagamento',{p_user_id:'fake-4'}]);
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
 // Restriction guard must hide controls and never call Admin directory RPC.
 await p.evaluate(()=>{Auth._session={user:{id:'not-owner'}};renderAdmin();});assert.equal(await rows.count(),0);assert.equal(await p.locator('#admin-search').inputValue(),'');
 await go('admin.html?restrito=1');assert.equal(await rows.count(),0);assert.equal(await p.locator('#admin-directory').isVisible(),false);assert.equal(await p.evaluate(()=>auditRpcCalls.some(([n])=>n==='admin_listar_assinaturas')),false);
 await go('admin-suporte.html?restrito=1');assert.match(await p.locator('#support-root').innerText(),/Acesso exclusivo do administrador/);
 assert.equal(await p.evaluate(()=>auditRpcCalls.some(([n])=>n.startsWith('support_'))),false);
 // Context only accepts static screen name; legacy SQL accepts mapped "outro".
 await go('entradas.html?mes=2026-12&valor=1234');assert.equal(await p.locator('[data-nav=suporte]').getAttribute('href'),'suporte.html?tela=entradas');
 await go('suporte.html?tela=entradas&valor=1234');const form=p.locator('#support-create');await form.locator('[name=screen]').waitFor();
 assert.equal(await form.locator('[name=screen]').inputValue(),'entradas');assert.equal(await form.locator('[name=description]').inputValue(),'');
 const optionText=await form.locator('[name=screen]').innerText();assert.match(optionText,/Entradas/);assert.match(optionText,/MEI/);assert.match(optionText,/Despesas programadas/);if(screenshots)await p.screenshot({path:path.join(screenshots,'suporte-'+width+'.png')});
 await form.locator('[name=title]').fill('Chamado fictício de entradas');await form.locator('[name=description]').fill('Descrição fictícia sem informações privadas.');
 await form.locator('button[type=submit]').click();await p.waitForFunction(()=>auditRpcCalls.some(([n])=>n==='support_create'));
 let sent=(await p.evaluate(()=>auditRpcCalls.filter(([n])=>n==='support_create').at(-1)))[1];
 assert.equal(sent.p_screen,'outro');assert.equal(sent.p_scope,'visual');assert.equal(sent.p_visual,'Entradas · Tela toda');assert.ok(!JSON.stringify(sent).includes('1234'));
 await p.waitForTimeout(120);assert.match(await p.locator('#support-thread').innerText(),/Entradas · Tela toda/);
 await go('suporte.html?tela=mei');
 assert.equal(await form.locator('[name=screen]').inputValue(),'mei');await form.locator('[name=scope]').selectOption('visual');await form.locator('[name=visual]').selectOption('DAS');
 await form.locator('[name=title]').fill('Dúvida fictícia de MEI');await form.locator('[name=description]').fill('Descrição fictícia sem informações privadas.');await form.locator('button[type=submit]').click();await p.waitForFunction(()=>auditRpcCalls.some(([n])=>n==='support_create'));
 sent=(await p.evaluate(()=>auditRpcCalls.filter(([n])=>n==='support_create').at(-1)))[1];assert.equal(sent.p_visual,'MEI · DAS');
 await go('suporte.html?tela=desconhecida');assert.equal(await form.locator('[name=screen]').inputValue(),'dashboard');
 await form.locator('[name=screen]').selectOption('bot');await form.locator('[name=scope]').selectOption('visual');const opts=await form.locator('[name=visual]').innerText();assert.ok(!opts.includes('Cadastrar conta'));
 await p.locator('#support-list .support-ticket').first().click();await p.locator('.support-reply textarea').fill('Complemento fictício.');await p.locator('.support-reply button').click();await p.waitForTimeout(100);assert.match(await p.locator('#support-thread').innerText(),/Complemento fictício/);
 await p.getByRole('button',{name:/Validar solução/}).click();await p.waitForTimeout(100);assert.match(await p.locator('#support-thread').innerText(),/Resolvida/);
 await p.locator('.support-resolution textarea').fill('Ainda falta revisar comportamento.');await p.getByRole('button',{name:/Reabrir e solicitar/}).click();await p.waitForTimeout(100);assert.match(await p.locator('#support-thread').innerText(),/Em análise/);
 await go('admin-suporte.html');await p.locator('#support-list .support-ticket').first().click();await p.getByRole('button',{name:/Gerar apontamento/}).click();await p.locator('#support-improvements .support-improvement').waitFor();await p.locator('#support-improvements select').first().selectOption('concluida');await p.getByRole('button',{name:'Salvar apontamento'}).click();await p.waitForTimeout(100);
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));assert.deepEqual(errors,[]);await ctx.close();
 console.log('PASS '+width+' Admin 27 fake, filtros/paginação/teclado/restrição/ações, suporte contextual/legado/reply/validação/reabertura/admin sem rede');
}
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
