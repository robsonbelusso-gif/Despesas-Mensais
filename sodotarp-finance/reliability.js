/* Conferência e recuperação explícitas; nenhum fechamento altera dados automaticamente. */
(function(root){
 'use strict';let trash,review,version=0,owner=null;
 const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
 const user=()=>typeof Auth!=='undefined'?Auth.getUserId():null;
 const ready=()=>typeof appPronto!=='undefined'&&appPronto&&user()&&Store.space?.workspaceId;
 const same=(token,uid,workspace)=>token===version&&user()===uid&&Store.space.workspaceId===workspace;
 function modal(id,title){const d=node('dialog',null,'finance-review-dialog');d.id=id;d.setAttribute('aria-labelledby',id+'-title');const heading=node('h2',title);heading.id=id+'-title';const close=node('button','Fechar','btn-ghost');close.type='button';close.onclick=()=>d.close();d.append(heading,close);document.body.append(d);return d;}
 function invalidate(){version++;trash?.close();review?.close();trash?.querySelector('[data-content]')?.replaceChildren();review?.querySelector('[data-content]')?.replaceChildren();}
 async function openTrash(){
  if(!ready()){alert('Aguarde o carregamento do espaço.');return;}
  const workspace=Store.space.workspaceId,uid=user(),token=++version;
  const body=trash.querySelector('[data-content]');body.replaceChildren(node('p','Consultando exclusões…','muted'));trash.showModal();
  try{
   const client=await Auth.client(),result=await client.rpc('finance_lixeira',{p_workspace:workspace});
   if(!same(token,uid,workspace)||!trash.open)return;
   if(result.error)throw result.error;
   body.replaceChildren(node('p','Espaço '+(Store.space.tipo==='casal'?'Casal':'Pessoal')+'. Exclusões a partir da ativação desta função podem ser recuperadas por 30 dias. São exibidos os 100 itens mais recentes. Gastos pessoais e lançamentos de outra pessoa continuam protegidos.','muted'));
   if(!result.data?.length){body.append(node('p','Nenhum item disponível para recuperar.'));return;}
   for(const item of result.data){
    const row=node('article',null,'finance-review-row'),content=node('div'),title=node('h3',item.label),meta=node('p',({contas:'Despesa mensal',lancamentos:'Lançamento',cartoes:'Cartão / conta'})[item.entity_type]+' · Recuperável até '+new Date(item.expires_at).toLocaleDateString('pt-BR'));
    const button=node('button','Recuperar','btn-ghost');button.type='button';content.append(title,meta);row.append(content,button);body.append(row);
    button.onclick=async()=>{
     if(!same(token,uid,workspace)||!ready())return;
     button.disabled=true;const status=node('p','Recuperando…','muted');status.setAttribute('role','status');row.append(status);Store._setStatus('saving');
     try{
      const restored=await client.rpc('finance_recuperar_exclusao',{p_id:item.id});if(restored.error)throw restored.error;
      if(!same(token,uid,workspace))return;
      Store._setStatus('sync');button.remove();status.textContent='Recuperado. Atualize a tela para carregar o registro e suas baixas.';
      const refresh=node('button','Atualizar tela','btn');refresh.type='button';refresh.onclick=()=>location.reload();row.append(refresh);
     }catch(error){if(!same(token,uid,workspace))return;Store._setStatus('error');status.textContent=error.message||'Não foi possível confirmar. Atualize a lixeira antes de tentar novamente.';button.disabled=false;}
    };
   }
  }catch(error){if(same(token,uid,workspace))body.replaceChildren(node('p','Não foi possível consultar a lixeira. Confira a conexão e tente novamente.'));}
 }
 function candidates(records,month){
  const groups=new Map();
  for(const t of records){if(t.data?.slice(0,7)!==month||t.kind==='internal_transfer')continue;
   const key=[String(t.local||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim(),Math.round(Number(t.valor)*100),t.data,t.pessoa||''].join('|');
   if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t);
  }
  return [...groups.values()].filter(g=>g.length>1);
 }
 function section(body,title,description,count,href,label){
  const block=node('section',null,'finance-review-block'),h=node('h3',title+' · '+count);block.append(h,node('p',description));const link=node('a',label,'btn-ghost');link.href=href;block.append(link);body.append(block);return block;
 }
 // Present the first eight records, but keep every loaded record reachable.
 // A retained button must not reveal data from a previous month or workspace.
 function reviewRows(block,records,renderRow,valid){
  const batchSize=8;
  let shown=0;
  const list=node('div');
  const appendBatch=()=>{
   const end=Math.min(records.length,shown+batchSize);
   for(;shown<end;shown++)list.append(renderRow(records[shown]));
  };
  appendBatch();block.append(list);
  if(shown===records.length)return;
  const status=node('p',null,'muted');
  status.setAttribute('role','status');
  const more=node('button',null,'btn-ghost');
  more.type='button';
  const update=()=>{
   const remaining=records.length-shown;
   status.textContent='Exibindo '+shown+' de '+records.length+'.';
   more.textContent=remaining?'Mostrar mais '+Math.min(batchSize,remaining):'Todos exibidos';
   more.disabled=remaining===0;
  };
  more.onclick=()=>{if(!valid()||more.disabled)return;appendBatch();update();};
  block.append(status,more);update();
 }
 function renderReview(month,body){
  const token=++version;
  body.replaceChildren();
  if(!ready()){body.append(node('p','Aguarde o carregamento.'));return;}
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)){body.append(node('p','Escolha um mês válido.'));return;}
  const data=monthlyAccountOverview(month),pending=data.items.filter(x=>!x.st.paga),duplicates=candidates(expenseTx(allTx()),month);
  const missingAccounts=contas.filter(c=>FinanceRegistrationReview.reasons(c,'account').length),missingCards=cartoes.filter(c=>FinanceRegistrationReview.reasons(c,'card').length);
  body.append(node('p',monthName(month)+' · Espaço '+(Store.space.tipo==='casal'?'Casal':'Pessoal')+'. Conferência dos dados carregados; nenhuma conta será paga ou alterada automaticamente.','muted'));
  if(Store.status!=='sync')body.append(node('p','A conexão ou a sincronização não está confirmada. Use Atualizar no app antes de concluir sua conferência.','finance-review-warning'));
  const p=section(body,'Contas sem baixa','Inclui contas com gasto já lançado que ainda precisam da confirmação do pagamento.',pending.length,'contas.html?mes='+encodeURIComponent(month),'Conferir pagamentos');
  const uid=user(),workspace=Store.space.workspaceId;
  const valid=()=>ready()&&same(token,uid,workspace)&&review.open&&review.querySelector('input').value===month;
  reviewRows(p,pending,({conta,coveredByExpense})=>{
   const value=valorContaNoMes(conta,month);
   return node('p',conta.descricao+' · '+(value==null?'Valor a confirmar':brl(value))+(coveredByExpense?' · gasto já registrado':''),'finance-review-line');
  },valid);
  const d=section(body,'Possíveis lançamentos repetidos','Mesmo nome, valor, data e pessoa podem representar compras diferentes. Confira antes de excluir.',duplicates.length,'lancamentos.html','Conferir despesas');
  reviewRows(d,duplicates,g=>node('p',g[0].local+' · '+brl(g[0].valor)+' · '+formatISODate(g[0].data)+' · '+g.length+' lançamentos','finance-review-line'),valid);
  const m=section(body,'Cadastros para completar','Confere todos os cadastros do espaço atual, independentemente do mês escolhido.',missingAccounts.length+missingCards.length,'despesas-fixas.html#registration-review','Revisar cadastros');
  if(data.recorded)body.append(node('p','Há '+brl(data.recorded)+' em contas com gasto correspondente lançado. Confira a baixa para evitar pagamento ou lançamento em duplicidade.','finance-review-warning'));
 }
 function openReview(){
  if(!ready()){alert('Aguarde o carregamento do espaço.');return;}
  version++;const month=review.querySelector('input'),body=review.querySelector('[data-content]');month.value=document.getElementById('dashboard-planned-month')?.value||currentMonth();renderReview(month.value,body);review.showModal();
 }
 function init(){
  if(trash||!user()||['suporte','admin-suporte','admin'].includes(document.body.dataset.page))return;
  const toolbar=document.querySelector('.finance-global-tools');if(!toolbar)return;
  const closing=node('button','Conferir mês','btn-ghost'),recycle=node('button','Lixeira','btn-ghost');closing.type=recycle.type='button';closing.id='finance-month-review-open';recycle.id='finance-trash-open';toolbar.append(closing,recycle);root.FinanceTools?.decorateToolbar?.(toolbar);
  trash=modal('finance-trash','Recuperar exclusões');const trashBody=node('div');trashBody.dataset.content='';trash.append(trashBody);recycle.onclick=()=>{root.FinanceTools?.prepareTool(recycle);openTrash();};
  review=modal('finance-month-review','Conferência do mês');const label=node('label','Mês da conferência'),month=node('input');month.type='month';month.id='finance-review-month';label.htmlFor=month.id;const body=node('div');body.dataset.content='';review.append(label,month,body);month.onchange=()=>renderReview(month.value,body);closing.onclick=()=>{root.FinanceTools?.prepareTool(closing);openReview();};
  owner=user();root.addEventListener('pagehide',invalidate);root.addEventListener('focus',()=>{if(owner!==user())invalidate();});
  for(const [dialog,button]of [[trash,recycle],[review,closing]])dialog.addEventListener('close',()=>{version++;dialog.querySelector('[data-content]').replaceChildren();if(root.FinanceTools?.focusTool)root.FinanceTools.focusTool(button);else button.focus();});
 }
 root.FinanceReliability={init,invalidate,candidates};
})(window);
