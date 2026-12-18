const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=p=>fs.readFileSync(require('node:path').join(__dirname,'..',p),'utf8');
const js=read('mei.js'), html=read('mei.html');
class Control {
 constructor(){this.events={};this.value='';this.checked=false;this.hidden=false;this.style={};this.offsetHeight=40;}
 addEventListener(name,fn){this.events[name]=fn;}
 async fire(name,p={}){await this.events[name]?.({preventDefault(){},...p});}
 setAttribute(){} replaceChildren(){} focus(){} select(){} append(){}
}
const template={user_id:'owner',entrada_cent:0,das_cent:8000,assinaturas_cent:3000,reserva_cent:0,percentual_bp:3200,percentual_padrao_bp:3200,percentual_excecao:false,das_pago_em:null,assinaturas_pago_em:null,entrada_estado:'vazia',entrada_regra:false,entrada_repetir_cent:null,entrada_anterior:null};
const jan={...template,mes:'2027-01-01',entrada_revisao:'start',das_pago_em:'2027-01-10'};
const mar={...template,mes:'2027-03-01',entrada_revisao:'manual',entrada_cent:77700,entrada_estado:'salva'};
let revision=0,confirm=true,writeCount=0;
const rows=[jan,mar],archive=[{user_id:'owner',mes:'2026-12-01',conteudo:{linhas:[],ajustes:template}}];
function from(table){
 const data=table==='finance_mei_mensal'?rows:archive;
 let tests=[],descending=false,mode,payload;
 const q={eq(k,v){tests.push(r=>r[k]===v);return q;},is(k,v){return q.eq(k,v);},
 lte(k,v){tests.push(r=>r[k]<=v);return q;},lt(k,v){tests.push(r=>r[k]<v);return q;},
 select(){return q;},order(k,opt){descending=!opt.ascending;return q;},limit(){return q;},
 insert(row){mode='insert';payload=row;return q;},update(row){mode='update';payload=row;return q;},
 async maybeSingle(){
  let r=data.filter(r=>tests.every(f=>f(r))).sort((a,b)=>descending?b.mes.localeCompare(a.mes):a.mes.localeCompare(b.mes))[0];
  if(mode==='insert'){
   if(data.some(x=>x.user_id===payload.user_id&&x.mes===payload.mes))return {error:'duplicado'};
   r={...template,...payload};data.push(r);
  }
  if(mode&&r){writeCount++;Object.assign(r,payload,{entrada_revisao:'rev-'+(++revision)});}
  return {data:r?JSON.parse(JSON.stringify(r)):null};
 }};
 return q;
}
class Clock extends Date {
 constructor(...args){super(...(args.length?args:['2027-01-12T12:00:00Z']));}
}
const doc={createElement:()=>new Control(),addEventListener(){}};
const controls=new Map([...html.matchAll(/id="(mei-[^"]+)"/g)].map(m=>[m[1],new Control()]));
doc.getElementById=id=>controls.get(id);
const get=id=>doc.getElementById('mei-'+id),ctx={document:doc,URL,URLSearchParams,Intl,Date:Clock,console,Auth:{isEnabled:()=>true,getUserId:()=>'owner',client:async()=>({from})}};
ctx.window={confirm:()=>confirm,URL,location:{href:'https://finance.test/mei?mes=2027-01',search:'?mes=2027-01'},history:{replaceState(){}}};
const pause=()=>new Promise(r=>setTimeout(r,0));
async function goto(ym){get('mes').value=ym;await get('mes').fire('change');await pause();}
async function enter(value){get('entrada').value=value;await get('entrada').fire('input');}
async function toggle(value){get('repetir').checked=value;await get('repetir').fire('change');}
async function save(btn='save'){assert.equal(get(btn).disabled,false);await get('form').fire('submit',{submitter:get(btn)});}
(async()=>{
 vm.runInNewContext(js,ctx);await ctx.window.FinanceMei.init();
 await enter('8000');await toggle(true);await save();
 assert.equal(jan.entrada_cent,800000);assert.equal(jan.entrada_repetir_cent,800000);assert.equal(jan.das_pago_em,'2027-01-10');
 await goto('2027-02');assert.match(get('entrada-situacao').textContent,/Previsão recorrente/);assert.equal(rows.length,2);
 await save('confirmar-prevista');assert.equal(rows.find(m=>m.mes==='2027-02-01').entrada_cent,800000);
 confirm=false;await get('excluir-entrada').fire('click');assert.match(get('entrada-situacao').textContent,/Entrada salva/);
 confirm=true;await get('excluir-entrada').fire('click');assert.match(get('entrada-situacao').textContent,/Entrada excluída/);
 await goto('2027-03');assert.equal(get('entrada').value,'777,00');assert.match(get('entrada-situacao').textContent,/Entrada salva/);
 await goto('2027-02');assert.equal(get('entrada').value,'');
 await get('desfazer-entrada').fire('click');assert.equal(get('entrada').value,'8.000,00');
 await goto('2027-04');await toggle(false);await save();
 assert.equal(rows.find(m=>m.mes==='2027-04-01').entrada_repetir_cent,null);
 await goto('2027-05');assert.equal(get('entrada').value,'');
 await goto('2027-04');await get('desfazer-entrada').fire('click');
 await goto('2027-05');assert.equal(get('entrada').value,'8.000,00');
 await goto('2027-01');await get('editar-entrada').fire('click');await enter('8600');await save();assert.equal(jan.entrada_repetir_cent,860000);
 await get('editar-entrada').fire('click');await enter('8800');jan.entrada_revisao='aba-concorrente';
 const writesBefore=writeCount;await save();
 assert.equal(writeCount,writesBefore);assert.equal(jan.entrada_cent,860000);assert.match(get('status').textContent,/outra aba/);
 await goto('2027-05');assert.equal(get('entrada').value,'8.600,00');
 await get('excluir-entrada').fire('click');assert.match(get('entrada-situacao').textContent,/Entrada excluída/);
 await get('desfazer-entrada').fire('click');assert.match(get('entrada-situacao').textContent,/Previsão recorrente/);
 await goto('2026-12');assert.equal(get('form').hidden,true);assert.equal(get('historico').hidden,false);
 console.log('PASS: tela MEI (DOM simulado), projeção, saldo salvo, exclusão, desfazer, concorrência, pagamentos, histórico');
})().catch(e=>{console.error(e);process.exitCode=1;});
