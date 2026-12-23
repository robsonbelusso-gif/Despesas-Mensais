// Category axis: actual report, both spaces, synthetic data, no network or writes.
const fs=require('node:fs'),path=require('node:path'),A=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const css=fs.readFileSync(path.join(root,'report.css'),'utf8');
const marker='/* Onde gastei: a mesma leitura das outras barras do relatório.';
const offset=css.indexOf(marker);A.ok(offset>0,'CSS candidate required');
const oldCss=css.slice(0,offset);
const tx=(space,id,category,value,payment='Pix')=>({id,data:'2026-12-04',valor:value,local:id,categoria:category,pagamento:payment,pessoa:'Pessoa fictícia',espaco:space,kind:'expense',origem:'App'});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{for(const width of [320,390,768,1280])for(const space of ['pessoal','casal']){
  const snapshots=[];
  for(const candidate of [false,true]){
   const ctx=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block',locale:'pt-BR'});
   const external=[],errors=[];
   await ctx.route('**/*',async r=>{
    const req=r.request(),url=new URL(req.url());
    if(url.origin!=='https://finance.test'||req.method()!=='GET'){external.push(req.method()+' '+url.origin);return r.abort()}
    const f=url.pathname.slice(1)||'index.html';
    if(f==='config.js')return r.fulfill({contentType:'application/javascript',body:'window.SEIVA_CONFIG={};'});
    if(f==='redirect-oficial.js')return r.fulfill({contentType:'application/javascript',body:''});
    if(f==='report.css'&&!candidate)return r.fulfill({contentType:'text/css',body:oldCss});
    const a=path.resolve(root,f);
    if(!a.startsWith(root+'/')||!fs.existsSync(a)||!fs.statSync(a).isFile())return r.fulfill({status:404});
    return r.fulfill({path:a});
   });
   const other=space==='pessoal'?'casal':'pessoal',key=space==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1',otherkey=other==='pessoal'?'seiva-casal-pessoal-v1':'seiva-casal-novos-v1';
   const transactions=[
    tx(space,'Compra fictícia A','Financiamento Veicular',987654.32),
    tx(space,'Compra fictícia B','Restaurante/Delivery',999.99),
    tx(space,'Compra fictícia C','Mercado',200),
    tx(space,'Compra fictícia D','Casa',100),
    tx(space,'Compra fictícia E','Assinaturas e Serviços',12.34)
   ];
   await ctx.addInitScript(({space,key,otherkey,transactions,otherTx})=>{
    localStorage.setItem('seiva-casal-espaco-v1',space);sessionStorage.setItem('seiva-casal-espaco-v1',space);
    localStorage.setItem(key,JSON.stringify(transactions));localStorage.setItem(otherkey,JSON.stringify(otherTx));
    ['seiva-casal-cartoes-v1','seiva-casal-contas-v1','seiva-casal-contas-pag-v1'].forEach(k=>localStorage.setItem(k,'[]'));
   },{space,key,otherkey,transactions,otherTx:[tx(other,'Outro espaço fictício','Casa',555)]});
   const p=await ctx.newPage();
   p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.dismiss());
   await p.clock.install({time:new Date('2026-12-22T12:00:00Z')});
   await p.goto('https://finance.test/relatorio.html?mes=2026-12',{waitUntil:'domcontentloaded'});
   await p.waitForFunction(()=>typeof appPronto!=='undefined'&&appPronto&&document.querySelectorAll('.report-category-row').length===5);
   const size=()=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2);
   const storage=()=>p.evaluate(({key,otherkey})=>[key,otherkey,'seiva-casal-cartoes-v1','seiva-casal-contas-v1','seiva-casal-contas-pag-v1'].map(k=>localStorage.getItem(k)),{key,otherkey});
   const initial=await storage(),snapshot=async()=>p.evaluate(()=>({
    month:document.querySelector('#f-mes-rel').value,total:document.querySelector('#rel-total').textContent,
    categories:[...document.querySelectorAll('.report-category-row')].map(row=>({
     name:row.querySelector('.report-category-line strong:first-child').textContent,
     amount:row.querySelector('.report-category-line strong:last-child').textContent,
     percentage:row.querySelector('small').textContent,
     fill:row.querySelector('.report-category-meter span').style.width,
     label:row.getAttribute('aria-label')
    })),
    details:document.querySelector('#report-detail-list').textContent, count:document.querySelector('#report-detail-count').textContent,
   }));
   const all=await snapshot();A.equal(all.categories.length,5);A.doesNotMatch(all.details,/Outro espaço fictício/);
   const geometry=await p.locator('.report-category-breakdown').evaluate(list=>{
    const r=e=>{const b=e.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height}};
    return {list:r(list),rows:[...list.querySelectorAll('.report-category-row')].map(row=>{
     const name=row.querySelector('.report-category-line strong:first-child'),amount=row.querySelector('.report-category-line strong:last-child'),
      meter=row.querySelector('.report-category-meter'),percent=row.querySelector('small');
     return {row:r(row),name:r(name),amount:r(amount),meter:r(meter),percent:r(percent),fillColor:getComputedStyle(meter.firstElementChild).backgroundColor};
    })};
   });
   for(const row of geometry.rows){
    A.equal(row.fillColor,'rgb(185, 71, 8)');A.ok(row.row.height>=44);
    if(candidate){
      A.ok(row.meter.right+1<=row.amount.left,'meter must end before value');
      A.ok(row.meter.right+1<=row.percent.left,'meter must end before %');
      A.ok(Math.abs(row.amount.right-row.percent.right)<2,'value and % aligned');
      A.ok(row.meter.top>=Math.min(row.amount.top,row.percent.top)-1&&row.meter.bottom<=Math.max(row.amount.bottom,row.percent.bottom)+1,'bar centered alongside figures');
      A.ok(row.amount.right<=row.row.right+1&&row.percent.right<=row.row.right+1,'values fit row');
      if(geometry.list.width>=420)A.ok(row.name.right<=row.meter.left+1,'wide: category then bar then figures');
      else A.ok(row.name.bottom<=row.meter.top+1&&row.name.bottom<=row.amount.top+1,'narrow: category above bar and figures');
    }else{A.ok(row.amount.bottom<=row.meter.top+1&&row.percent.top>=row.meter.bottom-1,'baseline separates value and percent vertically');}
   }
   A.ok(await size());
   const reportPrint=p.locator('#report-print');
   await p.evaluate(()=>{window.print=()=>window.dispatchEvent(new Event('beforeprint'));});
   await reportPrint.click();
   const printed=await p.locator('#report-print-document').textContent();
   A.match(printed,/Onde gastei/);for(const row of all.categories){A.ok(printed.includes(row.name));A.ok(printed.includes(row.amount));A.ok(printed.includes(row.percentage));}
   await p.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
   const row=p.locator('.report-category-row').filter({hasText:'Mercado'});
   await row.focus();await p.keyboard.press('Enter');
   await p.waitForFunction(()=>document.querySelector('#dash-categoria').value==='Mercado'&&document.querySelectorAll('.report-category-row').length===1);
   A.equal(await p.locator('#report-details-title').evaluate(e=>e===document.activeElement),true);
   const filtered=await snapshot();A.equal(filtered.categories.length,1);A.equal(filtered.categories[0].name,'Mercado');A.match(filtered.categories[0].percentage,/^100%/);
   A.match(filtered.total,/200,00/);A.ok(await size());
   await p.locator('#report-clear-filters').click();const cleared=await snapshot();A.deepEqual(cleared,all);
   A.deepEqual(await storage(),initial);A.deepEqual(errors,[]);A.deepEqual(external,[]);
   snapshots.push({all,filtered,cleared,printed});
   if(candidate&&process.env.CATEGORY_SCREENSHOTS&&[390,1280].includes(width)){
     await p.locator('.report-category-card').screenshot({path:path.join(process.env.CATEGORY_SCREENSHOTS,'report-category-'+width+'-'+space+'.png')});
   }
   await ctx.close();
  }
  A.deepEqual(snapshots[0],snapshots[1],'exact text, categories, values, filter, print parity');
  console.log('PASS',width,space,'baseline friction proven; figures alongside meter; orange, same totals/%, category drill-down, focus, reset, print, no writes.');
 }}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
