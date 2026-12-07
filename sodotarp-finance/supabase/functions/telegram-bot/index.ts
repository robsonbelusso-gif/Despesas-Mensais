// Sodotarp Finance — Bot do Telegram (v1, teste)
// Recebe a foto da notinha, lê com OCR, pede a categoria e lança no Pessoal.
// Secrets (Edge Function → Settings): TELEGRAM_BOT_TOKEN, SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY, OCR_API_KEY (opcional; padrão "helloworld" p/ teste),
// TELEGRAM_SECRET (opcional; mesmo valor do secret_token do setWebhook).
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const TG = Deno.env.get("TELEGRAM_BOT_TOKEN")!;
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OCR_KEY = Deno.env.get("OCR_API_KEY") || "helloworld";
const TG_SECRET = Deno.env.get("TELEGRAM_SECRET") || "";
const CATEGORIAS = ["Mercado", "Restaurante/Delivery", "Farmácia", "Combustível", "Outros"];

async function tg(method: string, body: Record<string, unknown>) {
  const r = await fetch(`https://api.telegram.org/bot${TG}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return await r.json().catch(() => ({}));
}
const send = (chat_id: number, text: string, reply_markup?: unknown) =>
  tg("sendMessage", { chat_id, text, parse_mode: "HTML", ...(reply_markup ? { reply_markup } : {}) });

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
  return parseFloat(s.replace(/\./g, "").replace(",", "."));
}
function extrair(texto: string) {
  const linhas = texto.split("\n").map((l) => l.trim()).filter(Boolean);
  // Data: primeira DD/MM/AAAA encontrada.
  const dataM = texto.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  const data = dataM ? `${dataM[3]}-${dataM[2]}-${dataM[1]}` : new Date().toISOString().slice(0, 10);
  const numRe = /(\d{1,3}(?:\.\d{3})*,\d{2})/g;
  // Valor: prefere o VALOR A PAGAR (o que saiu do bolso, já com descontos);
  // senão o VALOR TOTAL; nunca o VALOR PAGO (dinheiro entregue) nem o TROCO.
  let valor = 0;
  const aPagarLinha = linhas.find((l) => /valor\s*a\s*pagar/i.test(l));
  const aPagarM = aPagarLinha ? [...aPagarLinha.matchAll(numRe)] : [];
  if (aPagarM.length) valor = brToNum(aPagarM[aPagarM.length - 1][1]);
  if (!valor) {
    const totalLinha = linhas.find((l) => /valor\s*total/i.test(l) && !/pago/i.test(l));
    const totalM = totalLinha ? [...totalLinha.matchAll(numRe)] : [];
    if (totalM.length) valor = brToNum(totalM[totalM.length - 1][1]);
  }
  if (!valor) {
    const totalM2 = texto.match(/TOTAL\s*(?:A\s*PAGAR|R\$)?[^0-9]{0,25}(\d{1,3}(?:\.\d{3})*,\d{2})/i);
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
  const pagamento = pagEsp
    ? ({ "débito": "Débito", "debito": "Débito", "crédito": "Crédito", "credito": "Crédito", "dinheiro": "Dinheiro", "pix": "Pix" } as Record<string, string>)[pagEsp[0].toLowerCase()]
    : (/cart[aã]o/i.test(pagRegiao) ? "Cartão" : "Cartão");
  // Loja: prefere linha com LTDA/ME/EIRELI ou nome de mercado; senão a primeira linha com letras.
  const loja = linhas.find((l) => /ltda|eireli|\bme\b|s\.a\.|supermercado|mercado|atacado|loja/i.test(l))
    || linhas.find((l) => /[A-Za-zÀ-ú]{3,}/.test(l) && !/cnpj|cpf|inscri|endere|telefone|documento|auxiliar|nota fiscal/i.test(l))
    || "Compra";
  return { valor, data, loja: loja.slice(0, 60), pagamento };
}

async function ocrFoto(bytes: Uint8Array): Promise<string> {
  const form = new FormData();
  form.append("apikey", OCR_KEY);
  form.append("language", "por");
  form.append("scale", "true");
  form.append("OCREngine", "2");
  form.append("detectOrientation", "true");
  form.append("file", new Blob([bytes], { type: "image/jpeg" }), "nota.jpg");
  const r = await fetch("https://api.ocr.space/parse/image", { method: "POST", body: form });
  const j = await r.json().catch(() => ({}));
  return j?.ParsedResults?.[0]?.ParsedText || "";
}

async function responderCategoria(chatId: number, dados: { valor: number; data: string; loja: string }, pendId: string) {
  const teclado = {
    inline_keyboard: [
      ...[0, 1, 2, 3, 4].map((i) => [{ text: CATEGORIAS[i], callback_data: `cat:${pendId}:${CATEGORIAS[i]}` }]).reduce((acc: unknown[][], row: unknown[], i: number) => {
        if (i % 2 === 0) acc.push(row); else acc[acc.length - 1].push(row[0]);
        return acc;
      }, []),
      [{ text: "❌ Cancelar", callback_data: `cancel:${pendId}` }],
    ],
  };
  const valorFmt = dados.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const dataFmt = dados.data.split("-").reverse().join("/");
  await send(chatId, `Achei isto:\n<b>${dados.loja}</b>\nValor: <b>${valorFmt}</b>\nData: ${dataFmt}\n\nEscolha a categoria para lançar:\n<i>Valor errado? Responda só com o valor certo (ex.: 85,41) que eu corrijo.</i>`, teclado);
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
  const m = texto.match(/(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2}|\d+\.\d{2}|\d+)/);
  if (!m) return null;
  const valor = brToNum(m[1]);
  let resto = texto.replace(m[0], " ").toLowerCase().replace(/r\$/g, " ");
  // tira palavras de preenchimento ("gastei 30 reais no futebol" → "futebol")
  resto = resto.replace(/\b(gastei|gastou|gastos|paguei|pagou|comprei|comprou|custou|foi|reais|real|no|na|nos|nas|em|de|do|da|dos|das|com|por|o|a|os|as|um|uma|e|pra|para)\b/g, " ").replace(/\s+/g, " ").trim();
  // categoria por nome exato ou sinônimo ("futebol" → Lazer)
  let categoria: string | null = null;
  let palavraCat = "";
  for (const [cat, sins] of Object.entries(SINONIMOS)) {
    const achado = sins.find((s) => new RegExp(`\\b${s}\\b`, "i").test(resto));
    if (achado) { categoria = cat; palavraCat = achado; break; }
    if (new RegExp(`\\b${cat.replace("/", "\\/")}\\b`, "i").test(resto)) { categoria = cat; palavraCat = cat; break; }
  }
  let loja = resto;
  if (categoria && palavraCat) loja = resto.replace(new RegExp(`\\b${palavraCat.replace("/", "\\/")}\\b`, "i"), "").replace(/\s+/g, " ").trim();
  if (!loja) loja = palavraCat ? palavraCat.charAt(0).toUpperCase() + palavraCat.slice(1) : "Gasto manual";
  return { valor, loja: loja.slice(0, 60), categoria, data: new Date().toISOString().slice(0, 10) };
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

serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  if (TG_SECRET) {
    const sig = req.headers.get("x-telegram-bot-api-secret-token") || "";
    if (sig !== TG_SECRET) return new Response("unauthorized", { status: 401 });
  }
  const update = await req.json().catch(() => ({}));
  try {
    // ---- /start CODIGO: vincular conta ----
    const msg = update.message;
    // Aceita também só os 6 dígitos digitados, sem o /start.
    const textoMsg = (msg?.text || "").trim();
    const soCodigo = /^\d{6}$/.test(textoMsg) ? textoMsg : null;
    if (msg?.text?.startsWith("/start") || soCodigo) {
      const codigo = soCodigo || (msg.text.split(" ")[1] || "").trim();
      const chatId = msg.chat.id;
      console.log("[tg] vincular: codigo recebido =", codigo, "chat =", chatId);
      if (!codigo) {
        await send(chatId, "Olá! Eu sou o bot do <b>Sodotarp Finance</b> 🧾\n\n<b>Para começar (só na primeira vez):</b>\n1️⃣ No app, vá em <b>Ajuda → Telegram</b> e toque em <b>Gerar código</b>.\n2️⃣ Toque em <b>Abrir o bot no Telegram</b> — o código já vai junto e sua conta fica vinculada.\n\n<b>Depois, para lançar um gasto:</b>\n📸 Envie a <b>foto da notinha</b> — eu leio valor, loja e data.\n⌨️ Ou <b>digite como você fala</b>, ex.: <code>45,90 Bono Mercado</code> ou <code>gastei 30 reais no futebol</code>\n\nVocê confirma a categoria antes de eu lançar no seu Pessoal.");
      } else {
        const q = await sb(`telegram_links?codigo=eq.${codigo}&select=user_id,codigo_expira`);
        console.log("[tg] vincular: busca ok =", q.ok, "status =", q.status, "linhas =", Array.isArray(q.data) ? q.data.length : typeof q.data, "expira =", Array.isArray(q.data) && q.data[0] ? q.data[0].codigo_expira : null, "erro =", !q.ok ? JSON.stringify(q.data).slice(0, 300) : null);
        const row = q.data?.[0];
        if (!row || new Date(row.codigo_expira) < new Date()) {
          await send(chatId, "Esse código não vale mais (vale por 60 minutos). Gere um novo no app e tente de novo.");
        } else {
          await sb(`telegram_links?user_id=eq.${row.user_id}`, "PATCH", { chat_id: chatId });
          await send(chatId, "✅ Conta vinculada! Agora você já pode lançar:\n\n📸 <b>Foto da notinha:</b> envie a foto que eu leio valor, loja e data.\n⌨️ <b>Digitado:</b> escreva como você fala, ex.: <code>45,90 Bono Mercado</code> ou <code>gastei 30 reais no futebol</code>\n\nDepois você confirma a categoria e eu lanço no seu espaço Pessoal. Se o valor da foto estiver errado, responda só com o valor certo que eu corrijo.");
        }
      }
      return new Response("ok");
    }
    if (msg?.text === "/ajuda" || msg?.text === "/help") {
      await send(msg.chat.id, "Você pode lançar de 2 jeitos:\n🧾 <b>Foto da notinha:</b> envie a foto e eu leio valor, loja e data.\n⌨️ <b>Digitado:</b> mande como você fala, ex.: <code>45,90 Bono Mercado</code> ou <code>gastei 30 reais no futebol</code>\n\nDepois você escolhe a categoria e eu lanço no seu Sodotarp Finance.");
      return new Response("ok");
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
      // Correção de valor de uma leitura pendente: só o número, ex.: "85,41".
      const mNum = msg.text.trim().match(/^(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2}|\d+\.\d{2})$/);
      if (mNum) {
        const pend = await sb(`telegram_pendentes?chat_id=eq.${chatId}&order=created_at.desc&limit=1&select=*`);
        const prow = pend.data?.[0];
        if (prow && new Date(prow.expira) > new Date()) {
          const d = { ...prow.dados, valor: brToNum(mNum[1]) };
          await sb(`telegram_pendentes?id=eq.${prow.id}`, "PATCH", { dados: d });
          await responderCategoria(chatId, d, prow.id);
          return new Response("ok");
        }
      }
      const p = parseTexto(msg.text);
      if (!p || !p.valor) {
        await send(chatId, "Não achei um valor aí. Tente assim:\n⌨️ <code>45,90 Bono Mercado</code>\n⌨️ <code>gastei 30 reais no futebol</code>\n📸 Ou envie a foto da notinha.");
        return new Response("ok");
      }
      if (p.categoria) {
        const nome = await nomeUsuario(userId);
        const ins = await sb("lancamentos", "POST", [{
          id: crypto.randomUUID(), workspace_id: userId, user_id: userId,
          data: p.data, hora: "", pessoa: nome, origem: "Telegram",
          pagamento: "Cartão", local: p.loja, valor: p.valor,
          cartao: "Não identificado", categoria: p.categoria, kind: "expense",
        }]);
        const valorFmt = p.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
        console.log("[tg] lancamento digitado: ok =", ins.ok, "status =", ins.status, "erro =", !ins.ok ? JSON.stringify(ins.data).slice(0, 300) : null);
        await send(chatId, ins.ok
          ? `✅ Lançado no seu Pessoal: <b>${p.loja}</b> — ${valorFmt} (${p.categoria}).`
          : "Não consegui salvar. Tente de novo ou lance pelo app.");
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
      const maior = msg.photo[msg.photo.length - 1];
      const file = await tg("getFile", { file_id: maior.file_id });
      const path = file?.result?.file_path;
      if (!path) { await send(chatId, "Não consegui baixar a foto. Tente de novo."); return new Response("ok"); }
      const img = await fetch(`https://api.telegram.org/file/bot${TG}/${path}`);
      const bytes = new Uint8Array(await img.arrayBuffer());
      await send(chatId, "Lendo a notinha… 🔍");
      const texto = await ocrFoto(bytes);
      if (!texto.trim()) {
        await send(chatId, "Não consegui ler nada nessa foto. Tente uma foto mais nítida, com a notinha bem iluminada e reta.");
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
    // ---- Botão de categoria / cancelar ----
    const cb = update.callback_query;
    if (cb?.data) {
      const [acao, pendId, categoria] = cb.data.split(":");
      const pend = await sb(`telegram_pendentes?id=eq.${pendId}&select=*`);
      const row = pend.data?.[0];
      if (!row) { await tg("answerCallbackQuery", { callback_query_id: cb.id, text: "Expirou. Envie a foto de novo." }); return new Response("ok"); }
      if (acao === "cancel") {
        await sb(`telegram_pendentes?id=eq.${pendId}`, "DELETE");
        await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: "Cancelado — nada foi lançado.", parse_mode: "HTML" });
        await tg("answerCallbackQuery", { callback_query_id: cb.id });
        return new Response("ok");
      }
      const d = row.dados;
      const nome = await nomeUsuario(row.user_id);
      const ins = await sb("lancamentos", "POST", [{
        id: crypto.randomUUID(),
        workspace_id: row.user_id,
        user_id: row.user_id,
        data: d.data,
        hora: "",
        pessoa: nome,
        origem: "Telegram",
        pagamento: d.pagamento || "Cartão",
        local: d.loja,
        valor: d.valor,
        cartao: "Não identificado",
        categoria,
        kind: "expense",
      }]);
      await sb(`telegram_pendentes?id=eq.${pendId}`, "DELETE");
      console.log("[tg] lancamento botao: ok =", ins.ok, "status =", ins.status, "erro =", !ins.ok ? JSON.stringify(ins.data).slice(0, 300) : null);
      if (!ins.ok) {
        await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: "Não consegui salvar. Tente de novo ou lance pelo app.", parse_mode: "HTML" });
      } else {
        const valorFmt = Number(d.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
        await tg("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: `✅ Lançado no seu Pessoal: <b>${d.loja}</b> — ${valorFmt} (${categoria}). Você pode mudar a categoria ou o pagamento no app.`, parse_mode: "HTML" });
      }
      await tg("answerCallbackQuery", { callback_query_id: cb.id });
      return new Response("ok");
    }
  } catch (e) {
    console.error(e);
  }
  return new Response("ok");
});
