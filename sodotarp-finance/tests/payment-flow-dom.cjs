// Formulários reais em DOM isolado, com persistência fictícia e sem dados de produção.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8').split('document.addEventListener("DOMContentLoaded", async () => {')[0];
const stub=`window.testLog=[];window.confirm=()=>window.testConfirm!==false;
window.Auth={getUserId:()=>"actor",displayName:()=>"Pessoa teste",isEnabled:()=>false};
window.financeGuardSubmit=fn=>fn;
window.Store={uid:"actor",space:{tipo:"pessoal",workspaceId:"actor"},spaces:[{tipo:"pessoal",workspaceId:"actor"},{tipo:"casal",workspaceId:"couple"}],contas:[],contasPag:[],entradas:[],fixas:[],cartoes:[],_isRemote:()=>true,
 loadContasAll:async()=>{},_loadFixasFor:async()=>[],_dataKey:k=>k,
 _ensureClient:async()=>({from:table=>({select:()=>({eq:async()=>({data:table==="contas"?Store.contas:[]})})})}),
 addConta:async function(c){const record={...c,id:crypto.randomUUID()};testLog.push({action:"add",record});this.contas.push(record);return this.contas;},
 updateConta:async function(id,c){testLog.push({action:"edit",record:c});this.contas=this.contas.map(x=>x.id===id?{...x,...c}:x);return this.contas;},
 removeConta:async function(id){testLog.push({action:"delete",id});this.contas=this.contas.filter(x=>x.id!==id);return this.contas;},
 editCartao:async function(id,c,propagate){testLog.push({action:"card-edit",record:c,propagate});this.cartoes=this.cartoes.map(x=>x.id===id?{...x,...c}:x);return {contas:propagate?1:0,gastos:propagate?1:0};}
};`;
const setup=`
window.pageErrors=[];window.addEventListener('error',e=>pageErrors.push(e.message));
carregarMembrosCasal=async()=>{};nomesDoEspaco=["Pessoa teste"];spaceTipo="pessoal";appPronto=true;
Store.newId=()=>crypto.randomUUID();Store.add=async(tx,list)=>{testLog.push({action:"expense-add",record:tx});return [...list,tx];};
Store.cartoes=[{id:"card",nome:"Conta teste",banco:"Banco teste",pessoa:"Pessoa teste"}];cartoes=Store.cartoes;paymentSuggestionCards=Store.cartoes;
render=()=>{renderMonthlyAccounts();renderCartoes();};
if(document.getElementById("gasto-form")){novos=[{id:"repeat-source",local:"Mercado exemplo",valor:85.9,data:"2000-01-01",categoria:"Mercado",pagamento:"Pix",cartao:"Não se aplica",kind:"expense",historico:true}];initForm();}
if(document.getElementById("conta-form")){initContas();renderMonthlyAccounts();}
if(document.getElementById("cartao-form")){initCartoes();renderCartoes();}
initNav();window.mobileReady=true;
`;

let w;
async function evaluate(expression){return w.eval(expression);}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,description){for(let n=0;n<40;n++){if(await fn())return;await pause(10);}throw Error('Timeout: '+description);}
async function visit(page){
 if(w)await w.happyDOM.close();
 w=new Window({url:'https://finance.test/'+page,width:390,height:844,settings:{disableJavaScriptFileLoading:true,disableCSSFileLoading:true}});
 const html=fs.readFileSync(path.join(root,page.split('?')[0]),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'');
 w.Option=function(text,value){const option=w.document.createElement('option');option.text=text;option.value=value;return option;};
 w.document.write(html);w.eval(stub+'\n'+app+'\n'+fs.readFileSync(path.join(root,'registration-review.js'),'utf8')+'\n'+setup);
}
let Window;
(async()=>{
 ({Window}=await import(process.env.FINANCE_DOM_MODULE||'happy-dom'));
 await visit('despesas-fixas.html');
 assert.equal(await evaluate('FinanceRegistrationReview.reasons({forma_pagamento:"Dinheiro",categoria_gasto:"Mercado"},"account").length'),0);
 assert.ok((await evaluate('FinanceRegistrationReview.reasons({nome:"Teste",banco:"",pessoa:"Pessoa"},"card")')).includes('Banco'));
 await evaluate('FinanceRegistrationReview.render()');assert.equal(await evaluate('testLog.length'),0);

 assert.equal(await evaluate('document.querySelector("#f-conta-forma").options.length'),8);
 await evaluate('document.getElementById("f-conta-categoria").value="Parcelado";document.getElementById("f-conta-total").value="100,00";document.getElementById("f-conta-parcelas").value="3";document.getElementById("f-conta-inicio").value="2027-01";document.getElementById("f-conta-dia").value="31";atualizarFormConta()');
 const preview=await evaluate('Array.from(document.querySelectorAll(".installment-schedule li")).map(n=>n.textContent)');assert.equal(preview.length,3);assert.match(preview[0],/31\/01\/2027.*33,33/);assert.match(preview[1],/28\/02\/2027.*33,33/);assert.match(preview[2],/31\/03\/2027.*33,34/);assert.equal(await evaluate('testLog.length'),0);
 await evaluate('limparFormConta()');

 await evaluate(`for(const [id,value] of Object.entries({"f-conta-desc":"Compra teste","f-conta-total":"180,00","f-conta-dia":"10","f-conta-inicio":"2027-01","f-conta-pagamento":"Conta teste","f-conta-forma":"Pix"}))document.getElementById(id).value=value;document.getElementById('f-conta-pagamento').dispatchEvent(new Event('change'));document.getElementById('conta-form').requestSubmit();`);
 await until(()=>evaluate('testLog.length===1'),'new monthly account');
 assert.equal(await evaluate('testLog[0].record.banco'),'Banco teste');assert.equal(await evaluate('testLog[0].record.forma_pagamento'),'Pix');
 // Edit retains the form and separated payment fields.
 await evaluate('document.querySelector("#mensais-list button").click()');assert.equal(await evaluate('document.getElementById("f-conta-forma").value'),'Pix');
 await evaluate('document.getElementById("f-conta-desc").value="Compra editada";document.getElementById("conta-form").requestSubmit()');await until(()=>evaluate('testLog.length===2'),'edit');
 assert.equal(await evaluate('testLog[1].record.valor_total'),180);
 // Cancel duplicate, then explicitly accept. No extra save before confirmation.
 await evaluate('window.testConfirm=false;limparFormConta();document.getElementById("f-conta-desc").value="Compra editada";document.getElementById("f-conta-total").value="180";document.getElementById("f-conta-dia").value="10";document.getElementById("f-conta-inicio").value="2027-01";document.getElementById("conta-form").requestSubmit()');await pause(100);assert.equal(await evaluate('testLog.length'),2);
 await evaluate('window.testConfirm=true;document.getElementById("conta-form").requestSubmit()');await until(()=>evaluate('testLog.length===3'),'confirmed duplicate');
 // Linked purchase text shows recognition and payment months separately.
 await evaluate('Store.contas=[{...Store.contas[0],categoria:"Parcelado",parcelas_total:3,parcelas:3,valor_parcela:60,data_gasto:"2026-12-13",compra_lancamento_id:"purchase"}];syncContasFromStore();renderMonthlyAccounts()');
 assert.match(await evaluate('document.querySelector(".purchase-timeline").textContent'),/dezembro.*2026.*janeiro.*2027.*março.*2027/is);
 // Shared split remains editable and personal does not expose it.
 assert.equal(await evaluate('document.getElementById("f-conta-split-row").hidden'),true);await evaluate('Store.space={tipo:"casal",workspaceId:"couple"};syncContasFromStore();renderMonthlyAccounts()');assert.equal(await evaluate('document.getElementById("f-conta-split-row").hidden'),false);
 await evaluate('Store.space={tipo:"pessoal",workspaceId:"actor"};syncContasFromStore();renderMonthlyAccounts();[...document.querySelectorAll("#mensais-list button")].find(b=>b.textContent==="Excluir").click()');
 await until(()=>evaluate('Store.contas.length===0'),'delete monthly account');assert.equal(await evaluate('testLog.at(-1).action'),'delete');
 await visit('cartoes.html');await evaluate('document.querySelector("[data-edit-cartao]").click()');assert.equal(await evaluate('document.getElementById("f-cartao-nome").value'),'Conta teste');
 await evaluate('document.getElementById("f-cartao-nome").value="Conta padronizada";document.getElementById("f-cartao-propagate").checked=true;document.getElementById("cartao-form").requestSubmit()');await until(()=>evaluate('document.getElementById("cartoes-list").textContent.includes("Conta padronizada")'),'card edit');
 assert.equal(await evaluate('testLog[0].propagate'),true);assert.equal(await evaluate('document.getElementById("cartao-cancel").hidden'),true);assert.match(await evaluate('document.getElementById("cartoes-list").textContent'),/Conta padronizada/);
 await visit('lancar.html?repetir=repeat-source');assert.equal(await evaluate('document.getElementById("f-local").value'),'Mercado exemplo');assert.notEqual(await evaluate('document.getElementById("f-data").value'),'2000-01-01');assert.equal(await evaluate('testLog.length'),0);await evaluate('document.getElementById("gasto-form").requestSubmit()');await until(()=>evaluate('testLog.length===1'),'repeat save');assert.equal(await evaluate('testLog[0].action'),'expense-add');assert.notEqual(await evaluate('testLog[0].record.id'),'repeat-source');assert.equal(await evaluate('testLog[0].record.valor'),85.9);assert.equal(await evaluate('testLog[0].record.origem'),'App');
 await visit('ajuda.html');assert.ok(!(await evaluate('document.querySelector("main").textContent')).includes('Crie seu acesso'));
 const guide=await evaluate('[...document.querySelectorAll("summary")].find(x=>x.textContent.includes("Adicionar à tela")).parentElement.tagName');assert.equal(guide,'DETAILS');
 console.log('PASS: formulários, cadastro/edição/exclusão/duplicidade, campos separados, dezembro/janeiro, Pessoal/Casal, renomeação e Ajuda; teste DOM sem avaliação visual.');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{if(w)await w.happyDOM.close();});
