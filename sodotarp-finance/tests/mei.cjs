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
 const dom={},listen={};let exported=null;const el=id=>dom[id]??={hidden:true,value:"",handlers:{},setAttribute(){},replaceChildren(){},addEventListener(k,f){this.handlers[k]=f}};
 const user="example-account-A",rows=[],filters=[];
 const client={from(table){
   if(table==="finance_mei_historico")return {select(){return this},eq(){return this},lte(){return this},order(){return this},limit(){return this},async maybeSingle(){return {data:null}},async range(){return {data:[{mes:"2026-12-01",conteudo:{linhas:[]}}]}}};
   assert.equal(table,"finance_mei_mensal");
   let patch=null;
   return {select(){return this},eq(key,val){if(!patch)filters.push([key,val]);return this},is(){return this},lte(){return this},order(){return this},limit(){return this},
     async maybeSingle(){if(patch)Object.assign(rows.at(-1),patch);return {data:rows.at(-1)}},
     update(changes){patch=changes;return this},
     upsert(row,{onConflict}){assert.equal(onConflict,"user_id,mes");rows.push(row);return this},
     async single(){return {data:rows.at(-1)}},async range(){return {data:[rows.at(-1)]}}}
 }};
 const win={confirm:()=>false,location:{search:"?mes=2027-01"}},Auth={enabled:false,isEnabled(){return this.enabled},getUserId:()=>user,client:async()=>client};
 vm.runInNewContext(script,{window:win,Auth,URLSearchParams,financeDownload:(txt)=>{exported=JSON.parse(txt)},document:{getElementById:el,createElement:()=>({}),addEventListener:(k,v)=>listen[k]=v}});
 await win.FinanceMei.init();
 assert.equal(el("mei-form").hidden,true);
 Auth.enabled=true;await win.FinanceMei.init();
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
 assert.equal(el("mei-save").disabled,true);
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
 assert.deepEqual(filters,[["user_id",user]]);
 assert.equal(el("mei-das-situacao").textContent,"Pendente");
 await el("mei-das-pago").handlers.click();
 assert.match(rows[0].das_pago_em,/^\d{4}-\d{2}-\d{2}$/);
 assert.match(el("mei-das-situacao").textContent,/^Pago/);
 assert.equal(el("mei-assinaturas-situacao").textContent,"Pendente");
 el("mei-das").value="90";el("mei-das").handlers.input();
 assert.equal(el("mei-save").disabled,true);
 await el("mei-das-pago").handlers.click();
 assert.equal(rows[0].das_pago_em,null);
 el("mei-das").value="85,55";el("mei-das").handlers.input();
 el("mei-percentual").value="25";el("mei-percentual").handlers.input();
 el("mei-excecao").checked=true;el("mei-excecao").handlers.change();
 await el("mei-form").handlers.submit({preventDefault(){}});
 assert.equal(rows.at(-1).percentual_bp,2500);
 assert.equal(rows.at(-1).percentual_padrao_bp,3200);
 await el("mei-proximo").handlers.click();
 assert.equal(m.value,"2027-02");
 await el("mei-anterior").handlers.click();
 assert.equal(m.value,"2027-01");
 assert.equal(entrada.value,"6.800,00");
 el("mei-ano").value="2099";await el("mei-ano").handlers.change();
 assert.equal(el("mei-entrada").value,"");
 assert.equal(el("mei-assinaturas").value,"91,50");
 assert.equal(percent(el("mei-percentual").value),3200);
 assert.equal(el("mei-excecao").checked,false);
 await el("mei-exportar").handlers.click();
 assert.equal(exported.historico[0].mes,"2026-12-01");
 assert.equal(exported.meses[0].percentual_bp,2500);
 console.log("MEI: valores, login obrigatório, gravação por competência e reaproveitamento de ajustes OK (dados fictícios).");
}
run().catch(e=>{console.error(e);process.exitCode=1;});
