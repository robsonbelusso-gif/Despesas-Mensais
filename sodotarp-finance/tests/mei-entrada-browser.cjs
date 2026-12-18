
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os'),{chromium}=require(process.env.MEI_PLAYWRIGHT_MODULE||'playwright-core');
const dir=process.env.MEI_SCREENSHOTS||fs.mkdtempSync(path.join(os.tmpdir(),'mei-browser.'));
const fixtureDir=process.env.MEI_FIXTURE_DIR||path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(fixtureDir,p),'utf8');
const assets={css:fs.readFileSync(process.env.MEI_STYLES_FILE||path.join(fixtureDir,'styles.css'),'utf8'),meiCSS:read('mei.css'),js:read('mei.js'),html:read('mei.html').replace(/<script[^>]*>[\s\S]*?<\/script>/g,'').replace('</body>','<script src="/boot.js"></script><script src="/mei.js"></script></body>')};
const boot=String.raw`
window.Auth={isEnabled:()=>true,getUserId:()=>'owner',requireSession:async()=>false,client:async()=>({from})};
window.ensureFinanceTerms=async()=>true;
function from(table){
 let filters=[],descending=false,op,data;
 const q={eq(k,v){filters.push([k,'eq',v]);return q;},is(k,v){return q.eq(k,v);},lt(k,v){filters.push([k,'lt',v]);return q;},lte(k,v){filters.push([k,'lte',v]);return q;},order(k,opt){descending=!opt.ascending;return q;},limit(){return q;},select(){return q;},
 update(s){op='update';data=s;return q;},insert(s){op='insert';data=s;return q;},maybeSingle(){return window.fixture({table,filters,descending,op,data});}};return q;
}
`;
const initial={user_id:'owner',entrada_cent:0,das_cent:8000,assinaturas_cent:3000,reserva_cent:0,percentual_bp:3200,percentual_padrao_bp:3200,percentual_excecao:false,das_pago_em:null,assinaturas_pago_em:null,entrada_estado:'vazia',entrada_regra:false,entrada_repetir_cent:null,entrada_anterior:null};
function db(){
 let serial=0;
 const rows=[{...initial,mes:'2027-01-01',entrada_revisao:'start',das_pago_em:'2027-01-10'},{...initial,mes:'2027-03-01',entrada_revisao:'manual',entrada_cent:77700,entrada_estado:'salva'}];
 const archive=[{user_id:'owner',mes:'2026-12-01',conteudo:{linhas:[],ajustes:initial}}];
 function request({table,filters,descending,op,data}){
  const list=table==='finance_mei_mensal'?rows:archive;
  let r=list.filter(x=>filters.every(([k,op,v])=>op==='eq'?x[k]===v:op==='lt'?x[k]<v:x[k]<=v)).sort((a,b)=>descending?b.mes.localeCompare(a.mes):a.mes.localeCompare(b.mes))[0];
  if(op==='insert'){
   if(list.some(x=>x.mes===data.mes&&x.user_id===data.user_id))return {error:'conflito'};
   r={...initial,...data};list.push(r);
  }
  if(r&&op)Object.assign(r,data,{entrada_revisao:'rev-'+(++serial)});
  return {data:r||null};
 }
 return {rows,request};
}
async function makePage(context, fixture, width){
 const p=await context.newPage();
 await p.addInitScript(()=>{const NativeDate=window.Date;window.Date=class extends NativeDate{
  constructor(...args){super(...(args.length?args:['2027-01-12T12:00:00Z']));}
  static now(){return NativeDate.parse('2027-01-12T12:00:00Z');}
 };});
 await p.exposeFunction('fixture',fixture.request);const errors=[];p.on('pageerror',e=>errors.push(e.message));p.errorsFound=errors;
 await p.route('**/*',r=>{
  const u=new URL(r.request().url());assert.equal(u.hostname,'mei.test');
  const byPath={'/mei':['text/html',assets.html],'/styles.css':['text/css',assets.css],'/mei.css':['text/css',assets.meiCSS],'/mei.js':['text/javascript',assets.js],'/boot.js':['text/javascript',boot]};
  const a=byPath[u.pathname];return a?r.fulfill({contentType:a[0]+'; charset=utf-8',body:a[1]}):r.fulfill({status:204});
 });
 await p.setViewportSize({width,height:860});return p;
}
const el=(p,id)=>p.locator('#mei-'+id),text=(p,id)=>el(p,id).innerText();
async function goto(p,ym){await p.goto('https://mei.test/mei?mes='+ym);await el(p,'form').waitFor({state:'visible'});}
async function waitStatus(p,t){await p.waitForFunction(s=>document.querySelector('#mei-status').textContent.includes(s),t);}
async function next(p){
 const m=await el(p,'mes').inputValue();await el(p,'proximo').click();
 await p.waitForFunction(old=>document.querySelector('#mei-mes').value!==old&&document.querySelector('#mei-conteudo').getAttribute('aria-busy')==='false',m);
}
async function fit(p,w){
 const sizes=await el(p,'form').evaluate(form=>[document.documentElement.scrollWidth,form.scrollWidth,form.getBoundingClientRect().right,...[...form.querySelectorAll('.mei-capture button:not([hidden]),.mei-capture input,.mei-entrada-controles')].filter(n=>n.getClientRects().length).map(n=>n.getBoundingClientRect().right)]);
 assert(sizes.every(n=>n<=w+1),JSON.stringify({w,sizes}));
}
async function test(browser,width){
 const ctx=await browser.newContext(),f=db(),p=await makePage(ctx,f,width);
 await goto(p,'2027-01');
 await el(p,'entrada').fill('8000');await el(p,'repetir').check();await el(p,'save').click();
 await waitStatus(p,'Repetição salva');assert.equal(f.rows.find(x=>x.mes==='2027-01-01').das_pago_em,'2027-01-10');
 await fit(p,width);await el(p,'entrada-titulo').scrollIntoViewIfNeeded();await p.screenshot({path:dir+'/mei-salva-'+width+'.png'});
 await next(p);assert.match(await text(p,'entrada-situacao'),/Previsão/);assert.equal(f.rows.length,2);
 await fit(p,width);await el(p,'entrada-titulo').scrollIntoViewIfNeeded();await p.screenshot({path:dir+'/mei-prevista-'+width+'.png'});
 await el(p,'confirmar-prevista').click();await waitStatus(p,'Mês salvo.');
 p.once('dialog',d=>d.dismiss());await el(p,'excluir-entrada').click();assert.match(await text(p,'entrada-situacao'),/Entrada salva/);
 p.once('dialog',d=>d.accept());await el(p,'excluir-entrada').click();await waitStatus(p,'Entrada excluída');assert.equal(await el(p,'entrada').inputValue(),'');
 await goto(p,'2027-02');assert.match(await text(p,'entrada-situacao'),/Entrada excluída/);
 await el(p,'desfazer-entrada').click();await waitStatus(p,'desfeita');assert.equal(await el(p,'entrada').inputValue(),'8.000,00');
 await next(p);assert.equal(await el(p,'entrada').inputValue(),'777,00');assert.equal(f.rows.find(x=>x.mes==='2027-03-01').entrada_cent,77700);
 await next(p);assert.match(await text(p,'entrada-situacao'),/Previsão/);
 await el(p,'repetir').uncheck();await el(p,'save').click();await waitStatus(p,'Repetição interrompida');
 await next(p);assert.equal(await el(p,'entrada').inputValue(),'');
 assert.deepEqual(p.errorsFound,[]);
 if(width===390){
  const stale=await makePage(ctx,f,width);await goto(stale,'2027-01');await goto(p,'2027-01');
  await el(stale,'editar-entrada').click();await el(stale,'entrada').fill('9100');
  await el(p,'editar-entrada').click();await el(p,'entrada').fill('8950');await el(p,'save').click();await waitStatus(p,'Mês salvo.');
  await el(stale,'save').click();await waitStatus(stale,'outra aba');assert.equal(f.rows.find(x=>x.mes==='2027-01-01').entrada_cent,895000);
  assert.deepEqual(stale.errorsFound,[]);
 }
 console.log('PASS Chromium '+width+'px: fluxo, layout, snapshots'+(width===390?' e conflito entre abas':''));
 await ctx.close();
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MEI_CHROMIUM,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{for(const width of [320,390,1280])await test(browser,width);console.log('Capturas: '+dir);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
