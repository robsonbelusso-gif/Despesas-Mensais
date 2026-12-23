// Contas a pagar legacy payment provenance; exact baseline vs candidate, no production.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const candidate=fs.readFileSync(path.join(root,'app.js'),'utf8'),reps=[["   pago_em:p.pago_em||null,forma_pagamento:p.forma_registrada??c.forma_pagamento,\n","   // Proveniência apenas de apresentação: nunca altera o valor ou a forma usados nos cálculos.\n   _billAmountSource:confirmed!=null||p.valor_pago!=null?\"recorded\":Number.isFinite(expected)?\"estimated\":\"unavailable\",\n   _billMethodFromAccount:p.forma_registrada==null&&Boolean(c.forma_pagamento),\n   pago_em:p.pago_em||null,forma_pagamento:p.forma_registrada??c.forma_pagamento,\n"],[" const method=c.forma_pagamento||(mode===\"unknown\"?\"Meio não definido\":\"\");\n"," const method=c.forma_pagamento||(mode===\"unknown\"?\"Meio não definido\":\"\");\n const amountSource=st.paga?(c._billAmountSource===\"estimated\"?\"Estimativa do cadastro\":c._billAmountSource===\"unavailable\"?\"Valor histórico indisponível\":\"\"):\"\";\n const methodText=method+(st.paga&&c._billMethodFromAccount?\" (cadastro; baixa sem forma)\":\"\");\n"],["<span data-payment-mode=\"'+mode+'\">'+escape(method)+'</span></p></div>'+\n '<div class=\"bill-amount\"><strong>'+(missing?'A confirmar':brl(c.valor_parcela))+'</strong></div></div>'+","<span data-payment-mode=\"'+mode+'\">'+escape(methodText)+'</span></p></div>'+\n '<div class=\"bill-amount\"><strong>'+(missing?'A confirmar':brl(c.valor_parcela))+'</strong>'+(amountSource?'<small class=\"muted\" style=\"display:block\">'+escape(amountSource)+'</small>':'')+'</div></div>'+"],["   setText(\"contas-\"+nome+\"-total\",!itens.length?\"\":nome===\"semvalor\"?count:count+\" · \"+brl(itens.reduce((sum,item)=>sum+Number(item.conta.valor_parcela),0)));","   const estimated=nome===\"pagas\"&&itens.some(item=>[\"estimated\",\"unavailable\"].includes(item.conta._billAmountSource));\n   setText(\"contas-\"+nome+\"-total\",!itens.length?\"\":nome===\"semvalor\"?count:count+\" · \"+brl(itens.reduce((sum,item)=>sum+Number(item.conta.valor_parcela),0))+(estimated?\" · há valores sem registro\":\"\"));"]];
const baseline=reps.reduceRight((s,[a,b])=>{assert.equal(s.split(b).length,2);return s.replace(b,a)},candidate);
assert.deepEqual([baseline,candidate].map(s=>crypto.createHash('sha256').update(s).digest('hex')),['6fc7bdea8ca0b555740147342074a144a3cf561d88097e61f72a54406b6d6056','eaa9a8529a15b8a4bd358c96f8903dea5ec198b7e665dacb8c5905b822859b2e']);
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  for(const width of [320,390,768,1280])for(const space of ['pessoal','casal']){
   let prior=null;
   for(const [version,src] of [['baseline',baseline],['candidate',candidate]]){
    const ctx=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block',locale:'pt-BR'});
    const outbound=[];
    await ctx.route('**/*',async r=>{const q=r.request(),u=new URL(q.url());if(u.hostname!=='finance.test'||q.method()!=='GET'){outbound.push(q.method()+' '+u.href);return r.abort()}const f=u.pathname.slice(1)||'index.html';if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});if(f==='app.js')return r.fulfill({contentType:'application/javascript',body:src});const a=path.resolve(root,f);if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return r.fulfill({status:404,body:''});await r.fulfill({path:a});});
    const other=space==='pessoal'?'casal':'pessoal';
    const acc=(id,amount,extra={})=>({id,espaco:space,descricao:id+' <b>fictícia</b>',classe:'Fixa',categoria:'Única',categoria_gasto:'Casa',valor_parcela:amount,valor_total:amount,inicio_mes:'2027-01',dia:18,forma_pagamento:'Crédito',conta_pagamento:'Cartão exemplo',ativa:true,split_pct:50,...extra});
    const pay=(id,extra={})=>({id:'p-'+id,conta_id:id,espaco:space,mes:'2027-01',pago_em:'2027-01-01T00:30:00Z',...extra});
    const contas=[acc('legacy',350),acc('known',99,{forma_pagamento:'Débito'}),acc('unknown',99,{classe:'Variável',recorrencia_variavel_desde:'2027-01',valores_mensais:{},forma_pagamento:'',conta_pagamento:''}),acc('known-amount',90,{forma_pagamento:'Pix',categoria_gasto:'Mercado'}),acc('pending',21,{forma_pagamento:'Pix',categoria_gasto:'Mercado'}),acc('foreign',9999,{espaco:other})];
    const payments=[pay('legacy'),pay('known',{valor_pago:42.01,forma_registrada:'Pix'}),pay('unknown'),pay('known-amount',{valor_pago:37.77}),pay('foreign',{espaco:other,valor_pago:9999})];
    await ctx.addInitScript(({space,contas,payments})=>{if(!sessionStorage.getItem('bill-fixture')){localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('bill-fixture','yes');localStorage.setItem('seiva-casal-contas-v1',JSON.stringify(contas));localStorage.setItem('seiva-casal-contas-pag-v1',JSON.stringify(payments));}},{space,contas,payments});
    const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.clock.install({time:new Date('2026-12-22T12:00:00Z')});
    await p.goto('https://finance.test/contas.html?mes=2027-01',{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto);
    const keys=['seiva-casal-contas-v1','seiva-casal-contas-pag-v1','seiva-casal-pessoal-v1','seiva-casal-novos-v1'],snap=()=>p.evaluate(keys=>keys.map(k=>localStorage.getItem(k)),keys),before=await snap();
    const card=id=>p.locator('[data-bill-id="'+id+'"]'),group=p.locator('#bills-pagas'),summary=p.locator('#contas-pagas-total'),candidateRun=version==='candidate';
    assert.equal(await group.locator('article').count(),4);assert.equal(await card('foreign').count(),0);
    await group.locator(':scope > summary').click();
    for(const id of ['legacy','known','unknown','known-amount']){assert.match(await card(id).innerText(),/Pago em 31\/12\/2026/);assert.equal(await card(id).locator('[data-desfazer-baixa]').count(),1);assert.equal(await card(id).locator('b').count(),0);}
    assert.match(await card('legacy').locator('.bill-amount strong').innerText(),/350,00/);assert.match(await card('known').locator('.bill-amount strong').innerText(),/42,01/);assert.match(await card('unknown').locator('.bill-amount strong').innerText(),/0,00/);
    const texts=await Promise.all(['legacy','known','unknown','known-amount','pending'].map(id=>card(id).innerText()));
    assert.equal(texts[0].includes('Estimativa do cadastro'),candidateRun);assert.equal(texts[0].includes('(cadastro; baixa sem forma)'),candidateRun);
    assert.equal(texts[2].includes('Valor histórico indisponível'),candidateRun);assert.equal(texts[3].includes('(cadastro; baixa sem forma)'),candidateRun);assert.doesNotMatch(texts[1],/Estimativa|histórico indisponível|baixa sem forma/);assert.doesNotMatch(texts[4],/Estimativa|histórico indisponível|baixa sem forma/);
    assert.equal((await summary.innerText()).includes('há valores sem registro'),candidateRun);
    const snapshots=[];
    for(const mode of ['', 'credit','other','unknown']){
     await p.locator('#bills-payment-filter').selectOption(mode);
     const s=await p.evaluate(()=>({
       rows:[...document.querySelectorAll('[data-bill-id]')].map(e=>({id:e.dataset.billId,state:e.dataset.billState,amount:e.querySelector('.bill-amount strong')?.textContent,mode:e.querySelector('[data-payment-mode]')?.dataset.paymentMode,controls:[...e.querySelectorAll('[data-dar-baixa],[data-desfazer-baixa]')].map(b=>[b.dataset.darBaixa||'',b.dataset.desfazerBaixa||'']),split:e.querySelector('.bill-split')?.textContent||''})),
       summaries:['contas-vencidas-total','contas-proximas-total','contas-semvalor-total','contas-pagas-total','ct-contas-pessoais','ct-casal-total','ct-resumo','bills-agenda-summary'].map(id=>document.getElementById(id)?.textContent.replace(' · há valores sem registro',''))
      }));
     assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'no overflow');
     snapshots.push(s);
    }
    if(candidateRun)assert.deepEqual(snapshots,prior,'all amounts, payment buckets, scopes, status/actions, split and summaries identical');else prior=snapshots;
    await p.locator('#bills-payment-filter').selectOption('');await p.locator('#btn-mes-ant').click();
    assert.equal(await card('legacy').count(),0,'antecipated Jan remains Jan competence, never shown paid Dec');
    await p.locator('#btn-mes-prox').click();assert.equal(await card('legacy').count(),1);
    assert.deepEqual(await snap(),before);assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);await ctx.close();
   }
   console.log('PASS',width,space,'baseline reproduced, paid card provenance and subtotal explicit, unchanged amounts/filter/split/competence/actions, no network or writes');
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});