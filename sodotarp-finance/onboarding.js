/* First-use guidance: only UI preferences, no finances or permissions written. */
(function(global){
 "use strict";
 const prefix="sodotarp-finance-first-steps-v1:";
 const memory=new Map();
 const keyFor=s=>prefix+JSON.stringify([s.user||"local",s.workspace||s.space]);
 function stateFor(s){
  const key=keyFor(s);
  try{return memory.get(key)||global.localStorage.getItem(key)||"";}catch{return memory.get(key)||"";}
 }
 function save(s,value){
  if(!s)return;const key=keyFor(s);memory.set(key,value);
  try{global.localStorage.setItem(key,value);}catch{/* optional local preference */}
 }
 function model(s,forced=false){
  const c=s.counts||{},personal=s.space==="pessoal",recorded=Number(c.recorded||0),empty=recorded===0;
  const none=[c.income,c.cards,c.bills,c.expenses,c.recorded].every(x=>!Number(x||0));
  const status=stateFor(s);
  const guide=!!s.ready&&!!s.linked&&(forced||status==="active"||(none&&!status));
  const steps=[
   {title:"Escolha o espaço",detail:personal?"Você está no Pessoal. Seus detalhes ficam no seu espaço.":"Você está no Casal. Registre aqui as despesas compartilhadas.",done:true},
   {title:personal?"Cadastre suas entradas":"Cadastre entradas no Pessoal",detail:personal?"Adicione salário ou outras entradas mensais.":"Cada pessoa cadastra suas entradas no Pessoal. Só os totais autorizados aparecem no Casal.",href:"entradas.html",action:personal?"Cadastrar entradas":"Abrir Entradas",done:personal&&Number(c.income)>0,optional:!personal},
   {title:"Cadastre cartão ou conta, se usar",detail:"Informe banco, titular e ciclo do cartão para acompanhar faturas estimadas.",href:"cartoes.html#cartao-form",action:"Cadastrar cartão ou conta",done:Number(c.cards)>0,optional:true},
   {title:"Registre uma despesa",detail:"Use gasto avulso para o dia a dia ou despesa programada para contas recorrentes e parcelas. Não cadastre a mesma compra duas vezes.",href:"lancar.html",action:"Lançar gasto avulso",alt:"despesas-fixas.html",altAction:"Despesas programadas",done:Number(c.expenses)>0||Number(c.bills)>0||recorded>0},
   {title:"Confira o mês",detail:"Veja o Resumo do mês ou abra o Relatório. A sobra prevista não é saldo bancário.",href:"#dashboard-monthly",action:"Ver resumo",alt:"relatorio.html",altAction:"Abrir relatório",done:false,optional:true}
  ];
  return {guide,empty:!!s.ready&&!!s.linked&&empty,steps,none};
 }
 const get=id=>global.document.getElementById(id);
 let latest=null,signature="",wired=false;
 function focusHeading(){get("onboarding-heading")?.focus({preventScroll:true});get("primeiros-passos")?.scrollIntoView({block:"start"});}
 function reopen(){
  if(!latest?.ready||!latest.linked)return;
  save(latest,"active");render(latest);focusHeading();
 }
 function close(value){
  if(!latest)return;save(latest,value);render(latest);
  const target=get("onboarding-reopen")&&!get("onboarding-empty").hidden?get("onboarding-reopen"):get("dashboard-title");
  if(target){
   if(!target.hasAttribute("tabindex")&&target.tagName==="H2")target.setAttribute("tabindex","-1");
   target.focus({preventScroll:true});
  }
 }
 function wire(){
  if(wired)return;wired=true;
  get("onboarding-dismiss")?.addEventListener("click",()=>close("dismissed"));
  get("onboarding-done")?.addEventListener("click",()=>close("complete"));
  get("onboarding-reopen")?.addEventListener("click",reopen);
  global.addEventListener("hashchange",()=>{if(latest&&global.location.hash==="#primeiros-passos")render(latest);});
 }
 function link(text,href){
  const a=global.document.createElement("a");a.className="btn-ghost";a.textContent=text;a.href=href;return a;
 }
 function render(s){
  const host=get("primeiros-passos"),empty=get("onboarding-empty"),visuals=get("dashboard-visuals");
  if(!host||!empty||!visuals)return;
  latest=s;wire();
  const force=global.location.hash==="#primeiros-passos"&&s.ready&&s.linked;
  if(force){save(s,"active");const url=new URL(global.location.href);url.hash="";global.history.replaceState(null,"",url);}
  const m=model(s,force);
  if(m.guide&&!stateFor(s))save(s,"active");
  host.hidden=!m.guide;empty.hidden=!m.empty;
  // Never hide graphs merely due to month/category selection. Only the
  // truly empty workspace (no realized items) gets the contextual prompt.
  visuals.hidden=m.empty;
  if(!m.guide){signature="";return;}
  const list=get("onboarding-list"),next=JSON.stringify([s.space,m.steps]);
  get("onboarding-intro").textContent="Faça os passos que servem para você, no seu ritmo. Nenhum cartão ou conta é obrigatório para começar.";
  if(next!==signature){
   signature=next;
   list.replaceChildren(...m.steps.map((step,i)=>{
    const li=global.document.createElement("li");li.className="onboarding-step";li.dataset.done=String(step.done);
    const h=global.document.createElement("h3");h.textContent=step.title;
    const badge=global.document.createElement("span");badge.className="onboarding-step-state";badge.textContent=step.done?"✓ Feito":step.optional?"Opcional":"A fazer";h.append(" ",badge);
    const p=global.document.createElement("p");p.textContent=step.detail;
    li.append(h,p);
    if(step.href){const row=global.document.createElement("div");row.className="onboarding-step-actions";row.append(link(step.action,step.href));if(step.alt)row.append(link(step.altAction,step.alt));li.append(row);}
    return li;
   }));
  }
  if(force)focusHeading();
 }
 global.FinanceOnboarding={render,model,reopen};
})(window);
