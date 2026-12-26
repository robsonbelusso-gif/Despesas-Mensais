const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(process.argv[2]||path.join(__dirname,'../report-print.js'),'utf8');
const fixture=(count,{mode='click',space='pessoal',ready=true,staleHidden=false}={})=>{
 class Node{constructor(tag,value=''){this.tag=tag;this.value=value;this.children=[];this.handlers={};this.dataset={};this.hidden=false;this.content='';}get textContent(){return this.content+this.children.map(n=>n.textContent).join('');}set textContent(v){this.content=v;}append(...xs){for(const x of xs)this.children.push(...(x.tag==='fragment'?x.children:[x]));}replaceChildren(...xs){this.children=[];this.content='';this.append(...xs);}addEventListener(k,f){this.handlers[k]=f;}getAttribute(){return null;}querySelectorAll(){return [];}querySelector(q){return this.select?.[q]||null;}}
 const text=v=>{const n=new Node('span');n.textContent=v;return n;};const ids={};const get=id=>ids[id]||(ids[id]=new Node('div'));
 get('error-banner').hidden=ready;get('report-empty-notice').hidden=true;get('report-comparison-scope').hidden=true;
 const active=new Node('button');active.dataset.espaco=space;get('f-mes-rel').value='2026-12';
 for(const [id,label] of [['f-mes-rel','dezembro de 2026'],['dash-categoria','Todas as categorias'],['dash-pagamento','Pix'],['dash-cartao','Conta Fictícia'],['dash-pessoa','Pessoa Fictícia'],['report-detail-order','Mais recentes primeiro']])get(id).selectedOptions=[text(label)];
 const rows=Array.from({length:count},(_,i)=>{const row=new Node('li');row.select={'h3':text('Categoria '+(i+1)),'p':text('R$ 10,00 → R$ '+(100-i)+',00'),'.report-change-amount strong':text('+ R$ '+(90-i)+',00'),'.report-change-amount span':text('Aumento fictício')};return row;});
 const stale=new Node('li');stale.select={'h3':text('Categoria passada não pertence ao recorte'),'p':text('R$ 999,00'),'.report-change-amount strong':text('R$ 999,00')};
 let visible=[],remaining=[],remainingHidden=true,renderCalls=0,printCalls=0;
 const document={body:{dataset:{page:'relatorio'}},getElementById:get,createElement:t=>new Node(t),createDocumentFragment:()=>new Node('fragment'),querySelector:q=>q==='main'?new Node('main'):q==='button[data-espaco].active'?active:null,querySelectorAll:q=>{
  if(q==='#report-category-changes .report-change-row')return visible;
  if(q==='#report-category-changes .report-change-row, #report-category-changes-more:not([hidden]) #report-category-changes-remaining .report-change-row')return [...visible,...(!remainingHidden?remaining:[])];
  return [];
 }};
 const handlers={};const window={addEventListener:(name,fn)=>{handlers[name]=fn;},print(){printCalls++;}};
 const context={document,window,appPronto:true,atualizando:false,spaceTipo:space,HAS_STORE:true,HAS_AUTH:true,Store:{space:{tipo:space},status:'sync',uid:'fixture-owner'},Auth:{isEnabled:()=>true,getUserId:()=> 'fixture-owner'},reportMes:'2026-12',renderReport(){renderCalls++;visible=rows.slice(0,6);remaining=staleHidden?[stale]:rows.slice(6);remainingHidden=staleHidden||remaining.length===0;get('report-category-changes-more').hidden=remainingHidden;get('report-category-changes-more').open=false;}};
 vm.runInNewContext(source,context);
 if(mode==='click')get('report-print').handlers.click();else handlers.beforeprint();
 const root=get('report-print-document'),heading=root.children.findIndex(n=>n.textContent==='O que mudou por categoria'),table=heading<0?null:root.children.slice(heading+1).find(n=>n.tag==='table');
 const tableRows=table?.children[1].children.map(r=>r.children.map(c=>c.textContent))||[];
 return {root,tableRows,renderCalls,printCalls,after:()=>handlers.afterprint(),status:get('report-print-status')};
};
const failures=[];let passed=0;const check=(name,ok)=>{if(ok)passed++;else failures.push(name)};
for(const mode of ['click','beforeprint'])for(const count of [0,1,6,7,12])for(const space of ['pessoal','casal']){
 const r=fixture(count,{mode,space}),label=mode+'/'+count+'/'+space;
 check(label+' rerender current',r.renderCalls===1);check(label+' entry point',r.printCalls===(mode==='click'?1:0));
 check(label+' all categories in exact order',JSON.stringify(r.tableRows.map(row=>row[0]))===JSON.stringify(count?Array.from({length:count},(_,i)=>'Categoria '+(i+1)):['Nenhum dado neste recorte.']));
 check(label+' values unmodified',!count||r.tableRows.every((row,i)=>row[1]===`R$ 10,00 → R$ ${100-i},00`&&row[2]===`+ R$ ${90-i},00 · Aumento fictício`));
 check(label+' current scope',r.root.textContent.includes(space==='casal'?'Espaço: Casal':'Espaço: Pessoal')&&r.root.textContent.includes('Pagamento: Pix')&&r.root.textContent.includes('Cartão ou conta: Conta Fictícia'));
 check(label+' no unintended scope',space==='casal'?r.root.textContent.includes('Pessoa / rateio: Pessoa Fictícia'):!r.root.textContent.includes('Pessoa / rateio: Pessoa Fictícia'));
 check(label+' no error',r.status.hidden);r.after();check(label+' print copy cleared',r.root.children.length===0);
}
for(const mode of ['click','beforeprint']){
 const stale=fixture(2,{mode,staleHidden:true});check(mode+' hidden stale remaining list excluded',stale.tableRows.length===2&&!stale.root.textContent.includes('Categoria passada'));
 const notReady=fixture(12,{mode,ready:false});check(mode+' unavailable is fail-closed',notReady.renderCalls===0&&notReady.printCalls===0&&notReady.root.textContent.includes('Relatório indisponível')&&!notReady.root.textContent.includes('Categoria 1'));
}
console.log(JSON.stringify({passed,failed:failures.length,failures},null,2));assert.equal(failures.length,0,'O PDF deve incluir cada categoria do recorte');
