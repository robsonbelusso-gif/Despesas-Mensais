/* Preferências pertencem à pessoa e ao espaço selecionado. */
let financePreferences = { favoritos: [], lembretes_ativos: false, lembretes_dias: 3 };
let preferenceContext = null;
let undoAction = null;

function featureMessage(text) {
  const output = document.getElementById('experience-status');
  if (output) output.textContent = text;
}
function textElement(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}
async function saveFinancePreferences(patch) {
  if (!preferenceContext) throw new Error('Entre na sua conta para salvar.');
  const context = { ...preferenceContext };
  const next = { ...financePreferences, ...patch };
  const client = await Auth.client();
  const { error } = await client.from('finance_preferencias').upsert({
    ...context, ...next, updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,workspace_id' });
  if (error) throw error;
  if (preferenceContext?.user_id === context.user_id && preferenceContext?.workspace_id === context.workspace_id) financePreferences = next;
}
async function initExperience() {
  const main = document.querySelector('main');
  if (!main || typeof Store === 'undefined') return;
  const output = textElement('p', '', 'muted');
  output.id = 'experience-status'; output.setAttribute('role', 'status'); (document.getElementById('gasto-form')||main).append(output);
  const initialLoads = [];
  if (document.getElementById('forecast-content') || document.body.dataset.page === 'contas' || document.getElementById('report-account-totals') || document.getElementById('dashboard-planned-totals')) {
    initialLoads.push(Store.loadContasAll({ reuseCurrent: true }).then(() => syncContasFromStore())
      .catch(() => featureMessage('Não foi possível completar a previsão das contas. Tente atualizar.')));
  }
  if (document.querySelector('#forecast-content, #reminder-form, #favorites-list')) initialLoads.push(reloadExperiencePreferences());
  await Promise.all(initialLoads);
  initInvoiceSettings();
  const favoriteButton = document.getElementById('favorite-save');
  favoriteButton?.addEventListener('click', async () => {
    const local = document.getElementById('f-local').value.trim();
    const valor = parseValor(document.getElementById('f-valor').value);
    if (!local || !Number.isFinite(valor) || valor <= 0) { featureMessage('Preencha descrição e valor para salvar um favorito.'); return; }
    const categoria = document.getElementById('f-categoria').value;
    if (!CATEGORIAS.includes(categoria)) { featureMessage('Escolha a categoria antes de salvar um favorito.'); return; }
    const item = { id: crypto.randomUUID(), local, valor, pagamento: document.getElementById('f-pagamento').value,
      cartao: document.getElementById('f-cartao').value, categoria };
    favoriteButton.disabled = true;
    try {
      const list = financePreferences.favoritos || [];
      if (list.length >= 30) throw new Error('Você pode guardar até 30 favoritos por espaço.');
      await saveFinancePreferences({ favoritos: [...list, item] });
      featureMessage('Favorito salvo. Ao usá-lo, confira os campos e toque em Lançar gasto.'); renderFavorites();
    } catch (error) { featureMessage(error.message || 'Não foi possível salvar o favorito.'); }
    finally { favoriteButton.disabled = false; }
  });
  const reminderForm = document.getElementById('reminder-form');
  if (reminderForm) {
    document.getElementById('reminders-enabled').checked = financePreferences.lembretes_ativos;
    document.getElementById('reminders-days').value = String(financePreferences.lembretes_dias);
    reminderForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = reminderForm.querySelector('button'); button.disabled = true;
      try {
        await saveFinancePreferences({ lembretes_ativos: document.getElementById('reminders-enabled').checked,
          lembretes_dias: Math.min(14, Math.max(0, Number(document.getElementById('reminders-days').value))) });
        featureMessage('Preferências salvas. Os avisos aparecem no app ao abrir Dashboard ou Contas.'); renderExperience();
      } catch { featureMessage('Não foi possível salvar suas preferências.'); }
      finally { button.disabled = false; }
    });
  }
}
function renderFavorites() {
  const host = document.getElementById('favorites-list'); if (!host) return;
  host.replaceChildren();
  const list = financePreferences.favoritos || [];
  if (!list.length) { host.append(textElement('p', 'Salve um gasto frequente para preencher novamente em um toque.', 'muted')); return; }
  for (const item of list) {
    const row = textElement('div', '', 'favorite-row');
    const use = textElement('button', item.local + ' · ' + brl(item.valor), 'btn-ghost'); use.type = 'button';
    use.addEventListener('click', () => {
      const form=document.getElementById('gasto-form');
      if(!form||form._readOnlyManualExpense||new URLSearchParams(location.search).has('edit'))return;
      document.getElementById('f-local').value = item.local;
      document.getElementById('f-valor').value = formatMoneyValue(item.valor);
      document.getElementById('f-data').value = todayISO();
      const category = document.getElementById('f-categoria');
      category.value=CATEGORIAS.includes(item.categoria)?item.categoria:"";
      for(const id of ['f-pagamento','f-cartao']){
        const field=document.getElementById(id);field.value='';field.dispatchEvent(new Event('change',{bubbles:true}));
      }
      document.getElementById('f-data').dispatchEvent(new Event('change',{bubbles:true}));
      const panel=host.closest('details');if(panel)panel.open=false;
      document.getElementById('f-valor').focus();
      featureMessage('Favorito preenchido. Confira e toque em Lançar gasto para registrar.');
    });
    const remove = textElement('button', 'Remover', 'btn-link'); remove.type = 'button';
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      try { await saveFinancePreferences({ favoritos: list.filter((favorite) => favorite.id !== item.id) }); renderFavorites(); }
      catch { featureMessage('Não foi possível remover o favorito.'); remove.disabled = false; }
    });
    row.append(use, remove); host.append(row);
  }
}
function dueDateForMonth(month, day) {
  const [year, number] = month.split('-').map(Number);
  return `${month}-${String(Math.min(day, new Date(year, number, 0).getDate())).padStart(2, '0')}`;
}
function unpaidAccounts(month, bundle = { contas, pagamentos: contasPag }) {
  return (bundle.contas || []).map((conta) => ({ conta, state: contaNoMes(conta, month, bundle.pagamentos || [], currentMonth()) }))
    .filter((entry) => entry.state.visivel && !entry.state.paga);
}
function renderForecast() {
  const host = document.getElementById('forecast-content'); if (!host) return;
  const month = currentMonth(), totals = resumoContas(month);
  const current = unpaidAccounts(month);
  const personalRemaining = current.reduce((sum, item) => sum + Number(item.conta.valor_parcela), 0);
  const coupleRemaining = spaceTipo === 'pessoal' ? unpaidAccounts(month, contasOutro).reduce((sum, item) => {
    const conta = item.conta;
    const percentage = !conta.split_user_id ? 50 : conta.split_user_id === Store.uid ? Number(conta.split_pct ?? 50) : 100 - Number(conta.split_pct ?? 50);
    return sum + Number(conta.valor_parcela) * percentage / 100;
  }, 0) : 0;
  const remaining = arredondar(personalRemaining + coupleRemaining);
  host.replaceChildren(textElement('p', `Ainda a pagar em ${monthName(month)}: ${brl(remaining)}`, 'forecast-total'));
  if (spaceTipo === 'pessoal') {
    host.append(textElement('p', `Entradas cadastradas: ${brl(totals.entradasEu)} · saldo previsto após as contas: ${brl(totals.caixa)}`, 'muted'));
    if (!totals.entradasEu) host.append(textElement('p', 'Cadastre suas receitas na aba Entradas para completar a previsão do mês.', 'muted'));
    host.append(textElement('p', 'Estimativa com as entradas e contas cadastradas, incluindo sua parte do Casal. Gastos avulsos e saldo bancário não entram nessa estimativa.', 'muted'));
  } else host.append(textElement('p', 'Total das contas compartilhadas que ainda não receberam baixa neste mês.', 'muted'));
}
function renderReminders() {
  let banner = document.getElementById('due-reminders');
  if (!financePreferences.lembretes_ativos || !['dashboard', 'contas'].includes(document.body.dataset.page)) { banner?.remove(); return; }
  const today = todayISO();
  const end = new Date(`${today}T12:00:00`); end.setDate(end.getDate() + Number(financePreferences.lembretes_dias));
  const endISO = `${end.getFullYear()}-${String(end.getMonth()+1).padStart(2,'0')}-${String(end.getDate()).padStart(2,'0')}`;
  const months = [...new Set([today.slice(0,7), endISO.slice(0,7)])];
  const items = months.flatMap((month) => unpaidAccounts(month).map(({ conta, state }) => ({ conta,
    date: billDueDate(conta, month), overdue: state.vencida,
    value: valorContaNoMes(conta, month, contasPag) })) )
    .filter((item) => item.date <= endISO)
    .sort((a,b) => a.date.localeCompare(b.date) || a.conta.descricao.localeCompare(b.conta.descricao, "pt-BR"));
  if (!items.length) { banner?.remove(); return; }
  if (!banner) { banner = textElement('section', '', 'card'); banner.id = 'due-reminders'; document.querySelector('main').prepend(banner); }
  banner.replaceChildren(textElement('h2', 'Vencimentos próximos'));
  const list = document.createElement('ul');
  for (const item of items) list.append(textElement('li', `${item.conta.descricao} · ${item.value==null?'Valor a confirmar':brl(item.value)} · ${formatISODate(item.date)}${item.overdue || item.date < today ? ' · vencida' : ''}`));
  banner.append(list);
}
function renderCoupleSummary() {
 const host=document.getElementById('couple-month-summary');if(!host)return;
 host.hidden=spaceTipo!=='casal';if(host.hidden){host.replaceChildren();return;}
 const month=reportMes||currentMonth(),real=realizedMonth(month),overview=monthlyAccountOverview(month),totals=resumoContas(month);
 host.replaceChildren(textElement('h2','Resumo mensal do Casal'),textElement('p',monthName(month)+' · somente registros do espaço Casal','muted'));
 const cards=textElement('div','','kpis');
 for(const [label,value,explanation]of [['Gasto realizado',real.total,'Compras e gastos do Casal, sem repetir parcelas.'],['Pagamentos pendentes',overview.open,'Contas ainda pendentes neste mês.'],['Contas compartilhadas',overview.total,'Contas pagas e pendentes; não some ao gasto realizado.']]){const card=textElement('div','','kpi');card.append(textElement('div',label,'label'),textElement('div',brl(value),'value'),textElement('div',explanation,'sub'));cards.append(card);}host.append(cards);
 const byPerson=totaisPorPessoa(real.transactions),distribution=textElement('div','','couple-summary-distribution');distribution.append(textElement('h3','Distribuição do gasto realizado'));
 for(const [person,value]of byPerson){const row=textElement('p','');row.append(textElement('span',person),textElement('strong',brl(value)));distribution.append(row);}if(!byPerson.length)distribution.append(textElement('p','Nenhum gasto realizado neste mês.','muted'));host.append(distribution);
 const members=(membrosCasal||[]).length;
 if(members>=2)host.append(textElement('p','Divisão das contas compartilhadas: sua parte '+brl(totals.parteEu)+' · outra parte '+brl(totals.parteOutro)+'.'));
 else host.append(textElement('p','Vincule a outra pessoa ao Casal para consultar a divisão entre os dois.','muted'));
 const registered=expenseTx(allTx()).filter(item=>monthOfDate(item.data)===month),rawPeople=totaisPorPessoa(registered);
 if(members>=2&&rawPeople.length===2){const difference=arredondar((rawPeople[0][1]-rawPeople[1][1])/2);host.append(textElement('p','Simulação: se os lançamentos avulsos fossem divididos igualmente, a compensação seria '+brl(Math.abs(difference))+(difference?' para '+(difference>0?rawPeople[0][0]:rawPeople[1][0]):'')+'.','muted'));}
 host.append(textElement('p','As partes das contas seguem o rateio cadastrado. A baixa não identifica quem efetivamente pagou. A simulação não é uma dívida nem uma transferência automática. Nenhum detalhe do Pessoal é incluído.','muted'));
 const copy=textElement('button','Copiar resumo','btn-ghost'),status=textElement('p','','muted');copy.type='button';status.setAttribute('role','status');copy.onclick=async()=>{try{await navigator.clipboard.writeText('Resumo do Casal — '+monthName(month)+'\nGasto realizado: '+brl(real.total)+'\nPagamentos pendentes: '+brl(overview.open)+'\nContas compartilhadas: '+brl(overview.total)+(members>=2?'\nSua parte das contas: '+brl(totals.parteEu)+' · outra parte: '+brl(totals.parteOutro):'')+'\nGastos e pagamentos são visões diferentes; não some os indicadores.');status.textContent='Resumo copiado. Nenhuma mensagem foi enviada.';}catch{status.textContent='Não foi possível copiar. Você pode selecionar os valores na tela.';}};host.append(copy,status);
}
function renderCardInvoiceReview(records) {
  const host=document.getElementById('invoice-review-list');if(!host)return;
  const workspace=Store.space?.workspaceId;
  const rows=dashboardInvoiceReviewItems(records,allTx(),{workspace,space:spaceTipo,uid:Store.uid});
  host.querySelector('summary').textContent='Compras para conferir'+(rows.length?' ('+rows.length+')':'');
  host.open ||= location.hash==='#invoice-review-list';
  const body=document.getElementById('invoice-review-body');body.replaceChildren();
  if(!rows.length){body.append(textElement('p','Nenhuma compra carregada deste espaço ficou sem identificação de cartão ou ciclo.','muted'));return;}
  body.append(textElement('p','Confira estes lançamentos na fatura do banco. A lista não muda a forma de pagamento, não troca o cartão e não define o mês da fatura.','muted'));
  const list=textElement('ul','','list-clean');
  for(const row of rows){
    const item=textElement('li','');item.style.overflowWrap='anywhere';
    const when=/^\d{4}-\d{2}-\d{2}$/.test(row.date||'')?formatISODate(row.date):'Data não informada';
    const cardLabel=row.cardLabel?'Cartão anotado: '+row.cardLabel:'Sem cartão anotado';
    item.append(textElement('strong',row.description+': '+brl(row.value)),textElement('p',when+' · '+cardLabel+' · '+row.reason,'muted'));
    list.append(item);
  }
  body.append(list);
}
function renderInvoiceMovements(params){
  const month=params.get('fatura')||'',dashboardMonth=params.get('resumo')||month,scope=params.get('espaco')||'';
  const host=document.getElementById('invoice-movements-body'),back=document.getElementById('invoice-movements-back'),heading=document.getElementById('invoice-movements-title');
  if(!host||!back||!heading)return;
  host.replaceChildren();
  const validMonth=value=>/^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  back.href="index.html"+(validMonth(dashboardMonth)?"?resumo="+encodeURIComponent(dashboardMonth):"")+"#dashboard-invoices";
  document.getElementById('invoice-movements').hidden=false;
  if(!validMonth(month)||!['pessoal','casal'].includes(scope)){
    host.append(textElement('p','Selecione um mês de fatura no painel.','muted'));return;
  }
  heading.textContent="Fatura de "+monthName(month);
  const name=scope==='casal'?'Casal':'Pessoal';
  host.append(textElement('p','Espaço '+name+' · mês do vencimento · não confirma quitação','invoice-movements-caption'));
  const workspace=Store.space?.workspaceId;
  const authorized=workspace&&!String(workspace).startsWith("local-")&&Store.space.tipo===scope&&spaceTipo===scope&&
    Store.uid===Auth.getUserId()&&Boolean(Auth.getUserId())&&
    Store.spaces?.some(s=>s.tipo===scope&&s.workspaceId===workspace);
  if(!authorized){
    host.append(textElement('p','A fatura é do espaço '+name+'. Selecione esse espaço no topo para consultar as compras.','muted'));return;
  }
  const summaryMonth=validMonth(dashboardMonth)&&[dashboardMonth,addMonths(dashboardMonth,1)].includes(month)?dashboardMonth:month;
  const projection=buildDashboardProjection({...overviewProjectionInput(summaryMonth),traceCredit:true});
  const focused=summaryMonth===month?projection.month:projection.next;
  const estimated=scope==='pessoal'?focused.ownCreditCents:focused.credit;
  const entries=focused.creditEntries.filter(item=>item.date&&!item.scheduledPurchase).sort((a,b)=>b.date.localeCompare(a.date));
  const other=focused.creditEntries.filter(item=>!item.date||item.scheduledPurchase);
  const sum=items=>items.reduce((total,item)=>total+item.cents,0);
  const total=sum(entries);
  if(other.length){
    const estimate=textElement('div','','invoice-movements-estimate');
    estimate.append(textElement('span','Total estimado no painel'),textElement('strong',brl(estimated/100)));host.append(estimate);
  }
  const display=textElement('div','','invoice-movements-total');
  display.append(textElement('span','Compras registradas'),textElement('strong',brl(total/100)));
  host.append(display);
  const renderList=(items,context)=>{
    const list=textElement('ul','','invoice-movements-list '+context);
    for(const item of items){
      const line=textElement('li',''),content=textElement('div','');
      const status=item.scheduledPurchase&&item.date?(item.confirmedPurchase?'Despesa programada · compra vinculada':'Despesa programada · com lançamento correspondente'):item.date?'Compra em '+formatISODate(item.date):item.paid?'Baixa registrada · sem compra vinculada':'Despesa programada · valor previsto';
      content.append(textElement('strong',item.description||(item.date?'Compra sem descrição':'Despesa sem descrição')),
        textElement('small',[context==='invoice-registered-list'?(item.card||'Cartão não identificado'):null,status,item.part?'Parcela':null].filter(Boolean).join(' · ')));
      line.append(content,textElement('strong',brl(item.cents/100)));list.append(line);
    }
    return list;
  };
  if(entries.length)host.append(renderList(entries,'invoice-registered-list'));
  else host.append(textElement('p','Nenhuma compra no crédito identificada nesta fatura.','muted'));
  if(other.length){
    const section=textElement('details','','invoice-other-credit');
    const summary=textElement('summary','');
    summary.append(textElement('span','Outros gastos no crédito'),textElement('strong',brl(sum(other)/100)));
    section.append(summary);
    const groups=new Map();
    for(const item of other){
      const label=item.card||'Cartão não identificado';
      if(!groups.has(label))groups.set(label,[]);
      groups.get(label).push(item);
    }
    for(const [label,items] of groups){
      const group=textElement('div','','invoice-other-card');
      const heading=textElement('h3','');
      heading.append(textElement('span',label),textElement('strong',brl(sum(items)/100)));
      group.append(heading,renderList(items,'invoice-other-list'));section.append(group);
    }
    host.append(section);
  }
}
function renderInvoices() {
  const host=document.getElementById('invoice-list');if(!host)return;
  const params=new URLSearchParams(location.search);
  if(params.get('visao')==='compras')return renderInvoiceMovements(params);
  host.replaceChildren();
  if(typeof buildCardInvoiceForecast!=='function'){
    host.append(textElement('p','Atualize a página para ver o cálculo de faturas por vencimento.','muted'));return;
  }
  const selected=new URLSearchParams(location.search).get('fatura')||'';
  const detailMonth=/^\d{4}-(0[1-9]|1[0-2])$/.test(selected)?selected:null;
  const filter=document.getElementById('invoice-month-input');
  if(filter)filter.value=detailMonth||'';
  const todayMonth=currentMonth(),nextMonth=addMonths(todayMonth,1);
  for(const [id,month]of [['invoice-all',null],['invoice-this-month',todayMonth],['invoice-next-month',nextMonth]]){
    const link=document.getElementById(id);if(!link)continue;
    link.href='cartoes.html'+(month?'?fatura='+encodeURIComponent(month):'')+'#invoice-list';
    if(month===detailMonth)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
  }
  const monthSelector=document.getElementById('invoice-month-selector');
  if(monthSelector&&detailMonth&&![todayMonth,nextMonth].includes(detailMonth)&&!monthSelector.dataset.detailMonth){
    monthSelector.open=true;monthSelector.dataset.detailMonth=detailMonth;
  }
  const data=buildCardInvoiceForecast({cards:cartoes,accounts:contas,payments:contasPag,
      ledger:realizedLedger(),decisions:Store.reconciliacoes||[],baseMonth:currentMonth(),workspaceId:Store.space?.workspaceId||null,detailMonth,includeReview:true});
  renderCardInvoiceReview(data.review);
  const horizon=document.getElementById("invoice-forecast-horizon");if(horizon)horizon.textContent="Programadas sem compra vinculada: mês e valor cadastrados, previsão para este mês e os próximos "+(data.scheduledHorizon-1)+" meses. Em meses anteriores, só baixas e compras registradas.";
  host.append(textElement('p',detailMonth?'Valores identificados neste espaço.':'Este mês e próximo em destaque; demais vencimentos recolhidos.','invoice-scope-note'));
  if(data.unassigned)host.append(textElement('p','Há compras sem cartão de crédito identificado. Esses valores não entram nas faturas abaixo.','muted'));
  if(detailMonth)host.append(textElement('h3',monthName(detailMonth)));
  const groups=data.cards.filter(({card,months,omitted,overlaps})=>
    omitted.size||overlaps.size||(detailMonth?months.has(detailMonth):months.size||(card.fechamento_dia&&card.vencimento_dia)));
  if(!detailMonth)groups.sort((a,b)=>Number(b.months.has(todayMonth)||b.months.has(nextMonth))-Number(a.months.has(todayMonth)||a.months.has(nextMonth)));
  if(!groups.length&&detailMonth){host.append(textElement('p','Nenhuma fatura estimada neste mês para o espaço selecionado. Confira os dados do cartão e a fatura no banco.','muted'));return;}
  if(!groups.length){host.append(textElement('p','Sem faturas identificadas. Cadastre o fechamento e o vencimento na Carteira e identifique as compras no crédito.','muted'));return;}
  const now=currentMonth();
  const invoiceRow=([month,row])=>{
    const line=textElement('div','','invoice-month-row');line.dataset.invoiceMonth=month;
    const note=textElement('div','');
    const items=[row.dueDate?'Vencimento estimado '+formatISODate(row.dueDate):'Dia de vencimento não configurado'];
    if(row.parts)items.push('inclui '+row.parts+(row.parts===1?' parcela vinculada':' parcelas vinculadas'));
    if(row.programmed)items.push('inclui '+row.programmed+(row.programmed===1?' despesa programada':' despesas programadas'));
    if(row.cutoff)items.push('confira as compras no dia do fechamento');
    note.append(textElement('strong',monthName(month)),textElement('small',items.join(' · ')));
    const value=textElement('div','','invoice-estimated-value');value.append(textElement('small','Estimado'),textElement('strong',brl(row.cents/100)));
    line.append(note,value);
    if(!detailMonth||!row.details?.length)return line;
    const detail=textElement('div','');detail.append(line);
    const list=textElement('ul','','list-clean');
    for(const item of row.details){
      const type=item.part?'Parcela':item.programmed?'Despesa programada':'Compra';
      const entry=textElement('li',''),label=item.description?type+' · '+item.description:type+' sem descrição';
      entry.append(textElement('span',label+': '),textElement('strong',brl(item.cents/100)));list.append(entry);
    }
    detail.append(list);return detail;
  };
  const appendCardWarnings=(section,omitted,overlaps)=>{
    if(detailMonth&&(omitted.size||overlaps.size))section.append(textElement('p','Avisos sobre o cartão, não necessariamente sobre o mês selecionado.','muted'));
    if(omitted.size)section.append(textElement('p','Estimativa parcial: alguns valores ficaram fora por falta de identificação, ciclo ou forma de pagamento clara. Confira a fatura no banco.','muted'));
    if(overlaps.size)section.append(textElement('p','Há valores programados que podem corresponder a compras já identificadas na fatura. Não somamos esses valores novamente até conferir.','muted'));
  };
  for(const {card,months,omitted,overlaps} of groups){
    const section=textElement('section','','invoice-card');section.append(textElement('h3',card.nome));
    section.append(textElement('p',card.fechamento_dia&&card.vencimento_dia?
      `Fecha dia ${card.fechamento_dia} · vence dia ${card.vencimento_dia}`:'Sem ciclo completo · confira fechamento e vencimento na Carteira.','muted'));
    if(detailMonth){
      const row=months.get(detailMonth);
      section.append(row?invoiceRow([detailMonth,row]):textElement('p','Nenhuma cobrança a crédito identificada neste mês para este cartão.','muted'));
      appendCardWarnings(section,omitted,overlaps);
      host.append(section);continue;
    }
    const rows=[...months].sort(([a],[b])=>a.localeCompare(b));
    const priority=rows.filter(([month])=>month===now||month===nextMonth);
    const later=rows.filter(([month])=>month>nextMonth);
    const earlier=rows.filter(([month])=>month<now).reverse();
    if(priority.length)for(const row of priority)section.append(invoiceRow(row));
    else section.append(textElement('p',omitted.size?'Não foi possível completar a estimativa deste cartão.':'Nenhuma cobrança identificada neste mês e no próximo.','muted'));
    appendCardWarnings(section,omitted,overlaps);
    for(const [label,otherRows]of [['Outros vencimentos futuros',later],['Vencimentos anteriores',earlier]]){
      if(!otherRows.length)continue;
      const history=document.createElement('details');history.className='invoice-other-months';
      history.append(textElement('summary',label+' ('+otherRows.length+')'),...otherRows.map(invoiceRow));section.append(history);
    }
    host.append(section);
  }
}
function offerUndo(label, action, duration = 0) {
  const host = document.getElementById('undo-notice') || document.createElement('div');
  host.id = 'undo-notice'; host.className = 'undo-notice'; host.setAttribute('role','status');
  clearTimeout(host.financeUndoTimer); undoAction = action; host.replaceChildren(textElement('span', label));
  const button = textElement('button','Desfazer','btn-ghost'); button.type='button';
  button.addEventListener('click', async () => {
    if (!undoAction) return;
    clearTimeout(host.financeUndoTimer); button.disabled=true; const undo = undoAction;
    try { await undo(); undoAction=null; host.remove(); render(); featureMessage('Ação desfeita.'); }
    catch { button.disabled=false; featureMessage('Não foi possível desfazer agora. Tente novamente.'); }
  });
  const close = textElement('button','Fechar','btn-link'); close.type='button';close.addEventListener('click',()=>{undoAction=null;host.remove();});
  host.append(button,close);document.body.append(host);
  if(duration>0)host.financeUndoTimer=setTimeout(()=>{if(undoAction===action){undoAction=null;host.remove();}},duration);
}
function renderExperience() {
  renderFavorites(); renderForecast(); renderReminders(); renderCoupleSummary(); renderInvoices(); populateInvoiceSettings();
}

async function reloadExperiencePreferences() {
  financePreferences = { favoritos: [], lembretes_ativos: false, lembretes_dias: 3 };
  preferenceContext = Store.uid && Store.space?.workspaceId ? { user_id: Store.uid, workspace_id: Store.space.workspaceId } : null;
  if (preferenceContext) {
    const context = { ...preferenceContext };
    try {
      const client = await Auth.client();
      const { data, error } = await client.from('finance_preferencias').select('favoritos,lembretes_ativos,lembretes_dias')
        .eq('user_id', context.user_id).eq('workspace_id', context.workspace_id).maybeSingle();
      if (error) throw error;
      if (data && preferenceContext?.user_id === context.user_id && preferenceContext?.workspace_id === context.workspace_id) financePreferences = data;
    } catch { featureMessage('Preferências indisponíveis. Tente atualizar a página.'); }
  }
  const checkbox = document.getElementById('reminders-enabled');
  if (checkbox) checkbox.checked = financePreferences.lembretes_ativos;
  const days = document.getElementById('reminders-days');
  if (days) days.value = String(financePreferences.lembretes_dias);
}
async function restoreTransaction(snapshot) {
  if (Store.space?.workspaceId !== snapshot.workspace_id || Store.uid !== snapshot.user_id) throw new Error('Volte à conta e ao espaço do lançamento.');
  const client = await Auth.client();
  const existing = await client.from('lancamentos').select('id').eq('id', snapshot.id).maybeSingle();
  if (existing.error) throw existing.error;
  if (!existing.data) {
    const { error } = await client.from('lancamentos').insert(Store._toRow(snapshot));
    if (error) throw error;
  }
  const data = await Store.refreshAll(); syncStoreData(data);
}
function populateInvoiceSettings() {
  const select = document.getElementById('invoice-card-select'); if (!select) return;
  const old = select.value;
  select.replaceChildren(...cartoes.map((card) => new Option(card.nome, card.id)));
  if (cartoes.some((card) => card.id === old)) select.value = old;
  const card = cartoes.find((item) => item.id === select.value);
  document.getElementById('invoice-closing').value = card?.fechamento_dia || '';
  document.getElementById('invoice-due').value = card?.vencimento_dia || '';
}
function initInvoiceSettings() {
  const form = document.getElementById('invoice-settings'); if (!form) return;
  document.getElementById('invoice-card-select').addEventListener('change', populateInvoiceSettings);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = document.getElementById('invoice-card-select').value;
    const card = cartoes.find((item) => item.id === id);
    if (!card) { featureMessage('Cadastre um cartão antes de configurar a fatura.'); return; }
    const closing = Number(document.getElementById('invoice-closing').value), due = Number(document.getElementById('invoice-due').value);
    if (![closing,due].every((day) => Number.isInteger(day) && day >= 1 && day <= 31)) return;
    const button = form.querySelector('button'); button.disabled = true;
    try {
      const client = await Auth.client();
      const { data, error } = await client.from('cartoes').update({ fechamento_dia: closing, vencimento_dia: due })
        .eq('id', id).eq('workspace_id', Store.space.workspaceId).select('id').single();
      if (error || !data) throw error || new Error('Cartão indisponível.');
      syncStoreData(await Store.refreshAll()); render(); featureMessage('Ciclo da fatura atualizado.');
    } catch { featureMessage('Não foi possível salvar o ciclo da fatura.'); }
    finally { button.disabled = false; }
  });
}
