/* Importação aditiva de despesas. Nunca atualiza ou apaga registros existentes. */
(() => {
"use strict";
const headers = ["data","descricao","valor","categoria","pagamento","cartao"];
const fold = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase();
function parse(text) {
  text = text.replace(/^\uFEFF/,"");
  const first = text.split(/\r?\n/)[0];
  const sep = first.includes(";") ? ";" : ",";
  const rows = []; let row = [], cell = "", quoted = false, closed = false;
  for (let i=0;i<text.length;i++) {
    const c=text[i];
    if(closed && c!==sep && c!=="\n" && c!=="\r"){
      if(c===" "||c==="\t")continue;
      throw Error("Há texto depois do fechamento de aspas no CSV.");
    }
    if(c==='"') {
      if(quoted && text[i+1]==='"') {cell+='"';i++;}
      else if(quoted) {quoted=false;closed=true;}
      else if(!cell) quoted=true;
      else throw Error("Aspas inválidas no CSV.");
    } else if(c===sep && !quoted) {row.push(cell);cell="";closed=false;}
    else if((c==="\n" || c==="\r") && !quoted) {
      if(c==="\r" && text[i+1]==="\n")i++;
      row.push(cell);if(row.some(v=>v.trim()))rows.push(row);row=[];cell="";closed=false;
    } else cell+=c;
  }
  if(quoted)throw Error("Há aspas sem fechamento no CSV.");
  row.push(cell);if(row.some(v=>v.trim()))rows.push(row);
  if(rows.length<2)throw Error("Inclua um cabeçalho e pelo menos uma despesa.");
  const head=rows.shift().map(fold);
  if(new Set(head).size!==head.length)throw Error("Há colunas repetidas.");
  if(!["data","descricao","valor"].every(h=>head.includes(h)))throw Error("Colunas obrigatórias: data, descricao e valor. Baixe o modelo.");
  if(head.some(h=>!headers.includes(h)))throw Error("Use apenas as colunas do modelo: "+headers.join(", ")+".");
  if(rows.length>500)throw Error("Importe no máximo 500 linhas por arquivo.");
  return rows.map((cells,i)=>{
    const r=Object.fromEntries(head.map((h,j)=>[h,(cells[j]||"").trim()]));
    let error="";
    if(cells.length!==head.length)error="Quantidade de colunas diferente do cabeçalho";
    let date=r.data;
    if(/^\d{2}\/\d{2}\/\d{4}$/.test(date))date=date.split("/").reverse().join("-");
    const d=new Date(date+"T12:00:00Z");
    if(!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0,10)!==date)error||="Data inválida";
    else if(date>todayISO())error||="Data futura: informe uma data até hoje";
    let value=r.valor.replace(/^R\$\s*/,"").trim();
    if(/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(value))value=value.replace(/\./g,"").replace(",",".");
    else if(/^\d+,\d{1,2}$/.test(value))value=value.replace(",",".");
    if(!/^\d+(\.\d{1,2})?$/.test(value) || +value<=0 || +value>999999999)error||="Valor inválido: informe uma despesa positiva";
    if(!r.descricao || r.descricao.length>200)error||="Descrição obrigatória, até 200 caracteres";
    const cat=r.categoria ? CATEGORIAS.find(c=>fold(c)===fold(r.categoria)) : "Outros";
    const pay=r.pagamento ? PAGAMENTOS.find(c=>fold(c)===fold(r.pagamento)) : "Não informado";
    if(!cat)error||="Categoria desconhecida";
    if(!pay)error||="Forma de pagamento desconhecida";
    else if(fold(pay)==="cartao")error||="Forma Cartão sem tipo: use Crédito ou Débito para importar esta linha";
    if((r.cartao||"").length>100)error||="Nome do cartão muito longo";
    // Os campos opcionais continuam disponíveis para históricos sem informação.
    // Mas Crédito declarado exige uma identificação; Pix/Dinheiro novos não
    // aceitam cartão associado, assim como no lançamento manual.
    const label=String(r.cartao||"").trim();
    const named=label&&!["nao se aplica","nao identificado","sem conta","sem conta indicada","outro","pix/dinheiro"].includes(fold(label));
    if(pay==="Crédito"&&!named)error||="Crédito precisa de um cartão cadastrado neste espaço";
    if((pay==="Pix"||pay==="Dinheiro")&&named)error||="Pix ou Dinheiro não deve indicar cartão";
    return {line:i+2,error,tx:{data:date,local:r.descricao,valor:Math.round(+value*100)/100,categoria:cat,pagamento:pay,cartao:label||"Não se aplica",kind:"expense",origem:"CSV"}};
  });
}
// Valida contra as mesmas opções/política do formulário manual. Não converte
// uma linha antiga que deixou o pagamento opcional em um novo pagamento fictício.
async function validateCards(rows, {requireFresh=false}={}) {
  const usesCard=r=>!r.error&&(r.tx.pagamento==="Crédito"||(r.tx.pagamento==="Débito"&&!["","nao se aplica","nao identificado","sem conta","sem conta indicada","outro","pix/dinheiro"].includes(fold(r.tx.cartao))));
  if(!rows.some(usesCard))return rows;
  const scope=entryCardPolicyScope();
  let policy,remoteCards=null;
  try{
    policy=await readEntryCardPolicy(scope);
    if(requireFresh){
      if(!scope||!Store._isRemote())throw Error("Cartões indisponíveis");
      const client=await Store._ensureClient();
      const result=await client.from("cartoes").select("id,nome").eq("workspace_id",scope.workspace);
      if(result.error||!Array.isArray(result.data)||entryCardPolicyScope()?.key!==scope.key)throw Error("Cartões indisponíveis");
      remoteCards=result.data;
    }
  }
  catch{return rows.map(r=>usesCard(r)?{...r,error:"Não consegui conferir os cartões autorizados. Atualize antes de importar."}:r);}
  return rows.map(r=>{
    if(!usesCard(r))return r;
    const card=entryCardByLabel(r.tx.cartao);
    const stillExists=!remoteCards||remoteCards.filter(c=>normDesc(c.nome)===normDesc(r.tx.cartao)).length===1&&remoteCards.some(c=>c.id===card?.id&&c.nome===card?.nome);
    if(!card||!stillExists||!entryCardForPolicy(policy,card))return {...r,error:"Escolha um cartão/conta cadastrado e autorizado neste espaço"};
    return {...r,tx:{...r.tx,cartao:card.nome}};
  });
}
const key=t=>[t.data,Math.round(t.valor*100),fold(t.local)].join("|");
function assess(rows, existing) {
  const seen=new Set(existing.filter(t=>(t.kind||"expense")==="expense").map(key));
  return rows.map(r=>{const duplicate=!r.error && seen.has(key(r.tx));if(!r.error)seen.add(key(r.tx));return {...r,duplicate};});
}
window.FinanceCSV={parse,assess,validateCards};
document.addEventListener("DOMContentLoaded",()=>{
  const host=document.getElementById("csv-import");if(!host)return;
  const file=host.querySelector("input[type=file]"),preview=host.querySelector("[data-preview]"),msg=host.querySelector("[data-status]"),save=host.querySelector("[data-save]"),ack=host.querySelector("[data-confirm]");
  let rows=[],context=null,busy=false,generation=0;
  const contextKey=()=>Store.uid+"|"+Store.space.workspaceId+"|"+Store.space.tipo;
  const status=s=>{msg.textContent=s;};
  const invalidate=()=>{generation++;rows=[];context=null;preview.replaceChildren();save.disabled=true;ack.checked=false;};
  host.querySelector("[data-template]").addEventListener("click",()=>{
    const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["\uFEFFdata;descricao;valor;categoria;pagamento;cartao\r\n"],{type:"text/csv;charset=utf-8"}));a.download="modelo-despesas-sodotarp.csv";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  });
  file.addEventListener("change",async()=>{
    invalidate();
    if(!appPronto || !Store.uid){status("Aguarde o carregamento do app.");return;}
    const f=file.files[0];if(!f)return;
    if(f.size>1024*1024){status("Arquivo maior que 1 MB.");return;}
    const captured=contextKey(),attempt=generation;
    try {
      const parsed=parse(await f.text());
      if(attempt!==generation)return;
      if(captured!==contextKey() || !appPronto)throw Error("O espaço mudou. Selecione o arquivo novamente.");
      const checked=await validateCards(parsed);
      if(attempt!==generation)return;
      if(captured!==contextKey() || !appPronto)throw Error("O espaço mudou. Selecione o arquivo novamente.");
      rows=assess(checked,allTx());context=captured;
      const summary=document.createElement("p");summary.textContent="Destino: "+(Store.space.tipo==="casal"?"Casal":"Pessoal")+". Os gastos serão atribuídos a você.";
      preview.append(summary);
      for(const r of rows) {
        const label=document.createElement("label");label.style.cssText="display:flex;gap:8px;padding:10px 0;border-bottom:1px solid #ddd;align-items:flex-start;overflow-wrap:anywhere";
        const check=document.createElement("input");check.type="checkbox";check.checked=!r.error&&!r.duplicate;check.disabled=!!r.error;check.dataset.line=r.line;
        const text=document.createElement("span");text.textContent="Linha "+r.line+": "+r.tx.data+" · "+r.tx.local+" · "+(Number.isFinite(r.tx.valor)?brl(r.tx.valor):"valor inválido")+" · "+(r.tx.categoria||"Categoria inválida")+" · "+(r.tx.pagamento||"Pagamento inválido")+(r.tx.cartao!=="Não se aplica"?" · "+r.tx.cartao:"")+(r.error?" — "+r.error:r.duplicate?" — possível duplicidade; desmarcada por padrão":"");
        label.append(check,text);preview.append(label);
      }
      save.disabled=!rows.some(r=>!r.error);
      status(rows.length+" linha(s). Revise e selecione o que deseja importar. Linhas inválidas ficam desabilitadas; possíveis duplicidades ficam desmarcadas.");
    }catch(e){if(attempt===generation){invalidate();status(e.message);}}
  });
  save.addEventListener("click",async()=>{
    if(busy)return;
    if(!appPronto || !context || context!==contextKey()){invalidate();status("O espaço mudou. Selecione o arquivo novamente.");return;}
    if(!ack.checked){status("Confirme o destino e a revisão das despesas.");return;}
    const selected=new Set([...preview.querySelectorAll("input:checked")].map(e=>+e.dataset.line));
    const chosen=rows.filter(r=>selected.has(r.line)&&!r.error);
    if(!chosen.length){status("Selecione pelo menos uma linha válida.");return;}
    busy=true;save.disabled=true;file.disabled=true;
    const controls=[...document.querySelectorAll("[data-espaco]")];const disabled=controls.map(e=>e.disabled);controls.forEach(e=>e.disabled=true);
    const ready=appPronto;appPronto=false;
    try {
      if(!Store._authOn() || !Store.space.workspaceId || String(Store.space.workspaceId).startsWith("local-"))throw Error("A importação precisa de conexão com sua conta.");
      status("Importando… não feche esta tela.");
      const client=await Store._ensureClient();
      // Reconfere o servidor antes da gravação; não confia apenas no cache.
      const fresh={data:await Store._fetchAll(()=>client.from("lancamentos").select("id,data,valor,local,kind").eq("workspace_id",Store.space.workspaceId).order("id",{ascending:true}))};
      if(fresh.error)throw fresh.error;
      const known=new Set((fresh.data||[]).filter(t=>(t.kind||"expense")==="expense").map(key));
      // Bloqueia duplicidades novas desde a prévia; as já sinalizadas exigiram seleção explícita.
      if(chosen.some(r=>!r.duplicate && known.has(key(r.tx))))throw Error("Foram encontrados gastos iguais após a prévia. Selecione o arquivo novamente para revisar.");
      const confirmed=await validateCards(chosen,{requireFresh:true});
      if(context!==contextKey()||confirmed.some(r=>r.error))throw Error("Os cartões/contas mudaram ou não puderam ser conferidos. Selecione o arquivo novamente.");
      const items=confirmed.map(r=>Store.normalize({...r.tx,id:Store.newId(),pessoa:Auth.displayName(),user_id:Store.uid,workspace_id:Store.space.workspaceId,espaco:Store.space.tipo}));
      const result=await client.from("lancamentos").insert(items.map(t=>Store._toRow(t)));
      if(result.error)throw result.error;
      novos=[...novos,...items];Store.novos=novos;Store.saveLocalNovos(Store.space.tipo,novos);render();
      invalidate();file.value="";
      status(items.length+" despesa(s) importada(s). Os registros anteriores foram preservados.");
    } catch(e){save.disabled=true;status("Importação não confirmada. Atualize as despesas e gere uma nova prévia antes de tentar novamente. "+(e.message||"Verifique sua conexão."));}
    finally{appPronto=ready;busy=false;file.disabled=false;controls.forEach((e,i)=>e.disabled=disabled[i]);}
  });
});
})();