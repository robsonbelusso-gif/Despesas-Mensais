/* Busca sob demanda e histórico privado. Sem provedor externo e sem consultas em segundo plano. */
(function(root){
 'use strict';
 const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
 const dateLabel=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('/'):typeof v==='string'&&/^\d{4}-\d{2}$/.test(v)?v.slice(5)+'/'+v.slice(0,4):String(v||'');
 const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 // Uma baixa sem snapshot não confirma o valor. Não usar parcela do cadastro atual.
 const paymentAmountLabel=v=>(typeof v==='number'||(typeof v==='string'&&v.trim()!==''))&&Number.isFinite(Number(v))
   ?'Valor registrado: '+money(v):'Valor da baixa não registrado';
 const uid=()=>typeof Auth!=='undefined'?Auth.getUserId():null;
 const spaces=()=>[...new Map((Store.spaces||[]).filter(s=>s.workspaceId&&['pessoal','casal'].includes(s.tipo)).map(s=>[s.workspaceId,s])).values()];
 const spaceName=id=>spaces().find(s=>s.workspaceId===id)?.tipo==='pessoal'?'Pessoal':'Casal';
 const ready=()=>typeof appPronto==='undefined'||appPronto;
 let search,history,searchBody,searchStatus,searchInput,searchSubmit,historyBody,historyStatus,historySpace,historyKind,historyMore,historyReset;
 let searchVersion=0,historyVersion=0,historyOffset=0,historyRecord=null,toolUser=null;
 const allowed=id=>spaces().some(s=>s.workspaceId===id);
 function modal(id,title){
  const d=node('dialog',null,'finance-tool-dialog');d.id=id;d.setAttribute('aria-labelledby',id+'-title');
  const heading=node('div',null,'finance-tool-heading'),h=node('h2',title);h.id=id+'-title';const close=node('button','Fechar','btn-ghost');close.type='button';close.onclick=()=>d.close();heading.append(h,close);d.append(heading);document.body.append(d);return d;
 }
 function status(text){searchStatus.textContent=text;}
 function resetSearch(){searchVersion++;searchBody.replaceChildren();searchInput.value='';status('Busca somente no seu Pessoal e nos espaços Casal aos quais você tem acesso.');searchSubmit.disabled=false;}
 function assertRows(result){if(result.error)throw result.error;return result.data||[];}
 async function searchRows(client,term,ids){
  const pattern='%'+term.replace(/[\\%_]/g,c=>'\\'+c)+'%';
  const [txResult,accountResult]=await Promise.all([
   client.from('lancamentos').select('id,workspace_id,local,valor,data,pagamento,cartao,categoria,kind').in('workspace_id',ids).ilike('local',pattern).order('data',{ascending:false}).limit(40),
   client.from('contas').select('id,workspace_id,descricao,valor_total,valor_parcela,inicio_mes,compra_lancamento_id').in('workspace_id',ids).ilike('descricao',pattern).order('descricao').limit(40)
  ]);
  const tx=new Map(assertRows(txResult).map(t=>[t.id,t])),accounts=new Map(assertRows(accountResult).map(c=>[c.id,c]));
  if(tx.size){const linked=assertRows(await client.from('contas').select('id,workspace_id,descricao,valor_total,valor_parcela,inicio_mes,compra_lancamento_id').in('workspace_id',ids).in('compra_lancamento_id',[...tx.keys()]).limit(40));for(const c of linked)accounts.set(c.id,c);}
  const purchaseIds=[...new Set([...accounts.values()].map(c=>c.compra_lancamento_id).filter(id=>id&&!tx.has(id)))];
  if(purchaseIds.length){for(const t of assertRows(await client.from('lancamentos').select('id,workspace_id,local,valor,data,pagamento,cartao,categoria,kind').in('workspace_id',ids).in('id',purchaseIds).limit(40)))tx.set(t.id,t);}
  let payments=[];
  if(accounts.size){const rows=assertRows(await client.from('contas_pagamentos').select('conta_id,mes,valor_pago').in('conta_id',[...accounts.keys()]).order('mes',{ascending:false}).limit(40));payments=rows.map(p=>({...p,account:accounts.get(p.conta_id)})).filter(p=>p.account);}
  return {expenses:[...tx.values()],accounts:[...accounts.values()],payments};
 }
 function resultRow(type,record){
  const account=record.account||record,ws=account.workspace_id,label=type==='expense'?record.local:account.descricao;
  const row=node('article',null,'finance-search-result'),h=node('h3',label),meta=node('p',spaceName(ws)+' · '+(type==='expense'?(record.kind==='income'?'Entrada':record.kind==='internal_transfer'?'Transferência':'Gasto'):({account:'Conta / parcelas',payment:'Pagamento'}[type])),'muted');
  const value=type==='expense'?record.valor:account.valor_total;
  const extra=type==='expense'?dateLabel(record.data):type==='payment'?dateLabel(record.mes):'Primeiro mês: '+(account.inicio_mes?dateLabel(account.inicio_mes):'A definir');
  row.append(h,meta,node('p',(type==='payment'?paymentAmountLabel(record.valor_pago):money(value))+' · '+extra));const button=node('button','Ver registro','btn-ghost');button.type='button';button.onclick=()=>viewRecord(type,record);row.append(button);return row;
 }
 async function runSearch(event){
  event?.preventDefault();const term=searchInput.value.trim();if(term.length<2||term.length>100){status('Digite de 2 a 100 caracteres da descrição.');return;}
  if(!ready()){status('Aguarde o carregamento do app.');return;}const user=uid(),ids=spaces().map(s=>s.workspaceId),version=++searchVersion;
  if(!user||!ids.length){status('Entre na sua conta para buscar.');return;}
  searchSubmit.disabled=true;searchBody.replaceChildren();status('Buscando nos seus espaços autorizados…');
  try{const client=await Auth.client(),result=await searchRows(client,term,ids);
   if(version!==searchVersion||uid()!==user||!search.open)return;
   for(const [key,label,type] of [['expenses','Lançamentos','expense'],['accounts','Contas e parcelas','account'],['payments','Pagamentos confirmados','payment']]){
    if(!result[key].length)continue;const section=node('section',null,'finance-search-group');section.append(node('h3',label+' ('+result[key].length+')'));for(const r of result[key])section.append(resultRow(type,r));searchBody.append(section);
   }
   const count=result.expenses.length+result.accounts.length+result.payments.length;status(count?'Resultados para “'+term+'”. Até 40 registros por consulta; refine a descrição se necessário.':'Nenhum registro encontrado nos seus espaços. Experimente outra parte do nome.');
  }catch{if(version===searchVersion)status('Não foi possível completar a busca. Confira a conexão e tente novamente.');}
  finally{if(version===searchVersion)searchSubmit.disabled=false;}
 }
 const labels={descricao:'Descrição',local:'Descrição',nome:'Nome',valor:'Valor',valor_total:'Valor total',valor_parcela:'Valor da parcela',valor_pago:'Valor pago',data:'Data',data_gasto:'Data do gasto',inicio_mes:'Primeiro mês',dia_vencimento:'Vencimento (dia)',categoria:'Categoria / cobrança',categoria_gasto:'Categoria do gasto',classe:'Classe',pessoa:'Pessoa',pagamento:'Forma de pagamento',forma_pagamento:'Forma de pagamento',cartao:'Cartão / conta',conta_pagamento:'Cartão / conta',banco:'Banco',parcelas_total:'Total de parcelas',parcelas:'Parcelas restantes',ativa:'Ativa',split_pct:'Percentual da divisão',fechamento_dia:'Fechamento (dia)',vencimento_dia:'Vencimento (dia)',mes:'Mês',descricao_paga:'Conta paga',forma_registrada:'Forma do pagamento',conta_registrada:'Conta do pagamento',kind:'Tipo'};
 const display=(key,value)=>key==='kind'?({expense:'Despesa',income:'Entrada',internal_transfer:'Transferência interna',review:'A revisar'}[value]||'A revisar'):value==null||value===''?'Não definido':['data','data_gasto','inicio_mes','mes'].includes(key)?dateLabel(value):['valor','valor_total','valor_parcela','valor_pago'].includes(key)?money(value):typeof value==='boolean'?(value?'Sim':'Não'):String(value);
 function definition(host,key,value){const item=node('div');item.append(node('dt',labels[key]||key),node('dd',display(key,value)));host.append(item);}
 async function viewRecord(type,record){
  const account=record.account||record,workspace=account.workspace_id,id=type==='expense'?record.id:account.id;
  const user=uid(),version=++searchVersion;if(!allowed(workspace)){status('Este espaço não está mais disponível.');return;}
  status('Consultando o registro…');searchBody.replaceChildren();
  try{
   const client=await Auth.client(),table=type==='expense'?'lancamentos':'contas';
   const columns=type==='expense'?'id,local,valor,data,pessoa,categoria,pagamento,cartao,kind':'id,descricao,classe,categoria,categoria_gasto,valor_total,valor_parcela,parcelas_total,inicio_mes,data_gasto,conta_pagamento,banco,forma_pagamento,dia_vencimento';
   const data=assertRows(await client.from(table).select(columns).eq('workspace_id',workspace).eq('id',id).limit(1))[0];
   if(version!==searchVersion||uid()!==user||!search.open)return;
   if(!data){status('O registro foi removido ou não está disponível neste acesso.');return;}
   status(spaceName(workspace)+' · consulta do registro');searchBody.append(node('h3',data.local||data.descricao));const dl=node('dl',null,'finance-tool-fields');
   for(const [key,value]of Object.entries(data))if(key!=='id')definition(dl,key,value);searchBody.append(dl);
   if(type!=='expense'){
    const payments=assertRows(await client.from('contas_pagamentos').select('conta_id,mes,valor_pago').eq('conta_id',id).order('mes',{ascending:false}).limit(40));
    if(version!==searchVersion||uid()!==user||!search.open)return;
    searchBody.append(node('h4','Pagamentos confirmados'));if(!payments.length)searchBody.append(node('p','Nenhum pagamento confirmado para este cadastro.','muted'));
    for(const p of payments)searchBody.append(node('p',p.mes+' · '+paymentAmountLabel(p.valor_pago)));
   }
   const actions=node('div',null,'actions'),audit=node('button','Ver histórico deste registro','btn-ghost');audit.type='button';audit.onclick=()=>{search.close();openHistory(workspace,{type:type==='expense'?'expense':type==='payment'?'payment':'account',id,month:type==='payment'?record.mes:null});};const back=node('button','Voltar aos resultados','btn-ghost');back.type='button';back.onclick=runSearch;actions.append(audit,back);searchBody.append(actions);
  }catch{if(version===searchVersion)status('Não foi possível consultar o registro. Tente buscar novamente.');}
 }
 function historyRow(row){
  const article=node('article',null,'finance-history-item');
  const action=row.entity_type==='payment'?(row.operation==='delete'?'Desfez pagamento':row.operation==='create'?'Confirmou pagamento':'Alterou pagamento'):({create:'Cadastrou',update:'Alterou',delete:'Excluiu'}[row.operation]);
  article.append(node('h3',action+' · '+row.record_label),node('p',row.actor_name+' · '+new Date(row.created_at).toLocaleString('pt-BR')+(row.entity_month?' · competência '+row.entity_month:''),'muted'));
  const details=node('details'),summary=node('summary','Ver alterações'),dl=node('dl',null,'finance-tool-fields');
  const before=row.before_data||{},after=row.after_data||{};
  for(const key of new Set([...Object.keys(before),...Object.keys(after)])){
   const item=node('div');item.append(node('dt',labels[key]||key));item.append(node('dd',row.operation==='update'?display(key,before[key])+' → '+display(key,after[key]):display(key,(row.operation==='delete'?before:after)[key])));dl.append(item);
  }
  details.append(summary,dl);article.append(details);return article;
 }
 async function loadHistory(append=false){
  if(!ready()){historyStatus.textContent='Aguarde o carregamento.';return;}
  const workspace=historySpace.value,user=uid(),version=++historyVersion;if(!user||!allowed(workspace)){historyStatus.textContent='Espaço indisponível.';return;}
  if(!append){historyOffset=0;historyBody.replaceChildren();}historyMore.disabled=true;historyStatus.textContent='Consultando alterações…';
  try{
   const client=await Auth.client();let q=client.from('finance_change_history').select('id,actor_name,entity_type,entity_id,entity_month,record_label,operation,before_data,after_data,created_at').eq('workspace_id',workspace).gte('created_at',new Date(Date.now()-180*86400000).toISOString());
   if(historyRecord){q=historyRecord.type==='account'?q.in('entity_type',['account','payment']):q.eq('entity_type',historyRecord.type);q=q.eq('entity_id',historyRecord.id);if(historyRecord.month)q=q.eq('entity_month',historyRecord.month);}else if(historyKind.value)q=q.eq('entity_type',historyKind.value);
   const rows=assertRows(await q.order('created_at',{ascending:false}).order('id',{ascending:false}).range(historyOffset,historyOffset+20));
   if(version!==historyVersion||uid()!==user||!history.open)return;
   for(const row of rows.slice(0,20))historyBody.append(historyRow(row));historyOffset+=Math.min(rows.length,20);historyMore.hidden=rows.length<=20;
   historyStatus.textContent=historyOffset?historyOffset+' alteração(ões) exibida(s). Histórico das alterações futuras desde a ativação, limitado aos últimos 180 dias.':'Nenhuma alteração disponível. O histórico começa na ativação desta função; não reconstrói alterações antigas.';
  }catch{if(version===historyVersion)historyStatus.textContent='Não foi possível consultar o histórico. Confira a conexão.';}
  finally{if(version===historyVersion)historyMore.disabled=false;}
 }
 function openHistory(workspace=Store.space?.workspaceId,record=null){
  historyVersion++;historyRecord=record;historyBody.replaceChildren();historySpace.replaceChildren();
  for(const s of spaces()){const o=node('option',s.tipo==='pessoal'?'Pessoal':'Casal');o.value=s.workspaceId;historySpace.append(o);}historySpace.value=workspace;
  historyKind.disabled=!!record;historyReset.hidden=!record;if(!history.open)history.showModal();void loadHistory();
 }
 function invalidate(){searchVersion++;historyVersion++;toolUser=uid();if(searchInput)searchInput.value="";if(searchStatus)searchStatus.textContent="Busca somente nos seus espaços autorizados.";if(historyStatus)historyStatus.textContent="";historyRecord=null;if(search?.open)search.close();if(history?.open)history.close();searchBody?.replaceChildren();historyBody?.replaceChildren();if(searchSubmit)searchSubmit.disabled=false;}
 function prepareTool(button){button?.closest('#mobile-more-dialog')?.dispatchEvent(new Event('finance-tool-launch'));}
 function focusTool(button){const more=document.getElementById('finance-mobile-menu-open');(button.closest('#mobile-menu-tools')&&more?more:button).focus({preventScroll:true});}
 function decorateToolbar(toolbar){
  const mobile=!!toolbar.closest('#mobile-menu-tools');
  toolbar.classList.toggle('finance-menu-tool-buttons',mobile);
  const items={
   'finance-search-open':['Buscar','buscar'],
   'finance-history-open':[mobile?'Histórico de alterações':'Histórico','alteracoes'],
   'finance-month-review-open':['Conferir mês','conferir'],
   'finance-trash-open':['Lixeira','lixeira']
  };
  for(const [id,[label,icon]] of Object.entries(items)){
   const button=toolbar.querySelector('#'+id);if(!button)continue;
   button.classList.toggle('nav-btn',mobile);
   if(mobile&&typeof financeNavIcon==='function'){
    const text=node('span',label);button.replaceChildren(financeNavIcon(icon),text);
   }else button.textContent=label;
  }
 }
 function init(){
  if(search||!uid()||['suporte','admin-suporte','admin'].includes(document.body.dataset.page))return;
  const main=document.querySelector('main');if(!main)return;
  const toolbar=node('div',null,'finance-global-tools'),open=node('button','Buscar','btn-ghost'),audit=node('button','Histórico','btn-ghost');open.id='finance-search-open';audit.id='finance-history-open';open.type=audit.type='button';toolbar.append(open,audit);
  const slot=document.getElementById('mobile-menu-tools');
  const compact=root.matchMedia('(max-width:899px)');
  const placeTools=()=>{if(compact.matches&&slot)slot.append(toolbar);else main.prepend(toolbar);decorateToolbar(toolbar);};
  placeTools();compact.addEventListener?.('change',placeTools);
  const compactStyle=node('style');compactStyle.textContent='@media(max-width:899px){.finance-global-tools{gap:6px!important;margin-bottom:10px!important}.finance-global-tools:not(.finance-menu-tool-buttons)>button{min-height:44px!important;padding:6px 8px!important;font-size:.85rem!important;line-height:1.2!important}}';document.head.append(compactStyle);
  search=modal('finance-search','Buscar gastos, contas e pagamentos');const form=node('form',null,'finance-search-form');searchInput=node('input');searchInput.type='search';searchInput.required=true;searchInput.minLength=2;searchInput.maxLength=100;searchInput.placeholder='Ex.: C&A Jeans';searchInput.setAttribute('aria-label','Descrição para buscar');searchSubmit=node('button','Buscar','btn');searchSubmit.type='submit';form.append(searchInput,searchSubmit);searchStatus=node('p','Busca somente no seu Pessoal e nos espaços Casal aos quais você tem acesso.','muted');searchStatus.setAttribute('role','status');searchBody=node('div');search.append(form,searchStatus,searchBody);form.onsubmit=runSearch;
  open.onclick=()=>{prepareTool(open);resetSearch();search.showModal();searchInput.focus();};search.addEventListener('close',()=>{if(search.open)return;resetSearch();if(!history?.open)focusTool(open);});
  history=modal('finance-history','Histórico de alterações');const controls=node('div',null,'finance-history-controls');historySpace=node('select');historySpace.setAttribute('aria-label','Espaço do histórico');historyKind=node('select');historyKind.setAttribute('aria-label','Tipo de registro');for(const [v,label]of [['','Todos os tipos'],['expense','Despesas'],['account','Contas'],['card','Cartões'],['payment','Pagamentos']]){const o=node('option',label);o.value=v;historyKind.append(o);}historyReset=node('button','Ver todo o histórico','btn-ghost');historyReset.type='button';historyReset.hidden=true;historyReset.onclick=()=>{historyRecord=null;historyKind.disabled=false;historyReset.hidden=true;void loadHistory();};controls.append(historySpace,historyKind,historyReset);historyStatus=node('p',null,'muted');historyStatus.setAttribute('role','status');historyBody=node('div');historyMore=node('button','Carregar mais','btn-ghost');historyMore.type='button';historyMore.hidden=true;historyMore.onclick=()=>loadHistory(true);history.append(controls,historyStatus,historyBody,historyMore);historySpace.onchange=()=>{historyRecord=null;historyKind.disabled=false;historyReset.hidden=true;void loadHistory();};historyKind.onchange=()=>loadHistory();audit.onclick=()=>{prepareTool(audit);openHistory();};history.addEventListener('close',()=>{historyVersion++;historyBody.replaceChildren();focusTool(audit);});
  toolUser=uid();root.addEventListener('pagehide',invalidate);root.addEventListener('focus',()=>{if(toolUser!==uid())invalidate();});
 }
 root.FinanceTools={init,invalidate,searchRows,prepareTool,focusTool,decorateToolbar};
})(window);
