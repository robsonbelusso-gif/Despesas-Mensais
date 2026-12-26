(function(root){
'use strict';
const $=id=>document.getElementById(id), UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX=999999999999;
const state={current:null,view:null,pending:null,epoch:0,busy:false,uncertain:false};
function ctxt(){
 if(root.SEIVA_CONFIG?.BANK_RECONCILIATION_ENABLED!==true||typeof Auth==='undefined'||typeof Store==='undefined'||!Auth.isEnabled())return null;
 const actor=Auth.getUserId(),workspace=Store.space?.workspaceId,kind=Store.space?.tipo;
 if(!UUID.test(actor||'')||!UUID.test(workspace||'')||!['pessoal','casal'].includes(kind))return null;
 if(kind==='pessoal'&&workspace!==actor)return null;
 return {actor,workspace,kind};
}
const key=c=>c?c.actor+'|'+c.workspace+'|'+c.kind:'';
const status=msg=>{$('bank-status').textContent=msg;};
const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const validCents=n=>Number.isSafeInteger(n)&&Math.abs(n)<=MAX;
const fmt=c=>c===null?'Não informado':(c/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const dateFmt=d=>validDate(d)?d.split('-').reverse().join('/'):'—';
function parseCents(raw){
 const s=raw.trim().replace(/^R\$\s*/i,'');
 if(!/^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(s))throw Error('Confira o valor (ex.: 120,50).');
 const [n,f='']=s.replace(/^-/,'').replace(/\./g,'').split(',');
 const amount=(Number(n)*100+Number(f.padEnd(2,'0')))*(s.startsWith('-')?-1:1);
 if(!validCents(amount))throw Error('Valor fora do limite.');
 return amount;
}
function validateView(v,ctx){
 if(!v||v.workspace!==ctx.workspace||!Number.isSafeInteger(v.revision)||v.revision<0||v.revision>10000||!validDate(v.asOf)
   ||!Array.isArray(v.accounts)||v.accounts.length>100||!Array.isArray(v.observations)||v.observations.length>10000||!Array.isArray(v.movements)||v.movements.length>10000)throw Error('Resposta incompatível');
 const ids=new Set();
 for(const a of v.accounts){
  if(!a||!UUID.test(a.id||'')||ids.has(a.id)||typeof a.name!=='string'||!a.name.trim()||a.name.length>120)throw Error('Resposta incompatível');
  ids.add(a.id);
  if(a.observed===null){if(a.estimated!==null||a.movements!==null)throw Error('Resposta incompatível');}
  else if(!validDate(a.observed?.date)||a.observed.date>v.asOf||!validCents(a.observed.amount)||!validCents(a.estimated)||!Number.isSafeInteger(a.movements)||a.observed.amount+a.movements!==a.estimated)throw Error('Resposta incompatível');
 }
 for(const o of v.observations){if(!o||!UUID.test(o.id||'')||!ids.has(o.accountId)||!validDate(o.date)||o.date>v.asOf||!validCents(o.amount)||(o.expected===null?o.difference!==null:!validCents(o.expected)||o.difference!==o.amount-o.expected))throw Error('Resposta incompatível');}
 for(const m of v.movements){if(!m||!UUID.test(m.id||'')||!validDate(m.date)||m.date>v.asOf||!validCents(m.amount)||m.amount<=0||typeof m.description!=='string'||m.description.length>120||!(m.kind==='transfer'?m.from!==m.to&&ids.has(m.from)&&ids.has(m.to):['in','out'].includes(m.kind)&&ids.has(m.accountId)))throw Error('Resposta incompatível');}
 return v;
}
function clear(){
 state.epoch++;state.view=null;state.pending=null;state.busy=false;state.uncertain=false;
 const data=$('bank-data');if(!data)return;
 $('bank-total').replaceChildren();$('bank-accounts').replaceChildren();$('bank-history').replaceChildren();$('bank-fields').replaceChildren();$('bank-confirm-text').replaceChildren();
 $('bank-data').hidden=true;$('bank-review').hidden=true;$('bank-form').hidden=false;$('bank-confirm').disabled=false;$('bank-cancel').disabled=false;
}
function invalidate(){
 if(!$('bank-reconciliation'))return;
 clear();state.current=null;$('bank-scope').textContent='';status('');$('bank-reconciliation').hidden=true;
}
function same(epoch,ctx){return epoch===state.epoch&&key(ctx)===key(ctxt());}
function fields(){
 const kind=$('bank-action').value, host=$('bank-fields');host.replaceChildren();
 const add=(label,id,n)=>{const l=node('label',label);l.htmlFor=id;n.id=id;n.required=true;host.append(l,n);};
 const input=(label,id,type='text')=>{const n=node('input');n.type=type;if(id==='bank-amount')n.inputMode='decimal';if(type==='date'){n.max=state.view.asOf;n.min='1900-01-01';n.value=state.view.asOf;}if(id!=='bank-date')n.maxLength=120;add(label,id,n);};
 const account=(label,id)=>{const select=node('select');const p=node('option','Selecione');p.value='';select.append(p);for(const a of state.view.accounts){const o=node('option',a.name);o.value=a.id;select.append(o);}add(label,id,select);};
 if(kind==='account'){input('Nome da conta','bank-name');$('bank-help').textContent='Começa sem saldo informado. Este cadastro não altera os cartões.';return;}
 if(kind==='transfer'){account('Conta de origem','bank-from');account('Conta de destino','bank-to');}else account('Conta','bank-account');
 input(kind==='observe'?'Data do saldo (fim do dia)':'Data do movimento','bank-date','date');
 input(kind==='observe'?'Saldo (R$), pode ser negativo':'Valor (R$)','bank-amount');
 if(kind!=='observe')input('Descrição','bank-description');
 $('bank-help').textContent=kind==='observe'?'O saldo informado vira a nova base. A data precisa ser posterior à última conferência e não anterior aos movimentos já registrados. Diferenças ficam no histórico.':'Registre apenas movimentos posteriores ao saldo informado. Não serão criados gastos ou receitas no relatório.';
}
function render(){
 const v=state.view;
 $('bank-accounts').replaceChildren();
 const total=v.accounts.length&&v.accounts.every(a=>a.estimated!==null)?v.accounts.reduce((n,a)=>n+a.estimated,0):null;
 $('bank-total').textContent=Number.isSafeInteger(total)?fmt(total):'Estimativa incompleta';
 for(const a of v.accounts){
  const card=node('article');card.className='bank-account';card.append(node('h4',a.name));const dl=node('dl');
  for(const [l,val] of [['Saldo informado',a.observed?fmt(a.observed.amount):'Não informado'],['Conferido em',a.observed?dateFmt(a.observed.date):'—'],['Movimentos posteriores registrados',fmt(a.movements)],['Estimativa manual',fmt(a.estimated)]])dl.append(node('dt',l),node('dd',val));
  card.append(dl);$('bank-accounts').append(card);
 }
 if(!v.accounts.length)$('bank-accounts').append(node('p','Cadastre uma conta e informe o primeiro saldo.'));
 const name=id=>v.accounts.find(a=>a.id===id)?.name||'Conta';
 const rows=node('ul');
 for(const o of v.observations)rows.append(node('li',dateFmt(o.date)+' · '+name(o.accountId)+' · Saldo informado: '+fmt(o.amount)+(o.difference===null?' · saldo inicial':' · diferença da estimativa anterior: '+fmt(o.difference))));
 for(const m of v.movements){const label=m.kind==='transfer'?name(m.from)+' → '+name(m.to)+' · Transferência':name(m.accountId)+' · '+(m.kind==='in'?'Entrada':'Saída');rows.append(node('li',dateFmt(m.date)+' · '+label+' · '+fmt(m.amount)+' · '+m.description));}
 $('bank-history').replaceChildren(rows);
 $('bank-data').hidden=false;$('bank-form').hidden=false;$('bank-review').hidden=true;fields();
}
async function load(){
 if(state.busy)return;
 const ctx=ctxt();if(!ctx){invalidate();return;}
 clear();state.current=ctx;const epoch=state.epoch;state.busy=true;status('Conferindo…');
 $('bank-load').disabled=true;
 try{
  const client=await Auth.client();
  if(!same(epoch,ctx))return;
  const {data,error}=await client.rpc('finance_bank_read',{p_workspace:ctx.workspace,p_actor:ctx.actor});
  if(!same(epoch,ctx))return;
  if(error)throw Error('Não foi possível conferir os saldos');
  state.view=validateView(data,ctx);render();status('Conferência carregada.');
 }catch(e){if(same(epoch,ctx))status('Não foi possível conferir os saldos neste acesso. Tente atualizar.');}
 finally{if(same(epoch,ctx)){state.busy=false;$('bank-load').disabled=false;}}
}
function syncScope(){
 const host=$('bank-reconciliation');if(!host)return;
 const ctx=ctxt();if(!ctx||document.hidden||document.documentElement.classList.contains('finance-invoice-movements-page')){invalidate();return;}
 if(key(ctx)===key(state.current)){host.hidden=false;return;}
 clear();state.current=ctx;host.hidden=false;$('bank-scope').textContent='Espaço: '+(ctx.kind==='casal'?'Casal':'Pessoal');
 $('bank-load').disabled=false;status('');
 if($('bank-reconciliation-details').open)load();
}
function review(e){
 e.preventDefault();if(!state.view||state.busy||key(ctxt())!==key(state.current))return;
 try{
  const kind=$('bank-action').value,v=state.view,ev={kind},name=id=>v.accounts.find(a=>a.id===id)?.name;
  if(kind==='account'){ev.name=$('bank-name').value.trim();if(!ev.name||ev.name.length>120)throw Error('Confira o nome da conta.');}
  else{
   ev.date=$('bank-date').value;ev.amount=parseCents($('bank-amount').value);
   if(!validDate(ev.date)||ev.date>v.asOf||ev.date<'1900-01-01'||(kind!=='observe'&&ev.amount<=0))throw Error('Confira a data e o valor.');
   if(kind==='transfer'){ev.from=$('bank-from').value;ev.to=$('bank-to').value;if(ev.from===ev.to||!name(ev.from)||!name(ev.to))throw Error('Escolha duas contas diferentes.');}
   else {ev.accountId=$('bank-account').value;if(!name(ev.accountId))throw Error('Escolha a conta.');}
   if(kind!=='observe'){ev.description=$('bank-description').value.trim();if(!ev.description||ev.description.length>120)throw Error('Confira a descrição.');}
   for(const id of (kind==='transfer'?[ev.from,ev.to]:[ev.accountId])){
    const a=v.accounts.find(x=>x.id===id);
    if(kind==='observe'&&a.observed&&ev.date<=a.observed.date)throw Error('Informe data posterior à última conferência.');
    if(kind==='observe'&&v.movements.some(m=>m.date>ev.date&&[m.accountId,m.from,m.to].includes(id)))throw Error('Informe data igual ou posterior aos movimentos registrados.');
    if(kind!=='observe'&&(!a.observed||ev.date<=a.observed.date))throw Error('Movimento deve ser posterior ao último saldo informado.');
   }
  }
  state.pending={event:ev,request:root.crypto.randomUUID(),revision:v.revision,ctx:state.current};
  $('bank-confirm-text').textContent=kind==='account'?'Cadastrar '+ev.name+' sem saldo informado.':kind==='transfer'?name(ev.from)+' → '+name(ev.to)+' · '+fmt(ev.amount)+' em '+dateFmt(ev.date)+'. Nenhum gasto será criado.':name(ev.accountId)+' · '+fmt(ev.amount)+' em '+dateFmt(ev.date)+'. '+(kind==='observe'?'Nova conferência de extrato.':'Apenas movimento do extrato.');
  $('bank-confirm').textContent='Confirmar registro';$('bank-cancel').textContent='Cancelar';$('bank-form').hidden=true;$('bank-review').hidden=false;status('');$('bank-confirm').focus();
 }catch(e){status(e.message);}
}
async function confirm(){
 if(state.busy||!state.pending||key(ctxt())!==key(state.pending.ctx))return;
 const p=state.pending,ctx=p.ctx,epoch=state.epoch;state.busy=true;
 $('bank-confirm').disabled=true;$('bank-cancel').disabled=true;$('bank-load').disabled=true;status('Confirmando…');
 let result;
 try{
  const c=await Auth.client();if(!same(epoch,ctx))return;
  result=await c.rpc('finance_bank_command',{p_workspace:ctx.workspace,p_actor:ctx.actor,p_revision:p.revision,p_request:p.request,p_event:p.event});
  if(!same(epoch,ctx))return;
  if(result.error)throw result.error;
  state.view=validateView(result.data,ctx);state.pending=null;state.uncertain=false;render();status('Registro confirmado. O relatório do Finance não foi alterado.');
 }catch(e){
  if(!same(epoch,ctx))return;
  // Explicit PostgreSQL errors are transactional failures. Uncertain network errors keep the same
  // request id, revision and payload for safe retry; no declaration that the write failed or succeeded.
  const definite=['40001','42501','P0001','23505','23514','22P02','22007','22008','22003'].includes(e?.code);
  if(definite){state.pending=null;state.uncertain=false;state.view=null;$('bank-data').hidden=true;$('bank-accounts').replaceChildren();$('bank-history').replaceChildren();$('bank-total').replaceChildren();status('Não foi possível registrar. Atualize a conferência e reveja os dados antes de tentar novamente.');}
  else{state.uncertain=true;$('bank-confirm').textContent='Reverificar o mesmo registro';status('Não foi possível confirmar o resultado. Reveja a mesma operação sem criar outra. Se sair desta tela, confira o histórico antes de registrar novamente.');}
 }finally{if(same(epoch,ctx)){state.busy=false;$('bank-confirm').disabled=false;$('bank-cancel').disabled=state.uncertain;$('bank-load').disabled=state.uncertain;}}
}
function setup(){
 const host=$('bank-reconciliation');if(!host)return;
 // Flag disabled by default. A publication of these source files alone cannot call either RPC.
 if(root.SEIVA_CONFIG?.BANK_RECONCILIATION_ENABLED!==true)return;
 $('bank-reconciliation-title').addEventListener('click',event=>{if(state.pending&&(state.busy||state.uncertain))event.preventDefault();});
 $('bank-reconciliation-details').addEventListener('toggle',()=>{if($('bank-reconciliation-details').open){if(!state.view&&!state.busy)load();}else{clear();$('bank-load').disabled=false;status('');}});
 $('bank-load').addEventListener('click',load);$('bank-action').addEventListener('change',fields);$('bank-form').addEventListener('submit',review);$('bank-confirm').addEventListener('click',confirm);
 $('bank-cancel').addEventListener('click',()=>{if(state.busy)return;if(state.uncertain)return;state.pending=null;$('bank-review').hidden=true;$('bank-form').hidden=false;status('Cancelado. Nenhum registro foi enviado.');});
 // Invalidate before the existing app's asynchronous scope change, not after stale data could display.
 document.addEventListener('click',e=>{const b=e.target.closest?.('[data-espaco]');if(b&&b.dataset.espaco!==ctxt()?.kind&&!b.disabled)invalidate();if(e.target.closest?.('#btn-sair'))invalidate();},true);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)invalidate();else syncScope();});
 root.addEventListener('pagehide',invalidate);
 root.addEventListener('pageshow',event=>{if(event.persisted)syncScope();});
}
root.FinanceBank={syncScope};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup);else setup();
})(window);
