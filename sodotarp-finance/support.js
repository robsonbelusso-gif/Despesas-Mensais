/* Suporte privado por conta; autorização e transições validadas no servidor. */
const SUPPORT_SCREENS={
 dashboard:["Dashboard / Início",["Resumo do mês","Entradas","Total de gastos","Já pago","Falta pagar","Sobra prevista","Minha parte do Casal","Faturas de cartão","Orçamento do Casal","Período"]],
 lancamentos:["Histórico de gastos",["Filtros","Lista de lançamentos","Editar / excluir / repetir gasto","Importação / exportação CSV"]],
 relatorio:["Relatório",["Mês e categoria","Resumo do período","Por categoria","Maiores gastos","Evolução mensal","Por pagamento","Resumo do Casal"]],
 metas:["Metas",["Limite por categoria","Adicionar limite","Progresso da meta","Filtro de metas"]],
 fixas:["Despesas programadas",["Cadastro de despesa","Lista de despesas","Recorrência e vigência","Parcelas","Valor mensal a confirmar","Revisar cadastros"]],
 contas:["Contas a pagar",["Período","Contas vencidas","Próximas contas","Valor a confirmar","Pagas no período","Dar baixa","Rateio","Conferir pagamentos"]],
 entradas:["Entradas",["Cadastro de entrada","Vigência","Total mensal","Compartilhamento Pessoal/Casal"]],
 mei:["MEI",["Receitas","Despesas","DAS","Assinaturas","Retiradas e lucro","Relatório"]],
 cartoes:["Cartões",["Cadastro de cartão","Lista de cartões","Faturas","Ciclo de fechamento"]],
 lancar:["Lançar gasto avulso",["Formulário de gasto","Favoritos","Últimos lançamentos","Categoria e pagamento"]],
 bot:["Bot",["Vincular Telegram","Lançar por texto","Confirmação de gasto","Consultar lançamentos","Ajuda do Bot"]],
 ajuda:["Ajuda",["Primeiros passos e tour","Minha conta","Exportação","Termos"]],
 outro:["Outra tela",["Menu lateral","Barra inferior","Login e cadastro","Recuperação de senha"]]
};
// Entradas e MEI não existem na allowlist SQL legada. Em vez de alterar o
// schema, salvamos sua localização explícita no visual permitido de "outro".
const SUPPORT_LEGACY_LABELS={entradas:"Entradas",mei:"MEI"};
function supportLocation(ticket){
 const visual=ticket.visual||"";
 for(const label of Object.values(SUPPORT_LEGACY_LABELS)){
  if(ticket.screen==="outro"&&ticket.scope==="visual"&&visual.startsWith(label+" · "))return label+" · "+visual.slice(label.length+3);
 }
 return (SUPPORT_SCREENS[ticket.screen]?.[0]||ticket.screen)+" · "+(ticket.scope==="tela"?"Tela toda":visual);
}
function supportTarget(screen,scope,visual){
 if(!Object.hasOwn(SUPPORT_SCREENS,screen))return null;
 const label=SUPPORT_LEGACY_LABELS[screen];
 if(label)return {screen:"outro",scope:"visual",visual:label+" · "+(scope==="tela"?"Tela toda":visual)};
 return {screen,scope,visual:scope==="visual"?visual:null};
}
const SUPPORT_STATUS={aberta:"Aberta",em_analise:"Em análise",planejada:"Planejada",em_execucao:"Em desenvolvimento",aguardando_validacao:"Aguardando validação",resolvida:"Resolvida",encerrada:"Encerrada"};
const SUPPORT_KIND={melhoria:"Sugestão de melhoria",problema:"Relatar problema",duvida:"Dúvida"};
function supportNode(tag,text,className){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(className)n.className=className;return n;}
function supportDate(value){return value?new Date(value).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"}):"—";}
async function initSupport(admin=false){
 const root=document.getElementById("support-root");if(!root)return;
 if(admin&&!isOwner()){root.textContent="Acesso exclusivo do administrador.";return;}
 const client=await Auth.client();let tickets=[],selected=null,currentFilter="",requestId=crypto.randomUUID(),replyId=crypto.randomUUID();
 const notice=root.querySelector("#support-notice"),list=root.querySelector("#support-list"),thread=root.querySelector("#support-thread"),form=root.querySelector("#support-create");
 const tell=(message)=>{notice.textContent=message;};
 const rpc=async(name,args)=>{const {data,error}=await client.rpc(name,args);if(error)throw error;return data;};
 const unread=t=>admin?(!t.admin_read_at||new Date(t.user_updated_at)>new Date(t.admin_read_at)):(t.admin_updated_at&&new Date(t.admin_updated_at)>new Date(t.user_read_at));
 const action=(label,fn,cls="btn-ghost")=>{const b=supportNode("button",label,cls);b.type="button";b.addEventListener("click",async()=>{if(b.disabled)return;b.disabled=true;try{await fn();}catch(e){tell(e.message||"Não foi possível concluir.");}finally{b.disabled=false;}});return b;};
 async function loadTickets(){
  const {data,error}=await client.from("finance_support_tickets").select("*").order("updated_at",{ascending:false});if(error)throw error;tickets=data||[];renderList();if(typeof refreshSupportNav==="function")void refreshSupportNav();
 }
 function renderList(){
  list.replaceChildren();
  root.querySelector("#support-count").textContent=tickets.length+" solicitação(ões) · "+tickets.filter(unread).length+" com novidade";
  const filtered=tickets.filter(t=>!currentFilter||t.status===currentFilter);
  if(!filtered.length){list.append(supportNode("p","Nenhuma solicitação neste filtro.","muted"));return;}
  filtered.forEach(t=>{
   const b=action("#"+t.number+" · "+t.title,()=>openTicket(t.id),"support-ticket");
   if(selected===t.id)b.classList.add("selected");b.setAttribute("aria-pressed",String(selected===t.id));
   b.append(supportNode("span",SUPPORT_STATUS[t.status]||t.status,"support-status"));
   b.append(supportNode("small",supportLocation(t)+" · "+supportDate(t.updated_at)));
   if(admin)b.append(supportNode("small",t.user_email));
   if(unread(t))b.append(supportNode("strong",admin?"Nova mensagem ou solicitação":"Nova resposta ou atualização","support-unread"));
   list.append(b);
  });
 }
 async function openTicket(id){
  const t=tickets.find(t=>t.id===id);if(!t)throw Error("Solicitação não encontrada.");
  const {data,error}=await client.from("finance_support_messages").select("*").eq("ticket_id",id).order("created_at");if(error)throw error;
  await rpc("support_read",{p_ticket:id});selected=id;replyId=crypto.randomUUID();
  thread.replaceChildren();thread.hidden=false;
  const heading=supportNode("h2","#"+t.number+" · "+t.title);heading.tabIndex=-1;thread.append(heading);
  thread.append(supportNode("p",SUPPORT_KIND[t.kind]+" · "+supportLocation(t),"muted"));
  thread.append(supportNode("p","Situação: "+SUPPORT_STATUS[t.status],"support-status"));
  thread.append(supportNode("p","Aberta em "+supportDate(t.created_at)+(admin?" · "+t.user_email:""),"muted"));
  const initial=supportNode("article",null,"support-message");initial.append(supportNode("strong","Solicitação inicial"),supportNode("p",t.description));thread.append(initial);
  (data||[]).forEach(m=>{const box=supportNode("article",null,"support-message"+(m.from_admin?" from-admin":""));box.append(supportNode("strong",m.from_admin?"Equipe Sodotarp":"Usuário"),supportNode("small",supportDate(m.created_at)),supportNode("p",m.body));thread.append(box);});
  if(admin){
   const label=supportNode("label","Situação da solicitação");const select=supportNode("select");select.setAttribute("aria-label","Situação da solicitação");
   for(const [key,name]of Object.entries(SUPPORT_STATUS))select.append(new Option(name,key));select.value=t.status;label.append(select);
   thread.append(label,action("Salvar situação",async()=>{await rpc("support_status",{p_ticket:id,p_status:select.value});await loadTickets();await openTicket(id);tell("Situação atualizada.");}));
   thread.append(action("Gerar apontamento de melhoria",async()=>{await rpc("support_make_improvement",{p_ticket:id});await loadTickets();await loadImprovements();await openTicket(id);tell("Apontamento disponível em Melhorias. Repetir esta ação não duplica o apontamento.");}));
  }
  const replyForm=supportNode("form");replyForm.className="support-reply";const replyLabel=supportNode("label",admin?"Responder ao usuário":"Enviar mensagem");const area=supportNode("textarea");area.required=true;area.maxLength=5000;area.rows=4;replyLabel.append(area);const send=supportNode("button","Enviar resposta","btn");send.type="submit";replyForm.append(replyLabel,send);thread.append(replyForm);
  replyForm.addEventListener("submit",financeGuardSubmit(async(e)=>{e.preventDefault();if(!area.value.trim())return;await rpc("support_reply",{p_ticket:id,p_request:replyId,p_body:area.value});replyId=crypto.randomUUID();await loadTickets();await openTicket(id);tell("Mensagem enviada. A resposta ficará disponível aqui no app.");}));
  if(!admin&&["aguardando_validacao","resolvida","encerrada"].includes(t.status)){
   const resolution=supportNode("section",null,"support-resolution");resolution.append(supportNode("h3","Validação da solução"));
   if(t.status==="aguardando_validacao")resolution.append(action("Validar solução e marcar resolvida",async()=>{await rpc("support_user_resolution",{p_ticket:id,p_request:crypto.randomUUID(),p_action:"validar",p_reason:null});await loadTickets();await openTicket(id);tell("Solução validada. Você pode reabrir se precisar de outro ajuste.");},"btn"));
   const label=supportNode("label","O que ainda precisa de ajuste?");const reason=supportNode("textarea");reason.rows=3;reason.maxLength=4800;label.append(reason);resolution.append(label);
   resolution.append(action("Reabrir e solicitar mais ajustes",async()=>{if(reason.value.trim().length<5){reason.focus();throw Error("Explique o ajuste necessário com pelo menos 5 caracteres.");}await rpc("support_user_resolution",{p_ticket:id,p_request:crypto.randomUUID(),p_action:"reabrir",p_reason:reason.value});await loadTickets();await openTicket(id);tell("Solicitação reaberta e enviada ao suporte.");}));
   thread.append(resolution);
  }
  await loadTickets();
  heading.focus({preventScroll:true});
  if(matchMedia("(max-width: 899px)").matches)thread.scrollIntoView({block:"start",behavior:"smooth"});
 }
 async function loadImprovements(){
  if(!admin)return;
  const host=root.querySelector("#support-improvements");host.replaceChildren();
  const {data,error}=await client.from("finance_support_improvements").select("*").order("updated_at",{ascending:false});if(error)throw error;
  if(!data?.length){host.append(supportNode("p","Nenhum apontamento ainda.","muted"));return;}
  data.forEach(i=>{
   const box=supportNode("article",null,"support-improvement");box.append(supportNode("h3",i.title),supportNode("p",i.description));
   const status=supportNode("select");status.setAttribute("aria-label","Andamento de "+i.title);
   for(const[k,v]of Object.entries({planejada:"Planejada",em_execucao:"Em desenvolvimento",concluida:"Desenvolvida · pedir validação",descartada:"Descartada / encerrar"}))status.append(new Option(v,k));status.value=i.status;
   const priority=supportNode("select");priority.setAttribute("aria-label","Prioridade de "+i.title);for(const[k,v]of Object.entries({baixa:"Baixa",normal:"Normal",alta:"Alta"}))priority.append(new Option(v,k));priority.value=i.priority;
   box.append(status,priority,action("Salvar apontamento",async()=>{await rpc("support_update_improvement",{p_id:i.id,p_status:status.value,p_priority:priority.value});await loadImprovements();await loadTickets();if(selected===i.ticket_id)await openTicket(i.ticket_id);tell("Apontamento atualizado. Quando desenvolvido, o usuário recebe o pedido de validação no app.");}));
   if(i.ticket_id)box.append(action("Abrir solicitação de origem",async()=>{currentFilter="";filter.value="";await loadTickets();await openTicket(i.ticket_id);}));
   host.append(box);
  });
 }
 const filter=root.querySelector("#support-filter");
 Object.entries(SUPPORT_STATUS).forEach(([k,v])=>filter.append(new Option(v,k)));filter.onchange=()=>{currentFilter=filter.value;renderList();};
 root.querySelector("#support-refresh").onclick=async(event)=>{const b=event.currentTarget;b.disabled=true;try{await loadTickets();await loadImprovements();tell("Solicitações atualizadas.");}catch(e){tell(e.message);}finally{b.disabled=false;}};
 if(form){
  const screen=form.querySelector("[name=screen]"),scope=form.querySelector("[name=scope]"),visual=form.querySelector("[name=visual]"),custom=form.querySelector("[name=custom_visual]"),visualGroup=form.querySelector("#support-visual-fields");
  for(const[k,v]of Object.entries(SUPPORT_SCREENS))screen.append(new Option(v[0],k));
  const provided=new URLSearchParams(location.search).get("tela");
  if(Object.hasOwn(SUPPORT_SCREENS,provided))screen.value=provided;
  const updateVisual=()=>{visual.replaceChildren(...SUPPORT_SCREENS[screen.value][1].map(n=>new Option(n,n)),new Option("Outro visual / cartão","outro"));updateScope();};
  const updateScope=()=>{visualGroup.hidden=scope.value!=="visual";visual.required=scope.value==="visual";custom.hidden=scope.value!=="visual"||visual.value!=="outro";custom.required=!custom.hidden;custom.maxLength=SUPPORT_LEGACY_LABELS[screen.value]?120-SUPPORT_LEGACY_LABELS[screen.value].length-3:120;};
  screen.onchange=updateVisual;scope.onchange=updateScope;visual.onchange=updateScope;updateVisual();
  form.addEventListener("submit",financeGuardSubmit(async(event)=>{
   event.preventDefault();if(!form.reportValidity())return;
   const title=form.querySelector("[name=title]"),description=form.querySelector("[name=description]");
   if(title.value.trim().length<3||description.value.trim().length<10){tell("Informe título com pelo menos 3 caracteres e descrição com pelo menos 10.");return;}
   const target=supportTarget(screen.value,scope.value,visual.value==="outro"?custom.value.trim():visual.value);
   if(!target||(scope.value==="visual"&&visual.value==="outro"&&custom.value.trim().length<2)||(target.visual!==null&&(target.visual.length<2||target.visual.length>120))){tell("Confira a tela ou o nome do visual.");return;}
   const id=await rpc("support_create",{p_request:requestId,p_kind:form.querySelector("[name=kind]").value,p_screen:target.screen,p_scope:target.scope,p_visual:target.visual,p_title:title.value,p_description:description.value});
   requestId=crypto.randomUUID();form.reset();updateVisual();form.closest("details").open=false;currentFilter="";filter.value="";await loadTickets();await openTicket(id);tell("Solicitação enviada. Acompanhe as respostas e a validação por esta aba.");
  }));
 }
 try{await loadTickets();await loadImprovements();}
 catch(error){tell("Não foi possível carregar o suporte: "+error.message);}
}
