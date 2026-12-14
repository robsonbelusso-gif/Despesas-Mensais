// Sodotarp Finance — Bot do Telegram (v72)
// Recebe a foto da notinha, lê com OCR, pede a categoria, o pagamento
// (só se a nota não disser) e o cartão/conta (se foi no cartão), pergunta
// o espaço (Pessoal ou Casal) e lança no app. Depois de lançar, pergunta
// "É um gasto do dia ou uma conta do mês?" — se for conta do mês, entra
// no fluxo de Contas (espaço → fixa/parcelada → parcelas → vencimento).
// Regras de digitação: o gasto precisa de valor + descrição. Só o número
// não lança nada — o bot pergunta a descrição. Frases de correção
// ("o valor correto é", "pago") são ignoradas na descrição.
// Secrets (Edge Function → Settings): TELEGRAM_BOT_TOKEN, SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY, OCR_API_KEY (opcional; padrão "helloworld" p/ teste),
// TELEGRAM_SECRET (opcional; mesmo valor do secret_token do setWebhook).
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const TG = Deno.env.get("TELEGRAM_BOT_TOKEN")!;
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OCR_KEY = Deno.env.get("OCR_API_KEY") || "helloworld";
const TG_SECRET = Deno.env.get("TELEGRAM_SECRET") || "";
const CATEGORIAS = ["Mercado","Restaurante/Delivery","Farmácia","Combustível","Casa","Lazer","Animais","Saúde/Bem-estar","Manutenção Veicular","Padaria","Pessoal","Presente","Vestuário","Outros","Telefonia","Educação","Transporte","Assinaturas e Serviços","Impostos e Taxas"].sort((a,b)=>a.localeCompare(b,"pt-BR"));

async function tg(method: string, body: Record<string, unknown>) {
  const r = await fetch(`https://api.telegram.org/bot${TG}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return await r.json().catch(() => ({}));
}
const send = (chat_id: number, text: string, reply_markup?: unknown) =>
  tg("sendMessage", { chat_id, text, parse_mode: "HTML", reply_markup: reply_markup || { remove_keyboard: true } });

async function sb(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`,
      "content-type": "application/json",
      Prefer: "return=representation",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const t = await r.text();
  return { ok: r.ok, status: r.status, data: t ? JSON.parse(t) : null };
}

function brToNum(s: string): number {
  const t=s.trim().replace(/^R\$\s*/i,"").replace(/\s/g,"");
  let normalized: string;
  if(/^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(t))normalized=t.replace(/\./g,"").replace(",",".");
  else if(/^-?\d+\.\d{1,2}$/.test(t))normalized=t;
  else return NaN;
  const value=Number(normalized);
  return Number.isFinite(value)&&Math.abs(value)*100<=Number.MAX_SAFE_INTEGER?value:NaN;
}
function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
// Data e hora: prefere a "Emissão" da notinha (a data certa da compra,
// com o horário). Valida: nada no futuro e nada com mais de ~1 ano
// (ano lido errado pelo OCR, ex.: 2026 lido como 2020). Se nenhuma data
// fizer sentido, usa hoje — nunca um ano absurdo.
function dataValida(d: string, m: string, a: string, hojeISO: string): boolean {
  const dia = +d, mes = +m, ano = +a;
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
  const dt = new Date(Date.UTC(ano, mes - 1, dia));
  if (dt.getUTCFullYear() !== ano || dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== dia) return false;
  const iso = `${a}-${m}-${d}`;
  if (iso > hojeISO) return false; // no futuro: leitura errada
  const limite = new Date(hojeISO + "T00:00:00Z");
  limite.setUTCDate(limite.getUTCDate() - 370);
  if (iso < limite.toISOString().slice(0, 10)) return false; // velha demais: ano lido errado
  return true;
}
function extrair(texto: string) {
  const linhas = texto.split("\n").map((l) => l.trim()).filter(Boolean);
  const hojeISO = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  // O OCR às vezes lê "Emissão" como "Enissão" — aceita os dois.
  const emiM = texto.match(/e[mn]iss[aã]o[:\s]*(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::\d{2})?)?/i);
  const todas = [...texto.matchAll(/(\d{2})\/(\d{2})\/(\d{4})/g)].map((m) => [m[1], m[2], m[3]] as [string, string, string]);
  const candidatos: [string, string, string][] = emiM ? [[emiM[1], emiM[2], emiM[3]]] : [];
  for (const t of todas) if (!candidatos.some((c) => c.join() === t.join())) candidatos.push(t);
  let data = hojeISO, hora = "";
  for (const [d, m, a] of candidatos) {
    if (dataValida(d, m, a, hojeISO)) {
      data = `${a}-${m}-${d}`;
      if (emiM && d === emiM[1] && m === emiM[2] && a === emiM[3] && emiM[4]) hora = `${emiM[4]}:${emiM[5]}`;
      break;
    }
  }
  // Se a Emissão veio com o ano lido errado mas dia/mês são os de hoje,
  // o horário dela ainda vale — usa hoje com o horário da nota.
  if (data === hojeISO && !hora && emiM && emiM[4] && emiM[1] === hojeISO.slice(8, 10) && emiM[2] === hojeISO.slice(5, 7)) {
    hora = `${emiM[4]}:${emiM[5]}`;
  }
  // Hora no futuro é leitura errada do OCR (ex.: minuto lido errado
  // para depois de agora) — descarta a hora em vez de salvar errado.
  if (hora && data === hojeISO) {
    const agora = new Date().toLocaleTimeString("en-GB", { timeZone: "America/Sao_Paulo", hour12: false }).slice(0, 5);
    if (hora > agora) hora = "";
  }
  const numRe = /(\d+(?:\.\d{3})*,\d{2})/g;
  // Valor: prefere o VALOR A PAGAR (o que saiu do bolso, já com descontos);
  // senão TOTAL menos DESCONTOS; senão o VALOR TOTAL; nunca o VALOR PAGO
  // (dinheiro entregue) nem o TROCO.
  let valor = 0;
  const aPagarLinha = linhas.find((l) => /valor\s*a\s*pagar/i.test(l));
  const aPagarM = aPagarLinha ? [...aPagarLinha.matchAll(numRe)] : [];
  if (aPagarM.length) valor = brToNum(aPagarM[aPagarM.length - 1][1]);
  if (!valor) {
    const totalLinha = linhas.find((l) => /valor\s*total/i.test(l) && !/pago/i.test(l));
    const totalM = totalLinha ? [...totalLinha.matchAll(numRe)] : [];
    const total = totalM.length ? brToNum(totalM[totalM.length - 1][1]) : 0;
    const descLinha = linhas.find((l) => /desconto/i.test(l));
    const descM = descLinha ? [...descLinha.matchAll(numRe)] : [];
    const desconto = descM.length ? brToNum(descM[descM.length - 1][1]) : 0;
    if (total && desconto && total - desconto > 0) valor = +(total - desconto).toFixed(2);
    else if (total) valor = total;
  }
  if (!valor) {
    const totalM2 = texto.match(/TOTAL\s*(?:A\s*PAGAR|R\$)?[^0-9]{0,25}(\d+(?:\.\d{3})*,\d{2})/i);
    if (totalM2) valor = brToNum(totalM2[1]);
  }
  if (!valor) {
    // Maior valor, ignorando as linhas de VALOR PAGO e TROCO.
    const candidatos = linhas
      .filter((l) => !/valor\s*pago|troco/i.test(l))
      .flatMap((l) => [...l.matchAll(numRe)].map((m) => brToNum(m[1])));
    if (candidatos.length) valor = Math.max(...candidatos);
  }

  // Pagamento: lê a forma de pagamento da nota, quando legível.
  // Prefere débito/crédito/dinheiro/Pix; "cartão" sozinho vira Cartão.
  const pagRegiao = (texto.match(/forma\s*de\s*pagamento[\s\S]{0,120}/i)?.[0] || texto);
  const pagEsp = pagRegiao.match(/d[eé]bito|cr[eé]dito|dinheiro|pix/i);
  // Só é "certo" quando a nota diz débito/crédito/dinheiro/Pix. "Cartão"
  // sozinho (ou nada) é chute — aí o bot pergunta antes de lançar.
  const pagamentoCerto = !!pagEsp;
  const pagamento = pagEsp
    ? ({ "débito": "Débito", "debito": "Débito", "crédito": "Crédito", "credito": "Crédito", "dinheiro": "Dinheiro", "pix": "Pix" } as Record<string, string>)[pagEsp[0].toLowerCase()]
    : "Cartão";
  // Loja: prefere linha com LTDA/ME/EIRELI ou nome de mercado; senão a primeira linha com letras.
  const loja = linhas.find((l) => /ltda|eireli|\bme\b|s\.a\.|supermercado|mercado|atacado|loja/i.test(l))
    || linhas.find((l) => /[A-Za-zÀ-ú]{3,}/.test(l) && !/cnpj|cpf|inscri|endere|telefone|documento|auxiliar|nota fiscal/i.test(l))
    || "Compra";
  return { valor, data, hora, loja: loja.slice(0, 60), pagamento, pagamentoCerto };
}

async function ocrFoto(bytes: Uint8Array): Promise<string> {
  const form = new FormData();
  form.append("apikey", OCR_KEY);
  form.append("language", "por");
  form.append("scale", "true");
  form.append("OCREngine", "2");
  form.append("file", new Blob([bytes], { type: "image/jpeg" }), "nota.jpg");
  const r = await fetch("https://api.ocr.space/parse/image", { method: "POST", body: form });
  const j = await r.json().catch(() => ({}));
  const texto = j?.ParsedResults?.[0]?.ParsedText || "";
  console.log("[tg] ocr: http =", r.status, "exit =", j?.OCRExitCode, "erro =", JSON.stringify(j?.ErrorMessage || j?.ErrorDetails || null)?.slice(0, 300), "chars =", texto.length, "texto =", texto.slice(0, 600).replace(/\n/g, " | "));
  return texto;
}


async function reviewExpenseName(chatId:number,pendId:string,d:any,categoria?:string,messageId?:number):Promise<boolean>{
 if(d.nameConfirmed)return false;
 const next={...d,categoria:categoria||d.categoria,nameReview:true,awaitingName:false};
 const saved=await sb("telegram_pendentes?id=eq."+pendId,"PATCH",{dados:next});
 if(!saved.ok){await send(chatId,"Não consegui preparar a conferência do nome. Tente novamente; nenhum gasto foi salvo.");return true;}
 const text="Entendi este nome:\n<b>"+escHtml(d.loja||"")+"</b>\nValor: "+Number(d.valor).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})+"\n\nO nome está correto? Confira antes de continuar.";
 const keyboard={inline_keyboard:[[{text:"Nome correto",callback_data:"nam:"+pendId+":ok"},{text:"Editar nome",callback_data:"nam:"+pendId+":edit"}],[{text:"Cancelar",callback_data:"cancel:"+pendId}]]};
 if(messageId)await tg("editMessageText",{chat_id:chatId,message_id:messageId,text,parse_mode:"HTML",reply_markup:keyboard});else await send(chatId,text,keyboard);
 return true;
}
async function handleNameConversation(chatId:number,userId:string,text:string):Promise<boolean>{
  const menu=text.trim()==="Corrigir nome do último gasto"||/^\/corrigir(?:@\w+)?\s*$/iu.test(text.trim());
 const result=await sb("telegram_pendentes?chat_id=eq."+chatId+"&user_id=eq."+userId+"&order=created_at.desc&limit=1&select=*");
 if(!result.ok){if(menu){await send(chatId,"Não consegui consultar a conversa. Tente novamente.");return true;}return false;}
 const row=result.data?.[0],d=row?.dados,active=row&&new Date(row.expira)>new Date();
 if(menu){
  if(active&&(d?.fixedWizard||d?.awaitingName)){await send(chatId,"Conclua a etapa atual antes de corrigir o nome de um gasto já salvo.");return true;}
  const saved=await sb("telegram_pendentes","POST",[{chat_id:chatId,user_id:userId,dados:{askSavedName:true}}]);
  if(!saved.ok){await send(chatId,"Não consegui iniciar a correção. Tente novamente.");return true;}
  await send(chatId,"Qual é o nome correto do último gasto que você enviou pelo Bot?\nDigite só o nome, por exemplo: <b>Dom Cléo</b>.\nDepois vou mostrar o gasto para você confirmar.",{keyboard:[[{text:"Cancelar correção"}]],resize_keyboard:true});return true;
 }
 if(!active||(!d?.awaitingName&&!d?.askSavedName))return false;
 if(/^cancelar correção$/iu.test(text.trim())){
  if(d.askSavedName){await sb("telegram_pendentes?id=eq."+row.id+"&user_id=eq."+userId,"DELETE");await send(chatId,"Correção cancelada. O gasto permanece como estava.");}
  else await reviewExpenseName(chatId,row.id,{...d,awaitingName:false,nameConfirmed:false},d.categoria);
  return true;
 }
 if(text.startsWith("/")){await send(chatId,"Digite apenas o nome correto ou toque em Cancelar correção.");return true;}
 const name=text.trim().normalize("NFC").replace(/\s+/g," ");
 if(!name||Array.from(name).length>60){await send(chatId,"Digite o nome com até 60 caracteres.");return true;}
 if(d.askSavedName){
  await sb("telegram_pendentes?id=eq."+row.id+"&user_id=eq."+userId,"DELETE");
  await requestDescriptionCorrection(chatId,userId,"/corrigir "+name,true);return true;
 }
 await reviewExpenseName(chatId,row.id,{...d,loja:name,nameConfirmed:false,awaitingName:false},d.categoria);return true;
}

async function responderCategoria(chatId: number, dados: { valor: number; data: string; hora?: string; loja: string; pagamento?: string; pagamentoCerto?: boolean }, pendId: string) {
  if(await reviewExpenseName(chatId,pendId,dados))return;
  const teclado = {
    inline_keyboard: [
      ...CATEGORIAS.map((c) => [{ text: c, callback_data: `cat:${pendId}:${c}` }]).reduce((acc: unknown[][], row: unknown[], i: number) => {
        if (i % 2 === 0) acc.push(row); else acc[acc.length - 1].push(row[0]);
        return acc;
      }, []),
      [{ text: "❌ Cancelar", callback_data: `cancel:${pendId}` }],
    ],
  };
  const valorFmt = dados.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const dataFmt = dados.data.split("-").reverse().join("/");
  const horaFmt = dados.hora ? ` às ${dados.hora}` : "";
  const pagLinha = dados.pagamentoCerto && dados.pagamento ? `\nPagamento: ${dados.pagamento}` : "";
  await send(chatId, `Achei isto:\n<b>${dados.loja}</b>\nValor: <b>${valorFmt}</b>\nData: ${dataFmt}${horaFmt}${pagLinha}\n\nEscolha a categoria para lançar:\n<i>Valor ou hora errados? Responda só com o valor certo (ex.: 85,41) ou com a hora certa (ex.: 20:25) que eu corrijo.</i>`, teclado);
}

// "45,90 Bono Mercado" ou "gastei 30 reais no futebol" → { valor, loja, categoria? }
const SINONIMOS: Record<string, string[]> = {
  "Mercado": ["mercado", "supermercado", "super", "feira", "atacado", "hortifruti", "compra", "compras"],
  "Restaurante/Delivery": ["restaurante", "lanche", "lanchonete", "pizza", "almoço", "almoco", "janta", "jantar", "delivery", "ifood", "marmita", "café", "cafe", "bar", "sorvete", "açaí", "acai"],
  "Farmácia": ["farmácia", "farmacia", "remédio", "remedio", "medicamento", "drogaria"],
  "Combustível": ["combustível", "combustivel", "gasolina", "diesel", "etanol", "álcool", "alcool", "posto"],
  "Lazer": ["lazer", "futebol", "futsal", "cinema", "show", "festa", "jogo", "jogos", "parque", "viagem", "praia", "cerveja"],
  "Casa": ["casa", "aluguel", "luz", "energia", "água", "agua", "internet", "condomínio", "condominio", "telefone", "conta", "contas"],
  "Saúde/Bem-estar": ["saúde", "saude", "médico", "medico", "dentista", "academia", "consulta", "exame", "hospital"],
  "Animais": ["pet", "cachorro", "gato", "ração", "racao", "veterinário", "veterinario", "banho", "tosa"],
  "Manutenção Veicular": ["manutenção", "manutencao", "mecânico", "mecanico", "oficina", "pneu", "óleo", "oleo", "revisão", "revisao", "lavação", "lavacao", "carro"],
  "Padaria": ["padaria", "pão", "pao", "bolo"],
  "Pessoal": ["pessoal", "cabelo", "barbearia", "salão", "salao", "manicure", "corte"],
  "Presente": ["presente"],
  "Vestuário": ["vestuário", "vestuario", "roupa", "roupas", "calçado", "calcado", "sapato", "tênis", "tenis", "camiseta"],
  "Outros": [],
};

function parseTexto(texto: string) {
  // "1.300" é milhar (1300); "1.300,00" também. "45.90" é decimal (45,90).
  const m = texto.match(/(?:R\$\s*)?(-?\d[\d.,]*)/i);
  if (!m) return null;
  const valor = brToNum(m[1]);
  if(!Number.isFinite(valor)||valor<=0)return null;
  const index=m.index||0;
  const before=texto.slice(0,index),after=texto.slice(index+m[0].length).replace(/^\s*(?:reais?|r\$)(?![\p{L}\p{N}_])\s*/iu," ");
  let resto=(before+" "+after).normalize("NFC").replace(/r\$/gi," ").replace(/\s+/g," ").trim();
  // Remove only conversational prefixes, never letters or words inside a shop name.
  resto=resto.replace(/^(?:o\s+)?valor\s+(?:correto|certo)\s+(?:é|e)\s+/iu,"");
  const prefix=/^(?:gastei|gastou|gastos|paguei|pagou|comprei|comprou|custou|foi|reais|real|no|na|nos|nas|em|com|por|pra|para|pago|paga)(?![\p{L}\p{N}_])\s*/iu;
  while(prefix.test(resto))resto=resto.replace(prefix,"").trim();
  // categoria por nome exato ou sinônimo ("futebol" → Lazer)
  let categoria: string | null = null;
  let palavraCat = "";
  for (const [cat, sins] of Object.entries(SINONIMOS)) {
    const achado = sins.find((s) => new RegExp(`\\b${s}\\b`, "i").test(resto));
    if (achado) { categoria = cat; palavraCat = achado; break; }
    if (new RegExp(`\\b${cat.replace("/", "\\/")}\\b`, "i").test(resto)) { categoria = cat; palavraCat = cat; break; }
  }
  let loja = resto;

  if (!loja) loja = palavraCat ? palavraCat.charAt(0).toUpperCase() + palavraCat.slice(1) : "Gasto manual";
  // semDescricao: sobrou só o número (ex.: "1.300" sozinho) — o bot não
  // sabe o que foi e precisa perguntar a descrição, nunca salvar lixo.
  const semDescricao = !resto;
  return { valor, loja: loja.slice(0, 60), categoria, data: new Date().toISOString().slice(0, 10), semDescricao };
}

// Número sozinho na mensagem ("1.300", "1300", "45,90", "R$ 1300")?
// Retorna o valor ou null. Sem descrição, o bot não sabe o que foi.
function numeroSolto(texto: string): number | null {
  const t = texto.trim().toLowerCase().replace(/^r\$\s*/, "").replace(/\s*(reais|real)\s*$/i, "").trim();
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(t)) return null;
  const v = brToNum(t);
  return Number.isFinite(v) && v > 0 ? v : null;
}

async function nomeUsuario(userId: string): Promise<string> {
  // 1) nome salvo como membro do espaço (ex.: "Yanca") — fonte mais confiável.
  const m = await sb(`workspace_members?user_id=eq.${userId}&select=nome&limit=1`);
  const nomeMembro = m.data?.[0]?.nome as string | undefined;
  if (nomeMembro) return nomeMembro;
  // 2) nome informado no cadastro.
  const r = await fetch(`${SB_URL}/auth/v1/admin/users/${userId}`, {
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
  });
  const j = await r.json().catch(() => ({}));
  const meta = j?.user_metadata?.nome as string | undefined;
  if (meta) return meta;
  // 3) prefixo do e-mail: mapeia os donos e, para outros usuários, usa o nome capitalizado.
  const prefixo = ((j?.email?.split("@")[0] || "") as string).toLowerCase();
  if (prefixo.startsWith("yanca")) return "Yanca";
  if (prefixo.startsWith("robson")) return "Robson";
  const base = prefixo.replace(/[._-]+/g, " ").trim();
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : "Você";
}

async function casalWorkspaceId(userId: string): Promise<string | null> {
  const m = await sb(`workspace_members?user_id=eq.${userId}&select=workspace_id&limit=1`);
  return (m.data?.[0]?.workspace_id as string | undefined) || null;
}

async function salvarLancamento(userId: string, workspaceId: string, d: { valor: number; data: string; hora?: string; loja: string; pagamento?: string; cartao?: string; lancamentoId?: string }, categoria: string) {
  const nome = await nomeUsuario(userId);
  if(d.lancamentoId){const existing=await sb("lancamentos?id=eq."+d.lancamentoId+"&workspace_id=eq."+workspaceId+"&select=id");if(!existing.ok)return existing;if(existing.data?.length)return existing;}
  return await sb("lancamentos", "POST", [{
    id: d.lancamentoId || crypto.randomUUID(), workspace_id: workspaceId, user_id: userId,
    data: d.data, hora: d.hora || "", pessoa: nome, origem: "Telegram",
    pagamento: d.pagamento || "Cartão", local: d.loja, valor: d.valor,
    cartao: d.cartao || (d.pagamento === "Dinheiro" || d.pagamento === "Pix" ? "Não se aplica" : "Não identificado"), categoria, kind: "expense",
  }]);
}

// ---- Baixa automática (mesmas regras do app) ----
// O gasto casa com uma conta da aba Contas quando é o mesmo valor
// (centavos) e a descrição é igual ou uma contém a outra. Só valem
// contas fixas ou parceladas — gasto variável nunca é candidato, porque
// a busca só olha a tabela contas. Tem que casar com UMA conta só:
// zero ou mais de uma, não faz nada (a baixa fica manual, em Contas).
function normalizar(s: string): string {
  return (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
function descricaoCasaCom(a, b) {
  const g = normalizar(a), c = normalizar(b);
  if (!g || !c) return false;
  if (g === c || g.includes(c) || c.includes(g)) return true;
  const palavrasG = new Set(g.split(" ").filter((w) => w.length > 2));
  const palavrasC = c.split(" ").filter((w) => w.length > 2);
  return palavrasC.length > 0 && palavrasC.every((w) => palavrasG.has(w));
}
function contaValeNoMesAutoBot(c,mes){
 if(!c||c.ativa===false||mes<(c.inicio_mes||mes))return false;
 if(c.categoria==="Parcelado"){
  const start=c.inicio_mes||mes,n=Number(c.parcelas_total||c.parcelas||1),i=(Number(mes.slice(0,4))-Number(start.slice(0,4)))*12+Number(mes.slice(5))-Number(start.slice(5));return i>=0&&i<n;
 }
 return c.classe==="Fixa"||mes===(c.inicio_mes||mes);
}
// Registra o pagamento do mês e consome 1 parcela (parcelada), igual ao
// "Dar baixa" do app. Retorna "ok" (marcou), "ja" (já estava pago no mês)
// ou "erro". Usado pela baixa automática e pelo "marcar como paga" do
// "Levar para Contas" quando a conta já existe.
async function marcarContaPaga(conta,mes:string,userId:string):Promise<string>{
 const result=await sb("rpc/finance_baixa_conta","POST",{p_conta:conta.id,p_mes:mes,p_desfazer:false,p_user:userId});
 return result.ok?(result.data?.alterou?"ok":"ja"):"erro";
}
function botAmount(c,mes){
 const n=Number(c.parcelas_total||c.parcelas||1),v=Number(c.valor_parcela),total=Number(c.valor_total),start=c.inicio_mes;
 const i=start?(Number(mes.slice(0,4))-Number(start.slice(0,4)))*12+Number(mes.slice(5))-Number(start.slice(5)):-1;
 return c.categoria==="Parcelado"&&i===n-1&&Math.abs(total-v*n)<=n*0.01+0.000001?Math.round((total-v*(n-1))*100)/100:v;
}
function accountMatchName(v){return String(v||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\s+/g," ").trim();}
async function perguntarVinculoConta(userId:string,workspaceId:string,d,pendId:string,chatId:number,messageId?:number){
 const mes=d.data.slice(0,7),q=await sb("contas?workspace_id=eq."+workspaceId+"&select=*");
 if(!q.ok||!Array.isArray(q.data))return false;
 const paid=await sb("contas_pagamentos?mes=eq."+mes+"&select=conta_id");
 if(!paid.ok)return false;
 const candidates=q.data.filter(c=>(contaValeNoMesAutoBot(c,mes)||paid.data?.some(p=>p.conta_id===c.id))&&Math.round(botAmount(c,mes)*100)===Math.round(Number(d.valor)*100)&&accountMatchName(c.descricao)===accountMatchName(d.loja));
 if(!candidates.length)return false;
 const dados={...d,lancamentoId:pendId,vinculoConta:true,vinculoWorkspace:workspaceId,vinculoCandidates:candidates.map(c=>c.id)};
 const saved=await sb("telegram_pendentes?id=eq."+pendId,"PATCH",{dados});
 if(!saved.ok){await send(chatId,"Gasto salvo. Não consegui abrir a revisão da conta; confira em Contas a pagar.");return true;}
 const buttons=candidates.map((c,i)=>[{text:("É o pagamento de "+c.descricao).slice(0,60),callback_data:"vinc:"+pendId+":"+i}]);
 buttons.push([{text:"É outro gasto",callback_data:"vinc:"+pendId+":outro"}]);
 const text="Gasto já salvo: <b>"+escHtml(d.loja)+"</b> — "+Number(d.valor).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})+".\n\nEncontrei conta(s) com o mesmo nome, valor e mês. Este gasto é o pagamento de qual conta?\n\nSe confirmar, dou baixa sem criar outro lançamento. Se for outro gasto, os dois valores serão considerados separadamente.";
 if(messageId)await tg("editMessageText",{chat_id:chatId,message_id:messageId,text,parse_mode:"HTML",reply_markup:{inline_keyboard:buttons}});
 else await send(chatId,text,{inline_keyboard:buttons});
 return true;
}

// ---- "Levar para Contas": transformar o gasto lançado numa conta ----
function contaPagamentoDoGasto(d) {
  const cartao = String(d.cartao || "");
  if (/robson/i.test(cartao)) return "Cartão Robson";
  if (/yanca/i.test(cartao)) return "Cartão Yanca";
  if (d.pagamento === "Débito") return "Débito Automático";
  if (d.pagamento === "Pix") return "Pix Conjunto";
  return "Outro";
}
function bancoDoGasto(d) {
  const cartao = String(d.cartao || "");
  if (/^sicoob/i.test(cartao)) return "Sicoob";
  if (/^c6/i.test(cartao)) return "C6 Bank";
  if (/sicredi/i.test(cartao)) return "Sicredi";
  if (/nubank/i.test(cartao)) return "Nubank";
  if (/merc/i.test(cartao)) return "Mercado Pago";
  if (d.pagamento === "Pix") return "Pix";
  return "Outro";
}
function textoContaResumo(d) {
  const valorFmt = Number(d.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  return `<b>${escHtml(d.loja)}</b> — ${valorFmt} (${escHtml(d.categoria || "")})`;
}
async function perguntarDiaConta(chatId: number, messageId: number | undefined, pendId: string, d) {
  const diaGasto = Number(String(d.data || "").slice(8, 10)) || 1;
  const texto = `Qual o dia do vencimento da conta?\n${textoContaResumo(d)}\nO gasto foi no dia ${diaGasto}. Toque em <b>Manter</b> ou responda com o dia (1 a 31).`;
  const teclado = { inline_keyboard: [
    [{ text: `Manter (dia ${diaGasto})`, callback_data: `ctd:${pendId}:manter` }],
    [{ text: "❌ Cancelar", callback_data: `cancel:${pendId}` }],
  ]};
  if (messageId) await tg("editMessageText", { chat_id: chatId, message_id: messageId, text: texto, parse_mode: "HTML", reply_markup: teclado });
  else await send(chatId, texto, teclado);
}

async function criarContaDoBot(chatId: number, pendId: string, d) {
  const userId = d.user_id;
  const espaco = d.contaEspaco; // "pessoal" ou "casal"
  const casalId = espaco === "casal" ? await casalWorkspaceId(userId) : null;
  const ehCasal = espaco === "casal" && !!casalId;
  const ws = ehCasal ? casalId : userId;
  const dia = d.contaDia || Number(String(d.data || "").slice(8, 10)) || 1;
  const valorParcela = Math.round(Number(d.valor) * 100) / 100;
  const fixa = d.contaTipo === "fixa";
  const parcelas = fixa ? 1 : Math.max(1, Number(d.contaParcelas) || 1);
  // Guarda: não duplicar uma conta que já existe no mesmo espaço
  // (mesma descrição normalizada e mesma classe). Se existe, não insere
  // nada — avisa e oferece marcar a existente como paga neste mês.
  const existentes = await sb(`contas?workspace_id=eq.${ws}&select=*`);
  const dup = Array.isArray(existentes.data)
    ? existentes.data.find((c) => c.ativa !== false && normalizar(c.descricao) === normalizar(d.loja) && c.classe === (fixa ? "Fixa" : "Extra"))
    : null;
  if (dup) {
    const mesAtual = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }).slice(0, 7);
    const valorDup = Number(dup.valor_parcela).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    await sb(`telegram_pendentes?id=eq.${pendId}`, "PATCH", { dados: { ...d, contaExistente: dup, contaExistenteMes: mesAtual } });
    const texto = `Essa conta já existe em <b>${ehCasal ? "Contas do Casal" : "Contas do seu Pessoal"}</b>: <b>${escHtml(dup.descricao)}</b> — ${valorDup}/mês. Não criei outra.\n\nQuer marcar como paga neste mês?`;
    const teclado = { inline_keyboard: [
      [{ text: "✅ Marcar como paga", callback_data: `ctm:${pendId}:sim` }],
      [{ text: "Não, obrigado", callback_data: `ctm:${pendId}:nao` }],
    ]};
    await send(chatId, texto, teclado);
    console.log("[tg] levar-contas: duplicada, conta existente =", dup.descricao);
    return;
  }
  const conta = {
    id: crypto.randomUUID(), workspace_id: ws, user_id: userId,
    descricao: d.loja, classe: fixa ? "Fixa" : "Extra",
    categoria: fixa ? "Única" : "Parcelado",
    conta_pagamento: contaPagamentoDoGasto(d), banco: bancoDoGasto(d),
    dia_vencimento: dia, valor_total: Math.round(valorParcela * parcelas * 100) / 100,
    parcelas, valor_parcela: valorParcela,
    split_user_id: ehCasal ? userId : null, split_pct: 50,
    inicio_mes: String(d.data || "").slice(0, 7), ativa: true,
  };
  const ins = await sb("contas", "POST", [conta]);
  await sb(`telegram_pendentes?id=eq.${pendId}`, "DELETE");
  console.log("[tg] levar-contas: ok =", ins.ok, "status =", ins.status, "erro =", !ins.ok ? JSON.stringify(ins.data).slice(0, 300) : null);
  const valorFmt = valorParcela.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const onde = ehCasal ? "Contas do Casal" : "Contas do seu Pessoal";
  const texto = ins.ok
    ? `✅ Conta criada em <b>${onde}</b>: <b>${escHtml(d.loja)}</b> — ${valorFmt}/mês, ${fixa ? "Fixa" : `Parcelada (faltam ${parcelas} parcelas)`}, vence dia ${dia}. Dá para editar na aba Contas do app.`
    : "Não consegui criar a conta. Tente de novo ou cadastre na aba Contas do app.";
  await send(chatId, texto);
}

// Cartões/contas que o bot oferece quando o pagamento foi no cartão
// e o usuário ainda não cadastrou os dele: só nomes genéricos de banco —
// nunca os cartões de outro usuário.
const CARTOES_BOT = ["Sicoob", "C6 Bank", "Nubank", "Mercado Pago", "Sicredi"];

// Cartões cadastrados pelo usuário na aba Cartões do app (tabela cartoes).
// Os cartões são por espaço: o Pessoal tem workspace_id = uid do usuário e
// o Casal é compartilhado — por isso somam-se os dois espaços, para o
// Robson ver os cartões da Yanca e vice-versa. Em qualquer erro ou lista
// vazia, volta para a lista fixa do app.
async function carregarCartoes(userId: string): Promise<string[]> {
  try {
    const casal = await casalWorkspaceId(userId);
    const spaces=[userId,...(casal&&casal!==userId?[casal]:[])];
    const consultas=spaces.flatMap(id=>[
      `cartoes?workspace_id=eq.${id}&select=nome`,
      `contas?workspace_id=eq.${id}&select=conta_pagamento`
    ]);
    const nomes: string[] = [];
    for (const q of consultas) {
      const r = await sb(q);
      if (!r.ok) continue;
      for (const row of ((r.data || []) as { nome: string }[])) {
        const n = String((row as any).nome || (row as any).conta_pagamento || "").trim();
        if (n && !/^(outro|pix|dinheiro|boleto|débito automático)$/i.test(n) && !nomes.includes(n)) nomes.push(n);
      }
    }
    if (nomes.length) return nomes.sort((a, b) => a.localeCompare(b, "pt-BR"));
  } catch { /* cai para a lista fixa */ }
  return CARTOES_BOT;
}

// Depois da categoria: se o pagamento não foi lido com certeza da nota,
// pergunta como foi pago; se foi no cartão, pergunta qual cartão/conta;
// só então pergunta o espaço (concluirLancamento).
async function proximoPasso(opts: { chatId: number; messageId?: number; pendId: string; userId: string; dados: { valor: number; data: string; hora?: string; loja: string; pagamento?: string; pagamentoCerto?: boolean; cartao?: string }; categoria: string }) {
  const d = opts.dados;
  if(await reviewExpenseName(opts.chatId,opts.pendId,d,opts.categoria,opts.messageId))return;
  if(!(d as any).expenseIntent){
    const updated={...d,categoria:opts.categoria,awaitingIntent:true};
    const saved=await sb(`telegram_pendentes?id=eq.${opts.pendId}`,"PATCH",{dados:updated});
    if(!saved.ok){await send(opts.chatId,"Não consegui continuar. Tente novamente.");return;}
    const keyboard={inline_keyboard:[
      [{text:"Gasto já pago",callback_data:`nat:${opts.pendId}:gasto`}],
      [{text:"Despesa mensal",callback_data:`nat:${opts.pendId}:fixa`},{text:"Despesa parcelada",callback_data:`nat:${opts.pendId}:parcelada`}],
      [{text:"Cancelar",callback_data:`cancel:${opts.pendId}:x`}]
    ]};
    const text="Como deseja registrar <b>"+escHtml(d.loja)+"</b>?\n\nGasto já pago: registra uma saída agora.\nDespesa mensal: cadastra um valor que se repete.\nDespesa parcelada: pede o valor TOTAL, quantidade de parcelas e primeiro mês.\n\nNenhum valor foi salvo como gasto ainda.";
    if(opts.messageId)await tg("editMessageText",{chat_id:opts.chatId,message_id:opts.messageId,text,parse_mode:"HTML",reply_markup:keyboard});
    else await send(opts.chatId,text,keyboard);
    return;
  }
  const valorFmt = Number(d.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  if (!d.pagamentoCerto) {
    const teclado = { inline_keyboard: [
      [{ text: "💳 Débito", callback_data: `pag:${opts.pendId}:Débito` }, { text: "💳 Crédito", callback_data: `pag:${opts.pendId}:Crédito` }],
      [{ text: "💵 Dinheiro", callback_data: `pag:${opts.pendId}:Dinheiro` }, { text: "📱 Pix", callback_data: `pag:${opts.pendId}:Pix` }],
      [{ text: "❌ Cancelar", callback_data: `cancel:${opts.pendId}` }],
    ]};
    const texto = `Como foi o pagamento?\n<b>${d.loja}</b> — ${valorFmt} (${opts.categoria})`;
    if (opts.messageId) await tg("editMessageText", { chat_id: opts.chatId, message_id: opts.messageId, text: texto, parse_mode: "HTML", reply_markup: teclado });
    else await send(opts.chatId, texto, teclado);
    return;
  }
  if ((d.pagamento === "Débito" || d.pagamento === "Crédito") && !d.cartao) {
    const lista = await carregarCartoes(opts.userId);
    const botoes = lista.map((c, i) => ({ text: c, callback_data: `car:${opts.pendId}:${i}` }));
    const linhas: unknown[][] = [];
    for (let i = 0; i < botoes.length; i += 2) linhas.push(botoes.slice(i, i + 2));
    linhas.push([{ text: "Não sei", callback_data: `car:${opts.pendId}:nao` }, { text: "❌ Cancelar", callback_data: `cancel:${opts.pendId}` }]);
    const texto = `Qual cartão/conta?\n<b>${d.loja}</b> — ${valorFmt} (${opts.categoria}, ${d.pagamento})`;
    // Guarda a lista no pendente para o botão resolver o índice certo.
    await sb(`telegram_pendentes?id=eq.${opts.pendId}`, "PATCH", { dados: { ...d, cartoes: lista } });
    if (opts.messageId) await tg("editMessageText", { chat_id: opts.chatId, message_id: opts.messageId, text: texto, parse_mode: "HTML", reply_markup: { inline_keyboard: linhas } });
    else await send(opts.chatId, texto, { inline_keyboard: linhas });
    return;
  }
  await concluirLancamento(opts);
}

// Depois da categoria: pergunta Pessoal ou Casal; sem Casal, salva direto no Pessoal.
async function concluirLancamento(opts: { chatId: number; messageId?: number; pendId: string; userId: string; dados: { valor: number; data: string; hora?: string; loja: string; pagamento?: string }; categoria: string }) {
  if(await reviewExpenseName(opts.chatId,opts.pendId,opts.dados,opts.categoria,opts.messageId))return;
  const casal = await casalWorkspaceId(opts.userId);
  if (!casal) {
    const ins = await salvarLancamento(opts.userId, opts.userId, {...opts.dados,lancamentoId:opts.pendId}, opts.categoria);
    console.log("[tg] lancamento: ok =", ins.ok, "status =", ins.status, "erro =", !ins.ok ? JSON.stringify(ins.data).slice(0, 300) : null);
    const valorFmt = Number(opts.dados.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    if (!ins.ok) {
      await sb(`telegram_pendentes?id=eq.${opts.pendId}`, "DELETE");
      const texto = "Não consegui salvar. Tente de novo ou lance pelo app.";
      if (opts.messageId) await tg("editMessageText", { chat_id: opts.chatId, message_id: opts.messageId, text: texto, parse_mode: "HTML" });
      else await send(opts.chatId, texto);
      return;
    }
    // Baixa automática: se o gasto for uma conta cadastrada, marca paga.
    // Se baixou, a conta já existe — não oferece criar outra.
    if(await perguntarVinculoConta(opts.userId,opts.userId,{...opts.dados,categoria:opts.categoria},opts.pendId,opts.chatId,opts.messageId))return;
    // Sem baixa: pergunta se é gasto do dia ou conta do mês.
    // Sem espaço Casal, só oferece o Pessoal.
    const d = { ...opts.dados, categoria: opts.categoria, user_id: opts.userId, lancadoEm: opts.userId, levarContas: true };
    await sb(`telegram_pendentes?id=eq.${opts.pendId}`, "PATCH", { dados: d });
    const texto = `✅ Lançado no seu Pessoal: <b>${escHtml(opts.dados.loja)}</b> — ${valorFmt} (${opts.categoria}).\n\nÉ um gasto do dia ou uma conta do mês?`;
    const teclado = { inline_keyboard: [
      [{ text: "🛒 Gasto do dia", callback_data: `gdc:${opts.pendId}:dia` }, { text: "🧾 Conta do mês", callback_data: `gdc:${opts.pendId}:conta` }],
    ]};
    if (opts.messageId) await tg("editMessageText", { chat_id: opts.chatId, message_id: opts.messageId, text: texto, parse_mode: "HTML", reply_markup: teclado });
    else await send(opts.chatId, texto, teclado);
    return;
  }
  const valorFmt = Number(opts.dados.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const teclado = { inline_keyboard: [
    [{ text: "👤 Pessoal", callback_data: `esp:${opts.pendId}:pessoal` }, { text: "👥 Casal", callback_data: `esp:${opts.pendId}:casal` }],
    [{ text: "❌ Cancelar", callback_data: `cancel:${opts.pendId}` }],
  ]};
  const texto = `Onde lançar?\n<b>${opts.dados.loja}</b> — ${valorFmt} (${opts.categoria})`;
  if (opts.messageId) await tg("editMessageText", { chat_id: opts.chatId, message_id: opts.messageId, text: texto, parse_mode: "HTML", reply_markup: teclado });
  else await send(opts.chatId, texto, teclado);
}


async function fixedWizard(chatId: number, userId: string, text: string): Promise<boolean> {
 const starting=/^\/(fixa|parcelada)(?:@\w+)?$/i.test(text);
 const pending=await sb(`telegram_pendentes?chat_id=eq.${chatId}&user_id=eq.${userId}&order=created_at.desc&limit=1&select=*`);
 let row=pending.data?.[0];
 if(starting){
  const id=crypto.randomUUID();
  const saved=await sb("telegram_pendentes","POST",[{id,chat_id:chatId,user_id:userId,dados:{fixedWizard:true,step:"descricao",parcelada:/parcelada/i.test(text)}}]);
  if(!saved.ok){await send(chatId,"Não consegui iniciar. Tente novamente.");return true;}
  await send(chatId,"Cadastro de despesa fixa/parcelada. Qual é a descrição? Ex.: Academia ou Notebook.\nEnvie /cancelar para desistir. Nenhum gasto é lançado durante este cadastro.");
  return true;
 }
 if(!row?.dados?.fixedWizard)return false;
 if(new Date(row.expira)<=new Date()){
  // An expired draft must not consume a new expense message.
  await sb("telegram_pendentes?id=eq."+row.id+"&user_id=eq."+userId+"&chat_id=eq."+chatId,"DELETE");
  if(/^\/?cancelar$/i.test(text)){await send(chatId,"Conversa antiga encerrada. Envie o valor e a descrição do novo gasto.");return true;}
  return false;
 }
 if(/^\/?cancelar$/i.test(text)){await sb(`telegram_pendentes?id=eq.${row.id}`,"DELETE");await send(chatId,"Cadastro cancelado. Nenhum gasto foi lançado.");return true;}
 const d={...row.dados};
 const set=async(step:string,prompt:string)=>{
  d.step=step;
  const r=await sb(`telegram_pendentes?id=eq.${row.id}&user_id=eq.${userId}`,"PATCH",{dados:d});
  await send(chatId,r.ok?prompt:"Não consegui salvar esta etapa. Tente novamente.");
 };
 const invalid=async(msg:string)=>{await send(chatId,msg+"\nOu envie /cancelar.");return true;};
 if(d.step==="descricao"){
  if(!text.trim()||text.length>200)return invalid("Informe uma descrição de até 200 caracteres.");
  d.descricao=text.trim();await set("valor",d.parcelada?"Qual o valor TOTAL da compra, somando todas as parcelas? Ex.: 1.200,00.":"Qual o valor mensal? Ex.: 150,00.");return true;
 }
 if(d.step==="valor"){
  const v=numeroSolto(text);if(v===null||v>999999999)return invalid("Informe um valor positivo, como 1.200,00.");
  d.total=Math.round(v*100)/100;
  if(d.parcelada)await set("parcelas","Em quantas parcelas o valor TOTAL será dividido? Informe de 1 a 600.");
  else if(d.modalidadeDefinida)await set("dia","Qual o dia do vencimento? Informe de 1 a 31.");
  else await set("modalidade","É parcelada? Responda sim para dividir o total em parcelas ou não para repetir o valor todo mês.");
  return true;
 }
 if(d.step==="modalidade"){
  if(!/^(sim|nao|não)$/i.test(text))return invalid("Responda sim ou não.");
  d.parcelada=/^sim$/i.test(text);
  if(d.parcelada)await set("parcelas","Quantas parcelas no total? Informe de 1 a 600.");
  else await set("dia","Qual o dia do vencimento? Informe de 1 a 31.");
  return true;
 }
 if(d.step==="parcelas"){
  const n=Number(text);
  if(!/^\d+$/.test(text)||!Number.isInteger(n)||n<1||n>600||Math.round(d.total*100)<n)return invalid("Informe de 1 a 600 parcelas, com pelo menos R$ 0,01 por parcela.");
  d.parcelas=n;await set("inicio","Em qual mês começa a primeira parcela? Use MM/AAAA, por exemplo 01/2027. Se já pagou parcelas, use o mês da primeira.");return true;
 }
 if(d.step==="inicio"){
  let m=text.trim();if(/^\d{2}\/\d{4}$/.test(m))m=m.slice(3)+"-"+m.slice(0,2);
  if(!/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/.test(m))return invalid("Informe um mês válido, como 01/2027.");
  d.inicio=m;await set("dia","Qual o dia do vencimento? Informe de 1 a 31.");return true;
 }
 if(d.step==="dia"){
  const n=Number(text);if(!/^\d+$/.test(text)||n<1||n>31)return invalid("Informe um dia de 1 a 31.");
  d.dia=n;
  if(d.categoria){await set("espaco","Onde cadastrar? Responda pessoal ou casal.");return true;}
  await set("categoria","Qual a categoria? Responda com o número:\n"+CATEGORIAS.map((c,i)=>(i+1)+". "+c).join("\n"));return true;
 }
 if(d.step==="categoria"){
  const n=Number(text);if(!Number.isInteger(n)||n<1||n>CATEGORIAS.length)return invalid("Escolha um número da lista de categorias.");
  d.categoria=CATEGORIAS[n-1];await set("espaco","Onde cadastrar? Responda pessoal ou casal.");return true;
 }
 if(d.step==="espaco"){
  if(!/^(pessoal|casal)$/i.test(text))return invalid("Responda pessoal ou casal.");
  d.workspace=text.toLowerCase()==="pessoal"?userId:await casalWorkspaceId(userId);
  if(!d.workspace)return invalid("Você não está vinculado a um Casal. Responda pessoal ou vincule o casal pelo app.");
  d.espaco=text.toLowerCase();
  await set("modo","Como lançar cada mês? Responda manual para tocar em Lançar agora no app ou automatico para lançar ao abrir o app após o vencimento.");return true;
 }
 if(d.step==="modo"){
  if(!/^(manual|automatico|automático)$/i.test(text))return invalid("Responda manual ou automatico.");
  d.tipo=/^manual$/i.test(text)?"fixa":"recorrente";
  const cents=Math.round(d.total*100),count=d.parcelada?d.parcelas:1;
  const first=Math.floor(cents/count)/100,last=(cents-Math.floor(cents/count)*(count-1))/100;
  const fmt=(v:number)=>v.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
  await set("confirmar","Confira antes de salvar:\n<b>"+escHtml(d.descricao)+"</b>\nEspaço: "+d.espaco+"\nCategoria: "+escHtml(d.categoria)+"\n"+(d.parcelada?"Total: "+fmt(d.total)+" em "+count+" parcelas de "+fmt(first)+(last!==first?" (última "+fmt(last)+")":""):"Valor mensal: "+fmt(d.total))+(d.parcelada?"\nPrimeiro mês: "+d.inicio:"")+" · dia "+d.dia+"\nModo: "+(d.tipo==="fixa"?"Manual":"Recorrente")+"\n\nNão preenche gastos de meses passados. Aparece em Despesas mensais e em Contas a pagar.\nResponda confirmar ou /cancelar.");
  return true;
 }
 if(d.step==="confirmar"){
  if(!/^confirmar$/i.test(text))return invalid("Responda confirmar para salvar ou /cancelar.");
  const access=await sb("rpc/finance_service_access","POST",{p_user:userId});if(access.data!==true)return invalid("Confira sua assinatura e aceite dos termos no app.");
  if(d.workspace!==userId && d.workspace!==await casalWorkspaceId(userId))return invalid("Seu vínculo com o Casal mudou. Cancele e comece novamente.");
  // O id da pendência também identifica o cadastro: retries não criam outra despesa.
  const existing=await sb(`despesas_fixas?id=eq.${row.id}&select=id`);
  if(!existing.ok)return invalid("Não consegui verificar o cadastro. Tente novamente.");
  if(!existing.data?.length){
   const duplicates=await sb(`despesas_fixas?workspace_id=eq.${d.workspace}&select=id,descricao,valor,valor_total,parcelas,inicio_mes`);
   if(!duplicates.ok)return invalid("Não consegui verificar despesas existentes.");
   if(duplicates.data?.some((f:any)=>normalizar(f.descricao)===normalizar(d.descricao) && Number(f.valor_total||f.valor)===d.total)){
    await send(chatId,"Já existe uma despesa com esta descrição e valor. Confira Despesas mensais no app antes de cadastrar outra.");return true;
   }
   const value=d.parcelada?Math.floor(Math.round(d.total*100)/d.parcelas)/100:d.total;
   const ins=await sb("despesas_fixas","POST",[{id:row.id,workspace_id:d.workspace,created_by:userId,descricao:d.descricao,valor:value,categoria:d.categoria,dia:d.dia,tipo:d.tipo,parcelas:d.parcelada?d.parcelas:null,inicio_mes:d.parcelada?d.inicio:null,valor_total:d.parcelada?d.total:null}]);
   if(!ins.ok){await send(chatId,"Não consegui confirmar a gravação. Confira o app antes de tentar novamente.");return true;}
  }
  await sb(`telegram_pendentes?id=eq.${row.id}&user_id=eq.${userId}`,"DELETE");
  await send(chatId,"✅ Cadastro salvo em Despesas mensais ("+d.espaco+"). Nenhum gasto foi lançado agora. O cadastro também aparece em Contas a pagar. As recorrências configuradas anteriormente continuam sendo processadas ao abrir o app.");
  return true;
 }
 return true;
}


function descriptionCorrection(text:string):string|null{
 const m=text.trim().match(/^(?:\/corrigir(?:@\w+)?|corrigir\s+(?:a\s+)?(?:descri[cç][aã]o|nome)|(?:alterar|trocar)\s+(?:a\s+)?(?:descri[cç][aã]o|nome))(?:\s+(?:para|por))?\s*[:\-]?\s*(.*)$/iu);
 return m?m[1].trim().normalize("NFC").replace(/\s+/g," "):null;
}
async function canEditExpenseWorkspace(userId:string,workspaceId:string){
 if(workspaceId===userId)return true;
 const m=await sb("workspace_members?user_id=eq."+userId+"&workspace_id=eq."+workspaceId+"&select=user_id&limit=1");
 return m.ok&&Array.isArray(m.data)&&m.data.length>0;
}
async function requestDescriptionCorrection(chatId:number,userId:string,text:string,forceSaved=false):Promise<boolean>{
 const description=descriptionCorrection(text);if(description===null)return false;
 if(!description||Array.from(description).length>60){await send(chatId,"Para corrigir o último gasto enviado pelo Bot, escreva:\n<code>/corrigir Dom Cléo</code>\nou <code>corrigir descrição para Dom Cléo</code>.\nUse até 60 caracteres. Vou mostrar o gasto antes de alterar.");return true;}
 const p=await sb("telegram_pendentes?chat_id=eq."+chatId+"&user_id=eq."+userId+"&order=created_at.desc&limit=1&select=*");
 if(!p.ok){await send(chatId,"Não consegui consultar a conversa. Tente novamente.");return true;}
 const pending=p.data?.[0],d=pending?.dados;
 if(pending&&new Date(pending.expira)>new Date()&&d?.fixedWizard){await send(chatId,"Há um cadastro de despesa mensal em andamento. Conclua ou use /cancelar antes de corrigir um gasto já salvo.");return true;}
 if(!forceSaved&&pending&&new Date(pending.expira)>new Date()&&d?.loja&&d?.valor&&!d.fixedWizard&&!d.levarContas&&!d.lancadoEm&&!d.vinculoConta&&!d.editDescription){
  const saved=await sb("lancamentos?id=eq."+pending.id+"&user_id=eq."+userId+"&select=id");
  if(!saved.ok){await send(chatId,"Não consegui conferir se o gasto já foi salvo. Tente novamente.");return true;}
  if(!saved.data?.length){
   const next={...d,loja:description,nameConfirmed:false};
   const update=await sb("telegram_pendentes?id=eq."+pending.id+"&user_id=eq."+userId,"PATCH",{dados:next});
   if(!update.ok){await send(chatId,"Não consegui corrigir a descrição pendente. Tente novamente.");return true;}
   await send(chatId,"Descrição corrigida para <b>"+escHtml(description)+"</b>. O gasto ainda não foi salvo; continue pela categoria abaixo.");
   await responderCategoria(chatId,next,pending.id);return true;
  }
 }
 const latest=await sb("lancamentos?user_id=eq."+userId+"&origem=eq.Telegram&historico=eq.false&kind=eq.expense&order=created_at.desc,id.desc&limit=1&select=id,user_id,workspace_id,local,valor,data,origem,historico");
 if(!latest.ok){await send(chatId,"Não consegui consultar seus gastos. Tente novamente.");return true;}
 const tx=latest.data?.[0];
 if(!tx){await send(chatId,"Não encontrei um gasto seu enviado pelo Bot para corrigir. Você também pode editar pela aba Despesas do app.");return true;}
 if(!await canEditExpenseWorkspace(userId,tx.workspace_id)){await send(chatId,"O último gasto pertence a um espaço ao qual você não tem mais acesso. Confira seus espaços no app.");return true;}
 const created=await sb("telegram_pendentes","POST",[{chat_id:chatId,user_id:userId,dados:{editDescription:true,expenseId:tx.id,workspaceId:tx.workspace_id,oldDescription:tx.local,newDescription:description,amount:tx.valor,date:tx.data}}]);
 const id=created.data?.[0]?.id;
 if(!created.ok||!id){await send(chatId,"Não consegui preparar a correção. Nada foi alterado.");return true;}
 await send(chatId,"Corrigir a descrição deste gasto?\nEspaço: "+(tx.workspace_id===userId?"Pessoal":"Casal")+"\nData: "+String(tx.data).split("-").reverse().join("/")+"\nValor: "+Number(tx.valor).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})+"\nDe: <b>"+escHtml(tx.local)+"</b>\nPara: <b>"+escHtml(description)+"</b>\n\nSó o nome será alterado. Valor, data e pagamento permanecem iguais.",{inline_keyboard:[[{text:"Confirmar correção",callback_data:"rename:"+id+":sim"}],[{text:"Cancelar correção",callback_data:"rename:"+id+":nao"}]]});
 return true;
}

const nativeCommands=[{command:"novo",description:"Novo lançamento"},{command:"start",description:"Vincular sua conta e ver como lançar"},{command:"ajuda",description:"Como lançar um gasto"},{command:"corrigir",description:"Corrigir nome do último gasto"}];
let nativeMenuPromise:Promise<boolean>|undefined;
async function ensureNativeMenu():Promise<boolean>{
 if(!nativeMenuPromise)nativeMenuPromise=(async()=>{
  for(const scope of [{type:"default"},{type:"all_private_chats"}])for(const language_code of ["","pt"]){
   const result=await tg("setMyCommands",{commands:nativeCommands,scope,language_code});
   if(!result.ok)return false;
  }
  const result=await tg("getMyCommands",{scope:{type:"all_private_chats"},language_code:"pt"});
  return result.ok&&result.result?.some((c:any)=>c.command==="novo")===true;
 })().catch(()=>false);
 const ok=await nativeMenuPromise;if(!ok)nativeMenuPromise=undefined;return ok;
}

serve(async (req) => {
  if (req.method !== "POST") return Response.json({nativeMenuReady:await ensureNativeMenu()});
  const body = await req.json().catch(() => ({}));
  if (TG_SECRET) {
    const sig = req.headers.get("x-telegram-bot-api-secret-token") || "";
    if (sig !== TG_SECRET) return new Response("unauthorized", { status: 401 });
  }
  const update = body;
  await ensureNativeMenu();
  try {
    // ---- /start CODIGO: vincular conta ----
    const msg = update.message;
    // Aceita também só os 6 dígitos digitados, sem o /start.
    const textoMsg = (msg?.text || "").trim();
    const fixedPending = /^\d{6}$/.test(textoMsg) ? await sb(`telegram_pendentes?chat_id=eq.${msg.chat.id}&order=created_at.desc&limit=1&select=dados,expira`) : null;
    const fixedActive = fixedPending?.data?.[0]?.dados?.fixedWizard && new Date(fixedPending.data[0].expira)>new Date();
    const numericSender=/^\d{6}$/.test(textoMsg)?await sb(`telegram_links?chat_id=eq.${msg.chat.id}&select=user_id`):null;
    const soCodigo = /^\d{6}$/.test(textoMsg) && !fixedActive && !numericSender?.data?.[0]?.user_id ? textoMsg : null;
    if (msg?.text?.startsWith("/start") || soCodigo) {
      const codigo = soCodigo || (msg.text.split(" ")[1] || "").trim();
      const chatId = msg.chat.id;
      console.log("[tg] vincular: codigo recebido =", codigo, "chat =", chatId);
      if (!codigo) {
        await send(chatId, "Olá! Eu sou o bot do <b>Sodotarp Finance</b> 🧾\n\n<b>Para começar (só na primeira vez):</b>\n1️⃣ No app, vá em <b>Ajuda → Telegram</b> e toque em <b>Gerar código</b>.\n2️⃣ Toque em <b>Abrir o bot no Telegram</b> — o código já vai junto e sua conta fica vinculada.\n\n<b>Depois, para lançar um gasto:</b>\n📸 Envie a <b>foto da notinha</b> — eu leio valor, loja e data.\n⌨️ Ou <b>digite como você fala</b>, ex.: <code>45,90 Bono Mercado</code> ou <code>gastei 30 reais no futebol</code>\n\n<b>Como escrever para eu entender:</b>\n• Valores em reais: <code>2500</code>, <code>2500,00</code>, <code>2.500</code> ou <code>2.500,00</code>.\n• Sempre <b>valor + o que foi</b>: <code>1300 aluguel</code>, <code>45,90 Bono Mercado</code>\n• Pode falar como você fala: <code>gastei 30 reais no futebol</code>\n• <b>Se enviar só o número, eu peço a descrição antes de salvar</b> (só '1300'): sem a descrição eu não sei o que foi e vou perguntar qual foi o gasto.\n\nVocê confirma a categoria, o pagamento (só se eu não ler da nota), o cartão (se foi no cartão) e o espaço (Pessoal ou Casal) antes de eu lançar. Se o gasto tiver o mesmo nome e valor de uma conta cadastrada no mês, eu pergunto se é o pagamento dela ou outro gasto antes de dar baixa. Depois de lançar, eu pergunto se é um gasto do dia ou uma conta do mês — se for conta do mês, você cadastra a conta na hora (fixa ou parcelada).");
      } else {
        const q = await sb(`telegram_links?codigo=eq.${codigo}&select=user_id,codigo_expira`);
        console.log("[tg] vincular: busca ok =", q.ok, "status =", q.status, "linhas =", Array.isArray(q.data) ? q.data.length : typeof q.data, "expira =", Array.isArray(q.data) && q.data[0] ? q.data[0].codigo_expira : null, "erro =", !q.ok ? JSON.stringify(q.data).slice(0, 300) : null);
        const row = q.data?.[0];
        if (!row || new Date(row.codigo_expira) < new Date()) {
          await send(chatId, "Esse código não vale mais (vale por 60 minutos). Gere um novo no app e tente de novo.");
        } else {
          await sb(`telegram_links?user_id=eq.${row.user_id}`, "PATCH", { chat_id: chatId });
          await send(chatId, "✅ Conta vinculada! Agora você já pode lançar:\n\n📸 <b>Foto da notinha:</b> envie a foto que eu leio valor, loja, data e hora.\n⌨️ <b>Digitado:</b> escreva como você fala, ex.: <code>45,90 Bono Mercado</code> ou <code>gastei 30 reais no futebol</code>\n\n<b>Como escrever para eu entender:</b> sempre <b>valor + o que foi</b> — <code>1300 aluguel</code>, <code>45,90 Bono Mercado</code>. <b>Se enviar só o número, eu peço a descrição antes de salvar</b> (só '1300'): sem a descrição eu não sei o que foi e vou perguntar qual foi o gasto.\n\nDepois você confirma a categoria, o pagamento (só se eu não ler da nota), o cartão (se foi no cartão) e o espaço (Pessoal ou Casal) e eu lanço.");
        }
      }
      return new Response("ok");
    }

    if (msg?.text === "/ajuda" || msg?.text === "/help") {
      await send(msg.chat.id,"Para cadastrar despesas fixas, use /fixa. Para informar total, parcelas e primeiro mês, use /parcelada. O cadastro vai para Despesas mensais do app, com revisão antes de salvar. Use /cancelar para sair.");
      await send(msg.chat.id, "Você pode lançar de 2 jeitos:\n🧾 <b>Foto da notinha:</b> envie a foto e eu leio valor, loja, data e hora.\n⌨️ <b>Digitado:</b> mande como você fala, ex.: <code>45,90 Bono Mercado</code> ou <code>gastei 30 reais no futebol</code>\n\n<b>Como escrever para eu entender:</b>\n• Valores em reais: <code>2500</code>, <code>2500,00</code>, <code>2.500</code> ou <code>2.500,00</code>.\n• Sempre <b>valor + o que foi</b>: <code>1300 aluguel</code>, <code>45,90 Bono Mercado</code>\n• Pode falar como você fala: <code>gastei 30 reais no futebol</code>\n• <b>Se enviar só o número, eu peço a descrição antes de salvar</b> (só '1300'): sem a descrição eu não sei o que foi e vou perguntar qual foi o gasto.\n\nDepois você escolhe a categoria, o pagamento (só se eu não ler da nota), o cartão (se foi no cartão) e o espaço (Pessoal ou Casal) e eu lanço no seu Sodotarp Finance.\n\nSe houver uma conta com mesmo nome, valor e mês, pergunto se é o pagamento dela ou outro gasto antes de dar baixa. Depois de lançar, eu pergunto se é um gasto do dia ou uma conta do mês — se for conta do mês, você cadastra a conta na hora (fixa ou parcelada).\n\nSe eu ler o valor ou a hora errado, responda só com o certo (ex.: 85,41 ou 20:25) antes de escolher a categoria. Antes de salvar, mostro o nome entendido com Nome correto e Editar nome. Para corrigir depois, abra o menu do Telegram → Corrigir nome do último gasto e digite apenas o nome. Mostro o registro e peço confirmação antes de alterar.");
      return new Response("ok");
    }
    // O bot usa credenciais de serviço: aplica a assinatura antes de qualquer fluxo financeiro.
    const financialChat = msg?.chat?.id ?? update.callback_query?.message?.chat?.id;
    if (financialChat) {
      const linked = await sb(`telegram_links?chat_id=eq.${financialChat}&select=user_id`);
      const caller = linked.data?.[0]?.user_id;
      if (caller) {
        const access = await sb("rpc/finance_service_access", "POST", { p_user: caller });
        if (access.data !== true) {
          if (update.callback_query?.id) await tg("answerCallbackQuery", { callback_query_id: update.callback_query.id });
          await send(financialChat, "Seu acesso financeiro está vencido ou indisponível. Confira sua assinatura em https://finance.sodotarp.com.br/.");
          return new Response("ok");
        }
      }
    }
    if(msg?.text){
      const link=await sb(`telegram_links?chat_id=eq.${msg.chat.id}&select=user_id`);
      const uid=link.data?.[0]?.user_id;
      if(/^\/novo(?:@\w+)?\s*$/i.test(msg.text.trim())){
        if(!uid){await send(msg.chat.id,"Vincule sua conta em Ajuda → Telegram no app primeiro.");return new Response("ok");}
        const reset=await sb("telegram_pendentes?chat_id=eq."+msg.chat.id+"&user_id=eq."+uid,"DELETE");
        await send(msg.chat.id,reset.ok?"Novo lançamento. Envie o valor e a descrição, por exemplo: <code>93,00 Mercado</code>.\nA conversa anterior foi encerrada. Gastos e contas já salvos foram preservados.":"Não consegui encerrar a conversa anterior. Tente Novo lançamento novamente.");
        return new Response("ok");
      }
      if(uid && await handleNameConversation(msg.chat.id,uid,msg.text))return new Response("ok");
      if(uid && await requestDescriptionCorrection(msg.chat.id,uid,msg.text))return new Response("ok");
      if(!uid && (descriptionCorrection(msg.text)!==null||msg.text.trim()==="Corrigir nome do último gasto")){await send(msg.chat.id,"Vincule sua conta em Ajuda → Telegram no app primeiro.");return new Response("ok");}
      if(uid && await fixedWizard(msg.chat.id,uid,msg.text.trim()))return new Response("ok");
      if(!uid && /^\\/(fixa|parcelada)/i.test(msg.text)){await send(msg.chat.id,"Vincule sua conta em Ajuda → Telegram no app primeiro.");return new Response("ok");}
    }
    // ---- Gasto digitado: "45,90 Bono Mercado" ----
    if (msg?.text && !msg.text.startsWith("/")) {
      console.log("[tg] msg:", JSON.stringify(msg.text.slice(0, 120)));
      const chatId = msg.chat.id;
      const link = await sb(`telegram_links?chat_id=eq.${chatId}&select=user_id`);
      const userId = link.data?.[0]?.user_id;
      if (!userId) {
        await send(chatId, "Sua conta ainda não está vinculada. Para vincular: no app, vá em <b>Ajuda → Telegram</b>, toque em <b>Gerar código</b> e depois em <b>Abrir o bot no Telegram</b>. Depois é só enviar a foto da notinha ou digitar o gasto.");
        return new Response("ok");
      }
      // "Levar para Contas": o usuário está respondendo quantas parcelas
      // faltam ou o dia do vencimento — o número vai para a conta, e não
      // vira correção de valor nem gasto novo. Checa antes de tudo.
      const pendLevar = await sb(`telegram_pendentes?chat_id=eq.${chatId}&order=created_at.desc&limit=1&select=*`);
      const lrow = pendLevar.data?.[0];
      if (lrow && lrow.dados?.levarContas && new Date(lrow.expira) > new Date()) {
        const soNum = msg.text.trim().match(/^(\d{1,3})$/);
        if (soNum) {
          const n = Number(soNum[1]);
          if (lrow.dados.aguardandoParcelas && n >= 1 && n <= 360) {
            const dd = { ...lrow.dados, contaParcelas: n, aguardandoParcelas: false, aguardandoDia: true };
            await sb(`telegram_pendentes?id=eq.${lrow.id}`, "PATCH", { dados: dd });
            await perguntarDiaConta(chatId, undefined, lrow.id, dd);
            return new Response("ok");
          }
          if (lrow.dados.aguardandoDia && n >= 1 && n <= 31) {
            await criarContaDoBot(chatId, lrow.id, { ...lrow.dados, contaDia: n });
            return new Response("ok");
          }
        }
        if (/^manter$/i.test(msg.text.trim()) && lrow.dados.aguardandoDia) {
          await criarContaDoBot(chatId, lrow.id, lrow.dados);
          return new Response("ok");
        }
      }

      // O usuário está respondendo à pergunta "qual foi o gasto?" (mandou
      // só o número antes): um número novo corrige o valor pendente; com
      // descrição, completa o gasto; "cancelar" desiste. Checa antes da
      // correção de leitura, para não confundir com a leitura da foto.
      const pendDesc = await sb(`telegram_pendentes?chat_id=eq.${chatId}&order=created_at.desc&limit=1&select=*`);
      const drow = pendDesc.data?.[0];
      if (drow && drow.dados?.aguardandoDescricao && new Date(drow.expira) > new Date()) {
        const num = numeroSolto(msg.text);
        if (num !== null) {
          await sb(`telegram_pendentes?id=eq.${drow.id}`, "PATCH", { dados: { ...drow.dados, valorPendente: num } });
          const valorFmt = num.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
          await send(chatId, `Entendi ${valorFmt} — e qual foi o gasto? Responda só com a descrição, ex.: <b>aluguel</b>.\n<i>Se o valor estiver errado, mande só o valor certo.</i>`);
          console.log("[tg] parse: valor pendente corrigido para", num);
          return new Response("ok");
        }
        if (/^cancelar$/i.test(msg.text.trim())) {
          await sb(`telegram_pendentes?id=eq.${drow.id}`, "DELETE");
          await send(chatId, "Cancelado — nada foi lançado.");
          console.log("[tg] parse: descricao pendente cancelada");
          return new Response("ok");
        }
        const combinado = parseTexto(`${Number(drow.dados.valorPendente).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} ${msg.text}`);
        if (!combinado || !combinado.valor || combinado.semDescricao) {
          await send(chatId, `Ainda não entendi a descrição. Responda só com o que foi, ex.: <b>aluguel</b> — ou <b>cancelar</b> para desistir.`);
          console.log("[tg] parse: descricao ainda vazia");
          return new Response("ok");
        }
        const dados = { valor: combinado.valor, data: combinado.data, loja: combinado.loja, pagamento: "Cartão", pagamentoCerto: false, categoria: combinado.categoria };
        await sb(`telegram_pendentes?id=eq.${drow.id}`, "PATCH", { dados });
        console.log("[tg] parse: descricao completada valor =", combinado.valor, "loja =", combinado.loja, "cat =", combinado.categoria);
        if (combinado.categoria) {
          await proximoPasso({ chatId, pendId: drow.id, userId, dados, categoria: combinado.categoria });
        } else {
          await responderCategoria(chatId, dados, drow.id);
        }
        return new Response("ok");
      }

      // Correção de valor de uma leitura pendente: só o número, ex.: "85,41".
      // "1.300" (milhar) também vale aqui.
      const correctedValue = numeroSolto(msg.text);
      if (correctedValue !== null) {
        const pend = await sb(`telegram_pendentes?chat_id=eq.${chatId}&order=created_at.desc&limit=1&select=*`);
        const prow = pend.data?.[0];
        if (prow && new Date(prow.expira) > new Date()) {
          const d = { ...prow.dados, valor: correctedValue };
          await sb(`telegram_pendentes?id=eq.${prow.id}`, "PATCH", { dados: d });
          await responderCategoria(chatId, d, prow.id);
          return new Response("ok");
        }
      }
      // Correção de hora de uma leitura pendente: só a hora, ex.: "20:25".
      const mHora = msg.text.trim().match(/^(\d{1,2})[:h](\d{2})$/);
      if (mHora && +mHora[1] <= 23 && +mHora[2] <= 59) {
        const pend = await sb(`telegram_pendentes?chat_id=eq.${chatId}&order=created_at.desc&limit=1&select=*`);
        const prow = pend.data?.[0];
        if (prow && new Date(prow.expira) > new Date()) {
          const d = { ...prow.dados, hora: `${mHora[1].padStart(2, "0")}:${mHora[2]}` };
          await sb(`telegram_pendentes?id=eq.${prow.id}`, "PATCH", { dados: d });
          await responderCategoria(chatId, d, prow.id);
          return new Response("ok");
        }
      }
      const p = parseTexto(msg.text);
      if (!p || !p.valor) {
        await send(chatId, "Não achei um valor aí. Tente assim:\n⌨️ <code>45,90 Bono Mercado</code>\n⌨️ <code>gastei 30 reais no futebol</code>\n📸 Ou envie a foto da notinha.");
        console.log("[tg] parse: sem valor");
        return new Response("ok");
      }
      console.log("[tg] parse: digitado valor =", p.valor, "loja =", p.loja, "cat =", p.categoria, "semDescricao =", p.semDescricao);
      if (p.semDescricao) {
        // Só o número, sem descrição: NÃO salva nada — guarda o valor e
        // pergunta o que foi. A descrição vem na próxima mensagem.
        const pend = await sb("telegram_pendentes", "POST", [{ chat_id: chatId, user_id: userId, dados: { valorPendente: p.valor, aguardandoDescricao: true } }]);
        const pendId = pend.data?.[0]?.id;
        const valorFmt = p.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
        await send(chatId, `Entendi ${valorFmt} — e qual foi o gasto?\nResponda só com a descrição, ex.: <b>aluguel</b>.\n<i>Não mande só o número: sem a descrição eu não sei o que foi.</i>`);
        return new Response("ok");
      }
      if (p.categoria) {
        const dados = { valor: p.valor, data: p.data, loja: p.loja, pagamento: "Cartão", pagamentoCerto: false, categoria: p.categoria };
        const pend = await sb("telegram_pendentes", "POST", [{ chat_id: chatId, user_id: userId, dados }]);
        const pendId = pend.data?.[0]?.id;
        await proximoPasso({ chatId, pendId, userId, dados, categoria: p.categoria });
        return new Response("ok");
      }
      const pend = await sb("telegram_pendentes", "POST", [{ chat_id: chatId, user_id: userId, dados: { valor: p.valor, data: p.data, loja: p.loja } }]);
      const pendId = pend.data?.[0]?.id;
      await responderCategoria(chatId, { valor: p.valor, data: p.data, loja: p.loja }, pendId);
      return new Response("ok");
    }

    // ---- Foto da notinha ----
    if (msg?.photo?.length) {
      const chatId = msg.chat.id;
      const link = await sb(`telegram_links?chat_id=eq.${chatId}&select=user_id`);
      const userId = link.data?.[0]?.user_id;
      if (!userId) {
        await send(chatId, "Sua conta ainda não está vinculada. Para vincular: no app, vá em <b>Ajuda → Telegram</b>, toque em <b>Gerar código</b> e depois em <b>Abrir o bot no Telegram</b>. Depois é só enviar a foto da notinha ou digitar o gasto.");
        return new Response("ok");
      }
      // Foto menor que 900 KB (a maior pode passar do limite do OCR e voltar vazia).
      const maior = [...msg.photo].reverse().find((p) => (p.file_size || 0) < 900000) || msg.photo[msg.photo.length - 1];
      const file = await tg("getFile", { file_id: maior.file_id });
      const path = file?.result?.file_path;
      if (!path) { await send(chatId, "Não consegui baixar a foto. Tente de novo."); return new Response("ok"); }
      const img = await fetch(`https://api.telegram.org/file/bot${TG}/${path}`);
      const bytes = new Uint8Array(await img.arrayBuffer());
      await send(chatId, "Lendo a notinha… 🔍");
      const texto = await ocrFoto(bytes);
      if (!texto.trim()) {
        await send(chatId, "Não consegui ler nada nessa foto. Você pode digitar o gasto, ex.: <code>29,92 Auriverde Mercado</code> — ou tente outra foto, com a notinha bem iluminada e reta.");
        return new Response("ok");
      }
      const dados = extrair(texto);
      if (!dados.valor) {
        await send(chatId, "Li a foto, mas não achei o valor total. Tente uma foto mais nítida do total da nota.");
        return new Response("ok");
      }
      const pend = await sb("telegram_pendentes", "POST", [{ chat_id: chatId, user_id: userId, dados }]);
      const pendId = pend.data?.[0]?.id;
      await responderCategoria(chatId, dados, pendId);
      return new Response("ok");
    }

    // ---- Botões: categoria / espaço / cancelar ----
    const cb = update.callback_query;
    if (cb?.data) {
      const [acao, pendId, terceiro] = cb.data.split(":");
      console.log("[tg] callback:", acao, "pend =", String(pendId).slice(0, 8), "opt =", terceiro);
      // Responde o botão na hora para ele nunca ficar girando: o resto
      // do trabalho continua depois, e se algo falhar o erro fica no log.
      await tg("answerCallbackQuery", { callback_query_id: cb.id });
      const pend = await sb(`telegram_pendentes?id=eq.${pendId}&select=*`);
      const row = pend.data?.[0];
      if (!row) { await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: "Expirou. Envie a foto de novo.", parse_mode: "HTML" }); return new Response("ok"); }
      if (String(row.chat_id) !== String(cb.message.chat.id)) return new Response("ok");
      const access = await sb("rpc/finance_service_access", "POST", { p_user: row.user_id });
      if (access.data !== true) {
        await send(cb.message.chat.id, "Confira sua assinatura em https://finance.sodotarp.com.br/ para continuar.");
        return new Response("ok");
      }
      if(acao==="nam"){
        const d=row.dados;
        const linked=await sb("telegram_links?chat_id=eq."+cb.message.chat.id+"&select=user_id");
        if(linked.data?.[0]?.user_id!==row.user_id)return new Response("ok");
        if(!d?.nameReview||d.nameConfirmed||new Date(row.expira)<=new Date())return new Response("ok");
        if(terceiro==="edit"){
          const saved=await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id,"PATCH",{dados:{...d,nameReview:false,awaitingName:true}});
          if(!saved.ok){await send(cb.message.chat.id,"Não consegui abrir a edição. Tente novamente.");return new Response("ok");}
          await tg("editMessageText",{chat_id:cb.message.chat.id,message_id:cb.message.message_id,text:"Qual é o nome correto? Digite só o nome, por exemplo: Dom Cléo."});
          await send(cb.message.chat.id,"Digite o nome correto abaixo.",{keyboard:[[{text:"Cancelar correção"}]],resize_keyboard:true});return new Response("ok");
        }
        if(terceiro!=="ok")return new Response("ok");
        const next={...d,nameReview:false,awaitingName:false,nameConfirmed:true};
        const saved=await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id,"PATCH",{dados:next});
        if(!saved.ok){await send(cb.message.chat.id,"Não consegui confirmar o nome. Tente novamente.");return new Response("ok");}
        await tg("editMessageText",{chat_id:cb.message.chat.id,message_id:cb.message.message_id,text:"Nome confirmado: "+next.loja});
        await send(cb.message.chat.id,"Nome confirmado: <b>"+escHtml(next.loja)+"</b>. Para editar depois de salvar, use Corrigir nome do último gasto no menu do Telegram.");
        if(next.categoria)await proximoPasso({chatId:cb.message.chat.id,pendId,userId:row.user_id,dados:next,categoria:next.categoria});
        else await responderCategoria(cb.message.chat.id,next,pendId);
        return new Response("ok");
      }
      if(acao==="rename"){
        const d=row.dados;
        if(!d?.editDescription||new Date(row.expira)<=new Date()){await send(cb.message.chat.id,"Esta correção expirou. Envie /corrigir e o nome novamente.");return new Response("ok");}
        const linked=await sb("telegram_links?chat_id=eq."+cb.message.chat.id+"&select=user_id");
        if(linked.data?.[0]?.user_id!==row.user_id)return new Response("ok");
        if(terceiro==="nao"){
          await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id,"DELETE");
          await tg("editMessageText",{chat_id:cb.message.chat.id,message_id:cb.message.message_id,text:"Correção cancelada. O gasto permanece como estava."});return new Response("ok");
        }
        if(terceiro!=="sim"||!await canEditExpenseWorkspace(row.user_id,d.workspaceId))return new Response("ok");
        const query="lancamentos?id=eq."+d.expenseId+"&user_id=eq."+row.user_id+"&workspace_id=eq."+d.workspaceId+"&origem=eq.Telegram&historico=eq.false&kind=eq.expense&local=eq."+encodeURIComponent(d.oldDescription)+"&valor=eq."+encodeURIComponent(d.amount)+"&data=eq."+encodeURIComponent(d.date);
        const changed=await sb(query,"PATCH",{local:d.newDescription});
        if(!changed.ok){await send(cb.message.chat.id,"Não consegui confirmar a correção. O gasto não foi recriado. Tente novamente.");return new Response("ok");}
        if(!changed.data?.length){await send(cb.message.chat.id,"Esse gasto mudou ou não está mais disponível. Envie /corrigir e o nome novamente para conferir a versão atual.");return new Response("ok");}
        const conversations=await sb("telegram_pendentes?chat_id=eq."+cb.message.chat.id+"&user_id=eq."+row.user_id+"&select=id,dados&limit=30");
        if(conversations.ok)for(const prior of conversations.data||[]){if(prior.id!==pendId&&(prior.id===d.expenseId||prior.dados?.lancamentoId===d.expenseId))await sb("telegram_pendentes?id=eq."+prior.id+"&user_id=eq."+row.user_id,"DELETE");}
        await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id,"DELETE");
        await tg("editMessageText",{chat_id:cb.message.chat.id,message_id:cb.message.message_id,text:"Descrição atualizada para <b>"+escHtml(d.newDescription)+"</b>. Valor e demais dados foram preservados; nenhum novo gasto foi criado.",parse_mode:"HTML"});
        return new Response("ok");
      }
      if(acao==="vinc"){
        const d=row.dados,ws=d.vinculoWorkspace,mes=String(d.data||"").slice(0,7);
        if(!d.vinculoConta||new Date(row.expira)<=new Date())return new Response("ok");
        const casal=await casalWorkspaceId(row.user_id);
        if(ws!==row.user_id&&ws!==casal)return new Response("ok");
        const q=await sb("contas?workspace_id=eq."+ws+"&select=*"),paid=await sb("contas_pagamentos?mes=eq."+mes+"&select=conta_id");
        if(!q.ok||!paid.ok){await send(cb.message.chat.id,"Gasto salvo. Não consegui consultar as contas; revise pelo app.");return new Response("ok");}
        const candidates=q.data.filter(c=>d.vinculoCandidates?.includes(c.id)&&(contaValeNoMesAutoBot(c,mes)||paid.data?.some(p=>p.conta_id===c.id))&&Math.round(botAmount(c,mes)*100)===Math.round(Number(d.valor)*100)&&accountMatchName(c.descricao)===accountMatchName(d.loja));
        const chosen=terceiro==="outro"?null:q.data.find(c=>c.id===d.vinculoCandidates?.[Number(terceiro)]&&candidates.some(x=>x.id===c.id));
        if(terceiro!=="outro"&&!chosen){await send(cb.message.chat.id,"A conta mudou desde a pergunta. O gasto permanece salvo; confira o vínculo pelo app.");return new Response("ok");}
        for(const c of candidates){
          const saved=await sb("rpc/finance_revisar_vinculo","POST",{p_conta:c.id,p_mes:mes,p_lancamento:d.lancamentoId||pendId,p_separado:!chosen||c.id!==chosen.id,p_user:row.user_id});
          if(!saved.ok){await send(cb.message.chat.id,"Não consegui salvar a revisão. O gasto continua salvo; confira pelo app.");return new Response("ok");}
        }
        if(chosen){
          const result=await marcarContaPaga(chosen,mes,row.user_id);
          if(result==="erro"){await send(cb.message.chat.id,"Gasto salvo e vínculo registrado. A baixa não foi confirmada; tente o botão novamente ou confira no app.");return new Response("ok");}
        }
        await sb("telegram_pendentes?id=eq."+pendId,"DELETE");
        await tg("editMessageText",{chat_id:cb.message.chat.id,message_id:cb.message.message_id,parse_mode:"HTML",text:chosen?"Confirmado: o gasto é o pagamento de "+escHtml(chosen.descricao)+". Conta com baixa, sem criar outro lançamento.":"Confirmado: é outro gasto. O lançamento e a conta são considerados separadamente; a situação da conta não foi alterada."});
        return new Response("ok");
      }
      if (acao === "cancel") {
        await sb(`telegram_pendentes?id=eq.${pendId}`, "DELETE");
        await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: row.dados.vinculoConta ? "Revisão cancelada. O gasto continua salvo; confira a conta pelo app." : "Cancelado — nada foi lançado.", parse_mode: "HTML" });
        await tg("answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("ok");
      }
      if(acao==="nat"){
        if(new Date(row.expira)<=new Date() || !row.dados?.awaitingIntent){await send(cb.message.chat.id,"Esta escolha já foi usada ou expirou. Continue pela última mensagem.");return new Response("ok");}
        if(!["gasto","fixa","parcelada"].includes(terceiro))return new Response("ok");
        if(terceiro==="gasto"){
          const d={...row.dados,expenseIntent:true,awaitingIntent:false};
          const saved=await sb(`telegram_pendentes?id=eq.${pendId}`,"PATCH",{dados:d});
          if(!saved.ok){await send(cb.message.chat.id,"Não consegui continuar. Tente novamente.");return new Response("ok");}
          await proximoPasso({chatId:cb.message.chat.id,messageId:cb.message.message_id,pendId,userId:row.user_id,dados:d,categoria:d.categoria});
        }else{
          const d={fixedWizard:true,step:"valor",parcelada:terceiro==="parcelada",modalidadeDefinida:true,descricao:row.dados.loja,categoria:row.dados.categoria};
          const saved=await sb(`telegram_pendentes?id=eq.${pendId}`,"PATCH",{dados:d});
          await tg("editMessageText",{chat_id:cb.message.chat.id,message_id:cb.message.message_id,text:saved.ok?
            "Vamos cadastrar <b>"+escHtml(d.descricao)+"</b>.\n"+(d.parcelada?"Qual o valor TOTAL, somando todas as parcelas?":"Qual o valor mensal?")+" Ex.: 1.200,00.\nNenhum gasto será lançado agora. Envie /cancelar para desistir.":"Não consegui iniciar o cadastro. Tente novamente.",parse_mode:"HTML"});
        }
        return new Response("ok");
      }
      if (acao === "cat") {
        const categoria = terceiro;
        const d = { ...row.dados, categoria };
        await sb(`telegram_pendentes?id=eq.${pendId}`, "PATCH", { dados: d });
        await proximoPasso({ chatId: cb.message.chat.id, messageId: cb.message.message_id, pendId, userId: row.user_id, dados: d, categoria });
        await tg("answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("ok");
      }
      if (acao === "pag") {
        const pagamento = terceiro;
        const d = { ...row.dados, pagamento, pagamentoCerto: true, ...(pagamento === "Dinheiro" || pagamento === "Pix" ? { cartao: "Não se aplica" } : {}) };
        await sb(`telegram_pendentes?id=eq.${pendId}`, "PATCH", { dados: d });
        await proximoPasso({ chatId: cb.message.chat.id, messageId: cb.message.message_id, pendId, userId: row.user_id, dados: d, categoria: d.categoria });
        await tg("answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("ok");
      }
      if (acao === "car") {
        const lista = Array.isArray(row.dados.cartoes) && row.dados.cartoes.length ? row.dados.cartoes : CARTOES_BOT;
        const cartao = terceiro === "nao" ? "Não identificado" : (lista[Number(terceiro)] || "Não identificado");
        console.log("[tg] callback car: cartao =", cartao);
        const d = { ...row.dados, cartao };
        await sb(`telegram_pendentes?id=eq.${pendId}`, "PATCH", { dados: d });
        await proximoPasso({ chatId: cb.message.chat.id, messageId: cb.message.message_id, pendId, userId: row.user_id, dados: d, categoria: d.categoria });
        await tg("answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("ok");
      }

      if (acao === "esp") {
        if(!row.dados.nameConfirmed){await reviewExpenseName(cb.message.chat.id,pendId,row.dados,row.dados.categoria,cb.message.message_id);return new Response("ok");}
        if(row.dados.vinculoConta||row.dados.levarContas)return new Response("ok");
        const espaco = terceiro; // "pessoal" ou "casal"
        const d = row.dados;
        const casal = await casalWorkspaceId(row.user_id);
        const ws = espaco === "casal" && casal ? casal : row.user_id;
        const ins = await salvarLancamento(row.user_id, ws, {...d,lancamentoId:pendId}, d.categoria);
        console.log("[tg] lancamento espaco:", espaco, "ws =", ws, "data =", d.data, "hora =", d.hora || "", "ok =", ins.ok, "status =", ins.status, "erro =", !ins.ok ? JSON.stringify(ins.data).slice(0, 300) : null);
        if (!ins.ok) {
          await sb(`telegram_pendentes?id=eq.${pendId}`, "DELETE");
          await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: "Não consegui salvar. Tente de novo ou lance pelo app.", parse_mode: "HTML" });
        } else {
          const valorFmt = Number(d.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
          const onde = espaco === "casal" ? "no espaço Casal" : "no seu Pessoal";
          // Baixa automática: se o gasto for uma conta cadastrada, marca paga.
          // Se baixou, a conta já existe — não oferece criar outra.
          if(await perguntarVinculoConta(row.user_id,ws,d,pendId,cb.message.chat.id,cb.message.message_id))return new Response("ok");
          {
            // Sem baixa: pergunta se é gasto do dia ou conta do mês.
            const novo = { ...d, user_id: row.user_id, lancadoEm: ws, levarContas: true };
            await sb(`telegram_pendentes?id=eq.${pendId}`, "PATCH", { dados: novo });
            const teclado = { inline_keyboard: [
              [{ text: "🛒 Gasto do dia", callback_data: `gdc:${pendId}:dia` }, { text: "🧾 Conta do mês", callback_data: `gdc:${pendId}:conta` }],
            ]};
            await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: `✅ Lançado ${onde}: <b>${escHtml(d.loja)}</b> — ${valorFmt} (${d.categoria}).\n\nÉ um gasto do dia ou uma conta do mês?`, parse_mode: "HTML", reply_markup: teclado });
          }
        }
        await tg("answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("ok");
      }

      if (acao === "gdc") {
        // Nova pergunta pós-lançamento: gasto do dia ou conta do mês?
        const escolha = terceiro; // "dia" ou "conta"
        const d = row.dados;
        if (escolha === "dia") {
          await sb(`telegram_pendentes?id=eq.${pendId}`, "DELETE");
          const valorFmt = Number(d.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
          const onde = d.lancadoEm === d.user_id ? "no seu Pessoal" : "no espaço Casal";
          await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: `✅ Lançado ${onde}: <b>${escHtml(d.loja)}</b> — ${valorFmt} (${d.categoria}). Você pode mudar a categoria ou o pagamento no app.`, parse_mode: "HTML" });
          console.log("[tg] gdc: gasto do dia, pend =", pendId);
          await tg("answerCallbackQuery", { callback_query_id: cb.id });
          return new Response("ok");
        }
        // "conta": entra no fluxo de Contas existente — escolhe o espaço.
        const casal = await casalWorkspaceId(row.user_id);
        const botoesEspaco = casal
          ? [[{ text: "👤 Pessoal", callback_data: `ctc:${pendId}:pessoal` }, { text: "👥 Casal", callback_data: `ctc:${pendId}:casal` }]]
          : [[{ text: "👤 Pessoal", callback_data: `ctc:${pendId}:pessoal` }]];
        const teclado = { inline_keyboard: [...botoesEspaco, [{ text: "❌ Cancelar", callback_data: `cancel:${pendId}` }]] };
        await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: `Conta do mês:\n${textoContaResumo(d)}\n\nEm qual espaço fica a conta?`, parse_mode: "HTML", reply_markup: teclado });
        console.log("[tg] gdc: conta do mês, pend =", pendId, "casal =", !!casal);
        await tg("answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("ok");
      }
      if (acao === "ctc") {
        // "Levar para Contas": escolhe o espaço da conta (ou dispensa).
        // (O "não" abaixo só chega de mensagens antigas, de antes da
        // pergunta "gasto do dia ou conta do mês" — mantido por segurança.)
        const escolha = terceiro; // "pessoal", "casal" ou "nao"
        const d = row.dados;
        if (escolha === "nao") {
          await sb(`telegram_pendentes?id=eq.${pendId}`, "DELETE");
          const valorFmt = Number(d.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
          const onde = d.lancadoEm === d.user_id ? "no seu Pessoal" : "no espaço Casal";
          await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: `✅ Lançado ${onde}: <b>${escHtml(d.loja)}</b> — ${valorFmt} (${d.categoria}). Você pode mudar a categoria ou o pagamento no app.`, parse_mode: "HTML" });
          await tg("answerCallbackQuery", { callback_query_id: cb.id });
          return new Response("ok");
        }
        const novo = { ...d, contaEspaco: escolha };
        await sb(`telegram_pendentes?id=eq.${pendId}`, "PATCH", { dados: novo });
        const teclado = { inline_keyboard: [
          [{ text: "🔁 Fixa (todo mês)", callback_data: `ctt:${pendId}:fixa` }, { text: "🧾 Parcelada", callback_data: `ctt:${pendId}:parcelada` }],
          [{ text: "❌ Cancelar", callback_data: `cancel:${pendId}` }],
        ]};
        await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: `Levar para Contas (${escolha === "casal" ? "Casal" : "Pessoal"}):\n${textoContaResumo(d)}\n\nÉ uma conta <b>fixa</b> (mesmo valor todo mês) ou <b>parcelada</b>?`, parse_mode: "HTML", reply_markup: teclado });
        await tg("answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("ok");
      }
      if (acao === "ctt") {
        // Tipo da conta: fixa ou parcelada.
        const tipo = terceiro; // "fixa" ou "parcelada"
        const d = { ...row.dados, contaTipo: tipo };
        await sb(`telegram_pendentes?id=eq.${pendId}`, "PATCH", { dados: d });
        if (tipo === "parcelada") {
          const dd = { ...d, aguardandoParcelas: true };
          await sb(`telegram_pendentes?id=eq.${pendId}`, "PATCH", { dados: dd });
          await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: `Quantas parcelas faltam?\n${textoContaResumo(d)}\nResponda só com o número (ex.: 10).`, parse_mode: "HTML" });
        } else {
          const dd = { ...d, aguardandoDia: true };
          await sb(`telegram_pendentes?id=eq.${pendId}`, "PATCH", { dados: dd });
          await perguntarDiaConta(cb.message.chat.id, cb.message.message_id, pendId, dd);
        }
        await tg("answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("ok");
      }
      if (acao === "ctd") {
        // Dia do vencimento: "manter" usa o dia do gasto.
        const d = row.dados;
        if (terceiro !== "manter") {
          await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: "Responda com o dia do vencimento (1 a 31) ou toque em Manter.", parse_mode: "HTML" });
          await tg("answerCallbackQuery", { callback_query_id: cb.id });
          return new Response("ok");
        }
        await criarContaDoBot(cb.message.chat.id, pendId, d);
        await tg("answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("ok");
      }
      if (acao === "ctm") {
        // A conta já existia: marcar a existente como paga neste mês (ou não).
        const d = row.dados;
        if (terceiro === "nao") {
          await sb(`telegram_pendentes?id=eq.${pendId}`, "DELETE");
          await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: "Tudo bem — nada mudou.", parse_mode: "HTML" });
          await tg("answerCallbackQuery", { callback_query_id: cb.id });
          return new Response("ok");
        }
        const conta = d.contaExistente;
        const mes = d.contaExistenteMes || new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }).slice(0, 7);
        const r = conta ? await marcarContaPaga(conta, mes, row.user_id) : "erro";
        await sb(`telegram_pendentes?id=eq.${pendId}`, "DELETE");
        const texto = r === "ok"
          ? `🧾 Conta <b>${escHtml(conta.descricao)}</b> marcada como paga em ${mes.slice(5, 7)}/${mes.slice(0, 4)}.`
          : r === "ja"
          ? `A conta <b>${escHtml(conta.descricao)}</b> já estava marcada como paga neste mês.`
          : "Não consegui marcar como paga. Tente na aba Contas do app.";
        await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: texto, parse_mode: "HTML" });
        await tg("answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("ok");
      }
    }
  } catch (e) {
    console.error("[tg] erro:", e);
  }
  return new Response("ok");
});
