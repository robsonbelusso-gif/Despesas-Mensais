/* Include on Finance's authenticated Admin page, after config.js and auth.js. */
export const APP_LABELS=Object.freeze({finance:'Finance',futebol:'Futebol',personal:'Personal',supply:'Supply Chain (protótipo)'});
const monthFmt=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
const showDate=sec=>Number.isSafeInteger(sec)&&sec>0&&sec<4102444800?monthFmt.format(new Date(sec*1000)):'data indisponível';
export function trialText(row){
 return row?.status==='aprovado'
   ? {badge:'Aprovado, aguardando ativação',detail:'Ainda não tem acesso. Os 30 dias ainda não começaram.'}
   : {badge:'Aguardando aprovação',detail:'Pedido recebido em '+showDate(row?.created_at)+' (Brasília). Os 30 dias não começaram.'};
}
const noticeLabels=Object.freeze({
 budget_wait:'Ainda não enviado: limite diário atingido. O pedido segue na fila.',
 retry_window_closed:'Ainda sem confirmação: a janela de reenvio terminou. O pedido segue na fila.',
 provider_rejected:'O provedor recusou o aviso. O pedido segue na fila.',
 redirect_rejected:'O aviso não foi enviado: endereço de envio não confirmado. O pedido segue na fila.',
 temporary:'Falha temporária no envio. O pedido segue na fila.',
 unconfirmed:'O provedor não confirmou o aviso. O pedido segue na fila.',
 in_progress:'Envio em andamento.',
 accepted:'O provedor aceitou o aviso; isso não confirma a caixa de entrada.'
});
export function noticeText(row){
 if(Object.hasOwn(noticeLabels,row?.notice_last_outcome??'')){
  const base=noticeLabels[row.notice_last_outcome];
  return row.notice_pending&&row.notice_attempts===4?base+' O limite de tentativas foi atingido.':base;
 }
 return row?.notice_pending?'Ainda não há confirmação do envio do aviso ao suporte.':'';
}
function element(doc,tag,text,cls){
 const n=doc.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;
 return n;
}
export function mount(root,api,{ask=window.confirm,doc=document}={}){
 let epoch=0,busy=false;
 const header=element(doc,'h2','Solicitações de acesso');
 const hint=element(doc,'p','Sodotarp · teste gratuito de 30 dias, sem cobrança. A aprovação não cria conta, não envia aviso ao visitante e não inicia o prazo. A ativação aparece separada.');
 const message=element(doc,'p','');message.setAttribute('role','status');message.setAttribute('aria-live','polite');
 const refresh=element(doc,'button','Atualizar');refresh.type='button';
 const list=element(doc,'ul','');list.setAttribute('aria-label','Fila de solicitações');
 root.replaceChildren(header,hint,refresh,message,list);
 function clear(){epoch++;busy=false;list.replaceChildren();refresh.disabled=false;message.textContent='Sessão encerrada.';}
 async function load(successText=''){
  const id=++epoch;busy=true;refresh.disabled=true;list.replaceChildren();
  message.textContent=successText||'Carregando solicitações…';
  try{
   const r=await api({action:'list'});
   if(id!==epoch)return;
   if(!Array.isArray(r?.requests))throw Error('invalid');
   if(!r.requests.length)message.textContent=successText||'Não há pedidos pendentes.';
   else message.textContent=successText||r.requests.length+' solicitação(ões) na fila.';
   for(const row of r.requests){
    if(!Object.hasOwn(APP_LABELS,row.app)||typeof row.email!=='string'||typeof row.id!=='string')continue;
    const item=element(doc,'li','');const state=trialText(row);
    item.append(element(doc,'h3',APP_LABELS[row.app]));
    if(typeof row.full_name==='string')item.append(element(doc,'p',row.full_name));
    item.append(element(doc,'p',row.email));
    if(typeof row.phone==='string')item.append(element(doc,'p',row.phone));
    item.append(element(doc,'strong',state.badge),element(doc,'p',state.detail));
    const notice=noticeText(row);if(notice)item.append(element(doc,'p',notice));
    if(row.status==='pendente'){
     const appr=element(doc,'button','Aprovar pedido');appr.type='button';appr.disabled=!row.ready;
     const deny=element(doc,'button','Não liberar');deny.type='button';
     if(!row.ready)item.append(element(doc,'p','A ativação deste app ainda não está pronta.'));
     appr.addEventListener('click',()=>decide('approve',row));deny.addEventListener('click',()=>decide('reject',row));
     item.append(appr,deny);
    }
    list.append(item);
   }
  }catch{
   if(id===epoch){list.replaceChildren();message.textContent='Não foi possível abrir a fila. Confere se tu está na conta de administrador e tenta de novo.';}
  }finally{if(id===epoch){busy=false;refresh.disabled=false;}}
 }
 async function decide(action,row){
  if(busy||action==='approve'&&!row.ready)return;
  const approving=action==='approve';
  if(!ask(approving?'Aprovar 30 dias de teste sem cobrança? O acesso só fica ativo após confirmação do app.':'Não liberar esta solicitação?'))return;
  const n=++epoch;busy=true;refresh.disabled=true;list.replaceChildren();message.textContent='Registrando decisão…';
  try{
   const r=await api({action,request_id:row.id});
   if(n!==epoch)return;
   if(r?.status!==(approving?'aprovado':'recusado'))throw Error('unknown decision');
   await load(approving?'Aprovado. A ativação do acesso ainda está pendente.':'Solicitação recusada.');
  }catch{if(n===epoch)await load('Não confirmei a decisão. Confere a situação atual antes de tentar de novo.');}
 }
 refresh.addEventListener('click',()=>{if(!busy)void load();});
 return {load,clear};
}

const OFFICIAL_ORIGIN='https://finance.sodotarp.com.br';
const FN='sodotarp-admin-solicitacoes';
export async function bindFinanceIntakePanel({
 doc=globalThis.document,
 browser=globalThis.window,
 auth=typeof Auth==='undefined'?null:Auth
}={}){
 const section=doc?.getElementById('intake-admin-root');
 if(!section||doc.body?.dataset.page!=='admin'||section.dataset.intakePanelEnabled!=='true'||
    browser?.location?.origin!==OFFICIAL_ORIGIN||!auth)return false;
 let mounted,watch,initial,closed=false;
 function close(){
  if(closed)return;
  closed=true;initial=null;mounted?.clear();watch?.unsubscribe?.();
  section.hidden=true;section.replaceChildren();
 }
 try{
  const client=await auth.client();
  const {data,error}=await client.auth.getSession();
  const userId=data?.session?.user?.id;
  if(error||typeof userId!=='string'||!userId)return false;
  const call=async body=>{
   if(closed)throw Error('closed');
   const {data,error}=await client.functions.invoke(FN,{body});
   if(closed||error||!data)throw Error('denied');
   return data;
  };
  const {data:subscriber}=client.auth.onAuthStateChange((event,session)=>{
   if(event==='SIGNED_OUT'||event==='USER_DELETED'||!session||session.user?.id!==userId)close();
  });
  watch=subscriber?.subscription;
  if(closed){watch?.unsubscribe?.();return false;}
  doc.getElementById('btn-sair')?.addEventListener('click',close,{capture:true,once:true});
  browser.addEventListener?.('pagehide',close,{once:true});
  browser.addEventListener?.('pageshow',e=>{if(e.persisted)browser.location.reload();});
  const loaded=await call({action:'list'});
  if(closed||!Array.isArray(loaded.requests)){close();return false;}
  initial=loaded;
  mounted=mount(section, async body=>{
   if(initial&&body.action==='list'){const result=initial;initial=null;return result;}
   return call(body);
  },{doc,ask:browser.confirm.bind(browser)});
  await mounted.load();
  if(closed)return false;
  section.hidden=false;
  return true;
 }catch{close();return false;}
}
void bindFinanceIntakePanel();
