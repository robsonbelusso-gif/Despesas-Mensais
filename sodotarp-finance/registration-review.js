/* Conferência de cadastros do espaço atual, sem corrigir ou gravar automaticamente. */
(function(root){
 'use strict';
 const missing=v=>!String(v||'').trim()||/^(a definir|não informado|não informada|não identificado|não se aplica)$/i.test(String(v).trim());
 function reasons(record,type){
  const out=[];
  if(type==='card'){if(missing(record.nome))out.push('Nome');if(missing(record.banco))out.push('Banco');if(missing(record.pessoa))out.push('Titular');return out;}
  const fields=paymentFields(record),cash=fields.forma_pagamento==='Dinheiro';
  if(!cash&&missing(fields.conta_pagamento))out.push('Cartão / conta');
  if(!cash&&missing(fields.banco))out.push('Banco');
  if(missing(fields.forma_pagamento))out.push('Forma de pagamento');
  if(missing(record.categoria_gasto)||!CATEGORIAS.includes(record.categoria_gasto))out.push('Categoria');
  return out;
 }
 function render(){
  const host=document.getElementById('registration-review'),body=document.getElementById('registration-review-body');if(!host||!body)return;
  const entries=[...contas.map(record=>({record,type:'account'})),...cartoes.map(record=>({record,type:'card'}))].map(item=>({...item,fields:reasons(item.record,item.type)})).filter(item=>item.fields.length);
  host.querySelector('summary').textContent=entries.length?'Revisar cadastros ('+entries.length+')':'Revisar cadastros · tudo preenchido';body.replaceChildren();
  const note=document.createElement('p');note.className='muted';note.textContent='Conferência dos campos de contas e cartões deste espaço. São sugestões de preenchimento; nenhum valor ou lançamento é alterado automaticamente.';body.append(note);
  if(!entries.length){const p=document.createElement('p');p.textContent='Nenhum campo pendente entre os cadastros deste espaço.';body.append(p);return;}
  for(const {record,type,fields}of entries){const article=document.createElement('article');article.className='registration-review-item';const text=document.createElement('div'),title=document.createElement('h3'),detail=document.createElement('p');title.textContent=record.descricao||record.nome||'Cadastro sem nome';detail.textContent='Conferir: '+fields.join(', ');text.append(title,detail);const button=document.createElement('button');button.type='button';button.className='btn-ghost';button.textContent='Revisar';button.onclick=()=>{if(type==='account'){mensalEditingWorkspace=Store.space.workspaceId;preencherFormConta(record.id);}else location.href='cartoes.html?editCard='+encodeURIComponent(record.id);};article.append(text,button);body.append(article);}
 }
 root.FinanceRegistrationReview={render,reasons};
})(window);
