// Real Contas a pagar UI, six viewport/space combinations. No outbound requests.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
 for(const width of [320,390,1280])for(const space of ['pessoal','casal']){
  const ctx=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block',locale:'pt-BR'});
  const outbound=[];
  await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.hostname!=='finance.test'){outbound.push(u.href);return r.abort()}const f=u.pathname.slice(1)||'index.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});const a=path.resolve(root,f);if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return r.fulfill({status:404,body:''});await r.fulfill({path:a});});
  const other=space==='pessoal'?'casal':'pessoal';
  const b=(id,name,dia,valor,extra={})=>({id,espaco:space,descricao:name,classe:'Extra',categoria:'Única',categoria_gasto:'Outros',valor_parcela:valor,valor_total:valor,inicio_mes:'2026-12',dia,forma_pagamento:'Pix',ativa:true,...extra});
  const contas=[
    b('old','Conta vencida <b>fictícia</b>',12,45),
    b('today','Conta vence hoje',22,15),
    b('variable','Conta variável sem valor',22,99,{classe:'Variável',recorrencia_variavel_desde:'2026-12',valores_mensais:{}}),
    b('fixed','Conta reajustada',24,10,{classe:'Fixa',valores_fixos_vigencias:{'2026-12':75}}),
    b('credit','Compra parcelada',31,33.33,{categoria:'Parcelado',inicio_mes:'2026-10',parcelas_total:3,parcelas:3,valor_total:100,forma_pagamento:'Crédito'}),
    b('paid','Conta paga antecipada',25,10000),
    b('next','Conta futura',31,27,{inicio_mes:'2027-02'}),
    b('prior','Conta anterior',15,123,{inicio_mes:'2026-11'}),
    b('other','Segredo outro espaço',15,45678,{espaco:other}),
    b('inactive','Inativa',16,999,{ativa:false})
  ];
  const payments=[{id:'payment',conta_id:'paid',espaco:space,mes:'2026-12',valor_pago:10000,forma_registrada:'Pix',pago_em:'2026-11-30T12:00:00Z'}];
  const keys=['seiva-casal-contas-v1','seiva-casal-contas-pag-v1','seiva-casal-pessoal-v1','seiva-casal-novos-v1'];
  await ctx.addInitScript(({space,contas,payments})=>{if(!sessionStorage.getItem('scope-fixture')){localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('scope-fixture','yes');localStorage.setItem('seiva-casal-contas-v1',JSON.stringify(contas));localStorage.setItem('seiva-casal-contas-pag-v1',JSON.stringify(payments));}},{space,contas,payments});
  const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.clock.install({time:new Date('2026-12-22T12:00:00Z')});
  const sel=id=>p.locator('#'+id),snapshot=()=>p.evaluate(keys=>keys.map(k=>localStorage.getItem(k)),keys);
  const size=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'viewport must not overflow');
  await p.goto('https://finance.test/contas.html?mes=2026-12',{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto);
  const before=await snapshot(),agenda=sel('bills-agenda'),day=sel('bills-agenda-day'),summary=sel('bills-agenda-summary'),grid=sel('bills-agenda-grid');
  assert.equal(await agenda.isVisible(),true);
  assert.match(await summary.innerText(),/1 vencida · 4 a vencer/);
  assert.equal(await agenda.getAttribute('open'),null);
  // Lists and totals stay unchanged by calendar navigation.
  const listTotals=await p.locator('#contas-vencidas-total,#contas-proximas-total,#contas-semvalor-total,#contas-pagas-total').allTextContents();
  await agenda.locator('summary').click();await size();
  if(process.env.AGENDA_SCREENSHOTS)await agenda.screenshot({path:"/tmp/finance-agenda-"+width+"-"+space+".png"});
  assert.equal(await grid.locator('button').count(),31);
  assert.equal(await grid.locator('button[aria-current=date]').getAttribute('data-day'),'2026-12-22');
  assert.match(await day.innerText(),/Conta vence hoje/);assert.match(await day.innerText(),/Vence hoje · Pix/);assert.match(await day.innerText(),/Conta variável sem valor/);
  assert.match(await day.innerText(),/15,00 com valor informado · 1 a confirmar/);
  assert.doesNotMatch(await day.innerText(),/99,00/);
  await grid.locator('[data-day="2026-12-12"]').click();assert.match(await day.innerText(),/Conta vencida <b>fictícia<\/b>/);assert.equal(await day.locator('b').count(),0);
  const go=day.getByRole('button',{name:'Ver conta Conta vencida <b>fictícia</b>',exact:true});
  await go.click();assert.equal(await p.evaluate(()=>document.activeElement.dataset.darBaixa),'old');
  await grid.locator('[data-day="2026-12-24"]').focus();await p.keyboard.press('Enter');
  assert.match(await day.innerText(),/75,00/);assert.doesNotMatch(await day.innerText(),/10,00/);
  await grid.locator('[data-day="2026-12-25"]').click();assert.match(await day.innerText(),/Nenhuma conta sem baixa/);
  await grid.locator('[data-day="2026-12-31"]').click();assert.match(await day.innerText(),/33,34/);
  assert.deepEqual(await p.locator('#contas-vencidas-total,#contas-proximas-total,#contas-semvalor-total,#contas-pagas-total').allTextContents(),listTotals);
  assert.doesNotMatch(await agenda.innerText(),/Segredo outro espaço|Conta paga antecipada|Inativa|Conta anterior/);
  await sel('bills-payment-filter').selectOption('credit');assert.match(await summary.innerText(),/0 vencidas · 1 a vencer/);assert.match(await day.innerText(),/Compra parcelada/);
  await sel('bills-payment-filter').selectOption('other');assert.match(await summary.innerText(),/1 vencida · 3 a vencer/);
  await sel('bills-payment-filter').selectOption('');await sel('btn-mes-prox').click();await sel('btn-mes-prox').click();
  assert.equal(await grid.locator('button').count(),28);await grid.locator('[data-day="2027-02-28"]').click();assert.match(await day.innerText(),/Conta futura/);assert.match(await day.innerText(),/27,00/);
  await sel('btn-mes-atual').click();assert.equal(await grid.locator('button[aria-pressed=true]').getAttribute('data-day'),'2026-12-22');
  await sel('bills-agenda-reminders').click();assert.notEqual(await sel('bills-reminders').getAttribute('open'),null);assert.equal(await p.evaluate(()=>document.activeElement.id),'reminders-enabled');
  // App-only reminders still respect the monthly amount and date, not the raw template.
  await p.evaluate(()=>{financePreferences={lembretes_ativos:true,lembretes_dias:14};renderReminders();});
  const reminders=await sel('due-reminders').innerText();assert.match(reminders,/Conta variável sem valor · Valor a confirmar/);assert.match(reminders,/Conta reajustada · R\$\s*75,00/);assert.match(reminders,/Compra parcelada · R\$\s*33,34/);
  assert.doesNotMatch(reminders,/Conta paga antecipada|Segredo outro espaço/);
  await p.evaluate(()=>{financePreferences={lembretes_ativos:false,lembretes_dias:3};renderReminders();});assert.equal(await sel('due-reminders').count(),0);
  await p.locator('.space-switch button[data-espaco="'+other+'"]').click();
  await p.waitForFunction(other=>spaceTipo===other&&appPronto,other);
  await p.waitForFunction(()=>document.querySelector('#bills-agenda-summary')?.textContent.includes('1 vencida'));
  await grid.locator('[data-day="2026-12-15"]').click();assert.match(await day.innerText(),/Segredo outro espaço/);assert.doesNotMatch(await agenda.innerText(),/Conta vencida|Conta reajustada/);await size();
  assert.deepEqual(await snapshot(),before);assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
  console.log('PASS',width,space,'monthly scope, overdue/unknown/paid, filter, dates & leap-clamp, jump/focus, credit installment and reminders, no writes');await ctx.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
