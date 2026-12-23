"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const {calc,cents,percent,extrato,shiftMonth}=require("../mei.js");
assert.equal(shiftMonth("2026-12",1),"2027-01");
assert.equal(shiftMonth("2027-01",-1),"2026-12");
assert.equal(shiftMonth("1900-01",-1),"1900-01");
assert.equal(shiftMonth("2199-12",1),"2199-12");
assert.equal(cents("6.800,00"),680000);
for(const x of ["8000","8.000","8.000,00"])assert.equal(cents(x),800000);
assert.equal(cents("8000,50"),800050);
assert.equal(cents("0,01"),1);
for(const x of ["", "-1", "1.23", "1,000", "1e2","10000000,01"])assert.equal(cents(x),null);
assert.deepEqual(calc(680000,8555,9150,0,3200),{lucro:217600,despesas:17705,caixa:0,retirada:444695});
assert.equal(calc(0,8555,9150,0,3200).retirada,-17705);
assert.equal(percent("32,5"),3250);
assert.equal(percent("100"),10000);
for(const x of ["32%", "101", "1.000", "-2", ""])assert.equal(percent(x),null);
let out=calc(500000,8500,10000,25000,3200);
assert.deepEqual(extrato(500000,8500,10000,25000,out),{entrada:500000,lucro:-160000,retirada:-296500,das:-8500,assinaturas:-10000,saldo:25000,reserva:25000,livre:0});
assert.equal(calc(500000,8500,10000,25000,1200).lucro,60000);
out=calc(100,500,250,300,3200);
assert.equal(extrato(100,500,250,300,out).livre,-982);
const script=fs.readFileSync(require.resolve("../mei.js"),"utf8");
async function run(){
 const dom={},listen={};let exported=null,focused=null;const el=id=>dom[id]??={hidden:true,value:"",handlers:{},attributes:{},offsetHeight:720,style:{},focus(){focused=id},select(){},append(){},setAttribute(k,v){this.attributes[k]=v},replaceChildren(){},addEventListener(k,f){this.handlers[k]=f}};
 const user="example-account-A",rows=[],queries=[],writes=[];
 const other={user_id:"example-account-B",mes:"2027-01-01",entrada_cent:9999999,entrada_estado:"salva",entrada_regra:true,entrada_repetir_cent:9999999,entrada_revisao:"other-revision"};
 const otherBefore=structuredClone(other);
 const archived=[{user_id:user,mes:"2026-12-01",conteudo:{linhas:[]}},{user_id:other.user_id,mes:"2026-12-01",conteudo:{linhas:[{descricao:"outra conta"}]}}];
 let gate=null,revision=0,confirmed=false;
 const clone=x=>x==null?x:JSON.parse(JSON.stringify(x));
 // Model the current PostgREST query chain, including ownership, period, CAS,
 // insert uniqueness, ordering, pagination, and returned snapshots (no live DB).
 const client={from(table){
   assert.ok(["finance_mei_mensal","finance_mei_historico"].includes(table),table);
   let criteria=[],columns=null,descending=false,max=Infinity,mode="read",payload=null;
   const add=(op,key,val)=>{criteria.push([op,key,val]);return q;};
   const matches=row=>criteria.every(([op,key,val])=>op==="eq"||op==="is"?row[key]===val:op==="lt"?row[key]<val:row[key]<=val);
   const scoped=()=>assert.ok(criteria.some(([op,key,val])=>op==="eq"&&key==="user_id"&&val===user),"query must scope owner");
   const project=row=>row?Object.fromEntries(columns.split(",").filter(k=>Object.hasOwn(row,k)).map(k=>[k,clone(row[k])])):null;
   const ordered=()=>{scoped();return (table==="finance_mei_mensal"?rows.concat(other):archived).filter(matches).sort((a,b)=>descending?b.mes.localeCompare(a.mes):a.mes.localeCompare(b.mes)).slice(0,max);};
   const record=()=>queries.push({table,mode,criteria:clone(criteria),columns});
   const q={select(v){columns=v;return q;},eq(k,v){return add("eq",k,v)},is(k,v){return add("is",k,v)},lt(k,v){return add("lt",k,v)},lte(k,v){return add("lte",k,v)},
     order(k,opt){assert.equal(k,"mes");descending=!opt.ascending;return q;},limit(n){max=n;return q;},
     update(x){assert.equal(table,"finance_mei_mensal");mode="update";payload=clone(x);return q;},
     insert(x){assert.equal(table,"finance_mei_mensal");mode="insert";payload=clone(x);return q;},
     async maybeSingle(){
       record();
       if(gate)await gate;
       if(mode==="insert"){
         assert.equal(payload.user_id,user);assert.match(payload.mes,/^\d{4}-\d{2}-01$/);
         if(rows.some(r=>r.user_id===payload.user_id&&r.mes===payload.mes))return {data:null,error:{code:"23505"}};
         const row={das_pago_em:null,assinaturas_pago_em:null,entrada_anterior:null,...payload,entrada_revisao:"revision-"+(++revision)};
         rows.push(row);writes.push({mode,payload});return {data:project(row)};
       }
       const found=ordered();assert.ok(found.length<=1,"maybeSingle not unique");
       const row=found[0];
       if(mode==="update"){
         assert.ok(criteria.some(([op,key])=>op==="eq"&&key==="mes"),"update scoped to month");
         if(Object.hasOwn(payload,"entrada_revisao")){
           assert.equal(payload.entrada_revisao,null);
           assert.ok(criteria.some(([op,key])=>op==="eq"&&key==="entrada_revisao"),"CAS required");
         }else{
           const k=Object.keys(payload)[0],expense=k.replace("_pago_em","");
           assert.ok(["das","assinaturas"].includes(expense));
           assert.ok(criteria.some(([op,key])=>op==="eq"&&key===expense+"_cent"),"price guard");
           assert.ok(criteria.some(([op,key])=>key===k&&["eq","is"].includes(op)),"payment state guard");
         }
         if(!row)return {data:null};
         Object.assign(row,payload);
         if(Object.hasOwn(payload,"entrada_revisao"))row.entrada_revisao="revision-"+(++revision);
         writes.push({mode,payload});
       }
       return {data:project(row)};
     },
     async range(a,b){record();return {data:ordered().slice(a,b+1).map(project)};}
   };
   return q;
 }};
 const win={confirm:()=>confirmed,location:{search:"?mes=2027-01"}},Auth={enabled:false,uid:null,isEnabled(){return this.enabled},getUserId(){return this.uid},client:async()=>client};
 class Clock extends Date {constructor(...args){super(...(args.length?args:["2027-01-12T12:00:00Z"]));}}
 vm.runInNewContext(script,{window:win,Auth,URLSearchParams,Date:Clock,financeDownload:(txt)=>{exported=JSON.parse(txt)},document:{getElementById:el,createElement:()=>({}),addEventListener:(k,v)=>listen[k]=v}});
 await win.FinanceMei.init();
 assert.equal(el("mei-form").hidden,true);
 assert.equal(queries.length,0);assert.equal(writes.length,0);
 Auth.enabled=true;await win.FinanceMei.init();
 assert.equal(el("mei-form").hidden,true);assert.equal(queries.length,0);
 Auth.uid=user;await win.FinanceMei.init();
 assert.equal(el("mei-form").hidden,false);
 let m=el("mei-mes");assert.equal(m.value,"2027-01");
 assert.equal(el("mei-entrada").value,"");
 assert.equal(el("mei-mes-visivel").value,"01");
 assert.equal(el("mei-ano").value,"2027");
 const entrada=el("mei-entrada");
 entrada.handlers.blur();assert.equal(entrada.value,"");
 entrada.value="1.23";entrada.handlers.input();entrada.handlers.blur();assert.equal(entrada.value,"1.23");
 entrada.value="8000";entrada.handlers.input();entrada.handlers.blur();assert.equal(entrada.value,"8.000,00");
 assert.equal(rows.length,0);
 entrada.value="8000,50";entrada.handlers.input();entrada.handlers.blur();assert.equal(entrada.value,"8.000,50");
 entrada.value="6800";entrada.handlers.input();
 let prevented=false;
 const navClick=target=>listen.click({target:{closest:()=>({target})},preventDefault:()=>{prevented=true;}});
 navClick("_blank");assert.equal(prevented,false);assert.equal(entrada.value,"6800");
 navClick("");assert.equal(prevented,true);assert.equal(entrada.value,"6800");

 assert.equal(el("mei-save").disabled,true);
 await el("mei-form").handlers.submit({preventDefault(){}});assert.equal(writes.length,0);
 for(const [k,v] of [["das","85,55"],["assinaturas","91,50"],["reserva","0"],["percentual","32"]]){el("mei-"+k).value=v;el("mei-"+k).handlers.input();}
 assert.match(el("mei-retirada").textContent,/4\.446,95/);
 await el("mei-form").handlers.submit({preventDefault(){}});
 assert.equal(rows[0].user_id,user);
 assert.equal(rows[0].entrada_cent,680000);
 assert.equal(entrada.value,"6.800,00");
 assert.equal(rows[0].assinaturas_cent,9150);
 assert.equal(rows[0].percentual_bp,3200);
 assert.match(el("mei-ext-lucro").textContent,/-R.*2\.176,00/);
 assert.match(el("mei-ext-saldo").textContent,/0,00/);
 assert.equal(writes.length,1);
 assert.ok(queries.some(q=>q.mode==="read"&&q.table==="finance_mei_mensal"&&q.criteria.some(([op,k,v])=>op==="lt"&&k==="mes"&&v==="2027-01-01")&&q.criteria.some(([op,k,v])=>op==="eq"&&k==="entrada_regra"&&v===true)));
 assert.deepEqual(other,otherBefore);
 assert.equal(el("mei-das-situacao").textContent,"Pendente");
 await el("mei-das-pago").handlers.click();
 assert.match(rows[0].das_pago_em,/^\d{4}-\d{2}-\d{2}$/);
 assert.match(el("mei-das-situacao").textContent,/^Pago/);
 assert.equal(el("mei-assinaturas-situacao").textContent,"Pendente");
 el("mei-das").value="90";el("mei-das").handlers.input();
 assert.equal(el("mei-save").disabled,true);
 await el("mei-das-pago").handlers.click();
 assert.equal(rows[0].das_pago_em,"2027-01-12"); // Dirty paid amount cannot undo via disabled button.
 assert.equal(writes.length,2);
 assert.match(el("mei-aviso").textContent,/Desfaça/);
 confirmed=true;
 await el("mei-proximo").handlers.click();await el("mei-anterior").handlers.click();
 confirmed=false;
 await el("mei-das-pago").handlers.click();
 assert.equal(rows[0].das_pago_em,null);
 assert.equal(writes.length,3);
 assert.equal(el("mei-das-situacao").textContent,"Pendente");
 assert.equal(el("mei-das").value,"85,55");
 el("mei-ajustes").open=false;el("mei-editar-percentual").handlers.click();
 assert.equal(el("mei-ajustes").open,true);
 assert.equal(focused,"mei-percentual");
 el("mei-percentual").value="27";el("mei-percentual").handlers.input();
 el("mei-excecao").checked=true;el("mei-excecao").handlers.change();
 await el("mei-form").handlers.submit({preventDefault(){}});
 assert.equal(rows.at(-1).percentual_bp,2700);
 assert.equal(rows.at(-1).percentual_padrao_bp,3200);
 assert.equal(rows.length,1);
 // Simulate another tab updating revision and attempt an obsolete update.
 const writesBeforeConflict=writes.length;
 rows[0].entrada_revisao="another-tab";
 el("mei-percentual").value="29";el("mei-percentual").handlers.input();
 await el("mei-form").handlers.submit({preventDefault(){}});
 assert.equal(writes.length,writesBeforeConflict);
 assert.equal(rows[0].percentual_bp,2700);
 assert.match(el("mei-status").textContent,/outra aba/);
 // Restore the current period from read, never a blind retry.
 confirmed=true;
 await el("mei-proximo").handlers.click();await el("mei-anterior").handlers.click();
 confirmed=false;
 assert.equal(percent(el("mei-percentual").value),2700);
 let resume;gate=new Promise(resolve=>{resume=resolve;});
 const forward=el("mei-proximo").handlers.click();
 assert.equal(m.value,"2027-02");
 assert.equal(el("mei-form").hidden,true);
 assert.equal(el("mei-carregando").hidden,false);
 assert.equal(el("mei-conteudo").style.minHeight,"720px");
 assert.equal(el("mei-conteudo").attributes["aria-busy"],"true");
 const back=el("mei-anterior").handlers.click();
 gate=null;resume();await Promise.all([forward,back]);
 assert.equal(el("mei-form").hidden,false);
 assert.equal(el("mei-carregando").hidden,true);
 assert.equal(el("mei-conteudo").style.minHeight,"");
 assert.equal(el("mei-conteudo").attributes["aria-busy"],"false");
 assert.equal(m.value,"2027-01");
 assert.equal(entrada.value,"6.800,00");
 el("mei-ano").value="2099";await el("mei-ano").handlers.change();
 assert.equal(el("mei-entrada").value,"");
 assert.equal(el("mei-assinaturas").value,"91,50");
 assert.equal(percent(el("mei-percentual").value),3200);
 assert.equal(el("mei-excecao").checked,false);
 await el("mei-exportar").handlers.click();
 assert.equal(exported.historico[0].mes,"2026-12-01");
 assert.equal(exported.meses.length,1);
 assert.equal(exported.meses[0].percentual_bp,2700);
 assert.equal(exported.historico.length,1);
 assert.deepEqual(other,otherBefore);
 assert.ok(queries.filter(q=>q.mode!=="insert").every(q=>q.criteria.some(([op,k,v])=>op==="eq"&&k==="user_id"&&v===user)));
 console.log("MEI: valores, login obrigatório, gravação por competência e reaproveitamento de ajustes OK (dados fictícios).");
}
run().catch(e=>{console.error(e);process.exitCode=1;});
