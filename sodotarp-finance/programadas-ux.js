/* Apresentação das intenções de cadastro. Usa os campos e validações existentes;
   nenhuma regra de vencimentos, cálculo, baixa, vínculo ou persistência é criada aqui. */
(function(root){
 'use strict';
 const by=id=>document.getElementById(id);
 const choices={
  fixed:{classe:'Fixa',cobranca:'Única',recorrente:false,label:'Valor mensal (R$)',hint:'Ex.: aluguel. O mesmo valor se repete mensalmente até você alterar o cadastro.'},
  variable:{classe:'Variável',cobranca:'Única',recorrente:true,label:'Valor inicial (R$)',hint:'Ex.: energia. Informe o primeiro valor; os próximos meses ficam a confirmar em Contas a pagar.'},
  single:{classe:'Extra',cobranca:'Única',recorrente:false,label:'Valor do gasto (R$)',hint:'Um pagamento apenas, no mês escolhido. A classificação padrão é Extra; ajuste em Classificação detalhada, se precisar.'},
  installment:{classe:'Extra',cobranca:'Parcelado',recorrente:false,label:'Valor total da compra (R$)',hint:'Informe o total e a quantidade de parcelas. Confira o calendário de vencimentos e o registro da compra no Histórico.'},
 };
 function intentOf(classe,cobranca,recorrente){
  return cobranca==='Parcelado'?'installment':classe==='Fixa'?'fixed':recorrente?'variable':'single';
 }
 function sync(){
  const form=by('conta-form'),select=by('conta-intencao');if(!form||!select)return;
  const classe=by('f-conta-classe'),cobranca=by('f-conta-categoria'),rec=by('f-conta-recorrente');
  const edit=by('f-conta-edit-id')?.value||'',details=by('conta-classificacao');
  select.disabled=!!edit;
  if(edit||form.dataset.intentConfirmed==='true')select.value=intentOf(classe.value,cobranca.value,rec.checked);
  else select.value='';
  if(edit&&form.dataset.intentEdit!==edit){details.open=true;form.dataset.intentEdit=edit;}
  if(!edit)delete form.dataset.intentEdit;
  const current=choices[select.value],submit=by('conta-submit-btn');
  if(!edit&&submit&&!submit.disabled)submit.textContent='Cadastrar despesa';
  by('conta-valor-label').textContent=current?.label||'Valor (R$)';
  by('conta-cobranca-ajuda').textContent=current?.hint||'Escolha o tipo antes de cadastrar a despesa.';
  by('conta-classificacao-resumo').textContent='Classificação detalhada'+(current?' · '+classe.value+' / '+(cobranca.value==='Parcelado'?'Parcelada':'Sem parcelas'):'');
  const method=by('f-conta-forma')?.value||'';
  by('conta-pagamento-label').textContent=method==='Crédito'?'Cartão deste espaço':method==='Débito'?'Conta de débito (opcional)':method?'Conta (opcional)':'Conta ou cartão';
  by('conta-cartao-ajuda').hidden=method!=='Crédito';
 }
 function init(){
  const form=by('conta-form'),select=by('conta-intencao');if(!form||!select)return;
  const classe=by('f-conta-classe'),cobranca=by('f-conta-categoria'),rec=by('f-conta-recorrente');
  select.addEventListener('change',()=>{
   const choice=choices[select.value];if(!choice||select.disabled)return;
   form.dataset.intentConfirmed='true';
   // O tipo escolhido apenas preenche os controles preexistentes, explicitamente.
   classe.value=choice.classe;cobranca.value=choice.cobranca;rec.checked=choice.recorrente;
   cobranca.dispatchEvent(new Event('change',{bubbles:true}));
   sync();
  });
  for(const field of [classe,cobranca,rec])field.addEventListener('change',()=>{
   form.dataset.intentConfirmed='true';sync();
  });
  form.addEventListener('reset',()=>{delete form.dataset.intentConfirmed;delete form.dataset.intentEdit;by('conta-classificacao').open=false;});
  sync();
 }
 function confirmed(){const form=by('conta-form'),select=by('conta-intencao');return !!form&&form.dataset.intentConfirmed==='true'&&!!select?.value&&select.value===intentOf(by('f-conta-classe').value,by('f-conta-categoria').value,by('f-conta-recorrente').checked);}
 root.FinanceProgramadasUX={init,sync,intentOf,confirmed};
 document.addEventListener('DOMContentLoaded',init);
})(window);
