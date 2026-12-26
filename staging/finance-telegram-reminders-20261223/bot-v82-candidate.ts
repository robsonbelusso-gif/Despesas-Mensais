// Sodotarp Finance — Bot do Telegram (v81 — assessor gratuito)
// O bot confirma gastos avulsos por texto ou foto; contas programadas ficam no app.
// Rascunho revisável, idempotência por UUID e espaço autorizado no salvamento.
// Regras de digitação: o gasto precisa de valor + descrição. Só o número
// não lança nada — o bot pergunta a descrição. Frases de correção
// ("o valor correto é", "pago") são ignoradas na descrição.
// Secrets (Edge Function → Settings): TELEGRAM_BOT_TOKEN, SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY, OCR_API_KEY (opcional; padrão "helloworld" p/ teste),
// TELEGRAM_SECRET (obrigatório; mesmo valor configurado no webhook).
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const TG = Deno.env.get("TELEGRAM_BOT_TOKEN")!;
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OCR_KEY = Deno.env.get("OCR_API_KEY") || "helloworld";
const TG_SECRET = Deno.env.get("TELEGRAM_SECRET") || "";
const CATEGORIAS_VEICULARES = ["Financiamento Veicular", "Seguro Veicular"];
const CATEGORIAS = [...CATEGORIAS_VEICULARES,"Casa","Mercado","Farmácia","Lazer","Animais","Saúde/Bem-estar","Combustível","Manutenção Veicular","Restaurante/Delivery","Padaria","Pessoal","Presente","Vestuário","Outros","Telefonia","Educação","Transporte","Assinaturas e Serviços","Impostos e Taxas"].sort((a,b) => a.localeCompare(b, "pt-BR"));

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
  const pagRegiao = texto.match(/forma\s*de\s*pagamento[\s\S]{0,120}/iu)?.[0]||"";
  const methods=[...new Set([...pagRegiao.matchAll(/\b(?:d[eé]bito\s+autom[aá]tico|d[eé]bito|cr[eé]dito|dinheiro|pix|boleto)\b/giu)].map(m=>expensePaymentMethod(m[0])))].filter(Boolean);
  const pagamentoCerto=methods.length===1;
  const pagamento=pagamentoCerto?methods[0]:(/\bcart[aã]o\b/iu.test(pagRegiao)?"Cartão":null);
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
  else if(d.fastEntry&&d.categoria)await proximoPasso({chatId,pendId:row.id,userId,dados:{...d,awaitingName:false,nameConfirmed:false},categoria:d.categoria});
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
 const edited={...d,loja:name,nameConfirmed:false,awaitingName:false};
 if(d.fastEntry&&d.categoria)await proximoPasso({chatId,pendId:row.id,userId,dados:edited,categoria:d.categoria});
 else await reviewExpenseName(chatId,row.id,edited,d.categoria);
 return true;
}

async function askFastCategory(chatId:number,userId:string,pendId:string,d:any,messageId?:number){
 const rev=Number(d.fastRevision||0)+1;
 const parked={...d,fastReady:false,fastRevision:rev,fastCategoryRevision:rev,nameReview:false,nameConfirmed:false};
 const saved=await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+userId,"PATCH",{dados:parked});
 if(!saved.ok||!saved.data?.length){await send(chatId,"Não consegui abrir a escolha da categoria. Nenhum gasto foi salvo.");return;}
 const buttons=CATEGORIAS.map((text,i)=>({text,callback_data:"fct:"+pendId+":"+rev+"."+i}));
 const lines: any[][]=[];
 for(let i=0;i<buttons.length;i+=2)lines.push(buttons.slice(i,i+2));
 lines.push([{text:"Cancelar",callback_data:"cancel:"+pendId}]);
 const text="Categoria de <b>"+escHtml(d.loja)+"</b> · "+Number(d.valor).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})+"?";
 const keyboard={inline_keyboard:lines};
 if(messageId)await tg("editMessageText",{chat_id:chatId,message_id:messageId,text,parse_mode:"HTML",reply_markup:keyboard});
 else await send(chatId,text,keyboard);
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
  "Financiamento Veicular": ["financiamento veicular", "financiamento do carro"],
  "Seguro Veicular": ["seguro veicular", "seguro do carro"],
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

function expenseHints(text:string){
 let clean=text.normalize("NFC").trim(),space:string|null=null,payment:string|null=null;
 let cardType=false;
 // Conectores coloquiais entre pagamento e espaço; só altere os finais explícitos.
 clean=clean.replace(/\b(?:pelo|pela)\s+(?=(?:pix|dinheiro|boleto|cr[eé]dito|d[eé]bito|cart[aã]o)\b)/iu,"via ")
  .replace(/\b(pix|dinheiro|boleto|cr[eé]dito|d[eé]bito(?:\s+autom[aá]tico)?|cart[aã]o)\s+d[oae]\s+(casal|pessoal)\s*([.!?]*)$/iu,"$1 pro $2$3");
 const prefix=/(?:\s*[,;]\s*(?:(?:no\s+)?espa[cç]o\s+|(?:para\s+(?:o\s+)?|pro\s+))?|\s+(?:(?:no\s+)?espa[cç]o\s+|para\s+(?:o\s+)?|pro\s+))/i.source;
 const payWord=/(pix|dinheiro|boleto|cr[eé]dito|d[eé]bito(?:\s+autom[aá]tico)?|cart[aã]o)/i.source;
 const explicitSpace=clean.match(new RegExp(prefix+/(casal|pessoal)\s*[.!?]*$/i.source,"i"));
 if(explicitSpace){space=explicitSpace[1].toLowerCase();clean=clean.slice(0,explicitSpace.index).trim();}
 const payPrefix=/(?:\s*[,;]\s*(?:(?:no|via|por|em|com)\s+)?|\s+(?:no|via|por|em|com)\s+)(?:cart[aã]o\s+d[eé]\s+)?/i.source;
 const explicitPayment=clean.match(new RegExp(payPrefix+payWord+/\s*[,.!?]*$/i.source,"i"));
 // The payment can appear after the space in a natural sentence.
 const spaceBeforePayment=!explicitSpace&&explicitPayment
   ?clean.slice(0,explicitPayment.index).match(new RegExp(prefix+/(casal|pessoal)\s*$/i.source,"i")):null;
 const barePair=!explicitSpace&&!explicitPayment
   ?clean.match(new RegExp(/\s+/.source+payWord+/\s+(casal|pessoal)\s*[.!?]*$/i.source,"i")):null;
 // A palavra isolada pode ser parte da descrição (ex.: "Mercado Crédito"
 // ou "Seguro Pessoal"). Sem marcador explícito, só aceitamos o par final.
 const bareCard=!explicitPayment&&!barePair?clean.match(/\s+(cart[aã]o)\s*[.!?]*$/iu):null;
 const method=explicitPayment||barePair||bareCard;
 if(method){
  cardType=normalizar(method[1])==="cartao";
  payment=expensePaymentMethod(method[1]);
  if(barePair)space=barePair[2].toLowerCase();
  if(spaceBeforePayment)space=spaceBeforePayment[1].toLowerCase();
  clean=clean.slice(0,spaceBeforePayment?.index??method.index).trim();
 }
 return {text:clean,space,payment,cardType};
}
function expenseContradiction(text:string,old:any=null):string|null{
 const t=normalizar(text),hint=expenseHints(text);
 const forms=String.raw`(?:debito automatico|debito|credito|pix|dinheiro|boleto)`;
 const choices=[...t.matchAll(new RegExp('\\b(?:no|em|via|com|pelo|pela|por)(?: cartao de)? ('+forms+')\\b','g'))].map(m=>expensePaymentMethod(m[1]));
 if(hint.payment)choices.push(hint.payment);
 if(old?.pagamentoCerto&&expensePaymentMethod(old.pagamento)&&hint.payment)choices.push(expensePaymentMethod(old.pagamento));
 const orForm="(?:"+forms+"|cartao)";
 if(new Set(choices.filter(Boolean)).size>1||new RegExp('\\b'+orForm+'\\s+(?:ou|e)\\s+(?:(?:no|em|via|com)\\s+)?'+orForm+'\\b').test(t))
  return "Encontrei mais de uma forma de pagamento. Envie só uma: por exemplo, 45,90 mercado no Pix, Casal. Não salvei nada.";
 const scopes=[...t.matchAll(/\b(?:pro|para(?: o)?|no(?: espaco)?|em|espaco) (casal|pessoal)\b/g)].map(m=>m[1]);
 if(hint.space)scopes.push(hint.space);
 if(old?.fastSpace&&hint.space)scopes.push(old.fastSpace);
 if(new Set(scopes).size>1||/\b(?:casal (?:ou |e )?pessoal|pessoal (?:ou |e )?casal)\b/.test(t))
  return "Encontrei Pessoal e Casal na mesma mensagem. Informe só um espaço. Não salvei nada.";
 return null;
}
// A retry of the same Telegram update must not create a second draft (or expense).
async function typedExpenseId(updateId:unknown,chatId:number,messageId:unknown,userId:string):Promise<string|null>{
 if(typeof updateId!=="number"||!Number.isSafeInteger(updateId)||updateId<0||
    typeof messageId!=="number"||!Number.isSafeInteger(messageId)||messageId<=0)return null;
 const raw=new TextEncoder().encode(JSON.stringify(["sodotarp-typed-expense",userId,chatId,messageId,updateId]));
 const id=new Uint8Array(await crypto.subtle.digest("SHA-256",raw)).slice(0,16);
 id[6]=(id[6]&15)|128;id[8]=(id[8]&63)|128;
 const hex=Array.from(id,b=>b.toString(16).padStart(2,"0")).join("");
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
}
// Preview only: web and Telegram both include the configured closing day in
// the current cycle. Never turn an estimate into a bank-confirmed statement.
function quickInvoicePlan(date, card) {
 const match=String(date||"").match(/^(\d{4})-(0[1-9]|1[0-2])-(\d{2})$/);
 const close=Number(card?.fechamento_dia), due=Number(card?.vencimento_dia);
 if(!match||![close,due].every(d=>Number.isInteger(d)&&d>=1&&d<=31))return null;
 const year=Number(match[1]),month=Number(match[2]),day=Number(match[3]);
 if(year<100||year>=9999)return null;
 const maxDay=m=>new Date(Date.UTC(year,m,0)).getUTCDate();
 if(day<1||day>maxDay(month))return null;
 const cutoff=Math.min(close,maxDay(month)),closesIn=day<=cutoff?month:month+1;
 const days=maxDay(closesIn);
 const dueMonth=closesIn+(Math.min(due,days)<=Math.min(close,days)?1:0);
 const dueDay=Math.min(due,maxDay(dueMonth));
 const dateISO=new Date(Date.UTC(year,dueMonth-1,dueDay)).toISOString().slice(0,10);
 return {dateISO, month:dateISO.slice(0,7), atCutoff:day===cutoff,
  signature:[date,card.id,close,due,card.rateio_avulsos_inicio_mes||""].join("|")};
}
function quickInvoiceText(d){
 if(d.pagamento!=="Crédito")return "";
 const plan=d.invoicePlan;
 if(!plan)return "\nFatura: sem previsão (ciclo do cartão incompleto).";
 const [y,m,day]=plan.dateISO.split("-");
 return "\nFatura estimada: vence em "+day+"/"+m+"/"+y;
}

function savedInvoiceText(d){
 return /^\d{4}-\d{2}-\d{2}$/.test(d.invoicePlan?.dateISO||"")?quickInvoiceText(d):"";
}

async function reviewQuickExpense(opts:any){
 const d={...opts.dados,categoria:opts.categoria};
 if(!d.expenseWorkspace||!["pessoal","casal"].includes(d.fastSpace)||!expensePaymentMethod(d.pagamento)||!validExpenseAmount(d.valor)||(d.pagamento==="Crédito"&&!d.cardId)){
  await send(opts.chatId,"Os dados ainda estão incompletos. Nenhum lançamento foi salvo.");return;
 }
 const revision=Number(d.fastRevision||0)+1,next={...d,fastReady:true,fastRevision:revision,fastCategoryRevision:null,nameReview:true,nameConfirmed:false,awaitingCard:false,awaitingPayment:false,awaitingSpace:false};
 const saved=await sb(`telegram_pendentes?id=eq.${opts.pendId}&user_id=eq.${opts.userId}`,"PATCH",{dados:next});
 if(!saved.ok){await send(opts.chatId,"Não consegui preparar a revisão. Nenhum gasto foi salvo.");return;}
 const cardNote=d.pagamento==="Débito"&&!d.cardId?" · sem conta informada":"";
 const cycleNote=quickInvoiceText(d);
 const text=`Confira antes de salvar:\n<b>${escHtml(d.loja)}</b> — ${Number(d.valor).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}\nData: ${d.data.split("-").reverse().join("/")}${d.hora?" às "+escHtml(d.hora):""}\nCategoria: ${escHtml(d.categoria)}\nPagamento: ${escHtml(d.pagamento)}${d.cardId&&d.cartao?" · "+escHtml(d.cartao):cardNote}\nEspaço: ${d.fastSpace==="casal"?"Casal":"Pessoal"}${cycleNote}`;
 const action=(text,key)=>({text,callback_data:"fra:"+opts.pendId+":"+revision+"."+key});
 const changes=[[action("Trocar espaço","space")]];
 if(["Crédito","Débito"].includes(d.pagamento))changes.unshift([action("Trocar cartão / conta","card")]);
 const keyboard={inline_keyboard:[
  [{text:"Confirmar lançamento",callback_data:"fst:"+opts.pendId+":"+revision}],
  [{text:"Descrição",callback_data:"fnm:"+opts.pendId+":"+revision},{text:"Categoria",callback_data:"fca:"+opts.pendId+":"+revision}],
  ...changes,[{text:"Cancelar",callback_data:"cancel:"+opts.pendId}]
 ]};
 if(opts.messageId)await tg("editMessageText",{chat_id:opts.chatId,message_id:opts.messageId,text,parse_mode:"HTML",reply_markup:keyboard});else await send(opts.chatId,text,keyboard);
}

function naturalExpenseDate(text:string):{text:string,date:string|null,error?:string}{
 const today=botToday();
 const dateHint=/\b(?:(?:no\s+dia\s+|dia\s+|em\s+)?(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)|(?:no\s+)?dia\s+\d{1,2}|anteontem|ontem|hoje|amanh[ãa]|n[ao]\s+(?:[uú]ltim[ao]\s+)?(?:segunda(?:-feira)?|ter[çc]a(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|s[áa]bado|domingo)(?:\s+passad[ao])?)(?![\p{L}\p{N}/-])/giu;
 const matches=[...text.matchAll(dateHint)];
 const retry="Me diga a data do gasto com dia, mês e ano, por exemplo: 45,90 mercado em 10/12/2026. Não salvei nada.";
 if(matches.length>1)return {text,date:null,error:"Encontrei mais de uma data. "+retry};
 if(!matches.length)return {text,date:null};
 const match=matches[0],hint=match[0].toLowerCase(), norm=normalizar(hint);
 const shift=(days:number)=>{const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
 let date:string|null=null;
 if(norm==="amanha")return {text,date:null,error:"Esse dia ainda não chegou. Gastos realizados precisam de uma data de hoje ou anterior. Não salvei nada."};
 if(["hoje","ontem","anteontem"].includes(norm))date=shift(norm==="hoje"?0:norm==="ontem"?-1:-2);
 else if(/^(?:no )?dia [0-9]+$/.test(norm))date=botExpenseDate(today.slice(0,7)+"-"+norm.split(" ").at(-1)!.padStart(2,"0"));
 else if(/^(?:na|no) /.test(norm)&&!/\d/.test(norm)){
  const names=["domingo","segunda","terca","quarta","quinta","sexta","sabado"];
  const idx=names.findIndex(day=>norm.split(" ").includes(day));
  const weekday=new Date(today+"T12:00:00Z").getUTCDay();
  if(idx>=0){
   const ago=(weekday-idx+7)%7;
   if(ago===0&&!/\b(ultim[ao]|passad[ao])\b/.test(norm))return {text,date:null,error:"Esse dia da semana também é hoje. "+retry};
   date=shift(-(ago||7));
  }
 }else{
  const numeric=hint.replace(/^(?:no\s+dia|dia|em)\s+/iu,"");
  const slash=numeric.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  date=slash?botExpenseDate((slash[3]||today.slice(0,4))+"-"+slash[2].padStart(2,"0")+"-"+slash[1].padStart(2,"0")):botExpenseDate(numeric);
 }
 if(!date)return {text,date:null,error:retry};
 const pos=match.index!;
 return {text:(text.slice(0,pos)+" "+text.slice(pos+match[0].length)).replace(/\s*[,;]\s*$/u,"").replace(/\s+/gu," ").trim(),date};
}

const scheduledExpenseGuide = "Para cadastrar uma conta mensal ou compras parceladas, abra Despesas programadas no Sodotarp Finance. Nada foi salvo por aqui.";

function directionOrInstallmentHint(text:string):string|null{
 const t=normalizar(text).replace(/^(?:por favor|por gentileza) /,"");
 if(/^(?:(?:por favor|por gentileza) )?(?:(?:me )?lembr(?:e|a|ar)|(?:crie|criar|adicione|adicionar|registre|registrar) (?:um )?lembrete|agend(?:a|e|ar)|programe|programar)\b/.test(t))
  return "Entendi que você quer agendar algo ou receber um lembrete, não lançar um gasto. Use Contas a pagar ou Despesas programadas no app. Não criei lembrete nem salvei gasto.";
 if(/^(?:(?:por favor|por gentileza) )?(?:(?:corrig[aeir]+|alter(?:a|e|ar)|troc(?:a|ar|que)|ajust(?:a|e|ar)) (?:o |a )?(?:valor|data|categoria|pagamento|espaco|cartao)|(?:apagu(?:e|ar)|delet(?:a|e|ar)|exclu(?:a|ir)|remov(?:a|er)) (?:o |a )?(?:ultimo |ultima )?(?:gasto|despesa|lancamento))\b/.test(t))
  return "Para corrigir valor, data, categoria, forma de pagamento ou excluir um gasto já salvo, use Histórico de gastos no app. O Bot só corrige a descrição do último gasto após confirmação; não fiz nenhuma alteração.";
 if(/^(?:(?:por favor|por gentileza) )?(?:dar baixa|da baixa|de baixa|baixar|baixa|pagar|(?:marca|marque|marcar) (?:a conta|conta|como pag[oa])|confirm(?:a|e|ar) (?:o )?pagamento|desfazer baixa|estornar baixa)\b/.test(t))
  return "Entendi que é uma baixa de conta. Faça a baixa em Contas a pagar no app e confira a data, forma e valor. Nenhuma conta foi alterada nem gasto salvo.";
 if(/^(?:(?:eu )?(?:tenho|temos|terei)|qual|quanto|como)\b.*\b(?:saldo|sobra|sobrou|sobrarei|sobrara|dinheiro disponivel)\b|^(?:saldo|sobra prevista|quanto sobrou|quanto vai sobrar)\b/.test(t))
  return "Não consulto saldo bancário pelo Telegram. A sobra prevista no app é uma estimativa e não necessariamente o dinheiro que está disponível na conta. Nenhum gasto foi salvo.";
 if(/^(?:(?:ontem|hoje|anteontem) )?(?:(?:eu )?(?:recebi|ganhei)|(?:me )?pagaram|entrou|caiu|(?:entrada|receita|pix recebido|salario recebido)|(?:cadastrar|cadastre|registrar|registre|lancar|lance) (?:a |uma )?(?:entrada|receita|recebimento))\b/.test(t))
  return "Entendi que é uma entrada, não um gasto. O Telegram ainda não registra recebimentos avulsos, e Entradas no app é a base mensal. Não salvei nada.";
 if(/^\s*(?!\/).*?\b\d+\s*x\s*(?:de\s*)?(?:R\$\s*)?\d/iu.test(text)||/\b\d+\s*parcelas?\s*de\s*(?:R\$\s*)?\d/iu.test(text)||/^\s*\/parcelada(?:@\w+)?\b.*?\b\d+\s*x\s*de\s*(?:R\$\s*)?\d/iu.test(text))
  return scheduledExpenseGuide;
 if(/^(?:(?:ontem|hoje|anteontem) )?(?:transferi|transferencia|transferir|estornaram|estorno|reembolso|fiz (?:uma )?transferencia)\b/.test(t))
  return "Parece uma transferência, um estorno ou um reembolso, não um gasto comum. Confira no app. Não salvei nada.";
 return null;
}
function typedExpenseAmount(text:string){
 const amounts=Array.from(text.matchAll(/(?:R\$\s*)?(-?\d(?:[\d.,]*\d)?)(?:[ \t]+reais?(?![\p{L}\p{N}_]))?/giu));
 if(amounts.length<=1)return {amount:amounts[0],ambiguous:false,numberedName:false};
 const end=(m:RegExpMatchArray)=>m.index!+m[0].length;
 const quotes=[...text.matchAll(/"[^"\n]+"|“[^”\n]+”/gu)].filter(q=>/\p{L}/u.test(q[0]));
 const inQuote=(m:RegExpMatchArray)=>quotes.some(q=>m.index!>q.index!&&end(m)<q.index!+q[0].length);
 const outside=amounts.filter(m=>!inQuote(m));
 const labeled=outside.filter(m=>/^r\$/iu.test(m[0])||/[ \t]reais?$/iu.test(m[0]));
 const isLeading=(m:RegExpMatchArray)=>/^(?:(?:eu|gastei|paguei|comprei|foi|custou|lance|lança|lançar|registre|registrar|lançamento|de)\s+)*$/iu.test(text.slice(0,m.index));
 const amount=labeled.length===1?labeled[0]:labeled.length===0?outside.find(isLeading):undefined;
 const reject={amount:undefined,ambiguous:true,numberedName:false};
 if(!amount)return reject;
 const other=outside.filter(m=>m!==amount);
 if(other.length===0)return {amount,ambiguous:false,numberedName:true};
 if(other.length!==1)return reject;
 const name=other[0];
 if(!/^\d{1,4}$/u.test(name[0])||!/^\s*[\p{L}]/u.test(text.slice(end(name))))return reject;
 const beforeName=text.slice(0,name.index);
 const place="(?:no|na|nos|nas|em|do|da)(?:\\s+(?:local|estabelecimento))?";
 let plausible=false;
 if(name.index!>=end(amount)){
  const gap=text.slice(end(amount),name.index);
  plausible=new RegExp("^\\s+"+place+"\\s+$","iu").test(gap)
    ||(labeled.length===1&&/^[ \t]+$/u.test(gap))
    ||(isLeading(amount)&&/^\s+$/u.test(gap)&&(/\r?\n/u.test(gap)||(/^\d+[.,]\d{1,2}$/u.test(amount[1])&&/^\p{L}/u.test(text.slice(end(name))))));
 }else if(labeled.length===1){
  plausible=/^\s*$/u.test(beforeName)||new RegExp("(?:^|\\s)"+place+"\\s+$","iu").test(beforeName);
  if(/(?:\be|\bou|\bmais|[+;/])\s*$/iu.test(text.slice(end(name),amount.index)))plausible=false;
 }
 return plausible?{amount,ambiguous:false,numberedName:true}:reject;
}

function parseTexto(texto: string, chosenAmount?:RegExpMatchArray, numberedName=false) {
  // "1.300" é milhar (1300); "1.300,00" também. "45.90" é decimal (45,90).
  const m = chosenAmount ?? texto.match(/(?:R\$\s*)?(-?\d[\d.,]*)/i);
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
  if(numberedName)resto=resto.replace(/^(?:local|estabelecimento)\s+(?=\d|["“])/iu,"");
  // categoria por nome exato ou sinônimo ("futebol" → Lazer)
  let categoria: string | null = null;
  let palavraCat = "";
  for (const [cat, sins] of Object.entries(SINONIMOS)) {
    const achado = sins.find((s) => new RegExp(`\\b${s}\\b`, "i").test(resto));
    if (achado) { categoria = cat; palavraCat = achado; break; }
    if (new RegExp(`\\b${cat.replace("/", "\\/")}\\b`, "i").test(resto)) { categoria = cat; palavraCat = cat; break; }
  }
  let loja = numberedName&&categoria==="Restaurante/Delivery"
    ?resto.replace(/(?:\s*[,;]\s*|\s+categoria\s*:?\s*)delivery\s*[.!]?$/iu,"").replace(/\s+restaurante\s*\/\s*delivery\s*[.!]?$/iu,"").replace(/\s+delivery\s*[.!]?$/u,"").trim()
    :resto;

  if (!loja) loja = palavraCat ? palavraCat.charAt(0).toUpperCase() + palavraCat.slice(1) : "Gasto manual";
  // semDescricao: sobrou só o número (ex.: "1.300" sozinho) — o bot não
  // sabe o que foi e precisa perguntar a descrição, nunca salvar lixo.
  const semDescricao = !resto;
  return { valor, loja: loja.slice(0, 60), categoria, data: new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }), semDescricao };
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

async function expenseWorkspace(userId:string,space?:string|null){
 if(space==="pessoal")return {ok:true,workspace:userId,couple:null};
 const result=await sb("workspace_members?user_id=eq."+encodeURIComponent(userId)+"&select=workspace_id&limit=2");
 if(!result.ok||!Array.isArray(result.data)||result.data.length>1)return {ok:false,workspace:null,couple:null};
 const couple=result.data[0]?.workspace_id||null;
 return {ok:true,workspace:space==="casal"?couple:couple?null:userId,couple};
}
async function readExpenseCards(userId:string,workspace:string,enforceNewExpense=true){
 try{
  // Membership first: this path never reads names/metadata in someone else's Pessoal.
  if(workspace!==userId){
   const membership=await sb("workspace_members?workspace_id=eq."+encodeURIComponent(workspace)+"&user_id=eq."+encodeURIComponent(userId)+"&select=user_id&limit=1");
   if(!membership.ok||!membership.data?.some(m=>m.user_id===userId))return null;
  }
  let allowed:Map<string,string>|null=null;
  if(enforceNewExpense){
   const policy=await sb("rpc/finance_bot_expense_cards","POST",{p_actor:userId,p_destination:workspace});
   if(!policy.ok)return null;
   if(policy.data?.mode==="restricted"){
    const cards=policy.data.cards;
    if(!Array.isArray(cards)||cards.some(c=>!c||typeof c.id!=="string"||!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(c.id)||typeof c.nome!=="string"))return null;
    allowed=new Map(cards.map(c=>[c.id,c.nome]));
    if(allowed.size!==cards.length)return null;
    if(!allowed.size)return [];
   }else if(policy.data?.mode!=="legacy")return null;
  }
  const only=allowed?"&id=in.("+[...allowed.keys()].map(encodeURIComponent).join(",")+")":"";
  const result=await sb("cartoes?workspace_id=eq."+encodeURIComponent(workspace)+only+"&select=id,nome,banco,workspace_id,fechamento_dia,vencimento_dia,rateio_avulsos_inicio_mes&order=nome.asc");
  if(!result.ok||!Array.isArray(result.data))return null;
  const rows=result.data.filter(c=>c?.id&&c.workspace_id===workspace&&String(c.nome||"").trim()&&
     (!allowed||allowed.get(c.id)===c.nome)&&
     !/^(outro|pix|dinheiro|boleto|debito automatico|nao identificado|nao se aplica)$/.test(normalizar(String(c.nome))));
  const byLabel=new Map<string,number>();
  for(const c of rows){const key=normalizar(c.nome);byLabel.set(key,(byLabel.get(key)||0)+1);}
  return rows.filter(c=>byLabel.get(normalizar(c.nome))===1);
 }catch{return null;}
}
async function draftUX(opts:any,dados:any,text:string,keyboard?:any){
 const patch=await sb("telegram_pendentes?id=eq."+opts.pendId+"&chat_id=eq."+opts.chatId+"&user_id=eq."+opts.userId,"PATCH",{dados});
 if(!patch.ok||!patch.data?.length){await send(opts.chatId,"Não consegui preparar esta etapa. Nenhum lançamento foi salvo.");return false;}
 if(opts.messageId)await tg("editMessageText",{chat_id:opts.chatId,message_id:opts.messageId,text,parse_mode:"HTML",reply_markup:keyboard});
 else await send(opts.chatId,text,keyboard);
 return true;
}
async function decideExpenseScope(opts:any,d:any){
 const state=await expenseWorkspace(opts.userId,d.fastSpace);
 if(!state.ok){await send(opts.chatId,"Não consegui verificar o espaço. Tente novamente; nada foi salvo.");return null;}
 if(state.workspace)return {...d,fastSpace:d.fastSpace==="casal"?"casal":"pessoal",expenseWorkspace:state.workspace};
 const revision=Number(d.scopeRevision||0)+1;
 const options=state.couple?[{text:"Pessoal",callback_data:"fsp:"+opts.pendId+":"+revision+".pessoal"},
   {text:"Casal",callback_data:"fsp:"+opts.pendId+":"+revision+".casal"}]:
   [{text:"Pessoal",callback_data:"fsp:"+opts.pendId+":"+revision+".pessoal"}];
 await draftUX(opts,{...d,fastReady:false,awaitingSpace:true,scopeRevision:revision},
  d.fastSpace==="casal"&&!state.couple?"Casal não está disponível. Escolha Pessoal ou cancele.":"Em qual espaço deseja lançar?",
  {inline_keyboard:[options,[{text:"Cancelar",callback_data:"cancel:"+opts.pendId}]]});
 return null;
}
async function chooseExpenseCard(opts:any,d:any,cards:any[]){
 const revision=Number(d.strictCardRevision||0)+1,available=cards.slice(0,24);
 const buttons=available.map((c,i)=>({text:String(c.nome),callback_data:"car:"+opts.pendId+":"+revision+"."+i}));
 const rows:any[]=[];
 let pair:typeof buttons=[];
 for(const button of buttons){
  if(button.text.length>=19||/^mercado pago(?:\s|$)/u.test(normalizar(button.text))){
   if(pair.length)rows.push(pair);
   pair=[];
   rows.push([button]);
  }else{
   pair.push(button);
   if(pair.length===2){rows.push(pair);pair=[];}
  }
 }
 if(pair.length)rows.push(pair);
 if(d.pagamento==="Débito")rows.push([{text:"Sem conta informada",callback_data:"car:"+opts.pendId+":"+revision+".none"}]);
 if(!available.length&&d.pagamento==="Crédito")rows.push([{text:"Cadastrar cartão no Finance",url:"https://finance.sodotarp.com.br/cartoes.html"},{text:"Tentar novamente",callback_data:"cfr:"+opts.pendId+":"+revision}]);
 rows.push([{text:"❌ Cancelar",callback_data:"cancel:"+opts.pendId}]);
 const prompt=available.length?"Qual cartão/conta?\n<b>"+escHtml(d.loja)+"</b> · "+botMoney(d.valor)+" · "+d.pagamento:
   "Nenhum cartão com nome único está cadastrado neste espaço. Para registrar Crédito, cadastre ou ajuste o cartão no Finance e depois tente de novo.";
 await draftUX(opts,{...d,cartao:null,cardId:null,cardWorkspace:null,strictCardRevision:revision,
  strictCardOptions:available.map(c=>({id:c.id,nome:c.nome})),awaitingCard:true,fastReady:false},prompt,{inline_keyboard:rows});
}

async function salvarLancamento(userId:string,workspaceId:string,d:any,categoria:string) {
 const pagamento=expensePaymentMethod(d.pagamento),access=await sb("rpc/finance_service_access","POST",{p_user:userId});
 const scope=await expenseWorkspace(userId,d.fastSpace);
 if(access.data!==true||!scope.ok||scope.workspace!==workspaceId)return {ok:false,status:403,data:{code:"expense_scope_invalid"}};
 if(!pagamento||!validExpenseAmount(d.valor)||!botExpenseDate(String(d.data||""))||!String(d.loja||"").trim()||String(d.loja).length>60||!CATEGORIAS.includes(categoria))
  return {ok:false,status:422,data:{code:"expense_values_invalid"}};
 if(d.lancamentoId){
  const existing=await sb("lancamentos?id=eq."+d.lancamentoId+"&workspace_id=eq."+encodeURIComponent(workspaceId)+"&select=id");
  if(!existing.ok||existing.data?.length)return existing;
 }
 let cartao=pagamento==="Débito"?"Não informado":"Não se aplica";
 if(pagamento==="Crédito"||(pagamento==="Débito"&&d.cardId)){
  const cards=await readExpenseCards(userId,workspaceId);
  const selected=d.cardWorkspace===workspaceId?cards?.find(c=>c.id===d.cardId&&c.nome===d.cartao):null;
  if(!selected)return {ok:false,status:422,data:{code:"expense_card_invalid"}};
  if(pagamento==="Crédito"&&(
    (quickInvoicePlan(d.data,selected)?.signature||null)!==(d.invoicePlan?.signature||null)||
    (selected.rateio_avulsos_inicio_mes||null)!==(d.invoiceSplitStart||null)))
   return {ok:false,status:409,data:{code:"expense_cycle_changed"}};
  cartao=selected.nome;
 }
 const nome=await nomeUsuario(userId);
 return await sb("lancamentos","POST",[{
  id:d.lancamentoId||crypto.randomUUID(),workspace_id:workspaceId,user_id:userId,
  data:d.data,hora:d.hora||"",pessoa:nome,origem:"Telegram",pagamento,local:d.loja,valor:d.valor,cartao,categoria,kind:"expense"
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
 return c.classe==="Fixa"||mes===(c.inicio_mes||mes)||Boolean(c.recorrencia_variavel_desde&&mes>=c.recorrencia_variavel_desde);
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
 if(c.recorrencia_variavel_desde&&mes>=c.recorrencia_variavel_desde){const value=c.valores_mensais?.[mes];return typeof value==="number"&&Number.isFinite(value)&&value>0?value:null;}

 if(c.categoria==="Única"&&c.classe==="Fixa"){
  const values=c.valores_fixos_vigencias||{};
  const m=Object.keys(values).filter(k=>/^\d{4}-(0[1-9]|1[0-2])$/.test(k)&&k>=c.inicio_mes&&k<=mes&&Number.isFinite(values[k])&&values[k]>0).sort().at(-1);
  if(m)return values[m];
 }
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
 const candidates=q.data.filter(c=>c.compra_lancamento_id!==pendId&&(contaValeNoMesAutoBot(c,mes)||paid.data?.some(p=>p.conta_id===c.id))&&Math.round((botAmount(c,mes)??0)*100)===Math.round(Number(d.valor)*100)&&accountMatchName(c.descricao)===accountMatchName(d.loja));
 if(!candidates.length)return false;
 const dados={...d,lancamentoId:pendId,vinculoConta:true,vinculoWorkspace:workspaceId,vinculoCandidates:candidates.map(c=>c.id)};
 const saved=await sb("telegram_pendentes?id=eq."+pendId,"PATCH",{dados});
 if(!saved.ok){await send(chatId,"Gasto salvo. Não consegui abrir a revisão da conta; confira em Contas a pagar.");return true;}
 const buttons=candidates.map((c,i)=>[{text:("É o pagamento de "+c.descricao).slice(0,60),callback_data:"vinc:"+pendId+":"+i}]);
 buttons.push([{text:"É outro gasto",callback_data:"vinc:"+pendId+":outro"}]);
 const text="Gasto já salvo: <b>"+escHtml(d.loja)+"</b> — "+Number(d.valor).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})+ "."+savedInvoiceText(d)+"\n\nEncontrei conta(s) com o mesmo nome, valor e mês. Este gasto é o pagamento de qual conta?\n\nSe confirmar, dou baixa sem criar outro lançamento. Se for outro gasto, os dois valores serão considerados separadamente.";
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

// Legacy buttons from messages created before the unified account wizard.
async function criarContaDoBot(chatId:number,pendId:string,d:any){
  const result=await sb(`telegram_pendentes?id=eq.${pendId}&chat_id=eq.${chatId}&select=*`);
  const row=result.data?.[0];if(!row)return;
  await startAccountFromExpense(chatId,{...row,dados:{...d,lancadoEm:d.lancadoEm||d.vinculoWorkspace}},d.contaTipo==="parcelada");
}

// Cartões/contas que o bot oferece quando o pagamento foi no cartão
// e o usuário ainda não cadastrou os dele: só nomes genéricos de banco —
// nunca os cartões de outro usuário.
const EXPENSE_PAYMENT_FORMS=["Pix","Crédito","Débito","Dinheiro","Boleto","Débito automático"];
function expensePaymentMethod(value:unknown){
 const n=normalizar(String(value||""));
 return EXPENSE_PAYMENT_FORMS.find(method=>normalizar(method)===n)||null;
}
function validExpenseAmount(value:unknown){
 return typeof value==="number"&&Number.isFinite(value)&&value>0&&value<=999999999&&Math.abs(Math.round(value*100)-value*100)<0.0001;
}

// Cartões cadastrados pelo usuário na aba Cartões do app (tabela cartoes).
async function carregarCartoes(userId:string,workspace?:string,novaDespesa=false){
 const ws=workspace||userId;
 if(ws!==userId&&(await expenseWorkspace(userId,"casal")).workspace!==ws)return [];
 return (await readExpenseCards(userId,ws,novaDespesa)||[]).map(c=>c.nome);
}

// Depois da categoria: se o pagamento não foi lido com certeza da nota,
// pergunta como foi pago; se foi no cartão, pergunta qual cartão/conta;
// só então pergunta o espaço (concluirLancamento).
async function proximoPasso(opts: { chatId: number; messageId?: number; pendId: string; userId: string; dados: { valor: number; data: string; hora?: string; loja: string; pagamento?: string; pagamentoCerto?: boolean; cartao?: string }; categoria: string }) {
  const d = opts.dados;
  if(!(d as any).fastEntry&&await reviewExpenseName(opts.chatId,opts.pendId,d,opts.categoria,opts.messageId))return;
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
  const data:any={...d,categoria:opts.categoria,fastEntry:true};
  if(!validExpenseAmount(data.valor)||!botExpenseDate(String(data.data||""))||!String(data.loja||"").trim()||!CATEGORIAS.includes(data.categoria)){
   await send(opts.chatId,"Confira valor, categoria, descrição e data do gasto. Nada foi salvo.");return;
  }
  const method=data.pagamentoCerto?expensePaymentMethod(data.pagamento):null;
  if(!method){
   const cardType=data.paymentCardType||normalizar(data.pagamento||"")==="cartao";
   const icons:any={"Débito":"💳 Débito","Crédito":"💳 Crédito","Dinheiro":"💵 Dinheiro","Pix":"📱 Pix","Boleto":"Boleto","Débito automático":"Débito automático"};
   const options=cardType?["Débito","Crédito"]:["Débito","Crédito","Dinheiro","Pix","Boleto","Débito automático"];
   const choices=options.map(value=>({text:icons[value],callback_data:"pag:"+opts.pendId+":"+value}));
   const rows:any[]=[];for(let i=0;i<choices.length;i+=2)rows.push(choices.slice(i,i+2));
   rows.push([{text:"❌ Cancelar",callback_data:"cancel:"+opts.pendId}]);
   await draftUX(opts,{...data,pagamento:null,pagamentoCerto:false,paymentCardType:cardType,awaitingPayment:true,fastReady:false},
       (cardType?"Foi Crédito ou Débito?":"Como foi o pagamento?")+"\n<b>"+escHtml(data.loja)+"</b> · "+botMoney(data.valor),{inline_keyboard:rows});
   return;
  }
  const scoped=await decideExpenseScope(opts,{...data,pagamento:method});
  if(!scoped)return;
  if(method==="Crédito"||method==="Débito"){
   const cards=await readExpenseCards(opts.userId,scoped.expenseWorkspace);
   if(cards===null){await send(opts.chatId,"Não consegui conferir os cartões deste espaço. Nada foi salvo. Tente de novo com /novo.");return;}
   const selected=scoped.cardWorkspace===scoped.expenseWorkspace?cards.find(c=>c.id===scoped.cardId&&c.nome===scoped.cartao):null;
   if(selected){
    scoped.invoicePlan=method==="Crédito"?quickInvoicePlan(scoped.data,selected):null;
     scoped.invoiceSplitStart=method==="Crédito"?selected.rateio_avulsos_inicio_mes||null:null;
   }else if(method==="Crédito"||(!scoped.debitNoCard&&cards.length)){
    await chooseExpenseCard(opts,scoped,cards);return;
   }else{
    scoped.cardId=null;scoped.cardWorkspace=null;scoped.cartao=null;scoped.debitNoCard=true;
   }
  }else{
   scoped.cardId=null;scoped.cardWorkspace=null;scoped.cartao=null;
  }
  if(method!=="Crédito"){scoped.invoicePlan=null;scoped.invoiceSplitStart=null;}
  await reviewQuickExpense({...opts,dados:scoped});
}
const botToday=()=>new Date().toLocaleDateString("en-CA",{timeZone:"America/Sao_Paulo"});
const botMoney=(v:number)=>Number(v).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
function botMonth(text:string,base=botToday().slice(0,7)){
 const t=normalizar(text),year=Number(base.slice(0,4)),current=Number(base.slice(5));
 if(t==="este mes"||t==="mes atual")return base;
 if(t==="proximo mes"){const d=new Date(year,current,1);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");}
 let m=text.trim().match(/^(\d{4})-(\d{2})$/);
 if(m)return Number(m[2])>=1&&Number(m[2])<=12?m[1]+"-"+m[2]:null;
 m=text.trim().match(/^(\d{1,2})\/(\d{4})$/);
 if(m)return Number(m[1])>=1&&Number(m[1])<=12?m[2]+"-"+m[1].padStart(2,"0"):null;
 const months=["janeiro","fevereiro","marco","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
 const match=t.match(/^([a-z]+|\d{1,2})(?: de)?(?: (\d{4}))?$/);if(!match)return null;
 const number=/^\d+$/.test(match[1])?Number(match[1]):months.findIndex(n=>n===match[1]||n.slice(0,3)===match[1])+1;
 if(number<1||number>12)return null;
 return String(match[2]||year+(number<current?1:0))+"-"+String(number).padStart(2,"0");
}
function botExpenseDate(text:string){
 if(normalizar(text)==="hoje")return botToday();
 let iso=text.trim();const m=iso.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);if(m)iso=m[3]+"-"+m[2]+"-"+m[1];
 if(!/^\d{4}-\d{2}-\d{2}$/.test(iso))return null;
 const d=new Date(iso+"T12:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===iso&&iso<=botToday()?iso:null;
}
function wizardChoice(d:any,token:string){
 const [revision,index]=token.split(".");
 if(revision!==String(d.wizardRevision)||!/^\d+$/.test(index||""))return null;
 return d.wizardChoices?.[Number(index)]?.value??null;
}
const BOT_PAYMENT_FORMS=["Pix","Boleto","Crédito","Débito","Débito automático","Dinheiro","Outro"];
function parseQuickAccount(text:string){
 const raw=text.replace(/^\/parcelada(?:@\w+)?\s*/i,"");
 const installments=raw.match(/\b([1-9]\d{0,2})\s*(?:x\b|parcelas?\b)/i);
 if(!installments)return null;
 // "3x de 60" é valor por parcela: não interpretar como total da compra.
 if(/\b\d+\s*x\s*de\s*\d/i.test(raw))return null;
 const start=raw.match(/(?:come[cç]a|inicia|primeiro pagamento|primeira parcela|a partir)(?:r)?\s*(?:em|de)?\s+([^,;]+)/i);
 let inicio=null,dia=null;
 if(start){
  const full=start[1].trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if(full){const iso=full[3]+"-"+full[2].padStart(2,"0")+"-"+full[1].padStart(2,"0"),date=new Date(iso+"T12:00:00Z");if(Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===iso){inicio=iso.slice(0,7);dia=Number(full[1]);}}
  else inicio=botMonth(start[1].trim());
 }
 let base=raw.replace(installments[0],"");if(start)base=base.replace(start[0],"");
 base=base.replace(/[,;]+/g," ").replace(/\s+/g," ").trim();
 const parsed=parseTexto(base);if(!parsed||parsed.semDescricao||!parsed.valor)return null;
 return {total:parsed.valor,descricao:parsed.loja,categoria:parsed.categoria||"Outros",parcelas:Number(installments[1]),inicio,dia};
}
async function wizardPrompt(chatId:number,row:any,d:any,step:string,prompt:string,choices:any[]=[]){
 const revision=Number(d.wizardRevision||0)+1;
 const next={...d,fixedWizard:true,wizardVersion:2,step,wizardRevision:revision,wizardChoices:[...choices,{label:"Cancelar cadastro",value:"/cancelar"}]};
 const saved=await sb(`telegram_pendentes?id=eq.${row.id}&user_id=eq.${row.user_id}&chat_id=eq.${chatId}`,"PATCH",{dados:next,expira:new Date(Date.now()+30*60000).toISOString()});
 if(!saved.ok){await send(chatId,"Não consegui preparar esta etapa. Tente novamente; nada novo foi salvo.");return;}
 const buttons=choices.map((c,i)=>({text:String(c.label).slice(0,60),callback_data:`wiz:${row.id}:${revision}.${i}`}));
 const lines=[];for(let i=0;i<buttons.length;i+=2)lines.push(buttons.slice(i,i+2));
 lines.push([{text:"Cancelar cadastro",callback_data:`wiz:${row.id}:${revision}.${choices.length}`}]);
 await send(chatId,prompt+"\n\nVocê pode tocar nos botões ou digitar.",{inline_keyboard:lines});
}
async function wizardReview(chatId:number,row:any,d:any){
 const n=d.parcelada?Number(d.parcelas):1,cents=Math.round(Number(d.total)*100),first=Math.floor(cents/n),last=cents-first*(n-1);
 const schedule=d.parcelada?`${n} parcela(s) de ${botMoney(first/100)}`+(last!==first?`; última ${botMoney(last/100)}`:""):
   d.classe==="Fixa"?"Repete mensalmente, sem prazo final":"Conta única no mês escolhido";
 const expense=d.fromExpenseId?"Gasto já registrado em "+d.dataGasto.split("-").reverse().join("/")+"; não será criado outro.":
   d.registrar?"Registrar o gasto total em "+d.dataGasto.split("-").reverse().join("/")+"; parcelas não repetem o gasto.":"Somente contas a pagar. Nenhum gasto será lançado agora.";
 await wizardPrompt(chatId,row,d,"confirmar",`Confira antes de salvar:\n<b>${escHtml(d.descricao)}</b>\nTotal: <b>${botMoney(d.total)}</b>\n${schedule}\nPrimeiro pagamento: ${d.inicio.slice(5)+"/"+d.inicio.slice(0,4)} · dia ${d.dia}\nEspaço: ${d.espaco==="casal"?"Casal":"Pessoal"}\nClasse: ${d.classe} · Categoria: ${escHtml(d.categoria||"Outros")}\nOnde paga: ${escHtml(d.conta_pagamento||"Outro")} · Banco: ${escHtml(d.banco||"A definir")}\nForma: ${escHtml(d.forma_pagamento||"A definir")}`+
  (d.espaco==="casal"?`\nSua parte: ${d.split_pct??50}%`:"")+"\n\n"+expense,
  [{label:"Confirmar cadastro",value:"confirmar"},{label:"Ajustar dados",value:"ajustar"}]);
}
function wizardCreatesCardExpense(d:any){
 return Boolean(d.parcelada&&d.registrar&&!d.fromExpenseId&&!d.linkExisting);
}
async function wizardNeedsCard(userId:string,d:any):Promise<boolean|null>{
 if(d.forma_pagamento==="Crédito")return true;
 if(!wizardCreatesCardExpense(d)||d.forma_pagamento!=="Débito"||
    /^(outro|nao informado|nao se aplica|)$/.test(normalizar(d.conta_pagamento||"")))return false;
 try{
  const policy=await sb("rpc/finance_bot_expense_cards","POST",{p_actor:userId,p_destination:d.workspace});
  if(!policy.ok||!["legacy","restricted"].includes(policy.data?.mode))return null;
  return policy.data.mode==="restricted";
 }catch{return null;}
}
async function wizardNext(chatId:number,row:any,d:any){
  if(!d.descricao){await wizardPrompt(chatId,row,d,"descricao","Qual é a descrição? Ex.: Academia ou C&A Jeans.");return;}
 if(!d.total){await wizardPrompt(chatId,row,d,"valor",d.parcelada?"Qual o valor TOTAL da compra? Ex.: 180 ou 180,00. Eu divido nas parcelas.":"Qual é o valor mensal? Ex.: 150 ou 150,00.");return;}
 if(d.parcelada&&!d.parcelas){await wizardPrompt(chatId,row,d,"parcelas",`Total: ${botMoney(d.total)}. Em quantas parcelas será dividido?`,[1,2,3,6,10,12].map(n=>({label:n+"x",value:String(n)})));return;}
 if(!d.inicio){await wizardPrompt(chatId,row,d,"inicio","Quando começa o pagamento? Pode digitar 01/2027, janeiro ou a data completa 10/01/2027.",[{label:"Este mês",value:"este mês"},{label:"Próximo mês",value:"próximo mês"}]);return;}
 if(!d.dia){await wizardPrompt(chatId,row,d,"dia","Qual é o dia do vencimento? Informe de 1 a 31.",[5,10,15,20,25].map(n=>({label:"Dia "+n,value:String(n)})));return;}
 if(!d.workspace){
  const casal=await casalWorkspaceId(row.user_id);
  if(!casal){d.workspace=row.user_id;d.espaco="pessoal";}
  else{await wizardPrompt(chatId,row,d,"espaco","Onde cadastrar?",[{label:"Pessoal",value:"pessoal"},{label:"Casal",value:"casal"}]);return;}
 }
 if(d.parcelada&&!d.fromExpenseId&&d.registrar===undefined){
  await wizardPrompt(chatId,row,d,"registrar",`O valor total de ${botMoney(d.total)} também deve entrar em Despesas no mês da compra?\nOs pagamentos começam em ${d.inicio.slice(5)+"/"+d.inicio.slice(0,4)}.`,
   [{label:"Registrar compra também",value:"sim"},{label:"Só contas a pagar",value:"não"}]);return;
 }
 if(!d.conta_pagamento){
  const choices=[...new Set([...(await carregarCartoes(row.user_id,d.workspace,wizardCreatesCardExpense(d))),"Outro"])];
  await wizardPrompt(chatId,row,d,"pagamento","Onde será pago? Escolha uma conta já cadastrada ou digite o nome.",choices.slice(0,24).map(n=>({label:n,value:n})));return;
 }
 if(!d.forma_pagamento){await wizardPrompt(chatId,row,d,"forma","Como será o pagamento?",BOT_PAYMENT_FORMS.map(n=>({label:n,value:n})));return;}
 if(d.registrar&&!expensePaymentMethod(d.forma_pagamento)){
  await wizardPrompt(chatId,row,{...d,forma_pagamento:""},"forma","Para registrar o gasto, confirme a forma de pagamento.",EXPENSE_PAYMENT_FORMS.map(n=>({label:n,value:n})));return;
 }
 const verifyWizardCard=await wizardNeedsCard(row.user_id,d);
 if(verifyWizardCard===null){await send(chatId,"Não consegui conferir os cartões deste espaço. Tente de novo; nada foi salvo.");return;}
 if(verifyWizardCard){
  const cards=await readExpenseCards(row.user_id,d.workspace,wizardCreatesCardExpense(d));
  if(cards===null){await send(chatId,"Não consegui conferir os cartões deste espaço. Tente de novo; nada foi salvo.");return;}
  const selected=cards?.find(c=>normalizar(c.nome)===normalizar(d.conta_pagamento));
  if(!selected){
   const options=(cards||[]).slice(0,24).map(c=>({label:c.nome,value:c.nome}));
   await wizardPrompt(chatId,row,{...d,conta_pagamento:"",creditCardId:null},"pagamento",
    options.length?"Escolha um dos cartões disponíveis neste espaço.":"Nenhum cartão está disponível para esta escolha. Revise a forma de pagamento.",options);
   return;
  }
  d.conta_pagamento=selected.nome;d.banco=selected.banco||"";d.creditCardId=selected.id;
 }else d.creditCardId=null;
 delete d.returnToReview;
 await wizardReview(chatId,row,d);
}
async function wizardBank(userId:string,label:string,workspace?:string,novaDespesa=false){
 if(!workspace)return "";
 const workspaceCheck=await expenseWorkspace(userId,workspace===userId?"pessoal":"casal");
 if(!workspaceCheck.ok||workspaceCheck.workspace!==workspace)return "";
 const cards=await readExpenseCards(userId,workspace,novaDespesa);
 return String(cards?.find(c=>normalizar(c.nome)===normalizar(label))?.banco||"");
}
function wizardAccount(row:any,d:any){
 const n=d.parcelada?Number(d.parcelas):1,cents=Math.round(Number(d.total)*100);
 return {id:row.id,workspace_id:d.workspace,user_id:row.user_id,descricao:d.descricao,classe:d.classe||(d.parcelada?"Extra":"Fixa"),
  categoria:d.parcelada?"Parcelado":"Única",categoria_gasto:d.categoria||"Outros",conta_pagamento:d.conta_pagamento||"Outro",banco:d.banco||"",forma_pagamento:d.forma_pagamento||"",dia_vencimento:Number(d.dia),
  valor_total:cents/100,parcelas:n,parcelas_total:n,valor_parcela:(d.parcelada?Math.floor(cents/n):cents)/100,
  inicio_mes:d.inicio,ativa:true,split_user_id:d.espaco==="casal"?row.user_id:null,split_pct:d.split_pct??50,
  data_gasto:d.parcelada&&(d.registrar||d.fromExpenseId)?d.dataGasto:null,
  compra_lancamento_id:d.parcelada?(d.fromExpenseId||d.linkExisting||null):null};
}
async function wizardSave(chatId:number,row:any,d:any){
 const access=await sb("rpc/finance_service_access","POST",{p_user:row.user_id});
 if(access.data!==true){await send(chatId,"Confira seu acesso e os Termos no app. O rascunho foi mantido.");return;}
 const scope=await expenseWorkspace(row.user_id,d.espaco);
 if(!scope.ok||!d.workspace||scope.workspace!==d.workspace){await send(chatId,"O espaço selecionado não está mais disponível. O cadastro não foi salvo.");return;}
 if(!validExpenseAmount(d.total)||!Number.isInteger(Number(d.dia))||d.dia<1||d.dia>31||!botMonth(d.inicio)||
   (d.parcelada&&(!Number.isInteger(d.parcelas)||d.parcelas<1||d.parcelas>600||Math.round(d.total*100)<d.parcelas))){await send(chatId,"Confira total, parcelas e vencimento. Use Ajustar dados.");return;}
 if((d.registrar||d.fromExpenseId)&&(!botExpenseDate(String(d.dataGasto||""))||d.dataGasto.slice(0,7)>d.inicio)){
  delete d.inicio;await send(chatId,"O pagamento deve começar no mês do gasto ou depois.");await wizardNext(chatId,row,d);return;
 }
 const already=await sb(`contas?id=eq.${row.id}&workspace_id=eq.${d.workspace}&select=id`);
 if(!already.ok){await send(chatId,"Não consegui verificar o cadastro. O rascunho foi mantido.");return;}
 if(already.data?.length){await sb(`telegram_pendentes?id=eq.${row.id}&user_id=eq.${row.user_id}`,"DELETE");await send(chatId,"Esse cadastro já foi salvo. Não criei outra conta nem outro gasto.");return;}
 if(!BOT_PAYMENT_FORMS.includes(d.forma_pagamento)||(d.registrar&&!expensePaymentMethod(d.forma_pagamento))){await send(chatId,"Escolha uma forma de pagamento antes de confirmar.");return;}
 const verifyWizardCard=await wizardNeedsCard(row.user_id,d);
 if(verifyWizardCard===null){await send(chatId,"Não consegui conferir os cartões deste espaço. Tente de novo; nada foi salvo.");return;}
 if(verifyWizardCard){
  const cards=await readExpenseCards(row.user_id,d.workspace,wizardCreatesCardExpense(d));
  if(cards===null){await send(chatId,"Não consegui conferir os cartões deste espaço. Tente de novo; nada foi salvo.");return;}
  if(!cards?.some(c=>c.id===d.creditCardId&&c.nome===d.conta_pagamento)){
   await send(chatId,"O cartão não está mais disponível. Escolha de novo; o cadastro não foi salvo.");
   await wizardNext(chatId,row,{...d,creditCardId:null,conta_pagamento:""});return;
  }
 }
 const records=await sb(`contas?workspace_id=eq.${d.workspace}&select=*`);
 if(!records.ok){await send(chatId,"Não consegui conferir possíveis duplicidades. Tente novamente.");return;}
 const candidate=wizardAccount(row,d);
 const duplicates=(records.data||[]).filter(c=>c.id!==row.id&&(accountMatchName(c.descricao)===accountMatchName(d.descricao)||
  (Math.round(Number(c.valor_parcela)*100)===Math.round(candidate.valor_parcela*100)&&Number(c.dia_vencimento)===d.dia)));
 if(duplicates.length&&!d.duplicateConfirmed){
  await wizardPrompt(chatId,row,d,"duplicate",`Há ${duplicates.length} cadastro(s) parecido(s) neste espaço.\n`+duplicates.slice(0,3).map(c=>escHtml(c.descricao)+" · "+botMoney(c.valor_parcela)+" · dia "+c.dia_vencimento).join("\n")+"\n\nQuer cadastrar outra conta mesmo assim? Isso acrescenta outro compromisso.",[{label:"Cadastrar outra mesmo assim",value:"confirmar duplicação"},{label:"Revisar dados",value:"ajustar"}]);return;
 }
 if(candidate.compra_lancamento_id){
  const exp=await sb(`lancamentos?id=eq.${candidate.compra_lancamento_id}&workspace_id=eq.${d.workspace}&select=id,data,local,valor,kind`);
  const tx=exp.data?.[0];
  if(!exp.ok||!tx||(tx.kind&&tx.kind!=="expense")||tx.data!==d.dataGasto||tx.local.trim().toLowerCase()!==d.descricao.trim().toLowerCase()||Math.round(Number(tx.valor)*100)!==Math.round(d.total*100)){
   await send(chatId,"O gasto original mudou ou não está disponível. Confira no app; não criei outro gasto.");return;
  }
  if((records.data||[]).some(c=>c.compra_lancamento_id===candidate.compra_lancamento_id)){
   await send(chatId,"Este gasto já tem um cadastro de parcelas. Confira Despesas mensais no app; não vou duplicar o pagamento.");return;
  }
 }else if(candidate.data_gasto){
  const exp=await sb(`lancamentos?workspace_id=eq.${d.workspace}&data=eq.${d.dataGasto}&valor=eq.${d.total}&kind=eq.expense&select=id,local`);
  if(!exp.ok){await send(chatId,"Não consegui conferir os gastos existentes. Tente novamente.");return;}
  const matches=(exp.data||[]).filter(t=>String(t.local).trim().toLowerCase()===d.descricao.trim().toLowerCase());
  if(matches.length>1){await send(chatId,"Há vários gastos iguais nesta data. Confira os registros no app antes de vincular parcelas.");return;}
  if(matches.length===1){
   d.pendingExpenseId=matches[0].id;await wizardPrompt(chatId,row,d,"link",`Já existe um gasto de ${botMoney(d.total)} com esse nome e data. Vincular as parcelas a ele, sem criar outro gasto?`,[{label:"Vincular gasto existente",value:"vincular"},{label:"Revisar dados",value:"ajustar"}]);return;
  }
 }
 if(candidate.data_gasto&&!candidate.compra_lancamento_id&&verifyWizardCard){
  const cards=await readExpenseCards(row.user_id,d.workspace,true);
  if(!cards?.some(c=>c.id===d.creditCardId&&c.nome===d.conta_pagamento)){
   await send(chatId,"O cartão não pôde ser confirmado. Revise ou tente novamente. Nada foi salvo.");return;
  }
 }
 const saved=await sb("contas","POST",[candidate]);
 if(!saved.ok){
  const check=await sb(`contas?id=eq.${row.id}&workspace_id=eq.${d.workspace}&select=id`);
  if(!check.ok||!check.data?.length){await send(chatId,"Não consegui confirmar a gravação. O rascunho foi mantido. Confira o app antes de tentar novamente.");return;}
 }
 await sb(`telegram_pendentes?id=eq.${row.id}&user_id=eq.${row.user_id}&chat_id=eq.${chatId}`,"DELETE");
 await send(chatId,`✅ Cadastro salvo no ${d.espaco==="casal"?"Casal":"Pessoal"}: <b>${escHtml(d.descricao)}</b>.\nTotal: ${botMoney(d.total)}`+
  (d.parcelada?` · ${d.parcelas}x de ${botMoney(candidate.valor_parcela)} (eventual ajuste de centavos na última)`:" por mês, se Fixa")+
  `\nPagamentos a partir de ${d.inicio.slice(5)+"/"+d.inicio.slice(0,4)}, dia ${d.dia}.\n`+
  (candidate.data_gasto?"O gasto fica na data da compra; as baixas não contam o valor novamente.":d.fromExpenseId?"O gasto anterior foi preservado. Confirme o pagamento em Contas a pagar.":"Só a previsão foi cadastrada; nenhuma despesa foi lançada automaticamente.")+"\nVocê pode continuar enviando novos gastos.");
}
async function startAccountFromExpense(chatId:number,row:any,parcelada:boolean){
 const old=row.dados,ws=old.lancadoEm||old.vinculoWorkspace;
 if(!ws){await send(chatId,"Abra um novo cadastro pelo menu usando /fixa ou /parcelada.");return;}
 const d={fixedWizard:true,wizardVersion:2,descricao:old.loja,total:Number(old.valor),categoria:old.categoria||"Outros",parcelada,classe:parcelada?"Extra":"Fixa",
  workspace:ws,espaco:ws===row.user_id?"pessoal":"casal",fromExpenseId:old.lancamentoId||row.id,dataGasto:old.data,
  conta_pagamento:old.cartao&&!/Não se aplica|Não identificado|Pix\/Dinheiro/i.test(old.cartao)?old.cartao:"",banco:BOT_PAYMENT_FORMS.includes(bancoDoGasto(old))?"":bancoDoGasto(old),forma_pagamento:BOT_PAYMENT_FORMS.includes(old.pagamento)?old.pagamento:"",split_pct:50};
 await wizardNext(chatId,row,d);
}
async function cancelCurrentDraft(chatId:number,userId:string,sourceDate?:number,expectedId?:string):Promise<string>{
 const scope="chat_id=eq."+chatId+"&user_id=eq."+encodeURIComponent(userId);
 const current=await sb("telegram_pendentes?"+scope+"&order=created_at.desc&limit=1&select=id,dados,expira,created_at");
 const retry="Não consegui cancelar agora. Tente novamente; os registros já salvos não foram alterados pelo cancelamento.";
 if(!current.ok)return retry;
 const row=current.data?.[0];
 if(expectedId&&row?.id!==expectedId)return "Esse botão é de uma conversa anterior. O rascunho atual não foi alterado.";
 const sentAt=Number(sourceDate);
 if(!row||row.dados?.cancelled||new Date(row.expira)<=new Date()||
    (sentAt>0&&Math.floor(new Date(row.created_at).getTime()/1000)>sentAt))
   return "Não há um rascunho em andamento para cancelar.";
 // Preserve the latest row as an expired placeholder, so cancellation, retries
 // and stale buttons do not reveal an earlier draft or undo a saved record.
 const revisionFields=["fastRevision","fastReady","wizardRevision","nameConfirmed","savedExpense"];
 // Compare flow flags only: don't place descriptions or amounts in URLs.
 const guards=revisionFields.map(key=>typeof row.dados?.[key]==="boolean"||typeof row.dados?.[key]==="number"
   ?"&dados->>"+key+"=eq."+row.dados[key]:"&dados->>"+key+"=is.null").join("");
 const canceled=await sb("telegram_pendentes?"+scope+"&id=eq."+row.id+"&expira=eq."+encodeURIComponent(row.expira)+"&dados->>cancelled=is.null"+guards,"PATCH",{
  dados:{cancelled:true},expira:new Date(0).toISOString()
 });
 if(!canceled.ok)return retry;
 if(!canceled.data?.length)return "A conversa mudou. Confira a última mensagem antes de tentar cancelar novamente.";
 return "Rascunho cancelado. O que já foi salvo foi preservado.";
}
async function fixedWizard(chatId:number,userId:string,text:string,expectedId?:string):Promise<boolean>{
 const quick=directionOrInstallmentHint(text)?null:parseQuickAccount(text);
 const starting=text.match(/^\/(fixa|parcelada)(?:@\w+)?(?:\s+([\s\S]+))?$/i);
 const found=await sb(`telegram_pendentes?chat_id=eq.${chatId}&user_id=eq.${userId}&order=created_at.desc&limit=1&select=*`);
 if(!found.ok)return false;
 let row=found.data?.[0];
 if(starting||quick){
  const parsed=starting?.[2]?parseTexto(starting[2]):null,id=crypto.randomUUID();
  const parcelada=!!quick||starting?.[1].toLowerCase()==="parcelada";
  const d={fixedWizard:true,wizardVersion:2,parcelada,classe:parcelada?"Extra":"Fixa",categoria:parsed?.categoria||"Outros",descricao:parsed&&!parsed.semDescricao?parsed.loja:null,total:parsed?.valor||null,split_pct:50,forma_pagamento:"",...(quick||{})};
  const saved=await sb("telegram_pendentes","POST",[{id,chat_id:chatId,user_id:userId,dados:d}]);
  if(!saved.ok){await send(chatId,"Não consegui iniciar o cadastro. Tente novamente.");return true;}
  row={...saved.data?.[0],id,user_id:userId,chat_id:chatId,dados:d};await wizardNext(chatId,row,d);return true;
 }
 if(expectedId&&row?.id!==expectedId){await send(chatId,"Use a última conversa do cadastro; esse botão é de um rascunho anterior.");return true;}
 if(!row?.dados?.fixedWizard)return false;
 if(new Date(row.expira)<=new Date()){
  await sb(`telegram_pendentes?id=eq.${row.id}&user_id=eq.${userId}`,"DELETE");
  return false;
 }
 if(/^\/?cancelar$/i.test(text)){await send(chatId,await cancelCurrentDraft(chatId,userId,undefined,row.id));return true;}
 const d={...row.dados};d.classe=d.classe||(d.parcelada?"Extra":"Fixa");d.categoria=d.categoria||"Outros";d.inicio=d.inicio||(!d.parcelada&&d.step==="confirmar"?botToday().slice(0,7):null);
 const step=d.step;
 const invalid=async(message:string)=>{await send(chatId,message+"\nUse os botões da última pergunta ou envie /cancelar.");return true;};
 if(text==="ajustar"){
  const choices=[{label:"Categoria",value:"edit:categoria"},{label:"Classe",value:"edit:classe"},{label:"Primeiro pagamento",value:"edit:inicio"},{label:"Vencimento",value:"edit:dia"},{label:"Conta / banco",value:"edit:pagamento"},{label:"Forma de pagamento",value:"edit:forma"}];
  if(d.parcelada)choices.push({label:"Parcelas",value:"edit:parcelas"});
  if(!d.fromExpenseId)choices.push({label:"Descrição",value:"edit:descricao"},{label:"Valor",value:"edit:valor"});
  if(d.parcelada&&!d.fromExpenseId)choices.push({label:"Registrar gasto?",value:"edit:registrar"});
  if(d.registrar&&!d.fromExpenseId)choices.push({label:"Data do gasto",value:"edit:data"});
  if(d.espaco==="casal")choices.push({label:"Divisão do Casal",value:"edit:split"});
  await wizardPrompt(chatId,row,d,"ajustar","O que deseja ajustar?",choices);return true;
 }
 if(step==="ajustar"&&text.startsWith("edit:")){
  const field=text.slice(5);d.returnToReview=true;d.duplicateConfirmed=false;delete d.linkExisting;
  const prompts:any={descricao:"Qual é a descrição correta?",valor:"Qual é o valor TOTAL correto?",parcelas:"Quantas parcelas no total?",inicio:"Em qual mês começa o pagamento? Ex.: janeiro ou 01/2027.",dia:"Qual é o dia do vencimento (1 a 31)?",categoria:"Escolha a categoria.",classe:"Escolha a classe.",pagamento:"Onde será pago? Escolha ou digite a conta/banco.",forma:"Qual é a forma de pagamento?",registrar:"Registrar também o valor total em Despesas?",data:"Qual a data do gasto? Use DD/MM/AAAA ou hoje.",split:"Qual sua parte no Casal, de 0 a 100%? A outra pessoa fica com o restante."};
  if(!prompts[field])return invalid("Escolha uma opção da lista.");
  const choices=field==="forma"?BOT_PAYMENT_FORMS.map(n=>({label:n,value:n})):field==="categoria"?CATEGORIAS.map(c=>({label:c,value:c})):field==="classe"?["Fixa","Variável","Extra"].map(c=>({label:c,value:c})):field==="registrar"?[{label:"Registrar compra",value:"sim"},{label:"Só contas",value:"não"}]:field==="pagamento"?(await carregarCartoes(userId,d.workspace,wizardCreatesCardExpense(d))).slice(0,24).map(c=>({label:c,value:c})):[];
  await wizardPrompt(chatId,row,d,field,prompts[field],choices);return true;
 }
 if(step==="descricao"){if(!text.trim()||text.length>200)return invalid("Use uma descrição de até 200 caracteres.");d.descricao=text.trim();}
 else if(step==="valor"){const n=numeroSolto(text);if(n===null||n>999999999)return invalid("Informe um valor positivo em reais, como 180 ou 180,00.");d.total=n;d.duplicateConfirmed=false;delete d.linkExisting;}
 else if(step==="parcelas"){const n=Number(text.replace(/x$/i,""));if(!Number.isInteger(n)||n<1||n>600||Math.round(d.total*100)<n)return invalid("Use de 1 a 600 parcelas, com ao menos R$ 0,01 por parcela.");d.parcelas=n;d.duplicateConfirmed=false;}
 else if(step==="inicio"){
  const full=text.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if(full){const iso=full[3]+"-"+full[2].padStart(2,"0")+"-"+full[1].padStart(2,"0"),date=new Date(iso+"T12:00:00Z");if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==iso)return invalid("Informe uma data válida de pagamento.");d.inicio=iso.slice(0,7);d.dia=Number(full[1]);}
  else{const month=botMonth(text);if(!month)return invalid("Informe o mês, como janeiro ou 01/2027.");d.inicio=month;}
 }
 else if(step==="dia"){const n=Number(text.replace(/^dia\s*/i,""));if(!Number.isInteger(n)||n<1||n>31)return invalid("O vencimento deve ser de 1 a 31.");d.dia=n;}
 else if(step==="espaco"){
  if(!/^(pessoal|casal)$/i.test(text))return invalid("Escolha Pessoal ou Casal.");d.espaco=text.toLowerCase();d.workspace=d.espaco==="pessoal"?userId:await casalWorkspaceId(userId);
  if(!d.workspace)return invalid("Você ainda não tem Casal vinculado. Escolha Pessoal.");
 }
 else if(step==="registrar"){
  if(!/^(sim|nao|não)$/i.test(text))return invalid("Escolha Registrar compra ou Só contas a pagar.");d.registrar=/^sim$/i.test(text);if(d.registrar)d.dataGasto=d.dataGasto||botToday();else{delete d.dataGasto;delete d.linkExisting;}
 }
 else if(step==="pagamento"){if(!text.trim()||text.length>200)return invalid("Use um nome de até 200 caracteres.");const form=BOT_PAYMENT_FORMS.find(n=>normalizar(n)===normalizar(text));d.conta_pagamento=form?"Outro":text.trim();if(form)d.forma_pagamento=form;d.banco=form?"":await wizardBank(userId,d.conta_pagamento,d.workspace,wizardCreatesCardExpense(d));}
 else if(step==="forma"){const form=BOT_PAYMENT_FORMS.find(n=>normalizar(n)===normalizar(text));if(!form)return invalid("Escolha uma forma da lista.");d.forma_pagamento=form;}
 else if(step==="categoria"){const byNumber=CATEGORIAS[Number(text)-1],choice=CATEGORIAS.find(c=>normalizar(c)===normalizar(text))||byNumber;if(!choice)return invalid("Escolha uma categoria da lista.");d.categoria=choice;}
 else if(step==="classe"){const choice=["Fixa","Variável","Extra"].find(c=>normalizar(c)===normalizar(text));if(!choice)return invalid("Escolha Fixa, Variável ou Extra.");d.classe=choice;}
 else if(step==="data"){const date=botExpenseDate(text);if(!date)return invalid("Informe uma data válida até hoje, como 13/12/2026.");d.dataGasto=date;delete d.linkExisting;}
 else if(step==="split"){const n=Number(text.replace("%","").trim());if(!Number.isInteger(n)||n<0||n>100)return invalid("Informe uma porcentagem inteira de 0 a 100.");d.split_pct=n;}
 else if(step==="modalidade"){if(!/^(sim|nao|não)$/i.test(text))return invalid("Responda sim ou não.");d.parcelada=/^sim$/i.test(text);}
 else if(step==="modo"){d.inicio=d.inicio||botToday().slice(0,7);await wizardReview(chatId,row,d);return true;}
 else if(step==="duplicate"&&normalizar(text)==="confirmar duplicacao"){d.duplicateConfirmed=true;await wizardSave(chatId,row,d);return true;}
 else if(step==="link"&&text==="vincular"){d.linkExisting=d.pendingExpenseId;await wizardSave(chatId,row,d);return true;}
 else if(step==="confirmar"&&/^confirmar$/i.test(text)){await wizardSave(chatId,row,d);return true;}
 else return invalid("Continue pela última pergunta do cadastro.");
 await wizardNext(chatId,row,d);return true;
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

const FORMAS_PAGAMENTO = ["Pix", "Boleto", "Crédito", "Débito", "Débito automático", "Dinheiro", "Outro"];
function paymentFields(c={}) {
 const forma=v=>FORMAS_PAGAMENTO.filter(f=>f!=="Outro").find(f=>f.toLocaleLowerCase("pt-BR")===String(v||"").trim().toLocaleLowerCase("pt-BR"))||"";
 return {conta_pagamento:forma(c.conta_pagamento)?"":c.conta_pagamento||"",banco:forma(c.banco)?"":c.banco||"",forma_pagamento:c.forma_pagamento||forma(c.banco)||forma(c.conta_pagamento)};
}

function resolveExplicitPaidAmounts(transactions,accounts,payments,review=[]){
 const cents=value=>Math.round(Number(value)*100);
 const accountById=new Map(accounts.map(a=>[a.id,a]));
 const txById=new Map(transactions.filter(t=>t.id&&(t.kind||"expense")==="expense").map(t=>[t.id,t]));
 const linkedPurchases=new Set(accounts.map(c=>c.compra_lancamento_id).filter(Boolean));
 const reviews=new Map(review.map(r=>[r.conta_id+":"+r.mes,r]));
 const claims=new Map();
 for(const payment of payments){
  const key=payment.conta_id+":"+payment.mes, account=accountById.get(payment.conta_id),decision=reviews.get(key),tx=txById.get(decision?.lancamento_id);
  if(!account?.workspace_id||!tx||account.workspace_id!==tx.workspace_id||(decision?.workspace_id&&decision.workspace_id!==account.workspace_id))continue;
  if(tx.data?.slice(0,7)!==payment.mes||account.compra_lancamento_id||linkedPurchases.has(tx.id))continue;
  if((decision.gastos_diferentes||[]).includes(tx.id)||(decision.manter_separado&&!(decision.gastos_diferentes||[]).length))continue;
  const snapshot=cents(payment.valor_pago??account.valor_parcela),actual=cents(tx.valor);
  if(!Number.isSafeInteger(snapshot)||snapshot<=0||!Number.isSafeInteger(actual)||actual<=0)continue;
  const list=claims.get(tx.id)||[];
  list.push({key,tx,snapshot,actual,canOverride:account.categoria!=="Parcelado"&&payment.valor_pago!=null});
  claims.set(tx.id,list);
 }
 const links=new Map(), conflicts=new Set(), claimed=new Map(),adjustments=new Map();
 for(const [id,list] of claims){
  if(list.length!==1){conflicts.add(id);continue;}
  const match=list[0];
  if(match.snapshot!==match.actual&&!match.canOverride)continue;
  links.set(match.key,match.tx.id);claimed.set(match.tx.id,match.key);
  if(match.snapshot!==match.actual)adjustments.set(match.key,{snapshot:match.snapshot,actual:match.actual});
 }
 return {links,conflicts,claimed,adjustments};
}

// Uma baixa com percentual e titular nulo congela o 50/50. Só baixas
// antigas sem os dois campos reaproveitam o rateio cadastrado hoje.
function billSplitSnapshot(account,payment){
 const saved=payment&&(payment.split_user_id_pago!=null||payment.split_pct_pago!=null);
 return {split_user_id:saved?payment.split_user_id_pago:account.split_user_id,
   split_pct:saved?(payment.split_pct_pago??50):(account.split_pct??50)};
}
function buildRealizedExpenses(transactions,accounts,payments,options={}){
 const norm=value=>String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\s+/g," ").trim();
 const cents=value=>Math.round(Number(value)*100);
 const accountMap=new Map(accounts.map(c=>[c.id,c]));
 const used=new Set(),matches=[],added=[],decisions=new Map((options.decisions||[]).map(d=>[d.conta_id+":"+d.mes,d]));
 const isDifferent=(d,t)=>!!d && ((d.gastos_diferentes||[]).includes(t.id)||(d.manter_separado&&!(d.gastos_diferentes||[]).length&&(!d.lancamento_id||d.lancamento_id===t.id)));
 const originals=transactions.filter(t=>(t.kind||"expense")==="expense").map((t,i)=>({...t,_movement_id:"tx:"+(t.id||i)}));
 const confirmed=resolveExplicitPaidAmounts(originals,accounts,payments,options.decisions||[]);
 const classFor=t=>{
  if(t._expenseClass)return t._expenseClass;
  const c=accounts.find(c=>!isDifferent(decisions.get(c.id+":"+t.data?.slice(0,7)),t) && (t.conta_id===c.id || norm(t.local)===norm(c.descricao)) && cents(t.valor)===cents(options.valueForMonth?options.valueForMonth(c,t.data?.slice(0,7)):c.valor_parcela));
  return c?.classe || (t.despesa_fixa_id||t.fixo?"Fixa":"Variável");
 };
 originals.forEach(t=>{t._expenseClass=classFor(t);});
 // A purchase is recognized once on its expense date. Installment payments
 // settle that purchase; they are still present in Contas, never added again.
 for(const c of accounts){
  const purchase=originals.find(t=>t.id===c.compra_lancamento_id);
  if(purchase){purchase._expenseClass=c.classe;purchase._purchaseAccount=c.id;}
 }
 for(const p of [...payments].sort((a,b)=>(a.mes+":"+a.conta_id).localeCompare(b.mes+":"+b.conta_id))){
  const c=accountMap.get(p.conta_id);
  if(!c||!/^\d{4}-(0[1-9]|1[0-2])$/.test(p.mes))continue;
  if(c.compra_lancamento_id && originals.some(t=>t.id===c.compra_lancamento_id))continue;
  const value=cents(p.valor_pago??c.valor_parcela);if(!Number.isFinite(value)||value<=0)continue;
  const key=p.conta_id+":"+p.mes,name=p.descricao_paga||c.descricao;
  const linkedModel=(options.fixed||[]).find(f=>f.conta_id===c.id);
  const decision=decisions.get(key);
  const explicitId=confirmed.links.get(key);
  const candidates=originals.filter(t=>!used.has(t._movement_id)&&!confirmed.conflicts.has(t.id)&&
    (!confirmed.claimed.has(t.id)||confirmed.claimed.get(t.id)===key)&&
    ((explicitId&&t.id===explicitId)||((t.data?.slice(0,7)===p.mes||decision?.lancamento_id===t.id)&&cents(t.valor)===value&&
      (t.conta_id===c.id||(linkedModel&&t.despesa_fixa_id===linkedModel.id)||norm(t.local)===norm(name)||norm(t.local)===norm(c.descricao)||decision?.lancamento_id===t.id))));
  for(const t of candidates.filter(t=>isDifferent(decision,t)))matches.push({key,payment:p,account:c,transaction:t,separate:true});
  const match=candidates.find(t=>explicitId&&t.id===explicitId&&!isDifferent(decision,t))||candidates.find(t=>t.id===decision?.lancamento_id&&!isDifferent(decision,t))||candidates.find(t=>!isDifferent(decision,t)),separate=false;
  if(match){
   matches.push({key,payment:p,account:c,transaction:match,separate,amountAdjustment:confirmed.adjustments.get(key)||null});
   if(!separate){
    used.add(match._movement_id);
    match._expenseClass=p.classe_paga||c.classe;
    match._reconciledPayment=key;
    continue;
   }
  }
  // A reclassificação de manutenção no cadastro não altera a baixa histórica.
  const historicCategory=p.categoria_gasto_paga;
  const category=historicCategory==="Manutenção Veicular" && CATEGORIAS_VEICULARES.includes(c.categoria_gasto)
    ? c.categoria_gasto : historicCategory||c.categoria_gasto||"Outros";
  const base={id:"paid:"+key,_movement_id:"paid:"+key,_paymentVirtual:true,_paymentConta:c.id,_expenseClass:p.classe_paga||c.classe,
    data:p.mes+"-01",hora:"",local:name,valor:value/100,pessoa:options.personalName||"Você",origem:"Conta paga",
    pagamento:p.forma_registrada!=null?(p.forma_registrada||"Não informado"):(paymentFields({banco:p.banco_registrado,conta_pagamento:p.pagamento_registrado}).forma_pagamento||"Não informado"),cartao:p.conta_registrada??p.pagamento_registrado??c.conta_pagamento??"",
    categoria:category,kind:"expense",historico:false};
  if(options.space==="casal"){
   const snapshot=billSplitSnapshot(c,p),splitUser=snapshot.split_user_id,pct=Number(snapshot.split_pct);
   const minePct=splitUser&&splitUser!==options.uid?100-pct:pct;
   const anchor=splitUser||(options.memberIds||[]).slice().sort()[0]||options.uid;
   const anchorPct=splitUser?pct:50,anchorValue=Math.round(value*anchorPct/100);
   const mine=options.uid===anchor?anchorValue:value-anchorValue,other=value-mine;
   if(mine)added.push({...base,id:base.id+":me",pessoa:options.personalName||"Você",valor:mine/100});
   if(other)added.push({...base,id:base.id+":partner",pessoa:options.partnerName||"Outra pessoa",valor:other/100});
  }else added.push(base);
 }
 return {transactions:[...originals,...added],matches,added,matchedTransactionIds:[...used],
  paymentAdjustments:new Map(matches.filter(m=>m.amountAdjustment&&!m.separate).map(m=>[m.key,m.amountAdjustment]))};
}

// Consultas somente de leitura, antes de qualquer interpretação de lançamento.
function botPreviousMonth(value:string){
 const y=Number(value.slice(0,4)),m=Number(value.slice(5));
 return m===1?(y-1)+"-12":y+"-"+String(m-1).padStart(2,"0");
}
function botShiftDay(iso:string,days:number){
 const date=new Date(iso+"T12:00:00Z");
 date.setUTCDate(date.getUTCDate()+days);
 return date.toISOString().slice(0,10);
}
const botBRDate=(date:string)=>date.split("-").reverse().join("/");
function noWriteTextHint(text:string):string|null{
 const t=normalizar(text).replace(/^(?:por favor|por gentileza) /,"");
 if(/\b(?:nao|nunca|jamais)\s+(?:(?:quero que\s+|quero\s+|precisa\s+|deve\s+|vai\s+|pode\s+|me\s+)){0,2}(?:lanc\w*|registr\w*|cadastr\w*|anot\w*|salv\w*|confirm\w*|coloc\w*|marc\w*|adicion\w*|grav\w*|cancel\w*|exclu\w*|apagu\w*|inclu\w*|bot\w*|lembr\w*|agend\w*|baix\w*|dar\s+baixa|corrig\w*|alter\w*|e\s+(?:gasto|despesa)|foi\s+(?:gasto|pago))\b/.test(t))
  return "Entendi que não é para registrar. Não criei nem alterei um rascunho.";
 if(/^(?:e\s+)?(?:(?:no|nesse|neste|naquele)\s+mes\s+(?:passado|anterior|atual)|(?:no|na|em)\s+(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|dezembro passado)|no casal|no pessoal|e antes|a mesma consulta)\s*$/u.test(t)||/^e\s+(?:no|na|nos|nas|em|com|para|quanto)\b/u.test(t))
  return "Me diga a consulta completa para eu não trocar o espaço, a categoria ou o mês. Ex.: Quanto gastei no mercado no Casal no mês passado? Não alterei teu rascunho.";
 if(/[?？]/u.test(text)||
    /^(?:quanto|qual|quais|como|quando|por que|onde|quem|sera que|e possivel|(?:eu )?posso|posso te perguntar|(?:voce |tu )?(?:pode|consegue|poderia|conseguiria)\s+(?:me\s+)?(?:ver|dizer|mostrar|explicar|conferir|checar|consultar|listar)|(?:me )?(?:diz|diga|conte|fala|fale|mostra|mostre|informe|explica|explique|confere|confira|confirma|confirme|checa|cheque|veja)\s+(?:se|quanto|qual|quais|como|quando|onde|quem)|se (?:eu|a gente|nos)|(?:foi|foram|era|eram|e|sao) (?:um |uma |os |as )?\d)\b/u.test(t))
  return "Não encontrei uma consulta que eu possa responder. Tente: Quanto gastei no mercado mês passado? Nenhum gasto foi criado.";
 return null;
}
function consultationRequest(text:string){
 const command=text.trim().match(/^\/(resumo|gastos|pendentes|atrasadas|baixas|ultimos|entradas)(?:@\w+)?(?:\s|$)/i);
 const consultNorm=(value:string)=>value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").trim();
 const original=consultNorm(text).replace(/^(?:por favor|por gentileza)[, ]+/,"").replace(/^(?:(?:me )?(?:diz|diga|informe|mostra|mostre|conta|conte)|(?:voce |tu )?(?:pode|consegue) me (?:dizer|mostrar|informar))\s+(?=quanto|quais|que|o que)/,"");
 const summaryQuestion=/^quanto\s+(?:(?:eu|nos|a gente|o casal|casal)\s+)?(?:gastei|gastamos|gastou)\b/.test(original);
 const isOverdue=/\b(?:atrasad[ao]s?|vencid[ao]s?|em atraso)\b/.test(original);
 const overdueQuestion=/^(?:(?:quais|que)\s+(?:(?:as|minhas|nossas)\s+)?contas\b|contas\b|quanto\b.*\b(?:contas|atraso)\b)/.test(original)&&isOverdue;
 const paidQuestion=/^(?:(?:quais|que)\s+(?:(?:as|minhas|nossas)\s+)?contas\b|contas\b|quanto\b.*\b(?:contas|baixas)\b)/.test(original)&&/\b(?:pagas|paguei|pagamos|baixadas|baixas)\b/.test(original);
 const latestPrefix=/^(?:(?:(?:quais (?:foram|sao)|mostr(?:a|e)|liste|ver)\s+)?(?:(?:os|as|meus|minhas|nossos|nossas)\s+)?ultim[oa]s (?:gastos|despesas|lancamentos)|(?:o que|quanto) (?:gastei|gastamos) por ultimo)\b/;
 const latest=latestPrefix.test(original);
 const incomePrefix=/^(?:(?:quais (?:sao|foram)|quanto (?:tenho|temos) de|(?:mostra|mostre|liste|ver))\s+(?:(?:as|minhas|nossas)\s+)?(?:entradas|receitas)(?: (?:previstas|mensais))?|(?:(?:minhas|nossas|as) )?(?:entradas|receitas) (?:previstas|mensais)|quanto (?:eu )?(?:recebi|vou receber|tenho a receber)|quanto (?:nos )?(?:recebemos|vamos receber|temos a receber))\b/;
 const incomeQuestion=incomePrefix.test(original);
 const pendingQuestion=/^(?:(?:quais|que)\s+(?:(?:as|minhas|nossas)\s+)?contas\b|o que\s+(?:(?:ainda\s+)?(?:falta|temos|precisamos)|(?:eu|nos)\s+(?:preciso|precisamos))\b.*\bpagar\b|contas\b.*\bpendentes\b|quanto\s+(?:(?:ainda|que)\s+)?(?:falta|faltam|tenho|temos|preciso|precisamos)\s+(?:(?:a|que)\s+)?pagar\b)/.test(original);
 const topQuestion=/^(?:(?:quais (?:foram|sao) (?:os )?)?maiores gastos|(?:mostra|mostre|liste) (?:os )?maiores gastos|(?:o que|com o que) (?:mais (?:gastei|gastamos)|(?:gastei|gastamos) mais))\b/.test(original);
 const comparison=/^(?:comparar|compara|compare)\b/.test(original);
 if(!command&&!summaryQuestion&&!pendingQuestion&&!topQuestion&&!comparison&&!overdueQuestion&&!paidQuestion&&!latest&&!incomeQuestion)return null;
 const cmd=command?.[1].toLowerCase();
 if(!command&&overdueQuestion&&paidQuestion)return {error:"Escolha uma consulta: contas atrasadas ou baixas confirmadas."};
 const kind=command?(cmd==='entradas'?'income':cmd==='atrasadas'?'overdue':cmd==='baixas'?'paid':cmd==='pendentes'?'pending':'summary')
   :incomeQuestion?'income':overdueQuestion?'overdue':paidQuestion?'paid':pendingQuestion?'pending':'summary';
 let rest=command?consultNorm(text.slice(command[0].length)):original;
 if(latest&&!command)rest=rest.replace(latestPrefix,"");
 if(incomeQuestion&&!command)rest=rest.replace(incomePrefix,"");
 if(topQuestion)rest=rest.replace(/^(?:(?:quais (?:foram|sao) (?:os )?)?maiores gastos|(?:mostra|mostre|liste) (?:os )?maiores gastos|(?:o que|com o que) (?:mais (?:gastei|gastamos)|(?:gastei|gastamos) mais))\b/,"");
 if(comparison){
  if(!/\b(?:este mes|esse mes|mes atual)\s+com\s+(?:o\s+)?(?:mes\s+)?(?:anterior|passado)\b/.test(rest))
   return {error:"Por enquanto comparo o gasto deste mês com o mês anterior. Ex.: Compare este mês com o anterior no Casal."};
  rest=rest.replace(/\b(?:este mes|esse mes|mes atual)\s+com\s+(?:o\s+)?(?:mes\s+)?(?:anterior|passado)\b/,"").replace(/^(?:comparar|compara|compare)\s*/,"");
 }
 const dailySpan=kind==="summary"&&!comparison?rest.match(/\b(hoje|ontem|anteontem|(?:nos )?ultimos (\d{1,3}) dias)\b/):null;
 let startDay:string|null=null,endDay:string|null=null;
 if(dailySpan){
  if(/\b(mes|\d{4}|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/.test(rest))return {error:"Escolha dias ou mês, não os dois. Ex.: Quanto gastei hoje no Casal?"};
  const now=botToday(),n=dailySpan[2]?Number(dailySpan[2]):1;
  if(n<1||n>31)return {error:"Consigo consultar gastos lançados de 1 a 31 dias. Ex.: Quanto gastei nos últimos 7 dias?"};
  endDay=botShiftDay(now,dailySpan[1]==="ontem"?-1:dailySpan[1]==="anteontem"?-2:0);
  startDay=botShiftDay(endDay,1-n);
  rest=rest.replace(dailySpan[0],"");
 }
 const dueWindow=kind==="pending"?rest.match(/\b(?:nos\s+)?proximos\s+(\d{1,3})\s+dias\b/):null;
 const dueDays=dueWindow?Number(dueWindow[1]):null;
 if(dueDays!=null&&(dueDays<1||dueDays>31))return {error:"Consigo consultar vencimentos de 1 a 31 dias. Ex.: Quais contas vencem nos próximos 7 dias?"};
 if(dueWindow)rest=rest.replace(dueWindow[0],"");
 // "categoria Pessoal" é categoria, não uma escolha de espaço.
 const scope=rest.replace(/\bcategoria pessoal\b/g,'');
 const specifiedPersonal=/\b(pessoal|pessoais)\b/.test(scope)||(!/\bcasal\b/.test(scope)&&/\b(minha|minhas|meu|meus)\b/.test(scope));
 const specifiedCouple=/\bcasal\b/.test(scope);
 if(specifiedPersonal&&specifiedCouple)return {error:'Você quer consultar Pessoal ou Casal? Informe só um espaço. Ex.: /resumo casal.'};
 const space=specifiedCouple?'casal':specifiedPersonal?'pessoal':/\b(gastamos|pagamos|recebemos|temos|vamos receber|nosso|nossa|nossas|nossos)\b/.test(original)?'casal':'pessoal';
 const current=botToday().slice(0,7);let month=current;
 if(dueDays!=null&&/\b(mes|\d{4}|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/.test(rest))
  return {error:"Escolha um mês ou uma janela em dias, sem misturar os dois."};
 const explicit=rest.match(/\b(\d{4}-\d{2}|\d{1,2}\/\d{4})\b/);
 if(explicit){const parsed=botMonth(explicit[0],current);if(!parsed||Number(parsed.slice(0,4))<1900)return {error:'Informe um mês válido, como 01/2027.'};month=parsed;rest=rest.replace(explicit[0],'');}
 else if(/\b(mes anterior|mes passado)\b/.test(rest)){month=botPreviousMonth(current);rest=rest.replace(/\b(mes anterior|mes passado)\b/,'');}
 else if(/\bproximo mes\b/.test(rest)){month=botMonth('proximo mes',current)!;rest=rest.replace(/\bproximo mes\b/,'');}
 else{
  const names=['janeiro','fevereiro','marco','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
  const named=rest.match(new RegExp('\\b(?:(proximo|ultimo)\\s+)?('+names.join('|')+')(?:\\s+(?:de\\s+)?(\\d{4})|\\s+(passado|proximo|deste ano|do ano passado|do proximo ano))?\\b'));
  if(named){
   const m=names.indexOf(named[2])+1,year=Number(current.slice(0,4)),currentMonth=Number(current.slice(5));
   const relat=named[1]||named[4];
   if(named[1]&&(named[3]||named[4]))return {error:"Foram indicados dois períodos. Informe só um, por exemplo: 01/2027."};
   let y=named[3]?Number(named[3]):year;
   if(relat==='proximo'&&m<=currentMonth||relat==='do proximo ano')y++;
   if((relat==='passado'||relat==='ultimo')&&m>=currentMonth||relat==='do ano passado')y--;
   if(!named[3]&&!relat&&m!==currentMonth){
    const label=String(m).padStart(2,'0'),past=m<currentMonth?year:year-1,future=m>currentMonth?year:year+1;
    return {error:'Qual '+(named[2]==='marco'?'março':named[2])+'? Informe o ano, por exemplo: '+label+'/'+past+' ou '+label+'/'+future+'.'};
   }
   if(y<1900||y>9999)return {error:'Informe um mês e ano válidos, como 01/2027.'};
   month=y+'-'+String(m).padStart(2,'0');rest=rest.replace(named[0],'');
  }
 }
 rest=rest.replace(/\b(este mes|esse mes|neste mes|nesse mes|deste mes|desse mes|mes atual)\b/g,'');
 if(kind==="income"&&space==="casal")return {error:"Entradas do Casal são totais compartilhados somente com autorização de ambos. Consulte esse total na aba inicial do app; pelo Bot posso consultar apenas Entradas previstas do seu Pessoal. Ex.: /entradas pessoal 01/2027."};
 let category:string|null=null;
 if(/\bcategoria pessoal\b/.test(rest)){category="Pessoal";rest=rest.replace(/\bcategoria pessoal\b/," ");}
 rest=rest.replace(/\b(pessoal|casal)\b/g," ");
 const aliases=[...CATEGORIAS.flatMap(c=>[[consultNorm(c),c],[normalizar(c),c]]),['supermercado','Mercado'],['gasolina','Combustível'],['restaurante','Restaurante/Delivery'],['delivery','Restaurante/Delivery']].sort((a,b)=>b[0].length-a[0].length);
 for(const [name,value] of aliases){if(category)break;const pattern=new RegExp('(^|\\s)'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=\\s|[?!.,]|$)');if(pattern.test(rest)){category=value;rest=rest.replace(pattern,' ');break;}}
 if(kind==="income")rest=rest.replace(/\b(?:entradas|receitas|previstas|mensais)\b/g," ");
 if(kind==="paid")rest=rest.replace(/\b(?:ja|foram|estao|pagas|paguei|pagamos|baixadas|baixas|confirmadas)\b/g," ");
 if(kind==="overdue")rest=rest.replace(/\b(?:estao|ficaram|atrasadas|atrasados|vencidas|vencidos|em atraso|atraso)\b/g," ");
 rest=rest.replace(/\b(categoria|quanto|eu|nos|a gente|gastei|gastamos|gastou|quais|que|contas|conta|faltam|falta|tenho|temos|preciso|precisamos|ainda|pagar|pendentes|pendente|gastos|gasto|vencem|vence|vencimento|vao|vencer|pessoal|pessoais|casal|minha|minhas|meu|meus|nosso|nossa|nossas|nossos|no|na|nos|nas|em|com|de|do|da|dos|das|o|a|as|os|ao)\b/g,'').replace(/[\s?!.,]+/g,'').trim();
 if(kind==="income"&&category)return {error:"Para Entradas mensais previstas, informe só o mês do Pessoal. Ex.: /entradas pessoal 01/2027."};
 if(rest)return {error:'Não reconheci a categoria ou o período. Ex.: /gastos mercado casal 12/2026 ou /atrasadas pessoal.'};
 if(comparison&&month!==current)return {error:"Por enquanto comparo só o mês atual com o anterior."};
 return {kind,space,month,category,mode:comparison?'compare':topQuestion?'top':(cmd==='ultimos'||latest)?'latest':'standard',dueDays,startDay,endDay};
}
// Espelha a base MENSAL da aba Entradas (não são depósitos confirmados nem saldo).
function botPlannedIncome(rows,month){
 const validMonth=v=>/^\d{4}-(0[1-9]|1[0-2])$/.test(v);
 return rows.filter(e=>!e.inicio_mes||e.inicio_mes<=month).map(e=>{
  const when=Object.keys(e.vigencias||{}).sort().reverse().find(m=>validMonth(m)&&m<=month&&typeof e.vigencias[m]?.valor==="number"&&Number.isFinite(e.vigencias[m].valor));
  const v=when?e.vigencias[when]:e,amount=Math.round(Number(v.valor)*100);
  if(!Number.isSafeInteger(amount)||amount<0)throw Error("Entrada inválida");
  return {name:typeof v.descricao==="string"?v.descricao:e.descricao,amount};
 });
}
function botDueDate(account,month){
 const maxDay=new Date(Number(month.slice(0,4)),Number(month.slice(5)),0).getDate();
 return month+"-"+String(Math.min(Math.max(1,Number(account.dia_vencimento)||1),maxDay)).padStart(2,"0");
}
function botKnownAccountTotal(rows){
 const unknown=rows.filter(r=>r.value==null||!Number.isFinite(r.value)).length;
 const total=rows.reduce((n,r)=>n+(r.value!=null&&Number.isFinite(r.value)?Math.round(r.value*100):0),0);
 return " <b>"+botMoney(total/100)+"</b>"+(unknown?" (só valores conhecidos; "+unknown+" a confirmar)":"");
}
async function consultationRows(path:string){
 const rows:any[]=[];
 for(let offset=0;offset<20000;offset+=500){
  const result=await sb(path+'&limit=500&offset='+offset);
  if(!result.ok||!Array.isArray(result.data))throw Error('Consulta indisponível');
  rows.push(...result.data);if(result.data.length<500)return rows;
 }
 throw Error('Consulta extensa; consulte o relatório no app');
}
async function handleConsultation(chatId:number,userId:string,text:string,chatType?:string){
 const query=consultationRequest(text);if(!query)return false;
 if(chatType&&chatType!=='private'){await send(chatId,'Para proteger seus dados, faça consultas na conversa privada com o Bot.');return true;}
 if('error' in query){await send(chatId,query.error!);return true;}
 try{
  const resolved=await expenseWorkspace(userId,query.space),workspace=resolved.workspace;
  if(!resolved.ok||!workspace){await send(chatId,'Não encontrei um espaço Casal autorizado. Use /resumo pessoal ou confira seu vínculo no app.');return true;}
  const member=async()=>{
   if(query.space==='pessoal')return workspace===userId;
   const result=await sb('workspace_members?workspace_id=eq.'+encodeURIComponent(workspace)+'&user_id=eq.'+encodeURIComponent(userId)+'&select=user_id&limit=1');
   return result.ok&&result.data?.some((m:any)=>m.user_id===userId)===true;
  };
  if(!await member())throw Error('Espaço indisponível');
  let resultText:string;
  if(query.kind==="income"){
   // O cliente de serviço não recebe autorização para ler entradas do parceiro.
   if(query.space!=="pessoal"||workspace!==userId)throw Error("Espaço não permitido");
   const own=encodeURIComponent(userId);
   const rows=await consultationRows("entradas?workspace_id=eq."+own+"&user_id=eq."+own+"&select=id,workspace_id,user_id,descricao,valor,inicio_mes,vigencias&order=id.asc");
   if(rows.some(e=>e.workspace_id!==userId||e.user_id!==userId))throw Error("Espaço inválido");
   const planned=botPlannedIncome(rows,query.month),total=planned.reduce((n,e)=>n+e.amount,0);
   if(!Number.isSafeInteger(total))throw Error("Soma inválida");
   resultText="<b>Entradas previstas · Pessoal</b>\n"+query.month.slice(5)+"/"+query.month.slice(0,4)+"\n\nTotal mensal cadastrado: <b>"+botMoney(total/100)+"</b>"
    +(planned.length?"\n"+planned.slice(0,8).map(e=>"• "+escHtml(String(e.name||"Sem descrição").slice(0,80))+" · "+botMoney(e.amount/100)).join("\n")+(planned.length>8?"\nMais "+(planned.length-8)+" entrada(s). Veja no app.":""):"\nNenhuma entrada mensal vigente.")
    +"\n\nÉ a previsão da aba Entradas, não confirma dinheiro recebido, saldo bancário nem recebimento avulso.";
  }else{
  const [accounts,payments]=await Promise.all([
   consultationRows('contas?workspace_id=eq.'+workspace+'&select=*&order=id.asc'),
   consultationRows('contas_pagamentos?select=*,contas!inner(workspace_id)&contas.workspace_id=eq.'+workspace+'&order=conta_id.asc,mes.asc')
  ]);
  const normalized=accounts.map(c=>({...c,parcelas_total:Number(c.parcelas_total)||Math.max(1,Number(c.parcelas||1)+payments.filter(p=>p.conta_id===c.id).length-(c.ativa===false?1:0))}));
  const heading='<b>'+(query.kind==='pending'?'Contas pendentes':'Gasto realizado')+' · '+(query.space==='casal'?'Casal':'Pessoal')+'</b>\n'+query.month.slice(5)+'/'+query.month.slice(0,4)+(query.category?' · '+escHtml(query.category):'');
  if(query.dueDays!=null){
   const start=botToday(),end=botShiftDay(start,query.dueDays-1);
   const firstMonth=start.slice(0,7),lastMonth=end.slice(0,7);
   const months=[firstMonth];
   while(months.at(-1)!<lastMonth)months.push(botMonth("proximo mes",months.at(-1)!)!);
   const due=months.flatMap(month=>{
    const maxDay=new Date(Number(month.slice(0,4)),Number(month.slice(5)),0).getDate();
    return normalized.filter(c=>contaValeNoMesAutoBot(c,month)&&!payments.some(p=>p.conta_id===c.id&&p.mes===month)&&(!query.category||(c.categoria_gasto||"Outros")===query.category))
      .map(c=>({id:c.id,name:c.descricao,value:botAmount(c,month),
         date:month+"-"+String(Math.min(Math.max(1,Number(c.dia_vencimento)||1),maxDay)).padStart(2,"0")}))
      .filter(c=>c.date>=start&&c.date<=end);
   }).sort((a,b)=>a.date.localeCompare(b.date)||String(a.name).localeCompare(String(b.name),"pt-BR"));
   resultText='<b>Próximos vencimentos · '+(query.space==='casal'?'Casal':'Pessoal')+'</b>\n'
    +botBRDate(start)+' a '+botBRDate(end)+(query.category?' · '+escHtml(query.category):'')+'\n\n'
    +(due.length?due.length+' conta(s) sem baixa ·'+botKnownAccountTotal(due)+'\n'
       +due.slice(0,10).map(c=>'• '+botBRDate(c.date)+' · '+escHtml(String(c.name).slice(0,100))+' · '+(c.value==null?'Valor a confirmar':botMoney(c.value))).join('\n')
       +(due.length>10?'\nMais '+(due.length-10)+' conta(s). Veja a lista no app.':''):'Nenhuma conta sem baixa vence nesse intervalo.')
    +'\n\nInclui hoje, não inclui vencidas antes de hoje e não altera pagamentos.';
  }else if(query.kind==="paid"||query.kind==="overdue"){
   const paid=query.kind==="paid",today=botToday();
   const items=normalized.flatMap(c=>{
    const payment=payments.find(p=>p.conta_id===c.id&&p.mes===query.month);
    const category=paid?(payment?.categoria_gasto_paga||c.categoria_gasto||"Outros"):(c.categoria_gasto||"Outros");
    if(query.category&&category!==query.category)return [];
    if(paid){
     if(!payment)return [];
     const v=payment.valor_pago!=null?Number(payment.valor_pago):null;
     return [{id:c.id,name:payment.descricao_paga||c.descricao,value:v!==null&&Number.isFinite(v)&&v>=0?v:null,date:"",legacy:payment.valor_pago==null}];
    }
    const date=botDueDate(c,query.month);
    if(payment||!contaValeNoMesAutoBot(c,query.month)||date>=today)return [];
    return [{id:c.id,name:c.descricao,value:botAmount(c,query.month),date,legacy:false}];
   }).sort((a,b)=>a.date.localeCompare(b.date)||String(a.name).localeCompare(String(b.name),"pt-BR")||String(a.id).localeCompare(String(b.id)));
   resultText="<b>"+(paid?"Baixas confirmadas":"Contas em atraso")+" · "+(query.space==="casal"?"Casal":"Pessoal")+"</b>\n"
    +query.month.slice(5)+"/"+query.month.slice(0,4)+(query.category?" · "+escHtml(query.category):"")+"\n\n"
    +(items.length?items.length+" conta(s) ·"+botKnownAccountTotal(items)+"\n"+items.slice(0,10).map(c=>"• "+(c.date?botBRDate(c.date)+" · ":"")+escHtml(String(c.name).slice(0,100))+" · "+(c.value==null?"Valor a confirmar":botMoney(c.value))+(c.legacy?" (baixa antiga sem valor registrado)":"")).join("\n")+(items.length>10?"\nMais "+(items.length-10)+" conta(s). Consulte o app.":""):paid?"Nenhuma baixa neste mês.":"Nenhuma conta em atraso neste mês.")
    +(paid?"\n\nConsidera o mês da conta baixada, não a data em que saiu dinheiro. Compras e faturas não representam baixas aqui; baixas antigas sem valor registrado não contam no total conhecido.":"\n\nSomente contas sem baixa com vencimento anterior a hoje, no mês escolhido. Vencimento de hoje não é atraso.");
  }else if(query.kind==='pending'){
   const pending=normalized.filter(c=>contaValeNoMesAutoBot(c,query.month)&&!payments.some(p=>p.conta_id===c.id&&p.mes===query.month)&&(!query.category||(c.categoria_gasto||'Outros')===query.category)).sort((a,b)=>Number(a.dia_vencimento)-Number(b.dia_vencimento)||String(a.descricao).localeCompare(String(b.descricao),'pt-BR'));
   const maxDay=new Date(Number(query.month.slice(0,4)),Number(query.month.slice(5)),0).getDate();
   resultText=heading+'\n\n'+(pending.length?pending.length+' conta(s) sem baixa ·'+botKnownAccountTotal(pending.map(c=>({value:botAmount(c,query.month)})))+'\n'+pending.slice(0,10).map(c=>'• '+escHtml(String(c.descricao).slice(0,100))+' · '+(botAmount(c,query.month)==null?'Valor a confirmar':botMoney(botAmount(c,query.month)))+' · vence '+String(Math.min(Number(c.dia_vencimento)||1,maxDay)).padStart(2,'0')+'/'+query.month.slice(5)).join('\n')+(pending.length>10?'\nMais '+(pending.length-10)+' conta(s). Consulte a lista completa no app.':''):'Nenhuma conta sem baixa neste mês.')+'\n\nUm gasto lançado pode ainda precisar da confirmação da baixa. Esta consulta não confirma pagamentos.';
  }else{
   const [expenses,decisions,fixed]=await Promise.all([
    consultationRows('lancamentos?workspace_id=eq.'+workspace+'&select=*&order=id.asc'),
    consultationRows('finance_account_reconciliation?workspace_id=eq.'+workspace+'&select=*&order=conta_id.asc,mes.asc'),
    consultationRows('despesas_fixas?workspace_id=eq.'+workspace+'&select=*&order=id.asc')
   ]);
   const ledger=buildRealizedExpenses(expenses,normalized,payments,{decisions,fixed,valueForMonth:botAmount});
   const tx=ledger.transactions.filter(t=>(
    query.startDay?!t._paymentVirtual&&t.data>=query.startDay&&t.data<=query.endDay:t.data?.slice(0,7)===query.month
   )&&(!query.category||(t.categoria||'Outros')===query.category));
   const currentToToday=query.mode==='compare'?tx.filter(t=>t.data<=botToday()):tx;
   const total=currentToToday.reduce((s,t)=>s+Math.round(Number(t.valor)*100),0)/100,byCategory=new Map<string,number>();
   for(const t of tx)byCategory.set(t.categoria||'Outros',(byCategory.get(t.categoria||'Outros')||0)+Math.round(Number(t.valor)*100));
   if(query.startDay&&query.endDay){
    const ranking=query.mode==="latest"||query.mode==="top";
    const ordered=ranking?tx.slice().sort((a,b)=>(query.mode==="top"?Number(b.valor)-Number(a.valor):0)||String(b.data).localeCompare(String(a.data))||String(b.hora||"").localeCompare(String(a.hora||""))||String(a.id).localeCompare(String(b.id))).slice(0,5):[];
    resultText="<b>"+(query.mode==="latest"?"Últimos gastos lançados":query.mode==="top"?"Maiores gastos lançados":"Gastos lançados por data da compra")+" · "+(query.space==="casal"?"Casal":"Pessoal")+"</b>\n"
     +botBRDate(query.startDay)+(query.endDay===query.startDay?"":" a "+botBRDate(query.endDay))+(query.category?" · "+escHtml(query.category):"")+"\n\n"
     +"Total: <b>"+botMoney(total)+"</b>"+(ranking?"\n"+(ordered.length?ordered.map(t=>"• "+botBRDate(t.data)+" · "+botMoney(t.valor)+" · "+escHtml(String(t.local||"Sem descrição").slice(0,100))).join("\n"):"Nenhum lançamento no período."):query.category?"":"\n"+[...byCategory].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([cat,v])=>"• "+escHtml(cat)+": "+botMoney(v/100)).join("\n"))
     +"\n\nSomente compras e gastos com data de lançamento. Contas baixadas sem lançamento correspondente não entram neste recorte diário: o histórico não informa necessariamente a data real de pagamento. Para o mês completo, use /resumo; para contas baixadas, /baixas.";
   }else if(query.mode==='compare'){
    const prev=botPreviousMonth(query.month),prevTotal=ledger.transactions
      .filter(t=>t.data?.slice(0,7)===prev&&(!query.category||(t.categoria||'Outros')===query.category))
      .reduce((n,t)=>n+Math.round(Number(t.valor)*100),0)/100;
    const delta=Math.round((total-prevTotal)*100)/100;
    resultText='<b>Comparação de gastos · '+(query.space==='casal'?'Casal':'Pessoal')+'</b>'
      +(query.category?' · '+escHtml(query.category):'')
      +'\n\n'+query.month.slice(5)+'/'+query.month.slice(0,4)+' (até '+botBRDate(botToday())+'): <b>'+botMoney(total)+'</b>'
      +'\n'+prev.slice(5)+'/'+prev.slice(0,4)+' (mês completo): <b>'+botMoney(prevTotal)+'</b>'
      +'\nDiferença: <b>'+botMoney(Math.abs(delta))+'</b> '+(delta>0?'a mais até agora':delta<0?'a menos até agora':'(totais iguais)')
      +'\n\nO mês atual ainda pode mudar. Não é saldo nem previsão.';
   }else if(query.mode==='latest'){
    const latest=tx.filter(t=>!t._paymentVirtual&&t.data<=botToday()).sort((a,b)=>String(b.data).localeCompare(String(a.data))||String(b.hora||"").localeCompare(String(a.hora||""))||String(a.id).localeCompare(String(b.id))).slice(0,5);
    resultText=heading.replace("Gasto realizado","Últimos gastos lançados")+"\n\n"+(latest.length?latest.map(t=>"• "+botBRDate(t.data)+" · <b>"+botMoney(t.valor)+"</b> · "+escHtml(String(t.local||"Sem descrição").slice(0,100))).join("\n"):"Nenhum gasto lançado nesse recorte.")
     +"\n\nAté 5 lançamentos com data de compra, não data de baixa. Para consultar pagamentos de contas, use /baixas.";
   }else if(query.mode==='top'){
    const top=tx.slice().sort((a,b)=>Number(b.valor)-Number(a.valor)||String(b.data).localeCompare(String(a.data))||String(a.id).localeCompare(String(b.id))).slice(0,5);
    resultText=heading.replace('Gasto realizado','Maiores gastos realizados')+'\n\n'
       +(top.length?top.map(t=>'• <b>'+botMoney(t.valor)+'</b> · '+escHtml(String(t.local||'Sem descrição').slice(0,100))
          +' · '+(t._paymentVirtual?'baixa de '+t.data.slice(5,7)+'/'+t.data.slice(0,4):botBRDate(t.data))).join('\n')
          +'\n\nTotal do período: <b>'+botMoney(total)+'</b>':'Nenhum gasto registrado nesse recorte.')
       +'\n\nContas pagas sem lançamento correspondente entram uma vez; parcelas de compras já lançadas não são repetidas.';
   }else resultText=heading+'\n\nTotal: <b>'+botMoney(total)+'</b>'+(query.category?'':'\n'+[...byCategory].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([category,value])=>'• '+escHtml(category)+': '+botMoney(value/100)).join('\n'))+'\n\nInclui gastos e contas pagas sem correspondência, sem repetir parcelas de compras já lançadas. Não é saldo bancário.';
  }
  } // demais consultas
  // Credenciais de serviço: revalida vínculo, acesso e chat antes de divulgar valores.
  const [access,link]=await Promise.all([sb('rpc/finance_service_access','POST',{p_user:userId}),sb('telegram_links?chat_id=eq.'+chatId+'&select=user_id')]);
  if(!access.ok||!link.ok||access.data!==true||link.data?.length!==1||link.data[0]?.user_id!==userId||!await member())throw Error('Acesso alterado');
  await send(chatId,resultText+'\n\nPor padrão, uso Pessoal; frases como “gastamos” indicam Casal. Exemplos: /resumo casal · /gastos mercado pessoal · /pendentes casal 01/2027.\nSeu rascunho de lançamento foi preservado.');
 }catch(error){await send(chatId,'Não consegui concluir a consulta com segurança. Confira a conexão, o acesso ao espaço e tente novamente. Nenhum lançamento ou pagamento foi alterado.');}
 return true;
}

// Scheduled reminders are intentionally separate from expense conversations.
const BILL_REMINDER_CONFIG = Deno.env.get("FINANCE_BILL_REMINDER_CONFIG_ENABLED")==="1";
const BILL_REMINDER_OPTIN = BILL_REMINDER_CONFIG && Deno.env.get("FINANCE_BILL_REMINDER_OPTIN_ENABLED")==="1";
const reminderUUID=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function reminderHelpText(){
 return "Avisos de vencimento por Telegram às 8h (Brasília), no máximo um resumo por dia. Nomes, valores e vencimentos de contas sem baixa podem aparecer também na prévia de notificações do aparelho. Escolha apenas o espaço que deseja receber. Nenhum gasto ou pagamento é alterado.\n\n"+
 "Para autorizar: /avisos autorizar pessoal hoje\nOu /avisos autorizar casal hoje amanha atrasadas (até 30 dias).\nPara revogar: /avisos desativar pessoal ou /avisos desativar casal.";
}
async function handleBillReminderCommand(update:any):Promise<boolean>{
 const msg=update?.message,text=String(msg?.text||"").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
 if(!/^\/avisos(?:@\w+)?(?:\s|$)/.test(text))return false;
 if(msg.chat?.type!=="private"||msg.from?.is_bot!==false||!Number.isSafeInteger(msg.chat?.id)||msg.chat.id<=0||
 msg.from?.id!==msg.chat.id||msg.forward_origin||msg.forward_from||msg.forward_date||msg.is_automatic_forward||msg.via_bot||msg.sender_chat){
  // Don't disclose anything and don't perform an API or draft operation.
  if(msg.chat?.type==="private"&&msg.chat.id>0)await send(msg.chat.id,"Use um comando escrito por você na conversa privada.");
  return true;
 }
 const chat=msg.chat.id;
 if(!BILL_REMINDER_CONFIG){await send(chat,"Avisos por Telegram ainda não estão disponíveis.");return true;}
 if(text==="/avisos"){await send(chat,BILL_REMINDER_OPTIN?reminderHelpText():"Avisos ainda não estão disponíveis. Você pode revogar uma preferência anterior com /avisos desativar pessoal ou casal.");return true;}
 const match=text.match(/^\/avisos (autorizar|desativar) (pessoal|casal)(?: (hoje(?: amanha)?(?: atrasadas)?))?$/);
 if(!match||match[1]==="autorizar"&&!match[3]||match[1]==="desativar"&&match[3]){await send(chat,"Comando incompleto. Digite /avisos para revisar. Nenhuma configuração alterada.");return true;}
 const [,action,scope,options=""]=match;
 if(action==="autorizar"&&!BILL_REMINDER_OPTIN){await send(chat,"A ativação de avisos ainda não está disponível.");return true;}
 if(!Number.isSafeInteger(update.update_id)||update.update_id<0||!Number.isSafeInteger(msg.date)||msg.date<=0){await send(chat,"Não consegui validar a data deste comando. Envie novamente.");return true;}
 try{
  const linked=await sb("telegram_links?chat_id=eq."+chat+"&select=user_id&limit=2");
  if(!linked.ok||!Array.isArray(linked.data)||linked.data.length!==1||!reminderUUID(linked.data[0].user_id)){await send(chat,"Não encontrei um vínculo válido com este chat. Confira no app.");return true;}
  const userId=String(linked.data[0].user_id);
  let workspace:string|null=scope==="pessoal"?userId:null;
  // Opt-out intentionally doesn't require membership or active subscription.
  if(action==="autorizar"&&scope==="casal"){
   const members=await sb("workspace_members?user_id=eq."+encodeURIComponent(userId)+"&select=workspace_id,workspaces!inner(tipo)&workspaces.tipo=eq.casal&limit=2");
   if(!members.ok||!Array.isArray(members.data)||members.data.length!==1||!reminderUUID(members.data[0].workspace_id)||members.data[0].workspace_id===userId){await send(chat,"Não encontrei um Casal autorizado e único. Confira no app.");return true;}
   workspace=String(members.data[0].workspace_id);
  }
  const result=await sb("rpc/finance_bill_reminder_set","POST",{p_user:userId,p_workspace:workspace,p_scope:scope,p_chat:chat,
   p_enabled:action==="autorizar",p_tomorrow:options.includes("amanha"),p_overdue:options.includes("atrasadas"),p_message:msg.date,p_update:update.update_id});
  await send(chat,result.ok&&result.data===true?(action==="autorizar"?"Consentimento registrado para "+scope+".":"Avisos desativados para "+scope+"."):"Não consegui validar a alteração. Caso tenha sido um comando repetido, envie um novo.");
 }catch{await send(chat,"Preferências de aviso indisponíveis; tente novamente. Nenhum gasto ou pagamento alterado.");}
 return true;
}

function botHelpText(){
 return "<b>Sodotarp Finance</b>\n\n<b>Consultas:</b> /resumo casal · /gastos mercado pessoal · /pendentes casal 01/2027. Também entendo: Quanto gastei no mercado mês passado? Maiores gastos do casal este mês? Comparar este mês com o anterior? Quais contas vencem nos próximos 7 dias? Quanto gastei hoje ou nos últimos 7 dias? /atrasadas casal · /baixas pessoal · /ultimos casal · /entradas pessoal (previsão mensal, não saldo). Por padrão, uso Pessoal; frases como “gastamos” indicam Casal. Consultas não alteram gastos nem pagamentos e preservam o rascunho.\n\n<b>Gasto do dia:</b> envie <code>45,90 mercado</code>. Pergunto só o que faltar e mostro um resumo para confirmar. Se já mandar <code>45,90 mercado no Pix, Casal</code>, vai direto ao resumo. Para notas, envie uma foto e confira a leitura. Se enviar só o valor, pergunto a descrição. Você pode dizer ontem ou uma data completa. Envie só um gasto por vez.\n\n<b>Contas mensais e compras parceladas:</b> use Despesas programadas no app.\n\n/voz explica como usar o microfone do teclado. Áudios gravados não são transcritos pelo Bot.\n/novo inicia outro lançamento sem apagar o que já foi salvo.\nDigite cancelar ou /cancelar para encerrar só o rascunho atual.\n/corrigir corrige o nome do último gasto, depois de sua confirmação."+(BILL_REMINDER_CONFIG?"\n/avisos configura lembretes de vencimento, somente com consentimento.":"");
}

const nativeCommands=[{command:"resumo",description:"Resumo de gastos por mês, dias e espaço"},{command:"gastos",description:"Consultar gasto por categoria"},{command:"pendentes",description:"Consultar contas sem baixa"},{command:"atrasadas",description:"Contas em atraso por mês e espaço"},{command:"baixas",description:"Contas baixadas por mês e espaço"},{command:"ultimos",description:"Últimos gastos com data de compra"},{command:"entradas",description:"Entradas mensais previstas do Pessoal"},{command:"voz",description:"Como lançar com ditado gratuito"},{command:"novo",description:"Novo lançamento"},{command:"cancelar",description:"Cancelar conversa sem apagar registros"},{command:"start",description:"Vincular sua conta e ver como lançar"},{command:"ajuda",description:"Como lançar um gasto"},{command:"corrigir",description:"Corrigir nome do último gasto"}];
if(BILL_REMINDER_CONFIG)nativeCommands.push({command:"avisos",description:"Configurar lembretes de vencimento"});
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
  if(req.method!=="POST")return new Response("method not allowed",{status:405});
  if(!TG_SECRET)return new Response("webhook unavailable",{status:503});
  const sig=req.headers.get("x-telegram-bot-api-secret-token")||"";
  if(sig!==TG_SECRET)return new Response("unauthorized",{status:401});
  const body=await req.json().catch(()=>({}));
  const chatContext=body.message?.chat||body.callback_query?.message?.chat;
  if(chatContext?.type&&chatContext.type!=="private"){await send(chatContext.id,"Use a conversa privada com o Bot para proteger seus dados.");return new Response("ok");}
  const update = body;
  if(await handleBillReminderCommand(update))return new Response("ok");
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
      const chatId=msg.chat.id;
      if(msg.chat.type&&msg.chat.type!=="private"){await send(chatId,"Vincule sua conta na conversa privada com o Bot.");return new Response("ok");}
      if(!codigo)await send(chatId,"Para vincular: no app, abra Ajuda → Telegram, gere o código e toque em Abrir o bot.\n\n"+botHelpText());
      else{
       const linked=await sb("rpc/finance_vincular_telegram","POST",{p_codigo:codigo,p_chat:chatId});
       await send(chatId,linked.ok&&linked.data===true?"✅ Conta vinculada!\n\n"+botHelpText():"Código indisponível, expirado ou limite de tentativas atingido. Gere um novo código no app ou aguarde antes de tentar novamente.");
      }
      return new Response("ok");
    }

    if (msg?.text === "/ajuda" || msg?.text === "/help") {
      await send(msg.chat.id,botHelpText());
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
    if(msg?.voice||msg?.audio||/^\/voz(?:@\w+)?\s*$/i.test(msg?.text||"")){
      const linked=await sb(`telegram_links?chat_id=eq.${msg.chat.id}&select=user_id`);
      await send(msg.chat.id,linked.data?.[0]?.user_id?"Para lançar por voz sem serviço pago de transcrição, use o microfone do <b>teclado do celular</b> e envie o texto aqui. Ex.: <code>45,90 mercado</code>.\n\nO Bot não transcreve áudios gravados. Você também pode abrir Lançar gasto → Lançar por voz no app, conferir o texto e preencher o formulário. Nenhuma despesa é salva sem as confirmações.":"Vincule sua conta em Ajuda → Telegram no app. Para ditar gratuitamente, use o microfone do teclado e envie o texto ao Bot.");return new Response("ok");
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
      if(/^(?:cancelar[.!]?|\/cancelar(?:@\w+)?)$/iu.test(msg.text.trim())){
        if(!uid){await send(msg.chat.id,"Vincule sua conta em Ajuda → Telegram no app primeiro.");return new Response("ok");}
        await send(msg.chat.id,await cancelCurrentDraft(msg.chat.id,uid,msg.date));return new Response("ok");
      }
      if(consultationRequest(msg.text)){if(!uid){await send(msg.chat.id,"Vincule sua conta em Ajuda → Telegram no app para consultar seus dados.");return new Response("ok");}await handleConsultation(msg.chat.id,uid,msg.text,msg.chat.type);return new Response("ok");}
      const actionHint=directionOrInstallmentHint(msg.text);
      if(actionHint){await send(msg.chat.id,actionHint);return new Response("ok");}
      // Perguntas, negações e continuação sem escopo não são lançamentos.
      const noWrite=noWriteTextHint(msg.text);
      if(noWrite){await send(msg.chat.id,noWrite);return new Response("ok");}
      if(uid && await handleNameConversation(msg.chat.id,uid,msg.text))return new Response("ok");
      if(uid && await requestDescriptionCorrection(msg.chat.id,uid,msg.text))return new Response("ok");
      if(!uid && (descriptionCorrection(msg.text)!==null||msg.text.trim()==="Corrigir nome do último gasto")){await send(msg.chat.id,"Vincule sua conta em Ajuda → Telegram no app primeiro.");return new Response("ok");}
      if(/^\/(fixa|parcelada)(?:@\w+)?(?:\s|$)/i.test(msg.text.trim()) || parseQuickAccount(msg.text.trim())){await send(msg.chat.id,scheduledExpenseGuide);return new Response("ok");}
    }
    // ---- Gasto digitado: "45,90 Bono Mercado" ----
    if (msg?.text && !msg.text.startsWith("/")) {
      const chatId = msg.chat.id;
      const link = await sb(`telegram_links?chat_id=eq.${chatId}&select=user_id`);
      const userId = link.data?.[0]?.user_id;
      if (!userId) {
        await send(chatId, "Sua conta ainda não está vinculada. Para vincular: no app, vá em <b>Ajuda → Telegram</b>, toque em <b>Gerar código</b> e depois em <b>Abrir o bot no Telegram</b>. Depois é só enviar a foto da notinha ou digitar o gasto.");
        return new Response("ok");
      }
      const typedId=await typedExpenseId(update.update_id,chatId,msg.message_id,userId);
      if(typedId){
        const prior=await sb("telegram_pendentes?id=eq."+typedId+"&chat_id=eq."+chatId+"&user_id=eq."+userId+"&select=id");
        if(!prior.ok){await send(chatId,"Não consegui verificar o rascunho. Nenhum gasto foi salvo.");return new Response("ok");}
        if(prior.data?.length)return new Response("ok");
      }
      // A conversa antiga nunca conclui uma conta programada. Um gasto novo segue normalmente.
      if (/^(?:\d{1,3}|manter)$/i.test(msg.text.trim())) {
        const legacy = await sb(`telegram_pendentes?chat_id=eq.${chatId}&user_id=eq.${userId}&order=created_at.desc&limit=1&select=dados,expira`);
        const recent = legacy.data?.[0];
        if (recent && new Date(recent.expira) > new Date() &&
          (recent.dados?.fixedWizard || recent.dados?.levarContas && (recent.dados.aguardandoParcelas || recent.dados.aguardandoDia))) {
          await send(chatId, scheduledExpenseGuide);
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
          return new Response("ok");
        }
         const replyDate=naturalExpenseDate(msg.text);
        if(replyDate.error){await send(chatId,replyDate.error);return new Response("ok");}
        const contradiction=expenseContradiction(replyDate.text,drow.dados);
        if(contradiction){await send(chatId,contradiction);return new Response("ok");}
        const descriptionHints=expenseHints(replyDate.text);
        const combinado = parseTexto(`${Number(drow.dados.valorPendente).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} ${descriptionHints.text}`);
        if (!combinado || !combinado.valor || combinado.semDescricao) {
          await send(chatId, `Ainda não entendi a descrição. Responda só com o que foi, ex.: <b>aluguel</b> — ou <b>cancelar</b> para desistir.`);
          return new Response("ok");
        }
        const dados = { valor:combinado.valor,data:replyDate.date||drow.dados.pendingDate||combinado.data,loja:combinado.loja,categoria:combinado.categoria,pagamento:descriptionHints.payment||drow.dados.pagamento||null,pagamentoCerto:!!descriptionHints.payment||!!drow.dados.pagamentoCerto,paymentCardType:descriptionHints.cardType||!!drow.dados.paymentCardType,fastEntry:true,fastSpace:descriptionHints.space||drow.dados.fastSpace,expenseIntent:"gasto" };
        const saved=await sb("telegram_pendentes?id=eq."+drow.id+"&user_id=eq."+userId,"PATCH",{dados});
        if(!saved.ok||!saved.data?.length){await send(chatId,"Não consegui atualizar o rascunho. Nenhum gasto foi salvo.");return new Response("ok");}
        if (combinado.categoria) {
          await proximoPasso({ chatId, pendId: drow.id, userId, dados, categoria: combinado.categoria });
        } else {
          await askFastCategory(chatId,userId,drow.id,dados);
        }
        return new Response("ok");
      }

      // Correção de valor de uma leitura pendente: só o número, ex.: "85,41".
      // "1.300" (milhar) também vale aqui.
      const correctedValue = numeroSolto(msg.text);
      if(correctedValue!==null&&!validExpenseAmount(correctedValue)){await send(chatId,"O valor não está no intervalo aceito. Nada foi alterado.");return new Response("ok");}
      if (correctedValue !== null) {
        const pend = await sb(`telegram_pendentes?chat_id=eq.${chatId}&order=created_at.desc&limit=1&select=*`);
        const prow = pend.data?.[0];
        if (prow && !prow.dados?.lancadoEm && !prow.dados?.lancamentoId && !prow.dados?.savedExpense && new Date(prow.expira) > new Date()) {
          const d = { ...prow.dados, valor: correctedValue,fastReady:false,fastRevision:Number(prow.dados.fastRevision||0)+1 };
          await sb(`telegram_pendentes?id=eq.${prow.id}`, "PATCH", { dados: d });
          if(d.fastEntry){if(d.categoria)await proximoPasso({chatId,pendId:prow.id,userId,dados:d,categoria:d.categoria});else await askFastCategory(chatId,userId,prow.id,d);}else await responderCategoria(chatId,d,prow.id);
          return new Response("ok");
        }
      }
      // Correção de hora de uma leitura pendente: só a hora, ex.: "20:25".
      const mHora = msg.text.trim().match(/^(\d{1,2})[:h](\d{2})$/);
      if (mHora && +mHora[1] <= 23 && +mHora[2] <= 59) {
        const pend = await sb(`telegram_pendentes?chat_id=eq.${chatId}&order=created_at.desc&limit=1&select=*`);
        const prow = pend.data?.[0];
        if (prow && new Date(prow.expira) > new Date()) {
          const d = { ...prow.dados,fastReady:false,fastRevision:Number(prow.dados.fastRevision||0)+1, hora: `${mHora[1].padStart(2, "0")}:${mHora[2]}` };
          await sb(`telegram_pendentes?id=eq.${prow.id}`, "PATCH", { dados: d });
          if(d.fastEntry){if(d.categoria)await proximoPasso({chatId,pendId:prow.id,userId,dados:d,categoria:d.categoria});else await askFastCategory(chatId,userId,prow.id,d);}else await responderCategoria(chatId,d,prow.id);
          return new Response("ok");
        }
      }
      const dated=naturalExpenseDate(msg.text);
      if(dated.error){await send(chatId,dated.error);return new Response("ok");}
      const contradiction=expenseContradiction(dated.text);
      if(contradiction){await send(chatId,contradiction);return new Response("ok");}
      const hints=expenseHints(dated.text);
      const expenseText=hints.text.replace(/(\d)[,.](?=\s+[^\d])/gu,"$1 ");
      const selected=typedExpenseAmount(expenseText);
      if(selected.ambiguous){
        await send(chatId,"Não consegui separar o valor do nome. Envie um gasto por mensagem e indique o valor com R$, por exemplo: R$ 105 no 66 Burger, delivery. Não salvei nada.");
        return new Response("ok");
      }
      const p = parseTexto(expenseText,selected.amount,selected.numberedName);
      if(p&&dated.date)p.data=dated.date;
      if (p&&!validExpenseAmount(p.valor)){await send(chatId,"O valor precisa ser positivo e ter no máximo duas casas decimais. Nada foi salvo.");return new Response("ok");}
      if (!p || !p.valor) {
        await send(chatId, "Não achei um valor aí. Tente assim:\n⌨️ <code>45,90 Bono Mercado</code>\n⌨️ <code>gastei 30 reais no futebol</code>\n📸 Ou envie a foto da notinha.");
        return new Response("ok");
      }
      if (p.semDescricao) {
        // Só o número, sem descrição: NÃO salva nada — guarda o valor e
        // pergunta o que foi. A descrição vem na próxima mensagem.
        const pend = await sb("telegram_pendentes", "POST", [{ ...(typedId?{id:typedId}:{}), chat_id: chatId, user_id: userId, dados: { valorPendente:p.valor,pendingDate:dated.date,aguardandoDescricao:true,fastEntry:true,fastSpace:hints.space,pagamento:hints.payment,pagamentoCerto:!!hints.payment,paymentCardType:hints.cardType,expenseIntent:"gasto" } }]);
        const pendId = pend.data?.[0]?.id;
        if(typedId&&pend.status===409&&pend.data?.code==="23505")return new Response("ok");
        if(!pend.ok||!pendId){await send(chatId,"Não consegui preparar o rascunho. Nenhum gasto foi salvo.");return new Response("ok");}
        const valorFmt = p.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
        await send(chatId, `Entendi ${valorFmt} — e qual foi o gasto?\nResponda só com a descrição, ex.: <b>aluguel</b>.\n<i>Não mande só o número: sem a descrição eu não sei o que foi.</i>`);
        return new Response("ok");
      }
      if (p.categoria) {
        const dados = { valor: p.valor, data: p.data, loja: p.loja, pagamento:hints.payment,pagamentoCerto:!!hints.payment,paymentCardType:hints.cardType,categoria:p.categoria,fastEntry:true,fastSpace:hints.space,expenseIntent:"gasto" };
        const pend = await sb("telegram_pendentes", "POST", [{ ...(typedId?{id:typedId}:{}), chat_id: chatId, user_id: userId, dados }]);
        const pendId = pend.data?.[0]?.id;
        if(typedId&&pend.status===409&&pend.data?.code==="23505")return new Response("ok");
        if(!pend.ok||!pendId){await send(chatId,"Não consegui preparar o rascunho. Nenhum gasto foi salvo.");return new Response("ok");}
        await proximoPasso({ chatId, pendId, userId, dados, categoria: p.categoria });
        return new Response("ok");
      }
      const dados={valor:p.valor,data:p.data,loja:p.loja,pagamento:hints.payment,pagamentoCerto:!!hints.payment,paymentCardType:hints.cardType,fastEntry:true,fastSpace:hints.space,expenseIntent:"gasto"};
      const pend = await sb("telegram_pendentes", "POST", [{ ...(typedId?{id:typedId}:{}), chat_id: chatId, user_id: userId, dados }]);
      const pendId = pend.data?.[0]?.id;
      if(typedId&&pend.status===409&&pend.data?.code==="23505")return new Response("ok");
        if(!pend.ok||!pendId){await send(chatId,"Não consegui preparar o rascunho. Nenhum gasto foi salvo.");return new Response("ok");}
      await askFastCategory(chatId,userId,pendId,dados);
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
      let [acao, pendId, terceiro] = cb.data.split(":");
      // Responde o botão na hora para ele nunca ficar girando: o resto
      // do trabalho continua depois, e se algo falhar o erro fica no log.
      await tg("answerCallbackQuery", { callback_query_id: cb.id });
      if (["wiz","gdc","ctc","ctt","ctd"].includes(acao)) {
        await send(cb.message.chat.id, scheduledExpenseGuide);
        return new Response("ok");
      }
      const pend = await sb(`telegram_pendentes?id=eq.${pendId}&select=*`);
      const row = pend.data?.[0];
      if (!row) { await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: "Expirou. Envie a foto de novo.", parse_mode: "HTML" }); return new Response("ok"); }
      if (String(row.chat_id) !== String(cb.message.chat.id)) return new Response("ok");
      const access = await sb("rpc/finance_service_access", "POST", { p_user: row.user_id });
      if (access.data !== true) {
        await send(cb.message.chat.id, "Confira sua assinatura em https://finance.sodotarp.com.br/ para continuar.");
        return new Response("ok");
      }
      const linkedCaller=await sb(`telegram_links?chat_id=eq.${cb.message.chat.id}&select=user_id`);
      if(linkedCaller.data?.[0]?.user_id!==row.user_id)return new Response("ok");
      if(new Date(row.expira)<=new Date()){await send(cb.message.chat.id,"Esta conversa expirou. Use /novo para lançar outro gasto. Registros já salvos continuam preservados.");return new Response("ok");}
      if(acao==="cancel"){
        const message=await cancelCurrentDraft(cb.message.chat.id,row.user_id,undefined,pendId);
        if(message.startsWith("Rascunho cancelado"))await tg("editMessageText",{chat_id:cb.message.chat.id,message_id:cb.message.message_id,text:message});
        else await send(cb.message.chat.id,message);
        return new Response("ok");
      }
      let confirmedQuick=false;
      if(acao==="fca"||acao==="fnm"){
        const d=row.dados;
        if(!d.fastEntry||!d.fastReady||d.savedExpense||String(d.fastRevision)!==terceiro)return new Response("ok");
        if(acao==="fca"){await askFastCategory(cb.message.chat.id,row.user_id,pendId,d,cb.message.message_id);return new Response("ok");}
        acao="nam";terceiro="edit";
      }
      if(acao==="fct"){
        const d=row.dados,[rev,index]=String(terceiro||"").split(".");
        if(!d.fastEntry||d.savedExpense||d.fastReady||String(d.fastCategoryRevision)!==rev||!/^[0-9]+$/.test(index||"")||!CATEGORIAS[Number(index)])return new Response("ok");
        const categoria=CATEGORIAS[Number(index)];
        const dados={...d,categoria,fastCategoryRevision:null};
        const saved=await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id,"PATCH",{dados});
        if(!saved.ok||!saved.data?.length){await send(cb.message.chat.id,"Não consegui atualizar a categoria. Nenhum gasto foi salvo.");return new Response("ok");}
        await proximoPasso({chatId:cb.message.chat.id,messageId:cb.message.message_id,pendId,userId:row.user_id,dados,categoria});return new Response("ok");
      }
      if(acao==="fsp"){
        const current=row.dados,[revision,scope]=String(terceiro||"").split(".");
        if(!current.fastEntry||current.fastReady||current.savedExpense||!current.awaitingSpace||String(current.scopeRevision)!==revision||!["pessoal","casal"].includes(scope))return new Response("ok");
        const d={...current,fastSpace:scope,fastReady:false,awaitingSpace:false,cardId:null,cardWorkspace:null,cartao:null};
        const claim=await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id+"&dados->>scopeRevision=eq."+revision+"&dados->>awaitingSpace=eq.true","PATCH",{dados:d});
        if(!claim.ok||!claim.data?.length)return new Response("ok");
        await proximoPasso({chatId:cb.message.chat.id,messageId:cb.message.message_id,pendId,userId:row.user_id,dados:d,categoria:d.categoria});return new Response("ok");
      }
      if(acao==="fra"){
        const d=row.dados,[revision,choice]=String(terceiro||"").split(".");
        if(!d.fastEntry||!d.fastReady||d.savedExpense||d.levarContas||String(d.fastRevision)!==revision||
          !/^\d{1,10}$/.test(revision||"")||!["space","card"].includes(choice))return new Response("ok");
        if(choice==="card"&&!["Crédito","Débito"].includes(d.pagamento))return new Response("ok");
        const next={...d,fastReady:false,nameReview:false,nameConfirmed:false,cartao:null,cardId:null,
          cardWorkspace:null,debitNoCard:false,invoicePlan:null,invoiceSplitStart:null,
          ...(choice==="space"?{fastSpace:null,expenseWorkspace:null}:{})};
        const gate="&dados->>fastRevision=eq."+revision+"&dados->>fastReady=eq.true";
        const claimed=await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id+gate,"PATCH",{dados:next});
        if(!claimed.ok){await send(cb.message.chat.id,"Não consegui continuar. Nada foi salvo.");return new Response("ok");}
        if(!claimed.data?.length)return new Response("ok");
        await proximoPasso({chatId:cb.message.chat.id,messageId:cb.message.message_id,pendId,userId:row.user_id,dados:next,categoria:next.categoria});
        return new Response("ok");
      }
      if(acao==="fst"){
        const d=row.dados;
        if(!d.fastEntry||!d.fastReady||d.savedExpense||d.levarContas||String(d.fastRevision)!==terceiro){await send(cb.message.chat.id,"Use o resumo mais recente. Não criei outro lançamento.");return new Response("ok");}
        const next={...d,nameConfirmed:true,nameReview:false,fastReady:false};
        // Claim only this exact visible summary. Concurrent retry or correction cannot use the same confirmation twice.
        const saved=await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id+"&dados->>fastRevision=eq."+d.fastRevision+"&dados->>fastReady=eq.true","PATCH",{dados:next});
        if(!saved.ok){await send(cb.message.chat.id,"Não consegui confirmar esta etapa. Tente novamente.");return new Response("ok");}
        if(!saved.data?.length)return new Response("ok");
        row.dados=next;confirmedQuick=true;acao="esp";terceiro=d.fastSpace;
      }
      if(acao==="nam"){
        const d=row.dados;
        const linked=await sb("telegram_links?chat_id=eq."+cb.message.chat.id+"&select=user_id");
        if(linked.data?.[0]?.user_id!==row.user_id)return new Response("ok");
        if(!d?.nameReview||d.nameConfirmed||new Date(row.expira)<=new Date())return new Response("ok");
        if(terceiro==="edit"){
          const saved=await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id,"PATCH",{dados:{...d,nameReview:false,awaitingName:true,fastReady:false,fastRevision:Number(d.fastRevision||0)+1}});
          if(!saved.ok){await send(cb.message.chat.id,"Não consegui abrir a edição. Tente novamente.");return new Response("ok");}
          await tg("editMessageText",{chat_id:cb.message.chat.id,message_id:cb.message.message_id,text:"Qual é o nome correto? Digite só o nome, por exemplo: Dom Cléo."});
          await send(cb.message.chat.id,"Digite o nome correto abaixo.",{keyboard:[[{text:"Cancelar correção"}]],resize_keyboard:true});return new Response("ok");
        }
        if(terceiro!=="ok")return new Response("ok");
        const next={...d,nameReview:false,awaitingName:false,nameConfirmed:true};
        const saved=await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id,"PATCH",{dados:next});
        if(!saved.ok){await send(cb.message.chat.id,"Não consegui confirmar o nome. Tente novamente.");return new Response("ok");}
        if(next.categoria)await proximoPasso({chatId:cb.message.chat.id,messageId:cb.message.message_id,pendId,userId:row.user_id,dados:next,categoria:next.categoria});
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
        const candidates=q.data.filter(c=>d.vinculoCandidates?.includes(c.id)&&(contaValeNoMesAutoBot(c,mes)||paid.data?.some(p=>p.conta_id===c.id))&&Math.round((botAmount(c,mes)??0)*100)===Math.round(Number(d.valor)*100)&&accountMatchName(c.descricao)===accountMatchName(d.loja));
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
        await tg("editMessageText",{chat_id:cb.message.chat.id,message_id:cb.message.message_id,parse_mode:"HTML",text:(chosen?"Confirmado: o gasto é o pagamento de "+escHtml(chosen.descricao)+". Conta com baixa, sem criar outro lançamento.":"Confirmado: é outro gasto. O lançamento e a conta são considerados separadamente; a situação da conta não foi alterada.")+savedInvoiceText(d)});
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
          const d={fixedWizard:true,wizardVersion:2,parcelada:terceiro==="parcelada",descricao:row.dados.loja,total:Number(row.dados.valor),categoria:row.dados.categoria||"Outros",classe:terceiro==="parcelada"?"Extra":"Fixa",dataGasto:row.dados.data,split_pct:50};
          await wizardNext(cb.message.chat.id,row,d);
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
      if(acao==="pag"){
        const cur=row.dados,pagamento=expensePaymentMethod(terceiro);
        if(!cur.awaitingPayment||cur.fastReady||cur.savedExpense||!pagamento||
          (cur.paymentCardType&&!["Crédito","Débito"].includes(pagamento)))return new Response("ok");
        const d={...cur,pagamento,pagamentoCerto:true,awaitingPayment:false,paymentCardType:false,cartao:null,cardId:null,cardWorkspace:null};
        const claim=await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id+"&dados->>awaitingPayment=eq.true","PATCH",{dados:d});
        if(!claim.ok||!claim.data?.length)return new Response("ok");
        await proximoPasso({chatId:cb.message.chat.id,messageId:cb.message.message_id,pendId,userId:row.user_id,dados:d,categoria:d.categoria});
        return new Response("ok");
      }
      if(acao==="car"||acao==="cfr"){
        const cur=row.dados,[revision,index]=String(terceiro||"").split(".");
        if(!cur.awaitingCard||cur.fastReady||cur.savedExpense||String(cur.strictCardRevision)!==revision||
           !["Crédito","Débito"].includes(cur.pagamento))return new Response("ok");
        const opts={chatId:cb.message.chat.id,messageId:cb.message.message_id,pendId,userId:row.user_id,categoria:cur.categoria};
        if(acao==="cfr"){await proximoPasso({...opts,dados:cur});return new Response("ok");}
        const pick=/^\d+$/.test(index||"")?cur.strictCardOptions?.[Number(index)]:null;
        const none=index==="none"&&cur.pagamento==="Débito";
        if(!pick&&!none)return new Response("ok");
        const d={...cur,awaitingCard:false,cartao:pick?.nome||null,cardId:pick?.id||null,cardWorkspace:pick?cur.expenseWorkspace:null,debitNoCard:none};
        const claim=await sb("telegram_pendentes?id=eq."+pendId+"&user_id=eq."+row.user_id+"&dados->>strictCardRevision=eq."+revision+"&dados->>awaitingCard=eq.true","PATCH",{dados:d});
        if(!claim.ok||!claim.data?.length)return new Response("ok");
        await proximoPasso({...opts,dados:d});
        return new Response("ok");
      }

      if (acao === "esp") {
        if(row.dados.savedExpense||row.dados.vinculoConta||row.dados.levarContas)return new Response("ok");
        if(!confirmedQuick){await proximoPasso({chatId:cb.message.chat.id,messageId:cb.message.message_id,pendId,userId:row.user_id,dados:row.dados,categoria:row.dados.categoria});return new Response("ok");}
        if(!row.dados.nameConfirmed){await reviewExpenseName(cb.message.chat.id,pendId,row.dados,row.dados.categoria,cb.message.message_id);return new Response("ok");}
        if(row.dados.vinculoConta||row.dados.levarContas)return new Response("ok");
        const espaco = terceiro; // "pessoal" ou "casal"
        const d = row.dados;
        const casal = await casalWorkspaceId(row.user_id);
        if(!["pessoal","casal"].includes(espaco)||espaco==="casal"&&!casal){await send(cb.message.chat.id,"Não foi possível confirmar o espaço Casal. Confira seu vínculo antes de salvar.");if(d.fastEntry)await proximoPasso({chatId:cb.message.chat.id,pendId,userId:row.user_id,dados:d,categoria:d.categoria});return new Response("ok");}
        const ws = espaco === "casal" ? casal : row.user_id;
        const ins = await salvarLancamento(row.user_id, ws, {...d,lancamentoId:pendId}, d.categoria);
        if (!ins.ok) {
          const cardChanged=ins.data?.code==="expense_card_invalid";
          const note=cardChanged?"O cartão não está mais disponível para esse lançamento. Escolha um cartão do espaço e confirme de novo. Nada foi salvo.":ins.data?.code==="expense_cycle_changed"?"O ciclo ou o rateio do cartão mudou. Confira o novo resumo. Nada foi salvo.":"Não consegui confirmar a gravação. O rascunho foi mantido; confira o app antes de tentar novamente.";
          await tg("editMessageText",{chat_id:cb.message.chat.id,message_id:cb.message.message_id,text:note,parse_mode:"HTML"});
          if(d.fastEntry)await proximoPasso({chatId:cb.message.chat.id,pendId,userId:row.user_id,dados:cardChanged?{...d,cardId:null,cartao:null,cardWorkspace:null}:d,categoria:d.categoria});
        } else {
          const valorFmt = Number(d.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
          const onde = espaco === "casal" ? "no espaço Casal" : "no seu Pessoal";
          // Baixa automática: se o gasto for uma conta cadastrada, marca paga.
          // Se baixou, a conta já existe — não oferece criar outra.
          if(await perguntarVinculoConta(row.user_id,ws,d,pendId,cb.message.chat.id,cb.message.message_id))return new Response("ok");
          const novo = { ...d, user_id: row.user_id, lancadoEm: ws, lancamentoId:pendId, savedExpense:true };
          await sb(`telegram_pendentes?id=eq.${pendId}&user_id=eq.${row.user_id}`, "PATCH", { dados: novo });
          await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: `✅ Lançado ${onde}: <b>${escHtml(d.loja)}</b> — ${valorFmt} (${d.categoria}).${savedInvoiceText(d)||"\n\nPode enviar o próximo gasto."}`, parse_mode: "HTML", reply_markup: { inline_keyboard: [] } });
        }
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
    console.error("[tg] processamento indisponível");
  }
  return new Response("ok");
});
