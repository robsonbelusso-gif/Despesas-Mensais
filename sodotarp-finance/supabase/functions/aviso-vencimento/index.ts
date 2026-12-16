// Sodotarp Finance — Aviso de vencimento por e-mail
// Roda 1x por dia (pg_cron + pg_net, ver supabase/aviso-vencimento.sql):
// manda 1 e-mail quando faltam até 3 dias para acabar o teste grátis
// (status=trial) ou a assinatura (status=ativa), e marca aviso_*_em
// na linha para nunca repetir. O app já avisa na tela; isto cobre
// quem não abre o app nesses dias.
// Segredos obrigatórios da função, configurados no Supabase:
//   SMTP_PASS       senha de app do iCloud (NUNCA pelo chat)
//   AVISO_SECRET    segredo compartilhado com o pg_cron (header x-aviso-secret)
// Opcionais: SMTP_HOST (padrão smtp.mail.me.com), SMTP_PORT (587),
//   SMTP_USER (padrão robsonbelusso@icloud.com), OWNER_USER_IDS (csv, p/ pular donos)
// Automáticos do Supabase: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
// @ts-ignore: nodemailer via npm é o jeito suportado no runtime do Supabase
import nodemailer from "npm:nodemailer@6.9.16";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const AVISO_SECRET = Deno.env.get("AVISO_SECRET") || "";
const SMTP_HOST = Deno.env.get("SMTP_HOST") || "smtp.mail.me.com";
const SMTP_PORT = Number(Deno.env.get("SMTP_PORT") || "587");
const SMTP_USER = Deno.env.get("SMTP_USER") || "robsonbelusso@icloud.com";
const SMTP_PASS = Deno.env.get("SMTP_PASS") || "";
const OWNERS = new Set((Deno.env.get("OWNER_USER_IDS") || "").split(",").map((s) => s.trim()).filter(Boolean));
const APP_URL = "https://finance.sodotarp.com.br/login";
const DE_3_DIAS_MS = 3 * 24 * 60 * 60 * 1000;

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

function fmtData(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" });
}

serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("method not allowed", { status: 405, headers: { Allow: "POST" } });
  }
  if (!AVISO_SECRET.trim()) {
    return new Response("service unavailable", { status: 503 });
  }
  if (req.headers.get("x-aviso-secret") !== AVISO_SECRET) {
    return new Response("unauthorized", { status: 401 });
  }
  if (!SMTP_PASS) {
    console.log("[aviso] SMTP_PASS não configurado — nada enviado");
    return Response.json({ ok: false, erro: "SMTP_PASS ausente" });
  }
  const transport = nodemailer.createTransport({
    host: SMTP_HOST, port: SMTP_PORT, secure: SMTP_PORT === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
  const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[character]!));
  const sendNotice = (message: {
    from: { name: string; address: string }; replyTo: string; to: string; subject: string; text: string;
  }) => transport.sendMail({
    ...message,
    html: '<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f7f7f8;font-family:Arial,sans-serif;color:#202124">' +
      '<table role="presentation" style="width:100%;max-width:580px;margin:24px auto;background:#fff;border-collapse:collapse">' +
      '<tr><td style="padding:22px;background:#202124;color:#fff;font-size:22px;font-weight:bold;border-bottom:5px solid #f97316">Sodotarp Finance</td></tr>' +
      '<tr><td style="padding:24px;line-height:1.6">' + escapeHtml(message.text).replace(/\n/g, "<br>") +
      '<p><a href="' + APP_URL + '" style="display:inline-block;padding:12px 20px;background:#b94708;color:#fff;text-decoration:none;border-radius:8px">Abrir Sodotarp Finance</a></p>' +
      '</td></tr></table></body></html>',
  });
  const agora = Date.now();
  const limite = new Date(agora + DE_3_DIAS_MS).toISOString();
  const hojeISO = new Date(agora).toISOString();
  let enviados = 0;

  const trials = await sb(
    `assinaturas?status=eq.trial&aviso_trial_em=is.null&trial_fim=gte.${hojeISO}&trial_fim=lte.${limite}&select=user_id,email,trial_fim,plano`,
  );
  for (const row of Array.isArray(trials.data) ? trials.data : []) {
    if (!row.email || OWNERS.has(row.user_id)) continue;
    try {
      await sendNotice({
        from: { name: "Sodotarp Finance", address: "cobranca@sodotarp.com.br" },
        replyTo: "suporte@sodotarp.com.br",
        to: row.email,
        subject: "Seu teste grátis do Sodotarp Finance acaba em 3 dias",
        text: `Olá!\n\nSeu teste grátis de 30 dias do Sodotarp Finance acaba em ${fmtData(row.trial_fim)}.\n` +
  `Para continuar usando sem interrupção, pague pelo Pix no app: R$ 19,99/mês (Individual) ou R$ 29,99/mês (Casal, pros dois).\n` +
  `É só abrir o app, tocar em pagar e depois em "Já paguei": ${APP_URL}\n\n` +
  `Se não pagar, o acesso só expira — nada é cobrado automaticamente.\n— Sodotarp Finance`,
});
await sb(`assinaturas?user_id=eq.${row.user_id}`, "PATCH", { aviso_trial_em: new Date().toISOString() });
enviados++;
console.log("[aviso] trial avisado:", row.email);
} catch (e) {
  console.log("[aviso] erro ao avisar trial:", row.email, String(e).slice(0, 300));
}
}
const ativas = await sb(
  `assinaturas?status=eq.ativa&aviso_acesso_em=is.null&acesso_ate=gte.${hojeISO}&acesso_ate=lte.${limite}&select=user_id,email,acesso_ate,plano`,
);
for (const row of Array.isArray(ativas.data) ? ativas.data : []) {
  if (!row.email || OWNERS.has(row.user_id)) continue;
  const preco = row.plano === "casal" ? "R$ 29,99/mês (Casal)" : "R$ 19,99/mês (Individual)";
  try {
    await sendNotice({
      from: { name: "Sodotarp Finance", address: "cobranca@sodotarp.com.br" },
        replyTo: "suporte@sodotarp.com.br",
      to: row.email,
      subject: "Sua assinatura do Sodotarp Finance vence em 3 dias",
      text:
      `Olá!\n\nSua assinatura do Sodotarp Finance (${preco} no Pix) vence em ${fmtData(row.acesso_ate)}.\n` +
      `Renove pelo app, em "Já paguei", para não perder o acesso: ${APP_URL}\n\n` +
      `Se não renovar, o acesso só expira — nada é cobrado automaticamente.\n— Sodotarp Finance`,
    });
    await sb(`assinaturas?user_id=eq.${row.user_id}`, "PATCH", { aviso_acesso_em: new Date().toISOString() });
    enviados++;
    console.log("[aviso] assinatura avisada:", row.email);
  } catch (e) {
    console.log("[aviso] erro ao avisar assinatura:", row.email, String(e).slice(0, 300));
  }
}

return Response.json({ ok: true, enviados });
});
