// Compare approved #153 DOM/model against the new dashboard-only design layer.
// All data are local fictitious fixtures. Nothing reaches an external origin.
const fs=require('node:fs'),path=require('node:path'),A=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),origin='https://finance.test';
const tx=(space,id,data,value,payment,card='',extra={})=>({id,data,valor:value,local:id,categoria:'Casa',pagamento:payment,cartao:card,pessoa:'Usuário',espaco:space,kind:'expense',origem:'App',...extra});
const card=(space,id,name,closing=null,due=null)=>({id,espaco:space,nome:name,banco:'Banco fictício',pessoa:'Usuário',fechamento_dia:closing,vencimento_dia:due});
const norm=s=>s.replace(/\s+/g,' ').trim();
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{for(const width of [320,390,768,1280,1440,1920])for(const space of ['pessoal','casal']){
  const other=space==='pessoal'?'casal':'pessoal';
  const key=space==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1',otherkey=other==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1';
  const transactions=[tx(space,'Mercado fictício','2026-12-04',987654.32,'Pix'),tx(space,'Compra próxima fatura','2026-12-21',50,'Crédito','Cartão ciclo',{fatura_confirmada_mes:'2027-01'}),tx(space,'Compra mês atual','2026-12-02',987654.32,'Crédito','Cartão ciclo',{fatura_confirmada_mes:'2026-12'}),tx(space,'Compra anterior','2026-11-03',25,'Crédito','Cartão ciclo',{fatura_confirmada_mes:'2026-11'}),tx(space,'Conta paga','2026-12-10',25,'Pix')];
  const cards=[card(space,'card-cycle','Cartão ciclo',20,19),card(other,'other-card','Cartão outro espaço',15,2)];
  const bills=[{id:'program',espaco:space,descricao:'Programada fictícia',categoria_gasto:'Casa',classe:'Fixa',categoria:'Única',valor_parcela:20,valor_total:20,inicio_mes:'2026-12',dia:15,forma_pagamento:'Pix',ativa:true},{id:'paid',espaco:space,descricao:'Conta paga',categoria_gasto:'Casa',classe:'Extra',categoria:'Única',valor_parcela:25,valor_total:25,inicio_mes:'2026-12',dia:10,forma_pagamento:'Pix',ativa:true}];
  const payments=[{id:'payment',conta_id:'paid',espaco:space,mes:'2026-12',valor_pago:25,forma_registrada:'Pix',pago_em:'2026-12-10T12:00:00Z'}];
  const pairs=[];
  try{
  for(const candidate of [false,true]){
   const ctx=await b.newContext({viewport:{width,height:844},serviceWorkers:'block',locale:'pt-BR'});
   const bad=[],external=[],errors=[];
   await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.hostname!=='finance.test'){external.push(u.hostname);return r.abort()}if(r.request().method()!=='GET'){bad.push(r.request().method());return r.abort()}
    const f=u.pathname.slice(1)||'index.html';
    if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});
    if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});
    if(f==='design-dashboard-v4.css'&&!candidate)return r.fulfill({contentType:'text/css',body:''});
    const a=path.resolve(root,f);if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return r.fulfill({status:404,body:''});await r.fulfill({path:a});
   });
   await ctx.addInitScript(({space,key,transactions,otherkey,otherTx,cards,bills,payments})=>{if(!sessionStorage.getItem('design-fixture')){
    localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('design-fixture','yes');
    localStorage.setItem(key,JSON.stringify(transactions));localStorage.setItem(otherkey,JSON.stringify(otherTx));localStorage.setItem('seiva-casal-cartoes-v1',JSON.stringify(cards));localStorage.setItem('seiva-casal-contas-v1',JSON.stringify(bills));localStorage.setItem('seiva-casal-contas-pag-v1',JSON.stringify(payments));
   }},{space,key,transactions,otherkey,otherTx:[tx(other,'Outro espaço','2026-12-03',555,'Crédito','Cartão outro espaço')],cards,bills,payments});
   const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.dismiss());await p.clock.install({time:new Date('2026-12-22T12:00:00Z')});
   pairs.push({ctx,p,bad,external,errors,candidate});
  }
  const dataSnapshot=async p=>p.evaluate(({key,otherkey})=>[key,otherkey,'seiva-casal-cartoes-v1','seiva-casal-contas-v1','seiva-casal-contas-pag-v1'].map(k=>localStorage.getItem(k)),{key,otherkey});
  const snap=async p=>p.evaluate(()=>{
   const n=s=>(s||'').replace(/\s+/g,' ').trim();
   return {text:n(document.querySelector('main').textContent),controls:[...document.querySelectorAll('main button,main a[href],main input,main select,main summary')].map(e=>[e.tagName,e.id,e.getAttribute('href'),e.getAttribute('aria-label'),e.getAttribute('aria-pressed'),e.disabled??false,e.value??null,n(e.textContent),!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'])};
  });
  for(const x of pairs){
   await x.p.goto(origin+'/index.html?resumo=2026-12',{waitUntil:'domcontentloaded'});
   await x.p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto&&document.body.classList.contains('finance-menu-ready'));
   // Synthetic share, no actual authenticated account and no external service.
   if(space==='pessoal')await x.p.evaluate(()=>{
    Store.uid='fixture-member-a';membrosCasal=[{user_id:'fixture-member-a'},{user_id:'fixture-member-b'}];
    contasOutro={contas:[{id:'fixture-shared',descricao:'Conta compartilhada fictícia',espaco:'casal',classe:'Fixa',categoria:'Única',categoria_gasto:'Casa',valor_parcela:80,valor_total:80,inicio_mes:'2026-12',dia:20,forma_pagamento:'Pix',ativa:true,split_user_id:'fixture-member-a',split_pct:50}],pagamentos:[],entradas:[],reconciliacoes:[]};
    renderPlannedTotals();
   });
   A.equal(await x.p.locator('link[href^="design-dashboard-v4.css"][media="screen"]').count(),1);
   A.equal(await x.p.locator('#dashboard-visuals .dashboard-visual-grid .dashboard-visual').first().getAttribute('data-dashboard-chart'),'monthly');
  }
  for(const cat of ['', 'Casa']){
   const result=[];
   for(const x of pairs){
    const p=x.p;
    await p.locator('#dashboard-category').selectOption(cat);
    const layout=await p.evaluate(()=>{
     const R=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}};
     const cards=[...document.querySelectorAll('#dashboard-planned-totals > .kpi')];
     const main=cards.slice(0,4), invoice=[...document.querySelectorAll('.dashboard-invoice-link')];
     const rects=cards.map(e=>({key:e.dataset.overview,box:R(e),val:R(e.querySelector('.value')),scroll:e.scrollWidth,client:e.clientWidth,valueScroll:e.querySelector('.value').scrollWidth,valueClient:e.querySelector('.value').clientWidth}));
     const control=e=>{const cs=getComputedStyle(e,'::after');return {w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height,extension:Math.abs(parseFloat(cs.left)||0)}};
     return {global:document.documentElement.scrollWidth,viewport:innerWidth,title:R(document.getElementById('dashboard-title')),cards:rects,main:main.map(R),invoice:invoice.map(e=>({box:R(e),amount:R(e.querySelector('strong')),scroll:e.scrollWidth,client:e.clientWidth})),info:[...document.querySelectorAll('#dashboard-planned-totals .info-btn')].map(control),late:[...document.querySelectorAll('[data-overdue="true"]')].map(e=>getComputedStyle(e.querySelector('.value')).color),visual: getComputedStyle(document.getElementById('dashboard-monthly')).backgroundColor};
    });
    A.ok(layout.global<=width+2,JSON.stringify({width,space,cat,layout}));
    if(x.candidate){
      A.ok(layout.title.w>50&&layout.title.h>=20,'title visible');
      A.equal(layout.main.length,4);
      const [a,b,c,d]=layout.main;
      const same=(x,y)=>Math.abs(x-y)<2;
      if(width>=1200){A.ok(same(a.y,b.y)&&same(b.y,c.y)&&same(c.y,d.y),'4 KPI same row');}
      else {A.ok(same(a.y,b.y)&&same(c.y,d.y)&&c.y>a.y&&same(a.x,c.x),'2 KPI per row');}
      for(const r of layout.cards){A.ok(r.scroll<=r.client+1&&r.valueScroll<=r.valueClient+1&&r.val.right<=r.box.right+1,JSON.stringify({width,space,cat,r}));}
      for(const inv of layout.invoice)A.ok(inv.scroll<=inv.client+1&&inv.amount.right<=inv.box.right+1,JSON.stringify(inv));
      if(width<=899)for(const info of layout.info)A.ok(info.w+2*info.extension>=44&&info.h+2*info.extension>=44,JSON.stringify(info));
      if(layout.late.length)for(const bg of layout.late)A.equal(bg,'rgb(152, 45, 35)');
      if(cat===''){
       A.equal(layout.invoice.length,2);
       const balance=layout.cards.find(e=>e.key==='balance');
       A.ok(balance&&balance.box.y>=d.bottom-1);
       if(space==='pessoal'){const share=layout.cards.find(e=>e.key==='couple-share');A.ok(share&&same(balance.box.y,share.box.y)&&share.box.x>balance.box.x,'balance and share aligned');}
       else A.ok(balance.box.w>=a.w+b.w,'couple projected surplus spans row');
       if(width>=1200){A.ok(layout.invoice[1].box.y>layout.invoice[0].box.y,'dedicated invoice column');A.ok(layout.invoice[0].box.x>d.x-20&&layout.invoice[0].box.y>balance.box.y,'invoice right of projected balance');A.ok(d.w>a.w*1.5,'attention card larger');}
       else if(width>=720)A.ok(same(layout.invoice[0].box.y,layout.invoice[1].box.y),'invoice pair middle width');
       else A.ok(layout.invoice[1].box.y>layout.invoice[0].box.y,'invoice stack mobile');
      }
    }
    if(!cat){
     const vals=await p.evaluate(()=>{const m='2026-12',input=overviewProjectionInput(m),projection=buildDashboardProjection(input),status=dashboardMonthPayments({...input,today:todayISO(),decisions:Store.reconciliacoes||[],workspaceId:Store.space?.workspaceId});return [brl((projection.month.cents-projection.month.sharedCents)/100),brl(status.paid/100),brl(status.open/100)]});
     for(const [i,n] of ['spend-total','outflow','due'].entries())A.equal(await p.locator('[data-overview="'+n+'"] .value').innerText(),vals[i]);
     A.match(await p.locator('#dashboard-invoices').innerText(),/987.654,32/);
     if(space==='pessoal'){A.equal(await p.locator('[data-overview="balance"]').getAttribute('data-negative'),'true');A.equal(await p.locator('[data-overview="balance"] .value').evaluate(e=>getComputedStyle(e).color),await p.evaluate(()=>{const e=document.createElement('span');e.style.color='var(--danger)';document.body.append(e);const color=getComputedStyle(e).color;e.remove();return color;}));}
    }
    if(process.env.DESIGN_SCREENSHOTS&&[320,390,1280,1440,1920].includes(width))await p.screenshot({path:path.join(process.env.DESIGN_SCREENSHOTS,'v4-'+(x.candidate?'candidate':'baseline')+'-'+width+'-'+space+'-'+(cat?'category':'all')+'.png'),fullPage:true});
    // Check model and all controls before AND after clicking the existing pending action.
    const snap1=await snap(p); const button=p.locator('.dashboard-due-action');
    await button.click();
    const snap2=await snap(p);
    const due=p.locator('.dashboard-due-list');A.equal(await due.isVisible(),true);
    result.push({initial:snap1,pending:snap2,data:await dataSnapshot(p)});
   }
   A.deepEqual(result[1],result[0],width+' '+space+' '+cat+': text, controls, actions and storage unchanged');
  }
  for(const x of pairs){A.deepEqual(x.errors,[]);A.deepEqual(x.bad,[]);}
  console.log('PASS',width,space,'all + category; actual dashboard, geometry, values/DOM/data identical, no overflow or real requests');
  }finally{for(const x of pairs)await x.ctx.close();}
 }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
