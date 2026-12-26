const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const between=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const exact=between(source,'function txMomento(t) {','function resolveExplicitPaidAmounts(')+between(source,'function reportDetailRows(','function renderReportDetail(');
const context=vm.createContext({});vm.runInContext(exact,context);
const row=(id,data,hora,valor,extra={})=>Object.freeze({id,local:id,data,hora,valor,...extra});
const base=Object.freeze([
 row('manha','2026-12-12','08:00',200),
 row('noite','2026-12-12','20:30',5),
 row('incluido','2026-12-12','',10,{criado_em:'2026-12-12T16:02:34Z'}),
 row('hora-explicita','2026-12-12','14:00',2,{criado_em:'2026-12-12T23:00:00Z'}),
 row('dia-anterior','2026-12-11','23:59',400),
 row('dia-seguinte','2026-12-13','00:00',1),
 row('primeiro-dia','2026-12-01','00:00',1),
 row('baixa-parte-a','2026-12-01','',25,{_paymentVirtual:true,_movement_id:'baixa'}),
 row('baixa-parte-b','2026-12-01','',25,{_paymentVirtual:true,_movement_id:'baixa'}),
 row('baixa-outra','2026-12-01','',60,{_paymentVirtual:true,_movement_id:'outra'}),
 row('historico-sem-hora','2026-12-12','',30,{historico:true}),
 row('historico-sem-hora-menor','2026-12-12','',3,{historico:true}),
]);
const ids=rows=>Array.from(rows,r=>r.id),total=rows=>Array.from(rows).reduce((s,r)=>s+r.valor,0);
const before=JSON.stringify(base);
const recent=context.reportDetailRows(base,'recent');
assert.deepEqual(ids(recent),['dia-seguinte','noite','incluido','hora-explicita','manha','historico-sem-hora','historico-sem-hora-menor','dia-anterior','primeiro-dia','baixa-outra','baixa-parte-a']);
assert.deepEqual(ids(context.reportDetailRows(base)),ids(recent),'default also recent');
const byAmount=context.reportDetailRows(base,'amount');
assert.deepEqual(ids(byAmount),['dia-anterior','manha','baixa-outra','baixa-parte-a','historico-sem-hora','incluido','noite','historico-sem-hora-menor','hora-explicita','dia-seguinte','primeiro-dia']);
for(const view of [recent,byAmount]){
 assert.equal(view.length,11);
 assert.equal(view.find(r=>r._movement_id==='baixa').valor,50);
 assert.equal(total(view),total(base));
 assert.equal(new Set(ids(view)).size,11);
}
const filtered=Object.freeze(base.filter(r=>['hora-explicita','manha','baixa-parte-b'].includes(r.id)));
const filteredRecent=context.reportDetailRows(filtered,'recent');
assert.deepEqual(ids(filteredRecent),['hora-explicita','manha','baixa-parte-b']);
assert.equal(total(filteredRecent),total(filtered));
assert.equal(filteredRecent[2].valor,25,'one filtered rateio part remains a part');
const unknownTime=row('sem-hora','2026-12-12','',900,{criado_em:'2026-12-13T22:00:00Z'});
assert.deepEqual(ids(context.reportDetailRows(Object.freeze([unknownTime,base[1]]),'recent')),['noite','sem-hora'],'different-day creation does not grant a time to transaction');
assert.deepEqual(ids(context.reportDetailRows(Object.freeze([]),'recent')),[]);
assert.equal(JSON.stringify(base),before,'immutable inputs unchanged');
console.log('PASS: chronology, explicit and fallback times, monthly competence, amount sort, dedup, filters, totals, and immutable inputs');

 // Exercise the existing select change handler and report-detail DOM path.
 const nodes={};function dom(tag){return {tag,style:{},children:[],attrs:{},value:'',textContent:'',handlers:{},
 append(...xs){this.children.push(...xs)},replaceChildren(...xs){this.children=xs},setAttribute(k,v){this.attrs[k]=v},
 addEventListener(k,f){this.handlers[k]=f},focus(){},scrollIntoView(){},get selectedOptions(){return [{textContent:this.value}]}};}
 for(const id of ['dashboard-filters','dash-categoria','dash-pagamento','dash-cartao','dash-pessoa','report-detail-order','report-category-breakdown','report-detail-list','report-detail-count','report-category-scope','report-detail-category-context','report-detail-category-label'])nodes[id]=dom('div');
 nodes['report-detail-order'].value='recent';
 const fmt=n=>'R$ '+n.toFixed(2).replace('.',',');
 Object.assign(context,{document:{body:{dataset:{page:'relatorio'}},createElement:dom},spaceTipo:'casal',
 el:id=>nodes[id]||null,setText:(id,text)=>{if(nodes[id])nodes[id].textContent=text;},
 monthName:m=>m,monthOfDate:d=>d.slice(0,7),formatISODate:d=>d,brl:fmt,
 sumBy:(xs,fn)=>{const m=new Map();for(const x of xs){const k=fn(x);m.set(k,(m.get(k)||0)+x.valor)}return [...m];}});
 const filterFixture=Object.freeze(base.map((r,i)=>Object.freeze({...r,categoria:i===0||i===1?'Mercado':'Outros',pagamento:'Pix',cartao:'Conta Fictícia',pessoa:'Pessoa Fictícia'})));
 let draws=0;
 context.render=()=>{const filters=context.reportActiveFilters(),items=context.reportFilteredTransactions(filterFixture,filters);draws++;
 context.renderReportDetail(items,total(items),filters);};
 vm.runInContext(between(source,'const REPORT_EXPENSE_FILTERS','function syncReportFilterOptions(')+between(source,'function renderReportDetail(','// Visão adicional:'),context);
 const handler=source.match(/\["dash-categoria","dash-pagamento","dash-cartao","dash-pessoa","report-detail-order"\]\.forEach\(id=>el\(id\)\?\.addEventListener\("change",render\)\);/);
 assert(handler,'exact change handler exists');vm.runInContext(handler[0],context);
 const names=()=>nodes['report-detail-list'].children.map(li=>li.children[0].children[0].textContent);
 context.render();assert.deepEqual(names(),ids(recent));const countLabel=nodes['report-detail-count'].textContent;
 nodes['report-detail-order'].value='amount';nodes['report-detail-order'].handlers.change();
 assert.deepEqual(names(),ids(byAmount));assert.equal(nodes['report-detail-count'].textContent,countLabel);
 nodes['dash-categoria'].value='Mercado';nodes['dash-categoria'].handlers.change();
 assert.deepEqual(names(),['manha','noite']);
 nodes['report-detail-order'].value='recent';nodes['report-detail-order'].handlers.change();
 assert.deepEqual(names(),['noite','manha']);assert.equal(nodes['dash-categoria'].value,'Mercado');
 assert.equal(nodes['report-detail-count'].textContent,'2 gasto(s) · '+fmt(205));assert.equal(draws,4);
 console.log('PASS: exact report-detail rendering and select change events; amount and category retained');
