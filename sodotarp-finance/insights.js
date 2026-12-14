/* Orçamento e comparação usam o gasto consolidado do app, sem duplicar baixas. */
(function(root){
 'use strict';
 function budgetRows(categories,limits,transactions){
  const totals=new Map();for(const t of transactions)totals.set(t.categoria||'Outros',(totals.get(t.categoria||'Outros')||0)+Math.round(Number(t.valor)*100));
  return categories.map(category=>{
   const defined=limits[category]!=null&&Number.isFinite(Number(limits[category]))&&Number(limits[category])>=0,limit=defined?Math.round(Number(limits[category])*100):null,spent=totals.get(category)||0;
   return {category,defined,limit:limit==null?null:limit/100,spent:spent/100,remaining:defined?(limit-spent)/100:null,percent:defined?(limit?spent/limit*100:spent?null:0):null,state:!defined?'unset':spent>limit?'over':limit>0&&spent>=limit*.8?'warn':'ok'};
  });
 }
 const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
 function renderBudget(){
  const host=document.getElementById('metas-list');if(!host)return;
  const month=currentMonth(),transactions=realizedMonth(month).transactions;
  const rows=budgetRows([...new Set([...CATEGORIAS,...Object.keys(metas),...transactions.map(t=>t.categoria||'Outros')])].sort((a,b)=>a.localeCompare(b,'pt-BR')),metas,transactions);
  setText('metas-title','Orçamento por categoria — '+monthName(month));
  setText('metas-resumo','Espaço '+(spaceTipo==='casal'?'Casal':'Pessoal')+'. Os limites cadastrados se repetem a cada mês; alterações não mantêm um histórico de limites antigos.');
  const limited=rows.filter(r=>r.defined),total=limited.reduce((s,r)=>s+Math.round(r.limit*100),0)/100,spent=limited.reduce((s,r)=>s+Math.round(r.spent*100),0)/100,unlimited=rows.filter(r=>!r.defined).reduce((s,r)=>s+Math.round(r.spent*100),0)/100;
  const summary=document.getElementById('budget-summary');if(summary){summary.replaceChildren();for(const [title,value]of [['Limites somados',total],['Gasto nas categorias com limite',spent],[total-spent>=0?'Saldo dos limites':'Excesso no total dos limites',Math.abs(total-spent)]]){const item=node('div',null,'kpi');item.append(node('div',title,'label'),node('div',brl(value),'value'));summary.append(item);}summary.append(node('p','Gastos sem limite definido: '+brl(unlimited)+'. O saldo total não substitui a conferência de cada categoria.','muted'));}
  host.replaceChildren();
  for(const r of rows){
   const card=node('article',null,'meta-row budget-card');card.dataset.state=r.state;card.dataset.defined=String(r.defined);
   const heading=node('h3',r.category,'meta-cat'),badge=node('span',({unset:'Sem limite',ok:'Dentro do limite',warn:'Atenção: 80% ou mais',over:'Limite ultrapassado'})[r.state],'budget-state');
   const vals=node('p','Gasto: '+brl(r.spent)+(r.defined?' de '+brl(r.limit):''),'meta-vals');
   const remaining=node('p',!r.defined?'Defina um limite para acompanhar o disponível.':r.remaining<0?'Excedido em '+brl(-r.remaining):'Ainda pode gastar '+brl(r.remaining),'budget-remaining');
   const progress=node('progress');progress.max=100;progress.value=r.defined?(r.percent==null?100:Math.min(100,r.percent)):0;progress.setAttribute('aria-label','Uso do limite de '+r.category);progress.textContent=!r.defined?'Sem limite':r.percent==null?'Limite zero com gasto':Math.round(r.percent||0)+'%';
   const label=node('label','Limite mensal R$','meta-edit'),input=node('input');input.type='text';input.inputMode='decimal';input.className='meta-input';input.dataset.cat=r.category;input.value=r.defined?formatMoneyValue(r.limit):'';input.placeholder='Sem limite';label.append(input);
   card.append(heading,badge,vals,remaining,progress,label);host.append(card);
  }
  filterBudget();
 }
 function filterBudget(){const value=document.getElementById('budget-filter')?.value;for(const card of document.querySelectorAll('.budget-card'))card.hidden=value==='defined'?card.dataset.defined!=='true':value==='alerts'?!['warn','over'].includes(card.dataset.state):false;}
 function renderComparison(month){
  const host=document.getElementById('dashboard-month-comparison');if(!host)return;
  const previous=prevMonth(month),now=realizedMonth(month),before=realizedMonth(previous),delta=arredondar(now.total-before.total);
  host.replaceChildren(node('h2','Comparação com o mês anterior'),node('p',monthName(month)+' × '+monthName(previous)+' · Espaço '+(spaceTipo==='casal'?'Casal':'Pessoal'),'muted'));
  const summary=node('div',null,'kpis');for(const [label,value]of [[monthName(previous),before.total],[monthName(month),now.total],['Variação',delta]]){const k=node('div',null,'kpi');k.append(node('div',label,'label'),node('div',brl(value),'value'));summary.append(k);}host.append(summary);
  host.append(node('p',before.total>0?Math.abs(delta/before.total*100).toLocaleString('pt-BR',{maximumFractionDigits:1})+'% de '+(delta>0?'aumento':delta<0?'redução':'variação'):'Sem gasto no mês anterior para calcular um percentual.','muted'));
  const changes=reportCategoryChanges(now.transactions,before.transactions);
  if(!changes.length)host.append(node('p','Nenhuma variação de valor entre as categorias.'));
  let remainingHost=host;
  for(const [index,row] of changes.entries()){
   if(index===5){const details=node('details'),summary=node('summary','Ver outras '+(changes.length-5)+' categorias');details.className='insight-more';details.append(summary);host.append(details);remainingHost=details;}
   const article=node('div',null,'insight-change'),text=node('div');text.append(node('h3',row.category),node('p',brl(row.previous)+' → '+brl(row.current)));const change=node('div',null,'insight-change-value');change.dataset.direction=row.change>0?'up':'down';change.append(node('strong',(row.change>0?'+ ':'− ')+brl(Math.abs(row.change))),node('span',row.previous>0?Math.abs(row.change/row.previous*100).toLocaleString('pt-BR',{maximumFractionDigits:1})+'% de '+(row.change>0?'aumento':'redução'):'Sem base anterior'));article.append(text,change);remainingHost.append(article);}
  host.append(node('p','Compara meses completos com os registros disponíveis. O mês atual ainda pode estar em andamento. Usa o gasto realizado, sem repetir parcelas de compras já lançadas; não representa saldo bancário.','muted'));
 }
 root.FinanceInsights={budgetRows,renderBudget,filterBudget,renderComparison};
})(window);
