function invalidateCoupleBudget(){coupleBudgetKey="";coupleBudgetData=null;coupleBudgetPending="";coupleBudgetGeneration++;}
/* Resumo do Casal: somente totais autorizados, sem detalhes do Pessoal. */
let coupleBudgetHost=null,coupleBudgetData=null,coupleBudgetKey="",coupleBudgetPending="",coupleBudgetGeneration=0,coupleBudgetMonth="";
function budgetElement(tag,text,cls){const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;}
function coupleBudgetValues(data){
 const members=data?.membros||[],hasPair=members.length===2;
 const incomesReady=hasPair&&members.every(m=>m.compartilha_entradas&&m.entradas!=null);
 const expensesReady=hasPair&&members.every(m=>m.compartilha_contas&&m.contas_pessoais!=null);
 const income=incomesReady?members.reduce((n,m)=>n+Number(m.entradas),0):null;
 const shared=Number(data?.contas_compartilhadas||0);
 const expenses=expensesReady?shared+members.reduce((n,m)=>n+Number(m.contas_pessoais),0):null;
 return {income,expenses,shared,result:income!=null&&expenses!=null?income-expenses:null,hasPair};
}
function initCoupleBudget(){
 if(!["dashboard","contas"].includes(document.body.dataset.page))return;
 coupleBudgetHost=document.createElement("section");coupleBudgetHost.className="card";coupleBudgetHost.id="couple-budget";coupleBudgetHost.hidden=true;
 const before=document.querySelector("main .kpis");if(before)before.before(coupleBudgetHost);else document.querySelector("main")?.append(coupleBudgetHost);
 renderCoupleBudget();
}
async function fetchCoupleBudget(key,ws,month){
 const generation=++coupleBudgetGeneration;coupleBudgetPending=key;coupleBudgetData=null;coupleBudgetKey="";coupleBudgetHost.replaceChildren(budgetElement("h2","Orçamento mensal do Casal"),budgetElement("p","Consultando os totais autorizados…","muted"));
 try{
  const client=await Auth.client();const {data,error}=await client.rpc("finance_orcamento_casal",{p_workspace:ws,p_mes:month});if(error)throw error;
  if(generation!==coupleBudgetGeneration||spaceTipo!=="casal"||Store.space.workspaceId!==ws)return;
  coupleBudgetData=data;coupleBudgetKey=key;coupleBudgetPending="";paintCoupleBudget(ws,month);
 }catch(error){
  if(generation!==coupleBudgetGeneration)return;
  coupleBudgetPending="";coupleBudgetHost.replaceChildren(budgetElement("h2","Orçamento mensal do Casal"),budgetElement("p","Não foi possível consultar o resumo. Nenhum total privado foi carregado.","muted"));
  const retry=budgetElement("button","Tentar novamente","btn-ghost");retry.type="button";retry.onclick=()=>fetchCoupleBudget(key,ws,month);coupleBudgetHost.append(retry);
 }
}
function renderCoupleBudget(){
 if(!coupleBudgetHost)return;
 if(spaceTipo!=="casal"||!Store.space?.workspaceId||String(Store.space.workspaceId).startsWith("local-")){
  coupleBudgetHost.hidden=true;coupleBudgetHost.replaceChildren();coupleBudgetData=null;coupleBudgetKey="";coupleBudgetPending="";coupleBudgetGeneration++;return;
 }
 coupleBudgetHost.hidden=false;
 if(!coupleBudgetMonth)coupleBudgetMonth=currentMonth();
 const month=document.body.dataset.page==="contas"?contasMes:coupleBudgetMonth;
 const ws=Store.space.workspaceId,key=Store.uid+":"+ws+":"+month;
 if(key===coupleBudgetKey&&coupleBudgetData){paintCoupleBudget(ws,month);return;}
 if(key===coupleBudgetPending)return;
 void fetchCoupleBudget(key,ws,month);
}
function paintCoupleBudget(ws,month){
 const host=coupleBudgetHost,data=coupleBudgetData,v=coupleBudgetValues(data);host.replaceChildren(budgetElement("h2","Orçamento mensal do Casal"));
 const row=budgetElement("div",null,"actions");
 if(document.body.dataset.page==="dashboard"){
  const label=budgetElement("label","Mês deste resumo");const input=document.createElement("input");input.type="month";input.value=month;input.setAttribute("aria-label","Mês do orçamento do Casal");input.onchange=()=>{if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.value))return;coupleBudgetMonth=input.value;renderCoupleBudget();};label.append(input);row.append(label);
 }else row.append(budgetElement("p",monthName(month),"muted"));
 const refresh=budgetElement("button","Atualizar resumo","btn-ghost");refresh.type="button";refresh.onclick=()=>{coupleBudgetKey="";renderCoupleBudget();};row.append(refresh);host.append(row);
 host.append(budgetElement("p","Entradas mensais cadastradas no Pessoal + contas pessoais dos dois e contas compartilhadas deste mês, contadas uma única vez.","muted"));
 const cards=budgetElement("div",null,"kpis");
 const authorize=" Para liberar os totais, cada pessoa deve entrar na própria conta, selecionar Casal, abrir Controlar o compartilhamento dos meus totais, marcar o que deseja compartilhar e tocar em Salvar minha escolha. As descrições do Pessoal continuam privadas. É necessário ter duas pessoas vinculadas.";
 for(const [label,value,note,explanation]of [
  ["Entradas do casal",v.income,"Soma das entradas mensais autorizadas","Soma as entradas mensais cadastradas no Pessoal de cada integrante que autorizou o compartilhamento. É a base atual do cadastro, não um extrato bancário nem a reconstrução da renda de meses anteriores. Aguardando autorização significa que falta o aceite de um integrante ou o vínculo da outra pessoa."+authorize],
  ["Saídas previstas (contas)",v.expenses,"Pessoais dos dois + compartilhadas, sem somar o rateio novamente","Soma as contas pessoais autorizadas dos dois e as contas compartilhadas do mês, uma única vez. O rateio das contas do Casal não é somado novamente. Inclui as contas previstas para o mês, pagas ou pendentes; não inclui os gastos avulsos da aba Despesas. Se faltar autorização para as contas pessoais de alguém, o total não é tratado como zero."+authorize],
  ["Saldo previsto",v.result,"Entradas menos contas previstas; não é saldo bancário","É o total das entradas do Casal menos as saídas previstas das contas pessoais e compartilhadas. Um resultado positivo indica uma sobra estimada; negativo indica que as contas previstas superam as entradas. Não é o saldo disponível no banco e não inclui gastos avulsos. Só é calculado quando os dois autorizam os totais necessários."+authorize]
 ]){
  const card=budgetElement("div",null,"kpi"),heading=budgetElement("div",label+" ","label");
  const info=budgetElement("button","i","info-btn");info.type="button";info.setAttribute("aria-label","Como funciona: "+label);
  const hoverText={
   "Entradas do casal":"Soma das entradas mensais autorizadas dos dois. Se aparece Aguardando autorização, cada integrante precisa liberar o total na própria conta em Controlar o compartilhamento dos meus totais.",
   "Saídas previstas (contas)":"Contas pessoais autorizadas dos dois + contas compartilhadas do mês, sem duplicar o rateio. Não inclui gastos avulsos. Cada pessoa precisa autorizar suas contas pessoais para completar o total.",
   "Saldo previsto":"Entradas do casal menos saídas previstas. É uma estimativa, não o saldo bancário. Depende da autorização dos dois para entradas e contas pessoais."
  };
  info.dataset.info=explanation;
  const tip=budgetElement("span",hoverText[label],"info-tip");
  tip.id="couple-budget-tip-"+cards.children.length;
  tip.setAttribute("role","tooltip");info.setAttribute("aria-describedby",tip.id);info.append(tip);
  info.addEventListener("click",event=>{
   event.stopPropagation();
   if(!document.getElementById("info-modal")&&typeof initInfo==="function")initInfo();
   const modal=document.getElementById("info-modal"),text=document.getElementById("info-modal-text");
   if(modal&&text){
    text.textContent=explanation;
    const panel=modal.querySelector(".info-modal-card");
    if(panel){panel.style.maxHeight="calc(100dvh - 40px)";panel.style.overflowY="auto";panel.style.overscrollBehavior="contain";panel.style.boxSizing="border-box";}
    modal.setAttribute("role","dialog");modal.setAttribute("aria-label",label);modal.hidden=false;
    document.getElementById("info-modal-fechar")?.focus({preventScroll:true});
   }
  });
  heading.append(info);card.append(heading,budgetElement("div",value==null?"Aguardando autorização":brl(arredondar(value)),"value"),budgetElement("div",note,"sub"));cards.append(card);
 }
 host.append(cards);
 if(!v.hasPair)host.append(budgetElement("p","Vincule a outra pessoa ao Casal para completar este resumo.","muted"));
 const breakdown=budgetElement("div",null,"couple-budget-breakdown");
 for(const m of data.membros||[]){
  breakdown.append(budgetElement("p",m.nome+" · Entradas: "+(m.entradas==null?"não compartilhadas":brl(Number(m.entradas)))+" · Contas pessoais: "+(m.contas_pessoais==null?"não compartilhadas":brl(Number(m.contas_pessoais)))));
 }
 breakdown.append(budgetElement("p","Contas compartilhadas: "+brl(v.shared)));host.append(breakdown);
 const mine=(data.membros||[]).find(m=>m.user_id===Store.uid);
 if(mine){
  const details=budgetElement("details");details.append(budgetElement("summary","Controlar o compartilhamento dos meus totais"));
  const form=budgetElement("form");
  const incomes=document.createElement("input");incomes.type="checkbox";incomes.checked=mine.compartilha_entradas;
  const personal=document.createElement("input");personal.type="checkbox";personal.checked=mine.compartilha_contas;
  const incomeLabel=budgetElement("label",null,"check");incomeLabel.append(incomes,document.createTextNode("Compartilhar o total das minhas entradas mensais"));
  const personalLabel=budgetElement("label",null,"check");personalLabel.append(personal,document.createTextNode("Compartilhar o total das minhas contas pessoais por mês"));
  form.append(incomeLabel,personalLabel,budgetElement("p","A outra pessoa poderá consultar somente os totais autorizados dos meses disponíveis no app e suas alterações futuras. Descrições e registros do Pessoal continuam privados. Você pode desmarcar e salvar para interromper o compartilhamento.","muted"));
  const save=budgetElement("button","Salvar minha escolha","btn");save.type="submit";const message=budgetElement("p");message.setAttribute("role","status");form.append(save,message);details.append(form);host.append(details);
  form.addEventListener("submit",financeGuardSubmit(async event=>{
   event.preventDefault();
   const enabling=(!mine.compartilha_entradas&&incomes.checked)||(!mine.compartilha_contas&&personal.checked);
   if(enabling&&!confirm("Autorizar a outra pessoa deste Casal a consultar os totais selecionados dos meses disponíveis e suas atualizações futuras? Os detalhes do Pessoal continuam privados. Você pode revogar aqui."))return;
   if(spaceTipo!=="casal"||Store.space.workspaceId!==ws)throw Error("O espaço mudou. Volte ao Casal desejado.");
   try{
    const client=await Auth.client();const {error}=await client.rpc("finance_partilhar_orcamento",{p_workspace:ws,p_entradas:incomes.checked,p_contas:personal.checked});if(error)throw error;
    coupleBudgetKey="";renderCoupleBudget();
   }catch(error){message.textContent="Não foi possível salvar sua escolha. Tente novamente.";}
  }));
 }
 host.append(budgetElement("p","Previsão baseada nos cadastros atuais. As entradas são uma base mensal recorrente, sem reconstruir a renda histórica. Não inclui gastos avulsos da aba Despesas, movimentações bancárias ou saldos de contas. Confira os cadastros antes de usar o resultado.","muted"));
}
