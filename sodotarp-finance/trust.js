// Centraliza a neutralização de fórmulas e a sintaxe do CSV em todas as exportações.
// Somente colunas numéricas conhecidas podem manter um literal número negativo.
function financeCSVCell(value, numeric=false) {
  let text=value==null?"":typeof value==="object"?JSON.stringify(value):String(value);
  if(!(numeric&&/^-?\d+(?:[,.]\d+)?$/.test(text))&&(/^[\s\uFEFF]*[=+@＝＋－＠-]|^[\t\r\n]/.test(text)))text="'"+text;
  return /[;"\r\n]/.test(text)?'"'+text.replace(/"/g,'""')+'"':text;
}
function financeCSVRow(values,numericColumns=[]) {
  return values.map((value,index)=>financeCSVCell(value,numericColumns.includes(index))).join(";");
}
/* Sodotarp Finance — aceite individual, exportação e proteção de envio. */
async function financeDownloadData(kind = "json") {
  const client = await Auth.client();
  const {data,error} = await client.rpc("finance_exportar_dados");
  if (error || !data) throw new Error(error?.message || "Não foi possível exportar. Tente novamente.");
  let text, type, extension;
  if (kind === "csv") {
    const lines = [financeCSVRow(["tabela","registro_json"])];
    for (const [table,rows] of Object.entries(data)) if(Array.isArray(rows))
      for (const row of rows) lines.push(financeCSVRow([table,JSON.stringify(row)]));
    text = "\uFEFF" + lines.join("\r\n"); type="text/csv;charset=utf-8"; extension="csv";
  } else {text=JSON.stringify(data,null,2);type="application/json";extension="json";}
  financeDownload(text,type,"Sodotarp-Finance-dados-"+new Date().toISOString().slice(0,10)+"."+extension);
}
function financeDownload(text,type,name) {
  const url=URL.createObjectURL(new Blob([text],{type}));
  const a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function financeGuardSubmit(handler) {
  const busy = new WeakSet();
  return async function(event) {
    const form=event.currentTarget;
    event.preventDefault();
    if(busy.has(form)) return;
    busy.add(form);
    const buttons=[...form.querySelectorAll('button[type="submit"],input[type="submit"]')];
    const disabled=buttons.map(b=>b.disabled);
    const active={value:true};
    queueMicrotask(()=>{if(active.value)buttons.forEach(b=>b.disabled=true);});
    try {return await handler.call(this,event);}
    catch(error) {alert("Não foi possível concluir. Confira se o registro foi salvo antes de tentar novamente.");console.error("Falha no envio:",error);}
    finally {active.value=false;busy.delete(form);buttons.forEach((b,i)=>b.disabled=disabled[i]);}
  };
}
async function ensureFinanceTerms() {
  if(!Auth.isEnabled()) return true;
  const dialog=document.createElement("dialog");
  dialog.className="finance-terms-dialog";
  dialog.setAttribute("aria-labelledby","finance-terms-title");
  dialog.innerHTML='<h2 id="finance-terms-title">Termos de Uso e Privacidade</h2><p>Para continuar, leia e aceite os Termos nesta conta.</p><p class="terms-status" role="status">Consultando a versão vigente…</p><pre class="terms-document" tabindex="0" aria-label="Texto completo dos Termos"></pre><label class="terms-check"><input type="checkbox"> Li e aceito os Termos de Uso e a Política de Privacidade desta versão.</label><div class="terms-actions"><button class="btn" type="button" data-accept disabled>Aceitar e continuar</button><button class="btn-ghost" type="button" data-leave>Não aceito / sair</button><button class="btn-ghost" type="button" data-download>Baixar Termos</button><button class="btn-ghost" type="button" data-export>Exportar meus dados</button></div><p>Precisa de ajuda? <a href="mailto:suporte@sodotarp.com.br">suporte@sodotarp.com.br</a></p>';
  const siblings=[...document.body.children];
  const inertStates=siblings.map(n=>n.inert);
  const show=()=>{if(!dialog.isConnected){document.body.append(dialog);siblings.forEach(n=>n.inert=true);if(dialog.showModal)dialog.showModal();else dialog.setAttribute("open","");}};
  const status=dialog.querySelector(".terms-status"),check=dialog.querySelector("input"),accept=dialog.querySelector("[data-accept]");
  const close=()=>{siblings.forEach((n,i)=>n.inert=inertStates[i]);if(dialog.close)dialog.close();dialog.remove();};
  dialog.addEventListener("cancel",e=>e.preventDefault());
  let doc;
  try {
    const client=await Auth.client();
    const {data,error}=await client.rpc("finance_termos_status");
    if(error || !data?.version || !data?.conteudo)throw error||new Error("Versão indisponível.");
    doc=data;
    if(data.accepted_at) return true;
    dialog.querySelector("pre").textContent=data.conteudo;
    status.textContent="Versão "+data.version+" · aceite individual obrigatório para contas novas e existentes.";
  } catch(error) {
    status.textContent="Não foi possível consultar os Termos. Atualize a página para tentar novamente. O app permanecerá fechado.";
    dialog.querySelector("[data-download]").disabled=true;
  }
  show();
  dialog.querySelector("[data-download]").onclick=()=>{if(doc)financeDownload(doc.conteudo,"text/plain;charset=utf-8","Sodotarp-Finance-Termos-"+doc.version+".txt");};
  dialog.querySelector("[data-export]").onclick=async(event)=>{const b=event.currentTarget;b.disabled=true;try{await financeDownloadData();status.textContent="Exportação gerada. Guarde o arquivo em local seguro.";}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};
  dialog.querySelector("[data-leave]").onclick=()=>Auth.signOut();
  check.onchange=()=>{accept.disabled=!doc || !check.checked;};
  return new Promise(resolve=>{
    accept.onclick=async()=>{
      if(!check.checked || !doc || accept.disabled)return;
      accept.disabled=true;check.disabled=true;
      try {
        const client=await Auth.client();
        const {error}=await client.rpc("finance_aceitar_termos",{p_version:doc.version});
        if(error)throw error;
        const {data,error:verifyError}=await client.rpc("finance_termos_status");
        if(verifyError || !data?.accepted_at || data.version!==doc.version)throw new Error("Aceite não confirmado. Atualize a página.");
        close();resolve(true);
      }catch(error){status.textContent=error.message||"Não foi possível registrar o aceite.";check.disabled=false;accept.disabled=!check.checked;}
    };
  });
}
function initFinanceDataExport() {
  const host=document.getElementById("finance-export-panel");if(!host)return;
  host.querySelectorAll("[data-export-kind]").forEach(button=>button.addEventListener("click",async()=>{
    if(button.disabled)return;button.disabled=true;
    const status=host.querySelector("[role=status]");status.textContent="Preparando exportação…";
    try{await financeDownloadData(button.dataset.exportKind);status.textContent="Arquivo gerado com os dados pessoais e dos espaços compartilhados aos quais você tem acesso. Guarde em local seguro.";}
    catch(error){status.textContent=error.message;}finally{button.disabled=false;}
  }));
}

/* A confirmação só aparece depois da operação de gravação. Não anuncia validação como salvamento. */
document.addEventListener('DOMContentLoaded',()=>{
 if(typeof Store==='undefined'||!document.querySelector('main'))return;
 const banner=document.createElement('p');banner.id='finance-save-status';banner.className='finance-save-status';banner.setAttribute('role','status');banner.setAttribute('aria-live','polite');banner.hidden=true;
 document.querySelector('main').prepend(banner);let writing=false;
 Store.onStatusChange(status=>{
  if(status==='saving'){writing=true;banner.hidden=false;banner.dataset.state='saving';banner.textContent='Salvando… Aguarde a confirmação.';}
  else if(status==='error'){writing=false;banner.hidden=false;banner.dataset.state='error';banner.textContent='Falha ao salvar. O preenchimento foi mantido. Se a conexão caiu durante o envio, atualize e confira o registro antes de repetir.';}
  else if(writing&&status==='partial'){writing=false;banner.hidden=false;banner.dataset.state='sync';banner.textContent='Gravação confirmada. Alguns dados não puderam ser atualizados; use Atualizar para conferir.';}
  else if(writing&&status==='offline'){writing=false;banner.hidden=false;banner.dataset.state='error';banner.textContent='Não foi possível confirmar a atualização completa. Confira a conexão e use Atualizar antes de repetir o lançamento.';}
  else if(writing&&(status==='sync'||status==='local')){writing=false;banner.hidden=false;banner.dataset.state=status;banner.textContent=status==='sync'?'Salvo e confirmado no servidor.':'Salvo somente neste aparelho.';}
 });
});
