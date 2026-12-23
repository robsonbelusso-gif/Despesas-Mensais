(function(root){
  "use strict";
  const keys=["entrada","das","assinaturas","reserva","percentual"];
  const cols=["entrada_cent","das_cent","assinaturas_cent","reserva_cent","percentual_bp"];
  const incomeCols=["entrada_estado","entrada_regra","entrada_repetir_cent","entrada_anterior","entrada_revisao"];
  const recordCols=["mes",...cols,...incomeCols,"percentual_padrao_bp","percentual_excecao","das_pago_em","assinaturas_pago_em"].join(",");
  const moneyInput=new Intl.NumberFormat("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2});
  function cents(raw){
    const s=raw.trim();
    if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(s))return null;
    const [integer,fraction=""]=s.replaceAll(".","").split(",");
    const value=Number(integer)*100+Number(fraction.padEnd(2,"0"));
    return Number.isSafeInteger(value)&&value<=1000000000?value:null;
  }
  function percent(raw){
    if(!/^\d{1,3}(?:,\d{1,2})?$/.test(raw.trim()))return null;
    const bp=cents(raw);
    return bp!==null&&bp<=10000?bp:null;
  }
  function calc(entrada,das,assinaturas,reserva,percentual){
    const despesas=das+assinaturas, lucro=Math.round(entrada*percentual/10000);
    return {lucro,despesas,caixa:reserva,retirada:entrada-despesas-reserva-lucro};
  }
  function extrato(entrada,das,assinaturas,reserva,out){
    const retirada=Math.max(0,out.retirada), saldo=entrada-out.lucro-retirada-das-assinaturas;
    return {entrada,lucro:-out.lucro,retirada:-retirada,das:-das,assinaturas:-assinaturas,saldo,reserva,livre:saldo-reserva};
  }
  const validMonth=value=>typeof value==="string"&&/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(value);
  function shiftMonth(value,delta){
    if(!validMonth(value)||!Number.isInteger(delta))return value;
    const [year,m]=value.split("-").map(Number), index=year*12+m-1+delta;
    const next=Math.floor(index/12)+"-"+String(index%12+1).padStart(2,"0");
    return validMonth(next)?next:value;
  }
  function incomeState(row){
    return {entrada_cent:row?.entrada_cent??0,entrada_estado:row?.entrada_estado??"vazia",
      entrada_regra:row?.entrada_regra??false,entrada_repetir_cent:row?.entrada_repetir_cent??null};
  }
  function incomeView(row,previousRule,allowForecast){
    const state=incomeState(row), prior=previousRule?.entrada_repetir_cent??null;
    return {active:(state.entrada_regra?state.entrada_repetir_cent:prior)!==null,
      manual:state.entrada_estado==="salva", projected:allowForecast&&state.entrada_estado==="vazia"?prior:null};
  }
  function incomeChange(row,{kind,amount,repeat,repeatChanged,repeatAmount=amount}){
    const before=incomeState(row),next={...before};
    if(kind==="undo")return row?.entrada_anterior?{...incomeState(row.entrada_anterior),entrada_anterior:null}:null;
    if(kind==="delete"){next.entrada_cent=0;next.entrada_estado="excluida";}
    if(kind==="save"){
      if(amount!==null){next.entrada_cent=amount;next.entrada_estado="salva";}
      if(repeatChanged||(repeat&&before.entrada_regra&&before.entrada_repetir_cent!==null&&amount>0)){
        next.entrada_regra=true;next.entrada_repetir_cent=repeat?repeatAmount:null;
      }
    }
    return Object.keys(before).some(k=>before[k]!==next[k])
      ? {...next,entrada_anterior:before}:null;
  }
  if(typeof module!=="undefined"&&module.exports){module.exports={calc,cents,percent,extrato,shiftMonth,incomeState,incomeView,incomeChange};return;}
  root.FinanceMei={async init(){
    const get=id=>document.getElementById("mei-"+id);
    const form=get("form"), fields=keys.map(get), month=get("mes"), status=get("status");
    const save=get("save"), ajustes=get("ajustes"), excecao=get("excecao"), historico=get("historico");
    const repeat=get("repetir"), editIncome=get("editar-entrada"), deleteIncome=get("excluir-entrada"), undoIncome=get("desfazer-entrada");
    const acceptProjected=get("confirmar-prevista");
    const content=get("conteudo"), loading=get("carregando"), retry=get("retry");
    const expenses=["das","assinaturas"];
    const monthSelect=get("mes-visivel"), yearSelect=get("ano"), prev=get("anterior"), next=get("proximo"), current=get("atual");
    const fmt=new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
    let loaded="",serial=0,writing=false,dirty=false,saved=null,padrao=null;
    let rule=null, incomeDirty=false, editing=false;
    const dataHoje=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
    const currentMonth=dataHoje().slice(0,7);
    const option=(value,name)=>{
      const node=document.createElement("option");node.value=value;node.textContent=name;return node;
    };
    const labels=["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
    monthSelect.replaceChildren(...labels.map((label,i)=>option(String(i+1).padStart(2,"0"),label)));
    let shownYear="";
    function syncPeriod(){
      const [year,m]=month.value.split("-");
      if(year!==shownYear){
        const thisYear=Number(currentMonth.slice(0,4));
        const range=new Set([...Array.from({length:7},(_,i)=>thisYear-3+i),Number(year)-1,Number(year),Number(year)+1]);
        yearSelect.replaceChildren(...[...range].filter(y=>y>=1900&&y<=2199).sort((a,b)=>a-b).map(y=>option(String(y),String(y))));
        shownYear=year;
      }
      yearSelect.value=year;monthSelect.value=m;
      yearSelect.disabled=monthSelect.disabled=writing;
      prev.disabled=writing||shiftMonth(month.value,-1)===month.value;
      next.disabled=writing||shiftMonth(month.value,1)===month.value;
      current.disabled=writing||month.value===currentMonth;
    }
    function selectPeriod(value){
      if(writing||!validMonth(value)){syncPeriod();return;}
      if(dirty&&!root.confirm("Trocar de mês sem salvar as alterações?")){month.value=loaded;syncPeriod();return;}
      month.value=value;syncPeriod();
      try {const u=new root.URL(root.location.href);u.searchParams.set("mes",value);root.history.replaceState(null,"",u);}
      catch { /* Mudar o filtro não depende do histórico do navegador. */ }
      return load();
    }
    const render=()=>{
      syncPeriod();
      const view=incomeView(saved,rule,loaded>=currentMonth), repeatChanged=repeat.checked!==view.active;
      const ready=!!loaded&&loaded===month.value, canRepeat=ready&&loaded>=currentMonth;
      editIncome.hidden=!view.manual||editing;
      deleteIncome.hidden=!view.manual&&view.projected===null;
      undoIncome.hidden=!saved?.entrada_anterior;
      editIncome.disabled=writing;
      deleteIncome.disabled=undoIncome.disabled=writing||dirty;
      repeat.disabled=writing||!canRepeat;
      fields[0].readOnly=view.manual&&!editing;
      const hint=!ready?"":incomeDirty?"Valor alterado, ainda não salvo.":view.manual?"Entrada salva neste mês.":view.projected!==null?
        "Previsão recorrente, ainda não salva neste mês.":saved?.entrada_estado==="excluida"?"Entrada excluída neste mês.":"Sem entrada salva neste mês.";
      get("entrada-situacao").textContent=hint;
      acceptProjected.hidden=view.manual||view.projected===null||incomeDirty;
      const vals=fields.map((f,i)=>(i===4?percent:cents)(f.value));
      const out=vals.slice(1).every(v=>v!==null)&&vals[0]!==null&&loaded===month.value&&loaded?calc(...vals):null;
      for(const k of ["lucro","retirada","despesas","caixa"])get(k).textContent=out&&(k!=="retirada"||out[k]>=0)?fmt.format(out[k]/100):"—";
      get("lucro-label").textContent=vals[4]===null?"Distribuição estimada":"Distribuição estimada ("+(vals[4]/100).toLocaleString("pt-BR")+"%)";
      const ledger=out?extrato(...vals.slice(0,4),out):null;
      for(const k of ["entrada","lucro","retirada","das","assinaturas","saldo","reserva","livre"]){
        const amount=ledger?.[k];
        get("ext-"+k).textContent=ledger?fmt.format((amount||0)/100):"—";
      }
      const percentageInput=fields[4].value.trim();
      get("aviso").textContent=out&&out.retirada<0?"A entrada não cobre as despesas, a reserva e a distribuição planejada. A retirada fica zerada nessa simulação.":percentageInput&&vals[4]===null?"Informe um percentual de 0 a 100, sem o símbolo %.":"";
      get("aviso").hidden=!get("aviso").textContent;
      const precisaDesfazer=!!saved&&expenses.some(k=>saved[k+"_pago_em"]&&vals[keys.indexOf(k)]!==saved[k+"_cent"]);
      if(precisaDesfazer){
        get("aviso").textContent="Desfaça a marcação de pago antes de alterar o valor da despesa.";
        get("aviso").hidden=false;
      }
      for(const k of expenses){
        const pago=saved?.[k+"_pago_em"], valor=vals[keys.indexOf(k)], btn=get(k+"-pago");
        const date=pago?pago.split("-").reverse().join("/"):"";
        get(k+"-situacao").textContent=pago?"Pago · registrado em "+date:valor>0?"Pendente":"—";
        btn.textContent=pago?"Desfazer":"Marcar como pago";
        btn.setAttribute("aria-label",(pago?"Desfazer pagamento de ":"Marcar como pago: ")+(k==="das"?"DAS":"Assinaturas"));
        btn.hidden=!pago&&!(valor>0);
        btn.disabled=writing||!saved||dirty;
      }
      const validSave=vals.slice(1).every(v=>v!==null)&&(vals[0]!==null||!fields[0].value.trim()&&!incomeDirty);
      save.disabled=!ready||!validSave||!dirty||writing||precisaDesfazer||(repeatChanged&&repeat.checked&&!(vals[0]>0));
      acceptProjected.disabled=!ready||writing||!validSave||precisaDesfazer;
      return vals;
    };
    function renderHistorico(data){
      const node=(tag,value)=>{const n=document.createElement(tag);n.textContent=value;return n;};
      const money=amount=>Number.isSafeInteger(amount)?fmt.format(amount/100):"—";
      const title=node("h3","Histórico da planilha");
      const desc=node("p","Histórico até dezembro de 2026. Despesas pagas e transferências concluídas conforme tua confirmação. A data original, quando informada, é a de vencimento.");
      desc.className="muted";
      const list=node("dl","");list.className="mei-extrato";
      const line=(label,amount,detail="")=>{
        const div=node("div",""),dt=node("dt",label);
        if(detail){const note=node("small",detail);note.className="mei-historico-detalhe";dt.append(note);}
        div.append(dt,node("dd",money(amount)));list.append(div);
      };
      const tiles=node("dl","");tiles.className="mei-fields mei-archive-tiles";
      for(const [label,amount] of [["Entradas",data.entrada_cent],["Saídas",data.saidas_cent],["Resultado",data.resultado_cent]]){
        const tile=node("div","");tile.append(node("dt",label),node("dd",money(amount)));tiles.append(tile);
      }
      for(const item of data.linhas){
        const date=item.vencimento?item.vencimento.split("-").reverse().join("/"):"";
        const detail=[item.situacao,item.categoria,item.forma,date?"Vencimento: "+date:"",item.parcelas?"Parcelas: "+item.parcelas:"",item.descricao_pagamento].filter(Boolean).join(" · ");
        line(item.descricao,item.valor_cent===null?null:-item.valor_cent,detail);
      }
      historico.replaceChildren(title,tiles,desc,list);historico.hidden=false;
    }
    if(!Auth.isEnabled()||!Auth.getUserId()){status.textContent="Entre na tua conta para usar o controle MEI.";return;}
    const client=await Auth.client(), uid=Auth.getUserId();
    const exportButton=get("exportar");
    async function exportRows(table,columns){
      const rows=[];
      for(let start=0;;start+=200){
        const {data,error}=await client.from(table).select(columns).eq("user_id",uid).order("mes",{ascending:true}).range(start,start+199);
        if(error||!Array.isArray(data))throw error||new Error("Dados indisponíveis");
        rows.push(...data);
        if(data.length<200)return rows;
      }
    }
    exportButton.hidden=false;
    exportButton.addEventListener("click",async()=>{
      exportButton.disabled=true;
      try{
        const [meses,historico]=await Promise.all([exportRows("finance_mei_mensal",recordCols),exportRows("finance_mei_historico","mes,conteudo")]);
        financeDownload(JSON.stringify({formato:1,meses,historico},null,2),"application/json","Sodotarp-Finance-MEI.json");
        status.textContent="Exportação gerada.";
      }catch{status.textContent="Não consegui exportar os dados do MEI.";}
      finally{exportButton.disabled=false;}
    });
    get("editar-percentual").addEventListener("click",()=>{
      ajustes.open=true;
      fields[4].focus();
    });
    async function load(){
      const seq=++serial, selected=month.value;
      if(!validMonth(selected)){status.textContent="Selecione um mês válido.";return false;}
      if(retry)retry.hidden=true;
      // Conserva a altura anterior enquanto os dados chegam, sem expor valores do mês errado.
      content.style.minHeight=content.offsetHeight+"px";
      content.setAttribute("aria-busy","true");
      loading.hidden=false;
      historico.hidden=true;form.hidden=true;loaded="";dirty=false;saved=null;padrao=null;rule=null;repeat.checked=false;incomeDirty=false;editing=false;excecao.checked=false;excecao.disabled=true;fields.forEach(f=>{f.value="";f.disabled=true;});render();
      status.textContent="Carregando mês…";
      try{
        const date=selected+"-01";
        const [{data,error},{data:archive,error:archiveError},{data:ruleRow,error:ruleError}]=await Promise.all([
          client.from("finance_mei_mensal").select(recordCols).eq("user_id",uid).lte("mes",date).order("mes",{ascending:false}).limit(1).maybeSingle(),
          client.from("finance_mei_historico").select("mes,conteudo").eq("user_id",uid).lte("mes",date).order("mes",{ascending:false}).limit(1).maybeSingle(),
          client.from("finance_mei_mensal").select("mes,entrada_repetir_cent").eq("user_id",uid).eq("entrada_regra",true).lt("mes",date).order("mes",{ascending:false}).limit(1).maybeSingle(),
        ]);
        if(seq!==serial)return false;
        if(error||archiveError||ruleError)throw error||archiveError||ruleError;
        if(archive?.mes===date){
          loaded=selected;renderHistorico(archive.conteudo);
          status.textContent="Mês importado. Os valores originais foram preservados.";
          return true;
        }
        form.hidden=false;
        loaded=selected;
        saved=data?.mes===selected+"-01"?data:null;
        rule=ruleRow;
        const income=incomeView(saved,rule,selected>=currentMonth);
        repeat.checked=income.active&&selected>=currentMonth;
        const inherited=archive&&(!data||archive.mes>data.mes)?archive.conteudo?.ajustes??null:data??null;
        padrao=inherited?.percentual_padrao_bp??null;
        excecao.checked=!!saved?.percentual_excecao;
        excecao.disabled=false;
        cols.forEach((k,i)=>{
          const source=i===0?(income.manual?saved.entrada_cent:income.projected):k==="percentual_bp"&&!saved?padrao:inherited?.[k];
          if(source!=null)fields[i].value=i===0?moneyInput.format(source/100):(source/100).toFixed(2).replace(".",",");
          fields[i].disabled=false;
        });
        ajustes.open=!inherited;
        status.textContent=saved&&income.manual?"Mês salvo.":inherited?"Ajustes sugeridos do último mês. Informe a entrada.":"Primeiro mês: confira os ajustes e informe o percentual.";
      }catch{
        if(seq===serial){
          form.hidden=true;historico.hidden=true;loaded="";saved=null;
          status.textContent=retry?"Não consegui carregar o mês. Verifique a conexão e tente novamente.":"Não consegui carregar o mês. Verifique a conexão e atualize a página.";
          if(retry)retry.hidden=false;
        }
        return false;
      }finally{
        if(seq===serial){
          loading.hidden=true;
          content.style.minHeight="";
          content.setAttribute("aria-busy","false");
        }
      }
      render();
      return true;
    }
    retry?.addEventListener("click",()=>{if(!writing)load();});
    fields.forEach((f,i)=>f.addEventListener("input",()=>{if(i===0)incomeDirty=true;dirty=true;render();}));
    repeat.addEventListener("change",()=>{dirty=true;render();});
    editIncome.addEventListener("click",()=>{editing=true;render();fields[0].focus();fields[0].select();});
    function formatEntrada(){
      const value=cents(fields[0].value);
      if(value!==null)fields[0].value=moneyInput.format(value/100);
    }
    fields[0].addEventListener("blur",formatEntrada);
    excecao.addEventListener("change",()=>{dirty=true;render();});
    for(const k of expenses)get(k+"-pago").addEventListener("click",async()=>{
      const btn=get(k+"-pago");
      if(btn.disabled||!saved)return;
      const prop=k+"_pago_em", previous=saved[prop]??null, next=previous?null:dataHoje();
      writing=true;month.disabled=true;excecao.disabled=true;fields.forEach(f=>f.disabled=true);render();
      try{
        let update=client.from("finance_mei_mensal").update({[prop]:next}).eq("user_id",uid).eq("mes",loaded+"-01").eq(k+"_cent",saved[k+"_cent"]);
        update=previous?update.eq(prop,previous):update.is(prop,null);
        const {data,error}=await update.select(recordCols).maybeSingle();
        if(error||!data)throw error||new Error("Registro mudou");
        saved=data;
        status.textContent=next?"Pagamento registrado.":"Marcação de pagamento desfeita.";
      }catch{status.textContent="Não consegui atualizar o pagamento. Confere a conexão ou atualiza a página.";}
      finally{writing=false;month.disabled=false;excecao.disabled=false;fields.forEach(f=>f.disabled=false);render();}
    });
    function lock(active){
      writing=active;month.disabled=active;excecao.disabled=active;fields.forEach(f=>f.disabled=active);render();
    }
    async function writeMonth(patch){
      const query=saved
        ?client.from("finance_mei_mensal").update({...patch,entrada_revisao:null}).eq("user_id",uid).eq("mes",saved.mes).eq("entrada_revisao",saved.entrada_revisao)
        :client.from("finance_mei_mensal").insert({user_id:uid,mes:loaded+"-01",...patch});
      const {data,error}=await query.select(recordCols).maybeSingle();
      if(error||!data)throw error||new Error("Mês mudou em outra aba");
      return data;
    }
    async function changeIncome(kind){
      const btn=kind==="delete"?deleteIncome:undoIncome;
      if(btn.disabled||btn.hidden)return;
      if(kind==="delete"&&!root.confirm("Excluir só a entrada deste mês? As despesas, os pagamentos e a regra para os próximos meses serão mantidos."))return;
      const vals=render(), patch=incomeChange(saved,{kind});
      if(!patch)return;
      if(!saved&&vals.slice(1).some(v=>v===null)){
        status.textContent="Preencha e salve os ajustes do mês antes de excluir a previsão.";return;
      }
      if(!saved){
        cols.slice(1).forEach((key,i)=>{patch[key]=vals[i+1];});
        patch.percentual_excecao=excecao.checked;
        patch.percentual_padrao_bp=excecao.checked?padrao:vals[4];
      }
      lock(true);
      try{
        await writeMonth(patch);
        if(await load())status.textContent=kind==="delete"?"Entrada excluída só neste mês.":"Última alteração de entrada desfeita.";
        else status.textContent="Alteração salva, mas não consegui recarregar o mês. "+(retry?"Tente carregar novamente.":"Atualize a página.");
      }catch{status.textContent="Não alterei a entrada. Atualize a página para conferir se o mês mudou em outra aba.";}
      finally{lock(false);}
    }
    deleteIncome.addEventListener("click",()=>changeIncome("delete"));
    undoIncome.addEventListener("click",()=>changeIncome("undo"));
    form.addEventListener("submit",async e=>{
      e.preventDefault();
      const vals=render();
      const accept=e.submitter===acceptProjected&&!acceptProjected.hidden&&!acceptProjected.disabled;
      if(save.disabled&&!accept)return;
      const view=incomeView(saved,rule,loaded>=currentMonth);
      const mayRepeat=loaded>=currentMonth;
      const repeatChanged=mayRepeat&&repeat.checked!==view.active;
      // Alterar ajustes ou desmarcar a repetição não converte uma previsão em entrada salva.
      const amount=incomeDirty||accept||view.manual?vals[0]:null;
      const patch=incomeChange(saved,{kind:"save",amount,repeat:mayRepeat&&repeat.checked,repeatChanged,repeatAmount:vals[0]});
      const row={...(!saved?incomeState(null):{}),...patch};
      cols.slice(1).forEach((key,i)=>{row[key]=vals[i+1];});
      row.percentual_excecao=excecao.checked;
      row.percentual_padrao_bp=excecao.checked?padrao:vals[4];
      lock(true);
      try{
        await writeMonth(row);
        if(await load())status.textContent=repeatChanged?(repeat.checked?"Repetição salva a partir do próximo mês.":"Repetição interrompida a partir do próximo mês."):"Mês salvo.";
        else status.textContent="Mês salvo, mas não consegui recarregar os dados. "+(retry?"Tente carregar novamente.":"Atualize a página.");
      }catch{status.textContent="Não consegui salvar. Teus valores continuam na tela; confira se esse mês mudou em outra aba.";}
      finally{lock(false);}
    });
    month.addEventListener("change",()=>selectPeriod(month.value));
    monthSelect.addEventListener("change",()=>selectPeriod(yearSelect.value+"-"+monthSelect.value));
    yearSelect.addEventListener("change",()=>selectPeriod(yearSelect.value+"-"+monthSelect.value));
    prev.addEventListener("click",()=>selectPeriod(shiftMonth(month.value,-1)));
    next.addEventListener("click",()=>selectPeriod(shiftMonth(month.value,1)));
    current.addEventListener("click",()=>selectPeriod(currentMonth));
    document.addEventListener("click",event=>{
      const link=event.target.closest?.('nav a[data-nav], #mobile-more-dialog a[data-nav]');
      if(dirty&&link&&link.target!=="_blank"&&!root.confirm("Sair do MEI sem salvar as alterações?"))event.preventDefault();
    },true);
    const linkedMonth=new URLSearchParams(root.location?.search??"").get("mes");
    month.value=validMonth(linkedMonth)?linkedMonth:currentMonth;
    syncPeriod();
    get("selecao").hidden=false;
    await load();
  }};
  document.addEventListener("DOMContentLoaded",async()=>{
    if(typeof initNav==="function")return; // o menu compartilhado inicializa após login e aceite
    try{
      if(await Auth.requireSession())return;
      if(!(await ensureFinanceTerms()))return;
      await root.FinanceMei.init();
    }catch{document.getElementById("mei-status").textContent="Não consegui carregar o controle MEI.";}
  });
})(typeof window!=="undefined"?window:globalThis);
