/* Private inbox for new activity in shared Casal spaces. No push permission. */
(function(root){
  const state={uid:null,rows:[],unread:0,view:"list",request:0};
  let bell,badge,dialog,body,status,readAll,client,pending,timer;
  const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
  const currentUser=()=>typeof Auth!=="undefined"?Auth.getUserId():null;
  function updateBadge(){
    badge.hidden=!state.unread;badge.textContent=state.unread>99?"99+":String(state.unread);
    bell.setAttribute("aria-label","Notificações do Casal"+(state.unread?", "+state.unread+" não lida(s)":""));
    readAll.disabled=!state.unread;
  }
  function renderList(){
    body.replaceChildren();
    if(!state.rows.length){body.append(node("p","Nenhum aviso ainda. Novas contas e despesas da outra pessoa no Casal aparecerão aqui.","muted"));return;}
    for(const item of state.rows){
      const row=node("article","","finance-notification-item"+(!item.read_at?" unread":""));
      row.append(node("h3",item.actor_name+(item.entity_type==="expense"?" lançou uma despesa":" cadastrou uma conta")));
      row.append(node("p",item.record_label));
      const date=new Date(item.created_at);
      row.append(node("p",Number.isNaN(date.getTime())?"":date.toLocaleString("pt-BR"),"muted"));
      const open=node("button",item.entity_type==="expense"?"Ver despesa":"Ver conta","btn-ghost");open.type="button";
      open.addEventListener("click",()=>openRecord(item));row.append(open);body.append(row);
    }
    if(state.rows.length===50)body.append(node("p","Mostrando os 50 avisos mais recentes.","muted"));
  }
  async function load(){
    if(currentUser()!==state.uid){state.rows=[];state.unread=0;updateBadge();body.replaceChildren();bell.disabled=true;return;}
    try{
      client=client||await Auth.client();
      const [rows,count]=await Promise.all([
        client.from("finance_notifications").select("id,workspace_id,actor_name,entity_type,entity_id,record_label,created_at,read_at")
          .eq("recipient_id",state.uid).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(50),
        client.from("finance_notifications").select("id",{count:"exact",head:true}).eq("recipient_id",state.uid).is("read_at",null)
      ]);
      if(rows.error||count.error)throw rows.error||count.error;
      if(currentUser()!==state.uid)return;
      state.rows=rows.data||[];state.unread=count.count||0;updateBadge();
      if(state.view==="list")renderList();
      status.textContent="";
    }catch{
      status.textContent="Não foi possível atualizar os avisos. Tente novamente.";
    }
  }
  function refresh(){
    if(pending)return pending;
    pending=load().finally(()=>{pending=null;});return pending;
  }
  async function markRead(ids){
    if(currentUser()!==state.uid)throw new Error("Entre novamente para atualizar os avisos.");
    client=client||await Auth.client();
    let query=client.from("finance_notifications").update({read_at:new Date().toISOString()}).eq("recipient_id",state.uid).is("read_at",null);
    if(ids)query=query.in("id",ids);
    const result=await query.select("id");if(result.error)throw result.error;
    if(pending)await pending;
    await refresh();
  }
  const money=value=>Number(value||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
  const dateText=value=>value?new Date(String(value).slice(0,10)+"T12:00:00").toLocaleDateString("pt-BR"):"Não informado";
  function details(item,record){
    body.replaceChildren();
    const back=node("button","Voltar aos avisos","btn-ghost");back.type="button";
    back.onclick=()=>{state.view="list";state.request++;readAll.hidden=false;renderList();};body.append(back);
    if(!record){body.append(node("p","Este registro foi removido ou não está mais disponível para você."));return;}
    body.append(node("h3",item.entity_type==="expense"?"Detalhes da despesa":"Detalhes da conta"));
    body.append(node("p",record.local||record.descricao));
    const list=node("dl","","finance-notification-details");
    const add=(label,value)=>{list.append(node("dt",label),node("dd",String(value??"Não informado")));};
    add("Espaço","Casal");add("Cadastrado por",item.actor_name);
    if(item.entity_type==="expense"){
      add("Valor",money(record.valor));add("Data do gasto",dateText(record.data));
      add("Categoria",record.categoria);add("Forma de pagamento",record.pagamento);add("Cartão / conta",record.cartao);
    }else{
      add("Valor total",money(record.valor_total));add("Valor da parcela / mensal",money(record.valor_parcela));
      if(record.categoria==="Parcelado")add("Quantidade de parcelas",record.parcelas_total||record.parcelas);
      add("Primeiro mês de pagamento",record.inicio_mes?record.inicio_mes.slice(5)+"/"+record.inicio_mes.slice(0,4):"Não informado");
      add("Vencimento","Dia "+record.dia_vencimento);add("Classe",record.classe);add("Categoria",record.categoria_gasto);
      add("Cartão / conta",record.conta_pagamento||"A definir");add("Banco",record.banco||"A definir");add("Forma de pagamento",record.forma_pagamento||"A definir");
    }
    body.append(list);
  }
  async function openRecord(item){
    const token=++state.request;state.view="detail";readAll.hidden=true;body.replaceChildren(node("p","Carregando registro…","muted"));
    try{
      client=client||await Auth.client();
      const expense=item.entity_type==="expense";
      const columns=expense?"id,local,valor,data,categoria,pagamento,cartao":"id,descricao,valor_total,valor_parcela,parcelas,parcelas_total,inicio_mes,dia_vencimento,classe,categoria_gasto,conta_pagamento,banco,forma_pagamento";
      const result=await client.from(expense?"lancamentos":"contas").select(columns).eq("id",item.entity_id).eq("workspace_id",item.workspace_id).maybeSingle();
      if(result.error)throw result.error;
      if(token!==state.request||currentUser()!==state.uid)return;
      details(item,result.data);
      try{await markRead([item.id]);}
      catch{status.textContent="Registro aberto. Não foi possível marcar o aviso como lido; tente novamente.";}
    }catch{
      if(token!==state.request)return;
      details(item,null);status.textContent="Não foi possível abrir ou marcar este aviso. Tente novamente.";
    }
  }
  function startPolling(){
    if(timer)clearInterval(timer);
    timer=setInterval(()=>{if(!document.hidden)void refresh();},30000);
  }
  function init(){
    if(bell||typeof Auth==="undefined"||!Auth.isEnabled()||!currentUser())return;
    const header=document.querySelector("header");if(!header)return;
    state.uid=currentUser();header.classList.add("finance-has-notifications");
    bell=node("button","","finance-notification-bell");bell.type="button";
    bell.setAttribute("aria-haspopup","dialog");bell.setAttribute("aria-controls","finance-notifications");
    bell.innerHTML='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"/><path d="M9 20a3 3 0 0 0 6 0"/></svg>';
    badge=node("span","","finance-notification-count");badge.setAttribute("aria-hidden","true");badge.hidden=true;bell.append(badge);
    const toolbar=node("div","","finance-header-actions");
    toolbar.style.cssText="display:flex;gap:6px;align-items:center;justify-content:flex-end;flex-wrap:nowrap;margin-top:8px";
    header.style.paddingRight="max(16px,env(safe-area-inset-right,0px))";
    const iconStyle="position:relative;inset:auto;width:44px;height:44px;min-width:44px;padding:0;display:inline-flex;align-items:center;justify-content:center;border:1px solid #ffffff50;border-radius:12px;background:#ffffff12;color:#fff;cursor:pointer";
    bell.style.cssText=iconStyle;toolbar.append(bell);
    const settings=node("button","","finance-header-settings");settings.type="button";settings.style.cssText=iconStyle;settings.title="Configurações";settings.setAttribute("aria-label","Configurações");settings.setAttribute("aria-haspopup","dialog");
    settings.innerHTML='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/><circle cx="12" cy="12" r="7"/></svg>';
    const preferences=node("dialog","","finance-notifications-dialog");preferences.setAttribute("aria-label","Configurações");
    const prefHeading=node("div","","finance-notifications-heading"),prefTitle=node("h2","Configurações"),prefClose=node("button","Fechar","btn-ghost");prefClose.type="button";prefClose.onclick=()=>preferences.close();prefHeading.append(prefTitle,prefClose);preferences.append(prefHeading);
    const links=node("div","","finance-notifications-body");links.style.cssText="display:grid;gap:12px;margin-top:16px";
    for(const [label,href] of [["Minha conta, assinatura e privacidade","ajuda.html#conta-ajuda"],["Integração com Telegram","ajuda.html#bot-ajuda"],["Exportação de dados","ajuda.html#finance-export-panel"],["Termos e privacidade","termos.html"],["Ajuda e Tour","ajuda.html"]]){const link=node("a",label,"btn-ghost");link.href=href;links.append(link);}
    const sharingDetails=node("details");const sharingSummary=node("summary","Compartilhamento Pessoal/Casal","btn-ghost");sharingSummary.style.cssText="cursor:pointer;width:100%;box-sizing:border-box;list-style-position:inside";const sharing=node("section","","card");sharingDetails.style.width="100%";sharingDetails.append(sharingSummary,sharing);links.prepend(sharingDetails);sharingDetails.addEventListener("toggle",()=>{if(sharingDetails.open)void loadSharing();else{sharingGeneration++;sharing.replaceChildren();}});
    const reminders=node("details"),reminderSummary=node("summary","Preferências e lembretes de vencimento","btn-ghost"),reminderBody=node("section","","card");reminderSummary.style.cssText=sharingSummary.style.cssText;reminders.append(reminderSummary,reminderBody);sharingDetails.after(reminders);
    let reminderGeneration=0;
    reminders.addEventListener("toggle",async()=>{const generation=++reminderGeneration;reminderBody.replaceChildren();if(!reminders.open)return;
      const uid=currentUser(),ws=typeof Store!=="undefined"?Store.space?.workspaceId:null;
      if(!uid||!ws){reminderBody.append(node("p","Selecione um espaço válido."));return;}
      reminderBody.append(node("p","Consultando preferências…"));
      try{const api=await Auth.client();const {data,error}=await api.from("finance_preferencias").select("lembretes_ativos,lembretes_dias").eq("user_id",uid).eq("workspace_id",ws).maybeSingle();if(error)throw error;if(generation!==reminderGeneration)return;
        const form=node("form"),enabled=node("input"),days=node("input"),label=node("label","Ativar lembretes neste espaço"),dayLabel=node("label","Dias de antecedência (0 a 14)"),save=node("button","Salvar preferências","btn"),msg=node("p");enabled.type="checkbox";enabled.checked=!!data?.lembretes_ativos;label.prepend(enabled);days.type="number";days.min="0";days.max="14";days.step="1";days.required=true;days.value=String(data?.lembretes_dias??3);dayLabel.append(days);save.type="submit";msg.setAttribute("role","status");form.append(label,dayLabel,save,msg);reminderBody.replaceChildren(node("p","Espaço atual: "+(Store.space.tipo==="casal"?"Casal":"Pessoal"),"muted"),form);
        form.onsubmit=async e=>{e.preventDefault();if(save.disabled||currentUser()!==uid||Store.space?.workspaceId!==ws||generation!==reminderGeneration)return;save.disabled=true;try{const patch={lembretes_ativos:enabled.checked,lembretes_dias:Number(days.value),updated_at:new Date().toISOString()};const query=data?api.from("finance_preferencias").update(patch).eq("user_id",uid).eq("workspace_id",ws):api.from("finance_preferencias").upsert({user_id:uid,workspace_id:ws,...patch},{onConflict:"user_id,workspace_id"});const {error}=await query;if(error)throw error;if(typeof reloadExperiencePreferences==="function")await reloadExperiencePreferences();if(typeof renderExperience==="function")renderExperience();msg.textContent="Preferências salvas.";}catch{msg.textContent="Não foi possível salvar.";}finally{save.disabled=false;}};
      }catch{if(generation===reminderGeneration)reminderBody.replaceChildren(node("p","Não foi possível consultar as preferências."));}
    });
    const coupleLink=node("button","Gerenciar vínculo com o Casal","btn-ghost");coupleLink.type="button";coupleLink.onclick=()=>{preferences.close();document.querySelector('[data-espaco="casal"]')?.click();};reminders.after(coupleLink);
    const payment=node("button","Assinatura e pagamentos","btn-ghost");payment.type="button";payment.onclick=()=>{location.href="ajuda.html#conta-ajuda";};links.append(payment);
    const security=node("details"),securitySummary=node("summary","Segurança e alteração de senha","btn-ghost"),securityBody=node("section","","card");securitySummary.style.cssText=sharingSummary.style.cssText;security.append(securitySummary,securityBody);links.append(security);
    const reset=node("button","Enviar link para alterar senha","btn-ghost"),resetMsg=node("p");reset.type="button";resetMsg.setAttribute("role","status");securityBody.append(node("p","Enviaremos um link seguro ao e-mail da sua conta. Nenhuma senha será solicitada aqui.","muted"),reset,resetMsg);
    reset.onclick=async()=>{if(reset.disabled)return;reset.disabled=true;try{const session=await Auth.getSession(),email=session?.user?.email;if(!email)throw Error("Sessão indisponível");const api=await Auth.client();const {error}=await api.auth.resetPasswordForEmail(email,{redirectTo:"https://finance.sodotarp.com.br/login?recuperacao=1"});if(error)throw error;resetMsg.textContent="Link enviado. Confira seu e-mail.";}catch{resetMsg.textContent="Não foi possível enviar o link. Tente novamente.";}finally{reset.disabled=false;}};
    const signout=node("button","Sair da conta","btn-ghost");signout.type="button";signout.onclick=()=>Auth.signOut();links.append(signout);
    let sharingGeneration=0;
    async function loadSharing(){
      const generation=++sharingGeneration;sharing.replaceChildren(node("p","Consultando suas preferências…","muted"));
      try{
        const uid=currentUser(),spaces=await Auth.loadSpaces(),ws=spaces?.find(x=>x.tipo==="casal")?.workspaceId;
        if(generation!==sharingGeneration||uid!==currentUser())return;
        if(!ws){sharing.replaceChildren(node("p","Não foi possível localizar um Casal vinculado. Confira seu vínculo no aplicativo.","muted"));return;}
        const api=await Auth.client(),month=new Date().toLocaleDateString("sv-SE").slice(0,7);
        const {data,error}=await api.rpc("finance_orcamento_casal",{p_workspace:ws,p_mes:month});if(error)throw error;
        if(generation!==sharingGeneration||uid!==currentUser())return;
        const mine=data?.membros?.find(m=>m.user_id===uid);if(!mine)throw Error("Preferências indisponíveis");
        const form=node("form"),income=node("input"),accounts=node("input");income.type=accounts.type="checkbox";income.checked=!!mine.compartilha_entradas;accounts.checked=!!mine.compartilha_contas;
        for(const [input,label] of [[income,"Compartilhar total das entradas mensais"],[accounts,"Compartilhar total das contas pessoais por mês"]]){const row=node("label","","check");row.append(input,document.createTextNode(label));form.append(row);}
        const save=node("button","Salvar alterações","btn"),msg=node("p");save.type="submit";msg.setAttribute("role","status");form.append(save,msg);
        sharing.replaceChildren(node("p","Somente os totais autorizados são compartilhados. Seus lançamentos e descrições permanecem privados.","muted"),form);
        form.onsubmit=async event=>{event.preventDefault();if(save.disabled||uid!==currentUser()||generation!==sharingGeneration)return;
          const p_entradas=income.checked,p_contas=accounts.checked;
          if((p_entradas&&!mine.compartilha_entradas||p_contas&&!mine.compartilha_contas)&&!confirm("Autorizar o compartilhamento dos totais selecionados com seu Casal?"))return;
          save.disabled=income.disabled=accounts.disabled=true;
          try{const {error}=await api.rpc("finance_partilhar_orcamento",{p_workspace:ws,p_entradas,p_contas});if(error)throw error;
            mine.compartilha_entradas=p_entradas;mine.compartilha_contas=p_contas;msg.textContent="Preferências salvas.";
            if(typeof invalidateCoupleBudget==="function")invalidateCoupleBudget();if(typeof renderCoupleBudget==="function")renderCoupleBudget();
          }catch{msg.textContent="Não foi possível salvar. Tente novamente.";}finally{save.disabled=income.disabled=accounts.disabled=false;}
        };
      }catch{if(generation===sharingGeneration)sharing.replaceChildren(node("p","Não foi possível consultar suas preferências. Feche e abra as configurações para tentar novamente.","muted"));}
    }preferences.append(links);document.body.append(preferences);
    settings.onclick=()=>{preferences.showModal();prefClose.focus();sharingDetails.open=false;reminders.open=false;security.open=false;resetMsg.textContent="";};preferences.addEventListener("close",()=>{sharingGeneration++;sharingDetails.open=false;reminders.open=false;sharing.replaceChildren();settings.focus();});toolbar.append(settings);
    const logout=node("button","","finance-header-signout");logout.type="button";logout.style.cssText=iconStyle+";flex:0 0 44px";logout.title="Sair";logout.setAttribute("aria-label","Sair");logout.innerHTML='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 2v10M6 5a9 9 0 1 0 12 0"/></svg>';logout.onclick=()=>Auth.signOut();toolbar.append(logout);
    const legacyLogout=document.getElementById("btn-sair");if(legacyLogout)legacyLogout.style.setProperty("display","none","important");
    header.append(toolbar);
    const headerLayout=node("style");headerLayout.textContent="header.finance-has-notifications{display:flex!important;flex-direction:row!important;align-items:center!important;justify-content:space-between!important;gap:6px!important}header.finance-has-notifications>h1{flex:1 1 auto!important;min-width:0!important;margin:0!important;white-space:nowrap!important;font-size:clamp(12px,3.6vw,20px)!important}header.finance-has-notifications>.finance-header-actions{flex:0 0 auto!important;margin:0!important;gap:4px!important} @media(max-width:600px){header.finance-has-notifications>.finance-header-actions>button{width:36px!important;min-width:36px!important;height:36px!important;min-height:36px!important;flex:0 0 36px!important}header.finance-has-notifications>.finance-header-actions>button svg{width:20px!important;height:20px!important}}";document.head.append(headerLayout);
    dialog=node("dialog","","finance-notifications-dialog");dialog.id="finance-notifications";dialog.setAttribute("aria-labelledby","finance-notifications-title");
    const heading=node("div","","finance-notifications-heading"),title=node("h2","Notificações do Casal");title.id="finance-notifications-title";
    const close=node("button","Fechar","btn-ghost");close.type="button";close.onclick=()=>dialog.close();heading.append(title,close);dialog.append(heading);
    const actions=node("div","","finance-notifications-actions");
    readAll=node("button","Marcar todas como lidas","btn-ghost");readAll.type="button";
    readAll.onclick=async()=>{readAll.disabled=true;try{await markRead();}catch{status.textContent="Não foi possível marcar os avisos como lidos.";}finally{updateBadge();}};
    const reload=node("button","Atualizar","btn-ghost");reload.type="button";reload.onclick=()=>refresh();actions.append(readAll,reload);dialog.append(actions);
    status=node("p","","muted");status.setAttribute("role","status");body=node("div","","finance-notifications-body");dialog.append(status,body);document.body.append(dialog);
    dialog.addEventListener("close",()=>{state.view="list";state.request++;bell.focus({preventScroll:true});});
    bell.onclick=()=>{state.view="list";readAll.hidden=false;renderList();dialog.showModal();close.focus({preventScroll:true});void refresh();};
    updateBadge();void refresh();startPolling();
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)void refresh();});
    root.addEventListener("focus",()=>{if(!document.hidden)void refresh();});
    root.addEventListener("pagehide",()=>{clearInterval(timer);timer=null;});
    root.addEventListener("pageshow",()=>{startPolling();void refresh();});
  }
  root.FinanceNotifications={init,refresh};
})(window);
