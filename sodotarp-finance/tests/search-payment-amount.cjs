const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(path.join(__dirname,'../finance-tools.js'),'utf8');
const stub={id:'conta1',workspace_id:'p1',descricao:'Conta Fictícia',valor_total:290,valor_parcela:290,inicio_mes:'2026-10'};
const payments=Object.freeze([
 {conta_id:'conta1',mes:'2026-12',valor_pago:null},
 {conta_id:'conta1',mes:'2026-11',valor_pago:123.75},
 {conta_id:'conta1',mes:'2026-10',valor_pago:0},
 {conta_id:'conta1',mes:'2026-09',valor_pago:'45.90'},
 {conta_id:'conta1',mes:'2026-08',valor_pago:undefined},
 {conta_id:'conta1',mes:'2026-07',valor_pago:''},
 {conta_id:'conta1',mes:'2026-06',valor_pago:'n/a'}
].map(Object.freeze));
const account=Object.freeze(stub);
const mk=tag=>({tag,id:'',textContent:'',className:'',value:'',open:true,attrs:{},children:[],
 append(...xs){this.children.push(...xs)},replaceChildren(...xs){this.children=xs},setAttribute(k,v){this.attrs[k]=v}});
const trace=[],body=mk('div'),status=mk('p'),input=mk('input'),submit=mk('button'),dialog=mk('dialog');
input.value='Conta';
function result(table){
 return table==='lancamentos'?[]:table==='contas'?[account]:table==='contas_pagamentos'?payments:[];
}
const client={from(table){
 const q={then(ok,bad){trace.push([table,'resolve']);return Promise.resolve({data:result(table),error:null}).then(ok,bad)}};
 for(const method of ['select','in','ilike','order','limit','eq'])q[method]=(...args)=>{trace.push([table,method,args]);return q};
 return q;
}};
const context=vm.createContext({window:{},document:{createElement:mk},Auth:{getUserId:()=> 'owner-fixture',client:async()=>client},
 Store:{spaces:[{workspaceId:'p1',tipo:'pessoal'}]},fixture:{body,status,input,submit,dialog}});
const ending=' root.FinanceTools={init,invalidate,searchRows,prepareTool,focusTool,decorateToolbar};';
assert.equal(source.split(ending).length,2);
vm.runInContext(source.replace(ending,ending+"\nsearch=fixture.dialog;searchBody=fixture.body;searchStatus=fixture.status;searchInput=fixture.input;searchSubmit=fixture.submit;root.__test={runSearch,viewRecord,resultRow};"),context);
const format=n=>Number(n||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const expected=['Valor da baixa não registrado','Valor registrado: '+format(123.75),'Valor registrado: '+format(0),'Valor registrado: '+format(45.9),'Valor da baixa não registrado','Valor da baixa não registrado','Valor da baixa não registrado'];
const strip=s=>s.replace(/[\s\u00a0]+/g,' ');
async function run(){
 await context.window.__test.runSearch();
 assert.equal(submit.disabled,false);assert(status.textContent.includes('Resultados'));
 assert.equal(body.children.length,2,'Contas e pagamentos, sem lançamentos');
 const accountRow=body.children[0].children[1];
 assert.equal(accountRow.children[2].textContent,format(290)+' · Primeiro mês: 10/2026');
 const rows=body.children[1].children.slice(1);
 assert.equal(rows.length,payments.length);
 for(let i=0;i<rows.length;i++){
  assert.equal(strip(rows[i].children[2].textContent),strip(expected[i]+' · '+payments[i].mes.slice(5)+'/'+payments[i].mes.slice(0,4)));
  assert(rows[i].children[1].textContent.includes('Pagamento'));
 }
 // The actual button invokes viewRecord(), which shows the account's historical payments.
 await rows[0].children[3].onclick();
 const details=body.children.filter(x=>x.tag==='p');
 assert.equal(details.length,payments.length);
 for(let i=0;i<details.length;i++)assert.equal(strip(details[i].textContent),strip(payments[i].mes+' · '+expected[i]));
 assert(status.textContent.includes('consulta do registro'));
 assert(trace.some(x=>x[0]==='contas_pagamentos'&&x[1]==='in'));
 assert(trace.some(x=>x[0]==='contas_pagamentos'&&x[1]==='eq'));
 assert.equal(trace.filter(x=>x[1]==='resolve').length,5,'same queries; no writes');
 const expense=context.window.__test.resultRow('expense',{workspace_id:'p1',local:'Despesa',valor:12.34,data:'2026-12-12',kind:'expense'});
 assert.equal(expense.children[2].textContent,format(12.34)+' · 12/12/2026');
 assert.equal(account.valor_parcela,290);assert.equal(payments[0].valor_pago,null);
 console.log('PASS: actual Search and payment detail button, snapshot including zero, missing/invalid values, unchanged account/expense row and mocked read queries');
}
run().catch(e=>{console.error(e);process.exitCode=1});
