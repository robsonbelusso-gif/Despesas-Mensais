/* Relatório em PDF pela impressão nativa. Nenhum arquivo, URL, conta ou
 * serviço externo é criado; o navegador decide onde o usuário salva. */
(function(){
  const get=id=>document.getElementById(id);
  const root=get("report-print-document"),button=get("report-print"),status=get("report-print-status");
  if(!root||!button||document.body.dataset.page!=="relatorio")return;
  const text=node=>node?.textContent?.trim()||"";
  const content=id=>text(get(id));
  function node(tag,value,cls){
    const el=document.createElement(tag);
    if(value!==undefined)el.textContent=value;
    if(cls)el.className=cls;
    return el;
  }
  function paragraph(parent,value,cls){if(value)parent.append(node("p",value,cls));}
  function table(parent,headers,rows,cls){
    const t=node("table",undefined,cls),head=node("thead"),body=node("tbody"),row=node("tr");
    headers.forEach(h=>{const cell=node("th",h);cell.scope="col";row.append(cell);});
    head.append(row);t.append(head,body);
    if(!rows.length){const tr=node("tr"),td=node("td","Nenhum dado neste recorte.");td.colSpan=headers.length;tr.append(td);body.append(tr);}
    rows.forEach(values=>{
      const tr=node("tr");
      values.forEach(v=>tr.append(node("td",v)));
      body.append(tr);
    });
    parent.append(t);
  }
  function block(parent,title,headers,rows,note,cls){
    parent.append(node("h2",title));paragraph(parent,note,"print-note");
    table(parent,headers,rows,cls);
  }
  function message(value){
    if(status){status.textContent=value||"";status.hidden=!value;}
  }
  function ready(){
    if(typeof appPronto==="undefined"||!appPronto||typeof atualizando==="undefined"||atualizando)return false;
    const main=document.querySelector("main"),error=get("error-banner"),active=document.querySelector("button[data-espaco].active");
    if(main?.inert||main?.getAttribute("aria-busy")==="true"||error&&!error.hidden)return false;
    if(!["pessoal","casal"].includes(spaceTipo)||active?.dataset.espaco!==spaceTipo)return false;
    if(!HAS_STORE||!Store.space||Store.space.tipo!==spaceTipo||!["sync","local"].includes(Store.status))return false;
    if(HAS_AUTH&&Auth.isEnabled()&&(!Auth.getUserId()||Store.uid!==Auth.getUserId()||Store.status!=="sync"))return false;
    // O seletor de períodos pode ser revogado sem mudar a sessão em memória.
    // Não exporte um mês sem a mesma prova de leitura que habilita a lista.
    const period=get("f-mes-rel");
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(reportMes||"")||!period||period.disabled||
       period.value!==reportMes||period.selectedOptions?.length!==1||
       period.selectedOptions[0].value!==reportMes||
       typeof readReportMonthProof!=="function"||typeof reportAvailableMonths!=="function")return false;
    const proof=readReportMonthProof();
    if(!proof||!reportAvailableMonths(proof).includes(reportMes))return false;
    return {proof,month:reportMes};
  }
  const scopedFilters=[
    ["Categoria","dash-categoria"],["Pagamento","dash-pagamento"],
    ["Cartão ou conta","dash-cartao"],["Pessoa / rateio","dash-pessoa"]
  ];
  function selected(id){return text(get(id)?.selectedOptions?.[0])||"Todos";}
  function graphRows(key){
    const host=get("dashboard-table-"+key);
    if(!host)return [];
    return [...host.querySelectorAll("tbody tr")].filter(r=>r.cells.length===2).map(r=>{
      const name=r.cells[0],label=[...name.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).join(" ");
      const meta=text(name.querySelector("small"));
      return [meta?label+" · "+meta:text(name),text(r.cells[1])];
    });
  }
  function unavailable(){
    root.replaceChildren(node("h1","Sodotarp Finance"),node("p","Relatório indisponível. Feche a impressão, atualize o aplicativo e confira o espaço e o mês selecionados."));
    message("Não foi possível preparar o PDF. Aguarde o carregamento ou atualize o aplicativo e tente novamente.");
    return false;
  }
  function prepare(){
    root.replaceChildren();
    try{
      const initial=ready();
      if(!initial)return unavailable();
      // Usa o mesmo renderizador, livro-caixa deduplicado e filtros atuais,
      // jamais o histórico completo ou o resumo de outro espaço.
      renderReport();
      const current=ready();
      if(!current||current.proof!==initial.proof||current.month!==initial.month)return unavailable();
      const fragment=document.createDocumentFragment();
      fragment.append(node("h1","Sodotarp Finance — Relatório"));
      const context=node("div",undefined,"print-context");
      paragraph(context,"Espaço: "+(spaceTipo==="casal"?"Casal":"Pessoal")+" · Mês: "+monthName(initial.month));
      const filters=scopedFilters.filter(([,id])=>id!=="dash-pessoa"||spaceTipo==="casal");
      paragraph(context,"Filtros: "+filters.map(([label,id])=>label+": "+selected(id)).join(" | "));
      paragraph(context,"Ordenação: "+selected("report-detail-order"));
      paragraph(context,"Gerado em "+new Date().toLocaleString("pt-BR")+" · Uso privado. Compartilhe somente se desejar.");
      if(Store.status==="local")paragraph(context,"Dados locais deste aparelho, sem sincronização.");
      fragment.append(context);
      paragraph(fragment,"Compras pela data do lançamento e contas com baixa pela competência, sem repetir correspondências. Crédito não comprova quitação da fatura. Este relatório não representa saldo bancário.","print-note");
      if(!get("report-empty-notice")?.hidden)paragraph(fragment,content("report-empty-notice"),"print-note");
      block(fragment,"Comparação mensal",["Indicador","Valor","Referência"],[
        ["Gasto no mês",content("rel-total"),content("rel-total-sub")],
        ["Mês anterior",content("rel-ant"),content("rel-ant-sub")],
        ["Variação do mês",content("report-change-value"),content("report-change-note")]
      ],get("report-comparison-scope")?.hidden?"":content("report-comparison-scope"),"print-summary");
      block(fragment,"Onde gastei",["Categoria","Valor","Participação"],[...document.querySelectorAll("#report-category-breakdown .report-category-row")].map(r=>{
        const names=r.querySelectorAll(".report-category-line strong");
        return [text(names[0]),text(names[1]),text(r.querySelector("small"))];
      }));
      block(fragment,"O que mudou por categoria",["Categoria","Mês anterior → atual","Variação"],[...document.querySelectorAll("#report-category-changes .report-change-row, #report-category-changes-more:not([hidden]) #report-category-changes-remaining .report-change-row")].map(r=>[
        text(r.querySelector("h3")),text(r.querySelector("p")),[text(r.querySelector(".report-change-amount strong")),text(r.querySelector(".report-change-amount span"))].filter(Boolean).join(" · ")
      ]),"Todas as categorias com variação no recorte atual, ordenadas pela maior diferença em reais em relação ao mês anterior.");
      if(spaceTipo==="casal")block(fragment,"Gastos por pessoa",["Pessoa","Valor / participação"],[...document.querySelectorAll("#rel-pessoa .hbar-row")].map(r=>[text(r.querySelector(".hbar-label")),text(r.querySelector(".hbar-value"))]),content("report-people-period")+" · Recorte exclusivo desta seção. Só lançamentos com pessoa registrada; baixas não identificam quem pagou.");
      for(const [key,title,label] of [["card","Por cartão ou conta","Cartão ou conta"],["payment","Por pagamento","Pagamento"],["classes","Gastos por classe","Classe"],["daily","Evolução diária","Dia"]]){
        block(fragment,title,[label,"Valor"],graphRows(key),key==="daily"?"Somente despesas com data de lançamento; baixas avulsas aparecem nos demais gráficos.":"");
      }
      block(fragment,"Detalhamento dos gastos",["Descrição","Data · categoria · pagamento · origem","Valor"],[...document.querySelectorAll("#report-detail-list .report-detail-row")].map(r=>[
        text(r.querySelector(".report-detail-description strong")),
        [text(r.querySelector(".report-detail-description p")),text(r.querySelector(".report-detail-description small"))].filter(Boolean).join(" · "),
        text(r.querySelector(".report-detail-amount"))
      ]),content("report-detail-count")+" · Contas com baixa entram no mês de referência, não necessariamente no mês em que o dinheiro saiu.","print-details");
      root.append(fragment);
      message("");
      return true;
    }catch{return unavailable();}
  }
  // A impressão do menu do navegador também usa o recorte atual e falha
  // fechada durante carregamento, troca de espaço ou sincronização parcial.
  window.addEventListener("beforeprint",prepare);
  window.addEventListener("afterprint",()=>root.replaceChildren());
  window.addEventListener("pagehide",()=>root.replaceChildren());
  button.addEventListener("click",()=>{
    if(!prepare())return;
    if(typeof window.print!=="function"){root.replaceChildren();message("Impressão indisponível neste navegador. Abra o relatório no navegador do celular ou computador.");return;}
    try{window.print();}catch{root.replaceChildren();message("Não foi possível abrir a impressão. Tente novamente pelo menu do navegador.");}
  });
})();
