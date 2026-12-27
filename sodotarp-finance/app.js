Warning: truncated output (original token count: 101062)
Total output lines: 6589

/* Sodotarp Finance — Robson & Yanca (versão com páginas separadas + sincronização + login + espaços)
 *
 * Regras de finanças ADAPTADAS do Seiva Finance Agent (branch develop,
 * robsonbelusso-gif/seiva-finance-agent), lidas via GitHub, sem copiar
 * .env, segredos ou nada do Supabase original:
 *  - src/lib/finance/movement-semantics.ts:
 *      Pix recebido = entrada; Pix enviado = saída; transferência entre
 *      contas próprias / membros do mesmo espaço = movimento interno e
 *      NÃO entra no total de despesas. Direção desconhecida = "A revisar".
 *  - src/lib/finance/duplicate-candidate.ts:
 *      duplicata candidata = mesmo valor + mesma data (+ mesma descrição
 *      aqui, adaptação para o nosso modelo sem accountId). Uma candidata
 *      NUNCA é mesclada automaticamente: o usuário confirma antes.
 *  - src/lib/lancamentos.ts: mês de competência YYYY-MM, data de hoje
 *    em ISO sem deslocamento de fuso, formatação dd/mm/aaaa.
 *  - src/routes/_authenticated/dashboard.tsx: cartões de indicadores
 *    (saldo do mês, totais) + estrutura de dashboard.
 *  - src/components/lancamentos/transaction-dialog.tsx: campos do
 *    formulário de lançamento (tipo, descrição, valor, conta/cartão,
 *    categoria, data de transação e de competência).
 *
 * Páginas (cada uma chama só o que precisa, pelo data-page do <body>):
 *   index.html       → Dashboard (indicadores + visuais); metas.html e despesas-fixas.html têm as próprias páginas
 *   lancamentos.html → Lista detalhada com filtros + exportação CSV
 *   lancar.html      → Formulário rápido de lançamento
 *   relatorio.html   → Relatório mensal simples
 *   login.html       → Entrar / Criar acesso (Supabase Auth)
 *
 * Persistência: os lançamentos passam pela camada Store (store.js).
 * Sem Supabase configurado (config.js vazio), ficam no localStorage
 * deste navegador. Com Supabase configurado, ficam na tabela
 * `lancamentos` do projeto e sincronizam entre os dois celulares.

 * na tabela `lancamentos` (historico=true) — data.js ficou vazio e
 * não contém mais os dados do casal.
 *
 * Espaços: Pessoal (só a pessoa logada) e Casal (Robson + Yanca no mesmo
 * workspace). O histórico pertence ao espaço Casal deles e só aparece
 * nele, protegido por RLS — outros usuários/casais não o veem.
 * Linhas históricas nunca mostram o botão "excluir" nem entram no
 * contador "No app" (que conta só os lançamentos feitos no app).
 *
 * Robustez (correção de 07/12/2026): a v2 chegou ao GitHub Pages com o
 * HTML novo e o app.js antigo em cache — e o app.js antigo quebrava
 * (initFilters sem guarda de elemento nulo; init sem Store) deixando o
 * dashboard em branco ("—"). Por isso os assets agora têm versão
 * (?v=3) e a inicialização é defensiva: se qualquer parte falhar, o
 * resto ainda renderiza e um aviso visível aparece no topo da página.
 */

const CATEGORIAS_VEICULARES = ["Financiamento Veicular", "Seguro Veicular"];
const CATEGORIAS = [...CATEGORIAS_VEICULARES,"Casa","Mercado","Farmácia","Lazer","Animais","Saúde/Bem-estar","Combustível","Manutenção Veicular","Restaurante/Delivery","Padaria","Pessoal","Presente","Vestuário","Outros","Telefonia","Educação","Transporte","Assinaturas e Serviços","Impostos e Taxas"].sort((a,b) => a.localeCompare(b, "pt-BR"));
// (A lista fixa antiga de cartões do casal foi removida: sem cartão
// cadastrado, o dropdown mostra só as opções genéricas — ver cartoesAtivos.)
const PAGAMENTOS = ["Pix","Débito","Crédito","Cartão","Dinheiro","Pix/Dinheiro"]; // filtros, inclui rótulo legado
const LS_ULTIMO_USO = "seiva-casal-ultimo-uso-v1";
const LS_METAS_FALLBACK = "seiva-casal-metas-v1";
const LS_FIXAS_FALLBACK = "seiva-casal-fixas-v1";

// Os scripts carregam nesta ordem: config.js, data.js, store.js, auth.js, app.js.
// Se algum deles falhar (ex.: cache antigo ou arquivo ausente), o app não
// pode morrer em silêncio: estes testes decidem o modo degradado.
const HAS_STORE = typeof Store !== "undefined";
const HAS_AUTH = typeof Auth !== "undefined";

/* ---------- Regras de finanças (adaptadas do Seiva) ---------- */

// movement-semantics.ts: classifyMovement
function classifyMovement({ rail, direction, verifiedInternal }) {
  if (verifiedInternal) {
    if (rail === "pix" || rail === "transfer") return "internal_transfer";
    return "review";
  }
  if (direction === "unknown") return "review";
  if (rail === "pix" || rail === "transfer") return direction === "in" ? "income" : "expense";
  if (rail === "card" && direction === "out") return "expense";
  if ((rail === "cash" || rail === "legacy_non_credit") && direction === "out") return "expense";
  return "review";
}
const affectsExpenseTotal = (kind) => kind === "expense"; // movement-semantics.ts

function railOf(pagamento) {
  if (pagamento === "Pix") return "pix";
  if (pagamento === "Dinheiro") return "cash";
  if (normDesc(pagamento) === "pix dinheiro") return "legacy_non_credit";
  if (pagamento === "Débito" || pagamento === "Crédito" || pagamento === "Cartão") return "card";
  return "other";
}

// duplicate-candidate.ts, adaptado: mesmo valor (centavos) + mesma data
// + mesma descrição normalizada + mesma pessoa = duplicata candidata.
function normDesc(s) {
  return (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
function isPotentialDuplicate(a, b) {
  if (Math.round(a.valor * 100) !== Math.round(b.valor * 100)) return false;
  if (a.data !== b.data) return false;
  if (a.pessoa !== b.pessoa) return false;
  return normDesc(a.local) === normDesc(b.local);
}

// lancamentos.ts: helpers de data/mês
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function currentMonth() { return todayISO().slice(0, 7); }
function monthOfDate(iso) { return iso.slice(0, 7); }
function formatISODate(iso) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}
function monthName(ym) {
  const [y, m] = ym.split("-").map(Number);
  const label = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(new Date(y, m - 1, 1));
  return label.charAt(0).toUpperCase() + label.slice(1);
}
function prevMonth(ym) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function daysInMonth(ym) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}

/* ---------- Dados ---------- */

// agora vivem na tabela `lancamentos` do Supabase, com historico=true, no
// espaço Casal de Robson+Yanca — e SÓ eles veem, via RLS. data.js ficou
// vazio (o arquivo continua existindo só para não quebrar o carregamento).
// `novos` (Store) traz TODOS os lançamentos do espaço atual: o histórico
// migrado + os lançamentos feitos no app. Linhas históricas nunca mostram
// "excluir" nem entram no contador "No app".
function allTx() { return [...novos]; }
function historicoTx(list) { return list.filter((t) => t.historico); }
function appTx(list) { return list.filter((t) => !t.historico); }

let novos = []; // todos os lançamentos do espaço atual (histórico + feitos no app)
let metas = {}; // { Categoria: teto mensal } do espaço atual
let fixas = []; // [{id, descricao, valor, categoria, dia}] do espaço atual
let cartoes = []; // [{id, nome, banco, pessoa}] do espaço atual
let contas = []; // contas (fixas e parceladas) do espaço atual
let contasPag = []; // [{conta_id, mes, pago_em}] baixas do espaço atual
let entradas = []; // entradas (salários) do espaço atual
let contasOutro = { contas: [], pagamentos: [], entradas: [] }; // pacote do OUTRO espaço (para o resumo combinado)
let contasMes = currentMonth(); // mês exibido na aba Contas
let nomesDoEspaco = [];
let membrosCasal = []; // [{user_id, nome}] membros do espaço Casal
let spaceTipo = "casal"; // 'casal' | 'pessoal' — espelhado de Store.space
function expenseTx(list) { return list.filter((t) => affectsExpenseTotal(t.kind)); }

/* ---------- Formatação ---------- */
const brl = (v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
// Arredondamento de centavos "meio para cima" (meio centavo sobe), com
// tolerância para o erro de ponto flutuante: 2184,045 é guardado como
// 2184,0449999… e o Math.round puro devolveria 2184,04 — e o caixa de
// dezembro (4350,465) viraria 4350,46. O epsilon (1e-6, em centavos) é
// menor que a granularidade real dos valores (0,0001 centavo), então
// só corrige o erro de representação, nunca um valor de verdade.
function arredondar(v) {
  const n = Number(v) || 0;
  const s = n < 0 ? -1 : 1;
  return (s * Math.floor(Math.abs(n) * 100 + 0.5 + 1e-6)) / 100;
}
const brNum = (v) => v.toFixed(2).replace(".", ",");
function parseValor(str) {
  if(typeof FinanceMoney!=="undefined")return FinanceMoney.parse(str);
  if (typeof str !== "string") return NaN;
  const s = str.trim().replace(/\s/g, "").replace("R$", "");
  if (!s) return NaN;
  // aceita "45,90" e "45.90"; "1.234,56" -> 1234.56
  const clean = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : /^\d{1,3}(\.\d{3})+$/.test(s)?s.replace(/\./g,""):s;
  const v = Number(clean);
  return Number.isFinite(v) ? v : NaN;
}

function formatMoneyValue(value){return Number(value).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2});}

/* ---------- Estado de filtros ---------- */
const state = { mes: "todos", pessoa: "todos", categoria: "todos", pagamento: "todos", cartao: "todos", busca: "" };

/* ---------- Período da análise de gastos ---------- */
// Sem preferência salva, o Relatório usa o mês selecionado no topo.
const LS_PERIODO = "seiva-casal-periodo-v1";
let periodo = { tipo: document.body.dataset.page === "relatorio" ? "mes-relatorio" : "mes-atual", inicio: "", fim: "" };
try {
  const saved = JSON.parse(localStorage.getItem(LS_PERIODO) || "null");
  if (saved && ["mes-relatorio", "mes-atual", "mes-anterior", "proximo-mes", "ano-atual", "personalizado"].includes(saved.tipo)) periodo = saved;
} catch { /* sem localStorage, segue o padrão */ }
function monthPeriodRange(mes) {
  return { inicio: `${mes}-01`, fim: `${mes}-${String(daysInMonth(mes)).padStart(2, "0")}`, rotulo: monthName(mes) };
}
function periodRange() {
  const hoje = todayISO();
  const ano = hoje.slice(0, 4);
  const mes = periodo.tipo === "mes-relatorio" && reportMes ? reportMes : currentMonth();
  if (periodo.tipo === "mes-anterior") {
    const m = prevMonth(mes);
    return monthPeriodRange(m);
  }
  if (periodo.tipo === "proximo-mes") return monthPeriodRange(addMonths(mes, 1));
  if (periodo.tipo === "ano-atual") {
    return { inicio: `${ano}-01-01`, fim: `${ano}-12-31`, rotulo: `Ano de ${ano}` };
  }
  if (periodo.tipo === "personalizado" && periodo.inicio && periodo.fim && periodo.inicio <= periodo.fim) {
    return { inicio: periodo.inicio, fim: periodo.fim, rotulo: `${formatISODate(periodo.inicio)} a ${formatISODate(periodo.fim)}` };
  }
  return monthPeriodRange(mes);
}
function txNoPeriodo(list, { inicio, fim } = periodRange()) {
  return list.filter(t=>t._paymentVirtual ? t.data.slice(0,7)>=inicio.slice(0,7)&&t.data.slice(0,7)<=fim.slice(0,7) : t.data>=inicio&&t.data<=fim);
}
function renderPeriodo() {
  const resumo = el("periodo-resumo");
  if (!resumo && !el("periodo-card")) return;
  if (resumo) {
    const r = periodRange();
    setText("periodo-resumo", `Mostrando: ${r.rotulo} (${formatISODate(r.inicio)} – ${formatISODate(r.fim)})`+(periodo.tipo==="personalizado"?" · Contas pagas usam os meses de competência envolvidos.":""));
  }
  document.querySelectorAll("[data-periodo]").forEach((b) => {
    const selected = b.dataset.periodo === periodo.tipo;
    b.classList.toggle("active", selected);
    if (b.hasAttribute("aria-pressed")) b.setAttribute("aria-pressed", String(selected));
  });
  const custom = el("periodo-custom");
  if (custom) custom.hidden = periodo.tipo !== "personalizado";
  const ini = el("f-periodo-inicio");
  if (ini && periodo.inicio) ini.value = periodo.inicio;
  const fim = el("f-periodo-fim");
  if (fim && periodo.fim) fim.value = periodo.fim;
}
function initPeriodo() {
  if (!el("periodo-card")) return;
  document.querySelectorAll("[data-periodo]").forEach((b) => {
    b.addEventListener("click", () => {
      periodo = { tipo: b.dataset.periodo, inicio: periodo.inicio, fim: periodo.fim };
      if (periodo.tipo === "personalizado" && !periodo.inicio) {
        const m = currentMonth();
        periodo.inicio = `${m}-01`;
        periodo.fim = todayISO();
      }
      try { localStorage.setItem(LS_PERIODO, JSON.stringify(periodo)); } catch { /* segue sem salvar */ }
      render();
    });
  });
  const onDate = () => {
    periodo.inicio = el("f-periodo-inicio")?.value || "";
    periodo.fim = el("f-periodo-fim")?.value || "";
    try { localStorage.setItem(LS_PERIODO, JSON.stringify(periodo)); } catch { /* segue sem salvar */ }
    render();
  };
  el("f-periodo-inicio")?.addEventListener("change", onDate);
  el("f-periodo-fim")?.addEventListener("change", onDate);
  el("report-people-use-report-month")?.addEventListener("click", () => {
    periodo.tipo = "mes-relatorio";
    try { localStorage.setItem(LS_PERIODO, JSON.stringify(periodo)); } catch { /* segue sem salvar */ }
    render();
    el("report-people-period")?.focus();
  });
}
let reportMes = "";

function filteredTx() {
  return expenseTx(allTx()).filter((t) => {
    if (state.mes !== "todos" && monthOfDate(t.data) !== state.mes) return false;
    if (state.pessoa !== "todos" && (spaceTipo === "pessoal" ? nomePessoal() : t.pessoa) !== state.pessoa) return false;
    if (state.categoria !== "todos" && t.categoria !== state.categoria) return false;
    if (state.pagamento !== "todos" && t.pagamento !== state.pagamento) return false;
    if (state.cartao !== "todos" && t.cartao !== state.cartao) return false;
    if (state.busca && !normDesc([t.local, t.categoria, t.pagamento, t.cartao, t.valor, brNum(t.valor)].join(" ")).includes(normDesc(state.busca))) return false;
    return true;
  });
}

/* ---------- Agregações ---------- */
function sumBy(list, keyFn) {
  const m = new Map();
  for (const t of list) {
    const k = keyFn(t);
    m.set(k, (m.get(k) || 0) + t.valor);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

/* ---------- Helpers de DOM ---------- */
function el(id) { return document.getElementById(id); }
function setText(id, txt) { const n = el(id); if (n) n.textContent = txt; }
function showError(msg) {
  const n = el("error-banner");
  if (n) {
    n.textContent = msg;
    n.hidden = false;
  }
  console.error(msg);
}
// Executa sem deixar uma falha matar o resto da inicialização/render.
function safe(fn, ...args) {
  try {
    return fn(...args);
  } catch (e) {
    console.error("Falha em", fn.name || "função", e);
    return undefined;
  }
}

/* ---------- Persistência com fallback (se store.js não carregou) ---------- */
function lsGet(key, fallback) {
  if (HAS_STORE && typeof Store._dataKey === "function") key = Store._dataKey(key);
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}
function lsSet(key, val) {
  if (HAS_STORE && typeof Store._dataKey === "function") key = Store._dataKey(key);
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (e) { /* sem localStorage, segue */ }
}
async function storeAdd(tx, list) {
  if (HAS_STORE) return Store.add(tx, list);
  const item = { ...tx, id: tx.id || `novo-${Date.now()}-${Math.floor(Math.random() * 1e9)}` };
  const next = [...list, item];
  lsSet("seiva-casal-novos-v1", next);
  return next;
}
async function storeRemove(id, list) {
  if (HAS_STORE) return Store.remove(id, list);
  const next = list.filter((t) => t.id !== id);
  lsSet("seiva-casal-novos-v1", next);
  return next;
}
async function storeUpdate(id, patch, list) {
  if (HAS_STORE) return Store.update(id, patch, list);
  const next = list.map((t) => (t.id === id ? { ...t, ...patch } : t));
  lsSet("seiva-casal-novos-v1", next);
  return next;
}
async function storeClear() {
  if (HAS_STORE) return Store.clear(novos);
  lsSet("seiva-casal-novos-v1", []);
  return [];
}
async function persistMeta(categoria, valor) {
  if (HAS_STORE) {
    metas = await Store.setMeta(categoria, valor);
    return metas;
  }
  const all = lsGet(LS_METAS_FALLBACK, {});
  if (!all[spaceTipo]) all[spaceTipo] = {};
  if (valor === null || valor === undefined || !Number.isFinite(valor) || valor < 0) delete all[spaceTipo][categoria];
  else all[spaceTipo][categoria] = Math.round(valor * 100) / 100;
  metas = all[spaceTipo];
  lsSet(LS_METAS_FALLBACK, all);
  return metas;
}
async function persistFixaAdd(fixa) {
  if (HAS_STORE) {
    fixas = await Store.addFixa(fixa);
    return fixas;
  }
  const item = {
    id: fixa.id || `fixa-${Date.now()}`,
    espaco: spaceTipo,
    descricao: fixa.descricao,
    valor: Math.round(Number(fixa.valor) * 100) / 100,
    categoria: fixa.categoria || "Outros",
    dia: Math.min(31, Math.max(1, Number(fixa.dia) || 1)),
    tipo: fixa.tipo === "recorrente" ? "recorrente" : "fixa",
  };
  fixas = [...fixas, item];
  const all = lsGet(LS_FIXAS_FALLBACK, []).filter((f) => (f.espaco || "casal") !== spaceTipo);
  lsSet(LS_FIXAS_FALLBACK, [...all, ...fixas]);
  return fixas;
}
async function persistFixaRemove(id) {
  if (HAS_STORE) {
    fixas = await Store.removeFixa(id);
    return fixas;
  }
  fixas = fixas.filter((f) => f.id !== id);
  const all = lsGet(LS_FIXAS_FALLBACK, []).filter((f) => (f.espaco || "casal") !== spaceTipo);
  lsSet(LS_FIXAS_FALLBACK, [...all, ...fixas]);
  return fixas;
}

/* ---------- Cartões (aba Cartões) ---------- */
const LS_CARTOES_FALLBACK = "seiva-casal-cartoes-v1";
// Nomes dos cartões cadastrados no espaço atual (ordenados).
function cartoesDoEspaco() {
  return [...new Set((cartoes || []).map((c) => (c.nome || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
}
// Lista ativa do dropdown de cartão: os cadastrados + as opções fixas.
// Sem cartão cadastrado, só as opções genéricas — nunca os cartões de
// outro usuário (a lista fixa antiga com os cartões do casal foi removida).
function cartoesAtivos() {
  const nomes = [...new Set([...cartoesDoEspaco(),...paymentSuggestionCards.map(c=>c.nome),...paymentSuggestionAccounts.map(c=>c.conta_pagamento)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,"pt-BR"));
  return [...nomes.filter(n=>!/^não (identificado|se aplica)$/i.test(n.trim())), "Pix/Dinheiro"];
}
async function persistCartaoAdd(cartao) {
  if (HAS_STORE) {
    cartoes = await Store.addCartao(cartao);
    return cartoes;
  }
  const item = {
    id: cartao.id || `cartao-${Date.now()}`,
    espaco: spaceTipo,
    nome: String(cartao.nome || "").trim(),
    banco: String(cartao.banco || "").trim(),
    pessoa: String(cartao.pessoa || "").trim(),
  };
  cartoes = [...cartoes, item];
  const all = lsGet(LS_CARTOES_FALLBACK, []).filter((c) => (c.espaco || "casal") !== spaceTipo);
  lsSet(LS_CARTOES_FALLBACK, [...all, ...cartoes]);
  return cartoes;
}
async function persistCartaoRemove(id) {
  if (HAS_STORE) {
    cartoes = await Store.removeCartao(id);
    return cartoes;
  }
  cartoes = cartoes.filter((c) => c.id !== id);
  const all = lsGet(LS_CARTOES_FALLBACK, []).filter((c) => (c.espaco || "casal") !== spaceTipo);
  lsSet(LS_CARTOES_FALLBACK, [...all, ...cartoes]);
  return cartoes;
}

/* ---------- Render (só toca nos elementos que existem na página) ---------- */
function renderSyncBadge() {
  const badge = el("sync-badge");
  if (!badge) return;
  const status = HAS_STORE ? Store.status : "local";
  const labels = {
    loading: "Sincronizando…",
    local: "Só neste aparelho",
    sync: "Sincronizado ✓",
    offline: "Sem conexão — confira antes de lançar novamente",
    saving: "Salvando…",
    partial: "Salvo — há dados sem atualizar",
    error: "Falha ao salvar — confira a conexão",
  };
  badge.textContent = labels[status] || status;
  badge.classList.toggle("offline", status === "offline");
  badge.classList.toggle("local", status === "local");
}

/* ---------- Botão Atualizar + atualização ao voltar para a aba ----------
 * O app carrega os dados uma vez ao abrir a página. Se algo mudar no
 * banco depois disso (ex.: o bot lançou um gasto e deu baixa numa conta),
 * a tela fica velha até fechar e abrir de novo. O botão "Atualizar"
 * busca tudo de novo no Supabase e redesenha a página — e o app também
 * faz isso sozinho quando a aba volta a ficar visível depois de mais
 * de 60 s fora (silencioso, sem banner). */
let appPronto = false;   // vira true depois do primeiro render
let atualizando = false; // evita dois refreshs ao mesmo tempo
let escondidoEm = 0;     // quando a aba ficou oculta

function horaAgora() {
  try {
    return new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  } catch { return ""; }
}

// Busca tudo de novo no Supabase e redesenha a página.
// silencioso=true: sem mensagens de erro — só atualiza os dados e a hora.
async function atualizarDados({ silencioso = false } = {}) {
  const btn = el("btn-atualizar");
  const selo = el("atualizado-em");
  if (!appPronto || atualizando) return false;
  atualizando = true;
  const monthRead=beginReportMonthRead("refresh",spaceTipo);
  if(!monthRead)invalidateReportOrganization();
  const organizationRefreshBinding=reportOrganizationBinding(),organizationRefreshEpoch=reportOrganizationEpoch;
  if (btn) { btn.disabled = true; btn.textContent = "Atualizando…"; }
  try {
    if (HAS_STORE) {
      const online = await Store.ping();
      if (!online) throw new Error("sem conexão");
      const data = await Store.refreshAll();
      syncStoreData(data,monthRead);
      if (typeof invalidateCoupleBudget === "function") invalidateCoupleBudget();
      await atualizarNomesDoEspaco();
      markReportOrganizationFresh(organizationRefreshBinding,organizationRefreshEpoch);
      finishReportMonthRead(monthRead,data);
    }
    render();
    if (selo) selo.textContent = `Atualizado às ${horaAgora()} ✓`;
    if (btn) btn.textContent = "🔄 Atualizar";
    return true;
  } catch (e) {
    failReportMonthRead(monthRead);
    console.warn("Falha ao atualizar:", e);
    if (!silencioso) {
      if (selo) selo.textContent = "Não consegui atualizar — verifique a conexão e toque em Atualizar de novo.";
      showError("Não consegui buscar os dados novos — verifique a conexão e toque em Atualizar de novo.");
    }
    if (btn) btn.textContent = "🔄 Atualizar";
    return false;
  } finally {
    atualizando = false;
    if (btn) btn.disabled = false;
    safe(renderHistoryBulkDelete);
  }
}

function initAtualizar() {
  el("btn-atualizar")?.addEventListener("click", () => { atualizarDados(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { escondidoEm = Date.now(); return; }
    if (escondidoEm && Date.now() - escondidoEm > 60000) {
      escondidoEm = 0;
      atualizarDados({ silencioso: true });
    } else {
      escondidoEm = 0;
    }
  });
}

function nomePessoal() {
  return (HAS_AUTH && Auth.isEnabled() ? Auth.displayName()?.trim() : "") || "Usuário";
}

async function atualizarNomesDoEspaco() {
  const tipo = spaceTipo;
  const id = HAS_STORE ? Store.space?.workspaceId : null;
  const nomes = tipo === "casal" && id && HAS_AUTH && Auth.isEnabled()
    ? await Auth.casalMemberNames(id)
    : [];
  if (tipo !== spaceTipo || id !== (HAS_STORE ? Store.space?.workspaceId : null)) return;
  nomesDoEspaco = tipo === "pessoal" ? [nomePessoal()] : nomes;
  fillPessoaOptions();
  fillCartaoPessoaOptions();
  fillEntradaPessoaOptions();
  await refreshPaymentSuggestions();
}

function nomeExibido(nome) {
  const node = document.createElement("span");
  node.textContent = spaceTipo === "pessoal" ? nomePessoal() : nome || "";
  return node.innerHTML;
}

function reportNamedPurchases(list,names){
 const normalized=name=>String(name||"").trim().toLocaleLowerCase("pt-BR");
 const known=new Set(names.map(normalized).filter(Boolean));
 // Baixas confirmam pagamentos, não atribuem o gasto a quem deu baixa.
 // Um lançamento original, inclusive se conciliado, conserva seu nome.
 return list.filter(t=>!t._paymentVirtual&&known.has(normalized(t.pessoa)));
}
function totaisPorPessoa(list) {
  const nomes = spaceTipo === "pessoal" ? [nomePessoal()] : nomesDoEspaco;
  if (spaceTipo === "pessoal") return [[nomes[0], list.reduce((s, t) => s + t.valor, 0)]];
  const totais = new Map(nomes.map((nome) => [nome, 0]));
  const nomesNormalizados = new Map(nomes.map((nome) => [nome.toLocaleLowerCase("pt-BR"), nome]));
  let outros = 0;
  for (const t of list) {
    const nome = nomesNormalizados.get(String(t.pessoa || "").trim().toLocaleLowerCase("pt-BR"));
    if (nome) totais.set(nome, totais.get(nome) + t.valor);
    else outros += t.valor;
  }
  const resultado = [...totais];
  if (outros) resultado.push(["Outros lançamentos", outros]);
  return resultado;
}

function renderKpis(list) {
  if (!el("kpi-total")) return;
  const all = list || expenseTx(allTx());
  const total = all.reduce((s, t) => s + t.valor, 0);
  const porPessoa = totaisPorPessoa(all);
  setText("kpi-total", brl(total));
  const movementCount=realizedMovementCount(all);
  setText("kpi-count", movementCount+" despesa(s): lançamentos + contas pagas, sem repetir");
  const quantidade = spaceTipo === "pessoal" ? 0 : nomesDoEspaco.length;
  ["robson", "yanca"].forEach((id, pos) => {
    const card = el("kpi-card-" + id);
    if (card) card.hidden = pos >= quantidade;
    const [nome, valor] = porPessoa[pos] || ["", 0];
    setText("kpi-" + id + "-label", nome);
    setText("kpi-" + id, brl(valor));
    setText("kpi-" + id + "-sub", total ? ((valor / total) * 100).toFixed(1).replace(".", ",") + "% do total" : "—");
  });
  setText("kpi-dias", String(new Set(all.filter(t=>!t._paymentVirtual).map(t=>t.data)).size));
  setText("kpi-ticket", brl(movementCount ? total / movementCount : 0));
  setText("kpi-ticket-sub", "média por despesa consolidada");
  // "No app": SÓ os lançamentos feitos no app — o histórico migrado não entra.
  const soApp = appTx(all.filter(t=>!t._paymentVirtual));
  setText("kpi-novos", String(soApp.length));
  setText("kpi-novos-sub", soApp.length ? `${brl(soApp.reduce((s, t) => s + t.valor, 0))} em gastos registrados no app` : "nenhum gasto registrado ainda");
  const espacoNome = spaceTipo === "pessoal" ? "Pessoal" : "Casal";
  // Nota do histórico: calculada dos dados carregados (nunca fixa no texto),
  // para continuar certa mesmo se o histórico crescer.
  const hist = historicoTx(novos);
  const histDatas = hist.map((t) => t.data).sort();
  const baseTxt = hist.length
    ? `Histórico do casal: ${hist.length} lançamentos · ${brl(hist.reduce((s, t) => s + t.valor, 0))} (${formatISODate(histDatas[0])} a ${formatISODate(histDatas[histDatas.length - 1])})`
    : spaceTipo === "pessoal"
      ? "Espaço Pessoal · só os seus lançamentos (o histórico do casal não aparece aqui)"
      : "Espaço Casal · sem histórico importado";
  if(!el("dashboard-visuals"))setText("base-note", spaceTipo === "casal" ? "Compartilhado com os membros do seu Casal." : "Seus gastos pessoais.");
}

function renderMonthly(all, chartId = "monthly-chart") {
  const host = el(chartId);
  if (!host) return;
  const byMonth = sumBy(all, (t) => monthOfDate(t.data)).sort((a, b) => a[0].localeCompare(b[0]));
  const max = Math.max(...byMonth.map(([, v]) => v), 1);
  host.innerHTML = byMonth.map(([m, v]) => `
    <div class="vbar" title="${monthName(m)}: ${brl(v)}">
      <div class="vbar-value">${brl(v)}</div>
      <div class="vbar-track"><div class="vbar-fill" style="height:${Math.max(4, (v / max) * 100)}%"></div></div>
      <div class="vbar-label">${new Intl.DateTimeFormat("pt-BR", { month: "short", year: "numeric" }).format(new Date(Number(m.slice(0,4)), Number(m.slice(5))-1, 1)).replace(" de ", "/")}</div>
    </div>`).join("") || '<p class="muted">Sem dados neste espaço.</p>';
}

function renderBars(id, entries, total) {
  const host = el(id);
  if (!host) return;
  const max = Math.max(...entries.map(([, v]) => v), 1);
  host.innerHTML = entries.map(([, v]) => `
    <div class="hbar-row">
      <span class="hbar-label"></span>
      <div class="hbar-track"><div class="hbar-fill" style="width:${(v / max) * 100}%"></div></div>
      <span class="hbar-value">${brl(v)} · ${total ? ((v / total) * 100).toFixed(1).replace(".", ",") : "0"}%</span>
    </div>`).join("") || '<p class="muted">Sem dados.</p>';
  host.querySelectorAll(".hbar-label").forEach((label, pos) => { label.textContent = entries[pos][0]; });
}

function renderDaily(all, target = {}) {
  const host = el(target.chartId || "daily-chart");
  if (!host) return;
  const titleId = target.titleId || "daily-title";
  const readout = target.readoutId ? el(target.readoutId) : null;
  // No Dashboard, o seletor principal define o mês; no Relatório, vale o período da análise.
  const legenda = el(target.legendId || (target.chartId ? "" : "daily-legend"));
  if (legenda) {
    legenda.replaceChildren(...totaisPorPessoa(all).map(([nome], pos) => {
      const item = document.createElement("span");
      const ponto = document.createElement("span");
      ponto.className = pos >= nomesDoEspaco.length && spaceTipo === "casal" ? "dot-outros" : ["dot-r", "dot-y", "dot-outros"][Math.min(pos, 2)];
      item.append(ponto, " " + nome + " ");
      return item;
    }));
  }
  const months = [...new Set(all.map((t) => monthOfDate(t.data)))].sort();
  const mes = target.month || (periodo.tipo === "mes-relatorio" && reportMes ? reportMes : state.mes !== "todos" ? state.mes : months[months.length - 1]);
  if (!mes) {
    if (!target.chartId) setText(titleId, "Evolução diária");
    host.innerHTML = '<p class="muted">Sem dados neste espaço.</p>';
    return;
  }
  const list = all.filter((t) => monthOfDate(t.data) === mes);
  const days = [...new Set(list.map((t) => t.data))].sort();
  if (!target.chartId) setText(titleId, `Lançamentos por dia — ${monthName(mes)}`);
  if(!days.length){if(readout)readout.textContent="";host.innerHTML='<p class="muted">Nenhum lançamento com data neste mês.</p>';return;}
  const selected=days.includes(host.dataset.selectedDay)?host.dataset.selectedDay:days[days.length-1];
  if(readout)host.dataset.selectedDay=selected;
  const max = Math.max(...days.map((d) => list.filter((t) => t.data === d).reduce((s, t) => s + t.valor, 0)), 1);
  host.replaceChildren(...days.map((d) => {
    const dayTx = list.filter((t) => t.data === d);
    const grupos = totaisPorPessoa(dayTx);
    const total = grupos.reduce((s, [, valor]) => s + valor, 0);
    const barra = document.createElement(readout?"button":"div");
    barra.className = readout?"vbar dashboard-day-bar":"vbar";
    barra.title = formatISODate(d) + ": " + brl(total) + " (" + grupos.map(([nome, valor]) => nome + " " + brl(valor)).join(" · ") + ")";
    if(readout){
      barra.type="button";barra.setAttribute("aria-label",barra.title);
      barra.setAttribute("aria-pressed",String(d===selected));
      const message=formatISODate(d)+" · "+brl(total);
      if(d===selected)readout.textContent=message;
      barra.addEventListener("click",()=>{
        host.dataset.selectedDay=d;
        host.querySelectorAll(".dashboard-day-bar").forEach(button=>button.setAttribute("aria-pressed",String(button===barra)));
        readout.textContent=message;
      });
    }
    const segmentos = grupos.map(([nome, valor], pos) => {
      const estilo = spaceTipo === "casal" && nome === "Outros lançamentos" && pos >= nomesDoEspaco.length
        ? "vbar-outros" : ["vbar-r", "vbar-y", "vbar-outros"][Math.min(pos, 2)];
      return '<span class="vbar-fill ' + estilo + '" style="height:' + (valor / max) * 100 + '%"></span>';
    }).join("");
    const track='<span class="vbar-track" aria-hidden="true">'+segmentos+'</span>';
    barra.innerHTML = (readout?'':'<span class="vbar-value">'+brl(total)+'</span>') + track + '<span class="vbar-label">' + d.slice(8, 10) + '</span>';
    return barra;
  }));

}

// Momento do lançamento para ordenar (mais recente primeiro): a hora lida
// (nota fiscal/bot) ou, sem hora, a hora em que foi criado no banco. Sem
// isso, um lançamento sem hora caía abaixo de um com hora no mesmo dia,
// mesmo tendo sido feito depois. O histórico (com hora) não muda de ordem.
function txMomento(t) {
  const h = String(t.hora || "").trim();
  if (/^\d{2}:\d{2}/.test(h)) return `${t.data} ${h.slice(0, 5)}`;
  const c = String(t.criado_em || "");
  if (c.slice(0, 10) === t.data && /T\d{2}:\d{2}/.test(c)) return `${t.data} ${c.slice(11, 16)}`;
  return `${t.data} 00:00`;
}
function sortTxDesc(a, b) {
  return txMomento(b).localeCompare(txMomento(a)) || String(b.criado_em || "").localeCompare(String(a.criado_em || ""));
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
function realizedLedger(){
 const uid=Store.uid,partner=(membrosCasal||[]).find(m=>m.user_id!==uid)?.nome||nomesDoEspaco.find(n=>n!==nomePessoal())||"Outra pessoa";
 return buildRealizedExpenses(expenseTx(allTx()),contas,contasPag,{space:spaceTipo,uid,personalName:nomeDeMembro(uid)||nomePessoal(),partnerName:partner,fixed:fixas,decisions:Store.reconciliacoes||[],valueForMonth:valorContaNoMes,memberIds:(membrosCasal||[]).map(m=>m.user_id)});
}
function realizedMonth(mes,data=realizedLedger()){
 const transactions=data.transactions.filter(t=>t.data.slice(0,7)===mes);
 return {transactions,total:transactions.reduce((n,t)=>n+Number(t.valor),0),matches:data.matches.filter(m=>m.payment.mes===mes),matchedTransactionIds:data.matchedTransactionIds};
}
function realizedMovementCount(list){return new Set(list.map((t,i)=>t._movement_id||t.id||i)).size;}
function cashRealizedMonth(mes){
 const realized=realizedMonth(mes);
 const purchases=realized.transactions.filter(t=>t._purchaseAccount).reduce((sum,t)=>sum+Number(t.valor),0);
 const payments=contasPag.filter(p=>p.mes===mes&&contas.some(c=>c.id===p.conta_id&&c.compra_lancamento_id))
  .reduce((sum,p)=>sum+Number(p.valor_pago??valorContaNoMes(contas.find(c=>c.id===p.conta_id),mes)),0);
 return arredondar(realized.total-purchases+payments);
}
async function saveAccountDecision(contaId,mes,separate,transactionId){
 const workspace=Store.space.workspaceId,client=await Auth.client();
 const result=await client.rpc("finance_revisar_vinculo",{p_conta:contaId,p_mes:mes,p_lancamento:transactionId,p_separado:separate});
 if(result.error)throw result.error;
 const decision=result.data;
 if(Store.space.workspaceId!==workspace)throw new Error("O espaço mudou. Confira a revisão no espaço original.");
 Store.reconciliacoes=[...(Store.reconciliacoes||[]).filter(d=>!(d.conta_id===contaId&&d.mes===mes)),decision];
 try{const key=Store._dataKey("finance-reconciliation"),cache=JSON.parse(localStorage.getItem(key)||"{}");cache[workspace]=Store.reconciliacoes;localStorage.setItem(key,JSON.stringify(cache));}catch{}
}
function reconciliationNeedsAction(match){return !!match.pending&&!match.separate;}
function renderReconciliation(host,mes){
 const matches=monthlyAccountOverview(mes).matches;
 const pending=matches.filter(reconciliationNeedsAction);
 const adjustments=matches.filter(m=>m.amountAdjustment&&!m.separate);
 if(adjustments.length){
  const details=document.createElement("details");details.dataset.reconciledAmount="true";
  const summary=document.createElement("summary");summary.textContent="Valores conferidos com o lançamento pago";details.append(summary);
  for(const m of adjustments){
   const row=document.createElement("p");
   row.textContent=m.account.descricao+": baixa original "+brl(m.amountAdjustment.snapshot/100)+"; lançamento confirmado "+brl(m.amountAdjustment.actual/100)+". A projeção usa o valor confirmado, sem alterar o histórico.";
   details.append(row);
  }
  host.append(details);
 }
 if(!pending.length)return;
 const buildSection=list=>{
  const details=document.createElement("details");details.style.marginTop="14px";
  details.dataset.reconciliation="true";
  const summary=document.createElement("summary");
  summary.textContent="Confirmar pagamento de "+list.length+" conta(s)";
  details.append(summary);
  const note=document.createElement("p");note.className="muted";
  note.textContent="Há um gasto lançado que pode pagar esta conta. Confirme o pagamento para registrar a baixa e retirar o item desta revisão, ou indique que é outro gasto. O lançamento original será preservado.";
  details.append(note);
  for(const m of list){
   const row=document.createElement("div");row.className="conta-row";row.style.flexWrap="wrap";
   const text=document.createElement("div");text.className="conta-desc";text.style.minWidth="0";
   const title=document.createElement("strong");title.textContent="Conta: "+m.account.descricao+" · "+brl(m.transaction.valor);
   const detail=document.createElement("p");detail.className="muted";detail.style.margin="6px 0";
   detail.textContent="Gasto: "+m.transaction.local+" · "+formatISODate(m.transaction.data)+" · "+(m.transaction.origem||"Importado")+" · "+(m.separate?"Gastos distintos; somados separadamente"+(m.pending?" · conta ainda pendente":"") : m.pending?"Aguardando confirmação da baixa":"Conta com baixa; pagamento contado uma única vez");
   text.append(title,detail);
   const actions=document.createElement("div");actions.style.cssText="display:flex;gap:8px;flex-wrap:wrap;max-width:100%";
   const same=document.createElement("button");same.type="button";same.className="btn-ghost";same.style.whiteSpace="normal";same.textContent=m.pending?"É o pagamento: dar baixa":"É a mesma despesa";same.disabled=!m.pending&&!m.separate;
   const different=document.createElement("button");different.type="button";different.className="btn-ghost";different.style.whiteSpace="normal";different.textContent="É outro gasto";different.disabled=m.separate;
   const act=async separate=>{
    same.disabled=different.disabled=true;
    try{
     if(!separate&&m.pending&&!confirm("Confirmar que o gasto "+m.transaction.local+" de "+brl(m.transaction.valor)+" paga a conta "+m.account.descricao+" em "+monthName(mes)+"? A conta receberá baixa, sem criar outro lançamento.")){same.disabled=false;different.disabled=m.separate;return;}
     await saveAccountDecision(m.account.id,mes,separate,m.transaction.id);
     if(!separate&&m.pending){await persistBaixa(m.account.id,mes);if(Store.status==="offline")throw new Error("Sem confirmação do servidor. Confira a baixa quando estiver conectado.");}
     render();
    }catch(error){same.disabled=false;different.disabled=false;detail.textContent="Não foi possível confirmar. "+(error.message||"Tente novamente.");}
   };
   same.addEventListener("click",()=>act(false));different.addEventListener("click",()=>act(true));
   actions.append(same,different);row.append(text);
   row.append(actions);details.append(row);
  }
  host.append(details);
 };
 buildSection(pending);
}

function renderExpenseTotals(list,hostId) {
 const host=el(hostId);if(!host)return;
 let fixed=0,extra=0,variable=0;
 for(const tx of list){
  const account=contas.find(c=>normDesc(c.descricao)===normDesc(tx.local) && Math.abs(Number(c.valor_parcela)-Number(tx.valor))<0.01);
  const classe=tx._expenseClass||account?.classe||(isFixo(tx)?"Fixa":"Variável");
  if(classe==="Fixa")fixed+=Number(tx.valor);
  else if(classe==="Extra")extra+=Number(tx.valor);
  else variable+=Number(tx.valor);
 }
 const realized=hostId!=="list-expense-totals";
 const values=[[realized?"Fixas realizadas":"Fixas registradas",fixed],[realized?"Extras realizadas":"Extras registradas",extra],[realized?"Variáveis realizadas":"Variáveis / demais gastos",variable],[realized?"Gasto realizado":"Total registrado",fixed+extra+variable]];
 host.innerHTML=values.map(([label,value])=>'<div class="kpi"><div class="label">'+label+'</div><div class="value">'+brl(value)+'</div></div>').join("");
}


// Projeção de caixa por vencimento, sem mudar a competência do lançamento.
function projectionInvoiceCycle(date, card){
 const ym=String(date||"").slice(0,7), day=Number(String(date||"").slice(8,10));
 const close=Number(card?.fechamento_dia),due=Number(card?.vencimento_dia);
 if(!/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(String(date||""))||day<1||day>daysInMonth(ym)||
   !Number.isInteger(close)||close<1||close>31||!Number.isInteger(due)||due<1||due>31)return null;
 const cutoff=Math.min(close,daysInMonth(ym));
 const closeMonth=day<=cutoff?ym:addMonths(ym,1);
 const closeDay=Math.min(close,daysInMonth(closeMonth)),dueSameMonth=Math.min(due,daysInMonth(closeMonth));
 const dueMonth=dueSameMonth<=closeDay?addMonths(closeMonth,1):closeMonth;
 const dueDay=Math.min(due,daysInMonth(dueMonth));
 return {closeMonth,dueMonth,dueDate:dueMonth+"-"+String(dueDay).padStart(2,"0"),atCutoff:day===cutoff};
}
function confirmedInvoiceMonth(tx){
 const month=String(tx?.fatura_confirmada_mes||""),buyMonth=String(tx?.data||"").slice(0,7);
 return normDesc(tx?.pagamento)==="credito"&&
  /^\d{4}-(0[1-9]|1[0-2])$/.test(month)&&/^\d{4}-(0[1-9]|1[0-2])$/.test(buyMonth)&&
  month>=buyMonth&&month<=addMonths(buyMonth,2)?month:null;
}
function effectiveInvoiceCycle(tx,card){
 const realMonth=confirmedInvoiceMonth(tx);
 return realMonth?{dueMonth:realMonth,atCutoff:false,confirmed:true}:projectionInvoiceCycle(tx.data,card);
}
function projectionCardFor(tx,cards){
 const label=normDesc(tx.cartao);
 if(!label||/^(nao identificado|nao se aplica|outro)$/.test(label))return null;
 const candidates=cards.filter(c=>normDesc(c.nome)===label);
 if(candidates.length===1)return candidates[0];
 const titular=normDesc(tx.pessoa),matching=titular?candidates.filter(c=>normDesc(c.pessoa)===titular):[];
 return matching.length===1?matching[0]:null;
}
function projectionCents(value){
 const n=Math.round(Number(value)*100);return Number.isSafeInteger(n)?n:0;
}
// Crédito explícito no lançamento ou (quando genérico) no vínculo registrado.
function invoiceCreditMethod(raw,recorded=""){
 return raw==="credito"||((raw===""||raw==="cartao"||raw==="nao informado")&&recorded==="credito");
}
function dashboardPaymentBucket(raw,recorded=""){
 if(invoiceCreditMethod(raw,recorded))return "credit";
 if(recorded==="credito")return "undefinedMethod";
 const method=["","cartao","nao informado"].includes(raw)?recorded:raw;
 return ["pix","dinheiro","pix dinheiro","debito","debito automatico","boleto"].includes(method)?"other":"undefinedMethod";
}
// Fatura do cartão: somente cobranças já identificadas como crédito no
// espaço atual. O Dashboard soma também as outras formas e contas.
function buildCardInvoiceForecast({cards=[],accounts=[],payments=[],ledger,decisions=[],baseMonth,workspaceId=null,detailMonth=null,includeReview=false}){
 const inScope=row=>!workspaceId||!row.workspace_id||row.workspace_id===workspaceId;
 cards=cards.filter(inScope);accounts=accounts.filter(inScope);
 const invoiceByCard=new Map(cards.map(c=>[c,{card:c,months:new Map(),omitted:new Set(),overlaps:new Set()}]));
 const floating=new Set(),review=[],validMonth=m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(String(m||""));
 const paymentKey=(id,month)=>id+":"+month;
 const accountsById=new Map(accounts.map(c=>[c.id,c]));
 const scheduled=new Map(), paidByAccount=new Map();
 const payByKey=new Map(payments.map(p=>[paymentKey(p.conta_id,p.mes),p]));
 const reviewByKey=new Map(decisions.map(d=>[paymentKey(d.conta_id,d.mes),d]));
 const standalone=[],scheduledHorizon=12;
 for(const p of payments){const a=paidByAccount.get(p.conta_id)||[];a.push(p);paidByAccount.set(p.conta_id,a);}
 for(const c of accounts){
  if(!c.compra_lancamento_id)continue;
  const a=scheduled.get(c.compra_lancamento_id)||[];a.push(c);scheduled.set(c.compra_lancamento_id,a);
 }
 const method=m=>normDesc(m);
 const registeredCard=(name,person)=>projectionCardFor({cartao:name,pessoa:person},cards);
 const unknown=(id,card=null,transaction=null,reason="")=>{
  if(card)invoiceByCard.get(card)?.omitted.add(id);else floating.add(id);
  if(includeReview&&transaction&&reason)review.push({transaction,kind:"unknown",reason});
 };
 const dueDate=(month,card)=>{
  const day=Number(card.vencimento_dia);
  return Number.isInteger(day)&&day>=1&&day<=31?month+"-"+String(Math.min(day,daysInMonth(month))).padStart(2,"0"):null;
 };
 const push=(card,month,cents,id,{cutoff=false,part=false,paid=false,programmed=false,description=""}={})=>{
  if(!validMonth(month)||!Number.isSafeInteger(cents)||cents<=0){unknown(id,card);return;}
  const group=invoiceByCard.get(card),prev=group.months.get(month)||{cents:0,dueDate:dueDate(month,card),cutoff:0,parts:0,paid:0,programmed:0};
  prev.cents+=cents;if(cutoff)prev.cutoff++;if(part)prev.parts++;if(paid)prev.paid++;if(programmed)prev.programmed++;
  if(month===detailMonth)(prev.details??=[]).push({description:String(description||"").trim(),cents,part,programmed});
  group.months.set(month,prev);
 };
 const matchesByTx=new Map(ledger.matches.filter(m=>!m.separate&&!m.pending&&inScope(m.transaction)&&inScope(m.account)).map(m=>[m.transaction.id,m]));
 const matchedPaymentKeys=new Set([...matchesByTx.values()].map(m=>m.key)), handledPaid=new Set();
 const isForeign=(a,t)=>Boolean(a?.workspace_id&&t.workspace_id&&a.workspace_id!==t.workspace_id);
 const snapName=p=>p?.conta_registrada||p?.pagamento_registrado||"";
 const identity=(t,c,p)=>{
  const direct=registeredCard(t.cartao,t.pessoa),declared=registeredCard(p?snapName(p):c?.conta_pagamento,t.pessoa);
  // When a real purchase identifies the card, an account paid from another
  // bank does not reassign the purchase. Genuinely different credit cards
  // in two recorded sources cannot be resolved without review.
  if(direct&&declared&&direct!==declared&&method(p?.forma_registrada??c?.forma_pagamento)==="credito")return null;
  return direct||(method(p?.forma_registrada??c?.forma_pagamento)==="credito"?declared:null);
 };
 for(const t of ledger.transactions){
  if(t._paymentVirtual||!inScope(t))continue; // Each real paid record is considered once below, not once per member.
  const id=t.id||t._movement_id, plans=scheduled.get(t.id)||[],match=matchesByTx.get(t.id);
  const c=plans.length===1?plans[0]:match?.account,p=match?.payment;
  const raw=method(t.pagamento),recorded=method(p?.forma_registrada??c?.forma_pagamento);
  const card=identity(t,c,p);
  const credit=invoiceCreditMethod(raw,recorded);
  if(!credit){
   if(raw==="cartao"||recorded==="credito")unknown(id,card||registeredCard(t.cartao,t.pessoa),t,raw==="cartao"?
    "Forma antiga “Cartão”: confira se foi Crédito ou Débito.":"A forma registrada não permite identificar esta compra como crédito.");
   continue;
  }
  if(!card){
   const named=String(t.cartao||"").trim()&&!/^(nao identificado|nao se aplica|outro|pix dinheiro)$/.test(normDesc(t.cartao));
   unknown(id,null,t,named?"Cartão não encontrado ou ambíguo neste espaço.":"Cartão não informado.");
   continue;
  }
  if(isForeign(c,t)||plans.length>1){unknown(id,card);continue;}
  if(match){
   handledPaid.add(match.key);
   push(card,p.mes,match.amountAdjustment?.actual??projectionCents(t.valor),id,{paid:true,programmed:true,description:t.local||c?.descricao});
   continue;
  }
  if(plans.length===1){
   const start=c.inicio_mes, ownPayments=paidByAccount.get(c.id)||[];
   const n=totalParcelasConta(c,ownPayments);
   if(c.categoria!=="Parcelado"||!validMonth(start)||!Number.isInteger(n)||n<1||n>360){unknown(id,card);continue;}
   const months=new Set(Array.from({length:n},(_,i)=>addMonths(start,i)));
   for(const month of months){
    if(!contaNoMes(c,month,ownPayments,baseMonth).visivel)continue;
    const key=paymentKey(c.id,month),payment=payByKey.get(key);
    handledPaid.add(key);
    const cents=projectionCents(payment?.valor_pago??valorContaNoMes(c,month,ownPayments));
    push(card,month,cents,id+":"+month,{part:true,paid:Boolean(payment),description:c.descricao||t.local});
   }
   continue;
  }
  const cycle=effectiveInvoiceCycle(t,card);
  if(!cycle){unknown(id,card,t,"Ciclo do cartão não configurado ou inválido.");continue;}
  const cents=projectionCents(t.valor);
  push(card,cycle.dueMonth,cents,id,{cutoff:cycle.atCutoff,description:t.local});
  if(cents>0)standalone.push({card,month:cycle.dueMonth,cents,t});
 }
 // Uma despesa programada sem compra vinculada entra só pelo valor
 // registrado para aquela competência. Não criamos uma compra antiga.
 const addProgrammed=(card,month,cents,account,payment=null)=>{
  const key=paymentKey(account.id,month),decision=reviewByKey.get(key);
  const distinct=id=>(decision?.gastos_diferentes||[]).includes(id)||
   (decision?.manter_separado&&!(decision.gastos_diferentes||[]).length&&(!decision.lancamento_id||decision.lancamento_id===id));
  const labels=new Set([account.descricao,payment?.descricao_paga].map(normDesc).filter(Boolean));
  const overlaps=standalone.some(raw=>raw.card===card&&raw.month===month&&!distinct(raw.t.id)&&
   ((decision?.lancamento_id&&decision.lancamento_id===raw.t.id)||raw.t.conta_id===account.id||(raw.cents===cents&&labels.has(normDesc(raw.t.local)))));
  if(overlaps){
   // Não conclui a conciliação nem dá baixa: apenas não repete um valor
   // possivelmente já contabilizado na mesma fatura.
   invoiceByCard.get(card).overlaps.add(key);
   return;
  }
  if(decision?.lancamento_id&&!distinct(decision.lancamento_id)){
   unknown(key,card);return;
  }
  push(card,month,cents,key,{paid:Boolean(payment),programmed:true,description:payment?.descricao_paga||account.descricao});
 };
 // Baixa de competência anterior só vale com forma e cartão no snapshot,
 // ou com o lançamento conciliado já contado acima.
 for(const p of payments){
  const key=paymentKey(p.conta_id,p.mes),c=accountsById.get(p.conta_id);
  if(!c||handledPaid.has(key)||c.compra_lancamento_id||matchedPaymentKeys.has(key))continue;
  const card=registeredCard(snapName(p),null),recorded=method(p.forma_registrada);
  if(recorded!=="credito"||!card){
   if(recorded==="credito"||(card&&!recorded))unknown(key,card);
   continue;
  }
  addProgrammed(card,p.mes,projectionCents(p.valor_pago),c,p);
 }
 for(const c of accounts){
  if(c.compra_lancamento_id||c.ativa===false)continue;
  const recorded=method(c.forma_pagamento),card=registeredCard(c.conta_pagamento,null);
  if(recorded!=="credito"||!card||!validMonth(c.inicio_mes)){
   if(recorded==="credito"||(card&&c.categoria==="Parcelado"&&(!recorded||recorded==="cartao")))unknown(c.id,card);
   continue;
  }
  const ownPayments=paidByAccount.get(c.id)||[];
  for(let offset=0;offset<scheduledHorizon;offset++){
   const month=addMonths(baseMonth,offset),key=paymentKey(c.id,month);
   if(payByKey.has(key)||!contaNoMes(c,month,ownPayments,baseMonth).visivel)continue;
   const value=valorContaNoMes(c,month,ownPayments);
   if(value!=null)addProgrammed(card,month,projectionCents(value),c);
  }
 }
 return {cards:[...invoiceByCard.values()],unassigned:floating.size,scheduledHorizon,review};
}

function projectionAccountCents(bundle,month,baseMonth,{share=false,uid=null,memberIds=[],purchaseMethods=null,linkedMethods=null,traceCredit=null}={}){
 const payments=bundle.payments||[],paid=new Map(payments.filter(p=>p.mes===month).map(p=>[p.conta_id,p]));
 const first=memberIds.slice().filter(Boolean).sort()[0];
 const totals={cents:0,credit:0,other:0,undefinedMethod:0,unconfirmedBills:0};
 for(const c of bundle.accounts||[]){
  if(!contaNoMes(c,month,payments,baseMonth).visivel)continue;
  const p=paid.get(c.id);
  const adjusted=bundle.adjustments?.get(c.id+":"+month);
  const expected=p?.valor_pago??valorContaNoMes(c,month,payments);
  if(expected==null&&adjusted?.actual==null){totals.unconfirmedBills++;continue;}
  const amount=adjusted?.actual??projectionCents(expected);
  const key=c.id+":"+month;
  const recorded=normDesc(p?(p.forma_registrada??paymentFields({banco:p.banco_registrado,conta_pagamento:p.pagamento_registrado}).forma_pagamento):paymentFields(c).forma_pagamento);
  const purchase=purchaseMethods?.get(c.id);
  const kind=dashboardPaymentBucket(purchase??linkedMethods?.get(key)??"",recorded);
  if(!share){
   totals.cents+=amount;totals[kind]+=amount;
   if(kind==="credit"&&traceCredit)traceCredit({account:c,payment:p,key,cents:amount});
   continue;
  }
  // Snapshot com titular nulo e percentual preenchido significa que a
  // baixa foi feita sem titular específico (rateio padrão à época).
  const snapshot=billSplitSnapshot(c,p);
  const splitUser=snapshot.split_user_id,anchor=splitUser||first||uid;
  const pct=Number(splitUser?snapshot.split_pct:50);
  const anchorPart=Math.round(amount*(Number.isFinite(pct)?Math.min(100,Math.max(0,pct)):50)/100);
  const shareAmount=uid===anchor?anchorPart:amount-anchorPart;
  totals.cents+=shareAmount;totals[kind]+=shareAmount;
 }
 return totals;
}
function buildDashboardProjection({period,baseMonth,bundle,shared=null,cards=[],uid=null,memberIds=[],ledger,covered=[],traceCredit=false}){
 const nextMonth=addMonths(period,1), coveredIds=new Set(covered.map(m=>(m.transaction||m)._movement_id));
 const purchaseMethods=new Map(),links=new Map(),purchases=new Map(),linkedPurchases=new Map();
 for(const t of ledger.transactions)if(t._purchaseAccount){
  purchaseMethods.set(t._purchaseAccount,normDesc(t.pagamento));
  if(traceCredit)purchases.set(t._purchaseAccount,t);
 }
 for(const m of [...(ledger.matches||[]),...covered])if(m.key&&m.transaction&&!m.separate){
  links.set(m.key,normDesc(m.transaction.pagamento));
  if(traceCredit)linkedPurchases.set(m.key,m.transaction);
 }
 const amountFor=month=>{
  const creditEntries=traceCredit?[]:null;
  const own=projectionAccountCents({...bundle,adjustments:ledger.paymentAdjustments},month,baseMonth,{purchaseMethods,linkedMethods:links,
   traceCredit:traceCredit?({account,payment,key,cents})=>{
    const scheduledPurchase=purchases.get(account.id);
    const tx=scheduledPurchase||linkedPurchases.get(key);
    const date=/^\d{4}-\d{2}-\d{2}$/.test(tx?.data||"")?tx.data:null;
    const cardLabel=tx?.cartao||(payment?(payment.conta_registrada||payment.pagamento_registrado):account.conta_pagamento);
    const card=projectionCardFor({cartao:cardLabel,pessoa:tx?.pessoa},cards);
    creditEntries.push({cents,date,scheduledPurchase:Boolean(scheduledPurchase||account.categoria==="Parcelado"),
     confirmedPurchase:Boolean(scheduledPurchase||tx?._reconciledPayment===key),card:card?.nome||String(cardLabel||"").trim(),paid:Boolean(payment),
     description:payment?.descricao_paga||account.descricao||tx?.local,part:account.categoria==="Parcelado"});
   }:null});
  const ownCreditCents=own.credit;
  let sharedCents=0;
  if(shared){
   const couple=projectionAccountCents(shared,month,baseMonth,{share:true,uid,memberIds});
   for(const key of Object.keys(own))own[key]+=couple[key];
   sharedCents=couple.cents;
  }
  return {...own,ownCreditCents,sharedCents,unknownCount:0,cutoffCount:0,invoiceReview:[],...(traceCredit?{creditEntries}:{})};
 };
 const result={month:amountFor(period),next:amountFor(nextMonth),nextMonth};
 const addMovement=(target,value,method)=>{
  const cents=projectionCents(value),bucket=dashboardPaymentBucket(method);
  target.cents+=cents;target[bucket]+=cents;
  if(bucket==="credit")target.ownCreditCents+=cents;
 };
 for(const t of ledger.transactions){
  // Parcelas e contas já aparecem no mês cadastrado. A baixa não é outro gasto.
  if(t._paymentVirtual||t._purchaseAccount||t._reconciledPayment||coveredIds.has(t._movement_id))continue;
  const originalMonth=String(t.data||"").slice(0,7), method=normDesc(t.pagamento);
  if(method!=="credito"&&method!=="cartao"){
   const target=originalMonth===period?result.month:originalMonth===nextMonth?result.next:null;
   if(target)addMovement(target,t.valor,method);
   continue;
  }
  const card=projectionCardFor(t,cards),cycle=effectiveInvoiceCycle(t,card);
  if(!cycle){
   // Sem ciclo, não adivinhamos: de uma compra podem resultar até dois
   // saltos mensais (fechamento e vencimento), então o recorte é parcial.
   const reason=card?"Ciclo do cartão não configurado ou inválido.":String(t.cartao||"").trim()&&
     !/^(nao identificado|nao se aplica|outro|pix dinheiro)$/.test(normDesc(t.cartao))?"Cartão não encontrado ou ambíguo neste espaço.":"Cartão não informado.";
   const review={transaction:t,reason:reason+(method==="cartao"?" Forma antiga “Cartão”: confira se foi Crédito ou Débito.":""),kind:"unknown"};
   if(originalMonth>=addMonths(period,-2)&&originalMonth<=period){result.month.unknownCount++;result.month.invoiceReview.push(review);}
   if(originalMonth>=addMonths(nextMonth,-2)&&originalMonth<=nextMonth){result.next.unknownCount++;result.next.invoiceReview.push(review);}
   continue;
  }
  const target=cycle.dueMonth===period?result.month:cycle.dueMonth===nextMonth?result.next:null;
  if(target){
   addMovement(target,t.valor,method);
   if(traceCredit&&dashboardPaymentBucket(method)==="credit")target.creditEntries.push({
    cents:projectionCents(t.valor),date:t.data,card:card?.nome||String(t.cartao||"").trim(),description:t.local
   });
   if(cycle.atCutoff){
    target.cutoffCount++;
    target.invoiceReview.push({transaction:t,kind:"cutoff",reason:"Compra no dia do fechamento. Confira a fatura do banco."});
   }
  }
 }
 return result;
}

// Consulta somente lançamentos já vinculados a baixas do Casal autorizado.
async function loadSharedPaidMatches(bundle,workspace,months){
 const known=new Map((bundle.accounts||[]).filter(a=>a.workspace_id===workspace).map(a=>[a.id,a]));
 const due=(bundle.payments||[]).filter(p=>months.includes(p.mes)&&known.has(p.conta_id));
 const keys=new Set(due.map(p=>p.conta_id+":"+p.mes));
 const decisions=(bundle.decisions||[]).filter(d=>keys.has(d.conta_id+":"+d.mes)&&d.lancamento_id);
 const ids=[...new Set(decisions.map(d=>d.lancamento_id))];
 if(!ids.length)return new Map();
 const client=await Auth.client(),transactions=[];
 for(let offset=0;offset<ids.length;offset+=50){
  const batch=ids.slice(offset,offset+50);
  const result=await client.from("lancamentos").select("id,workspace_id,data,valor,kind").eq("workspace_id",workspace).in("id",batch);
  if(result.error||!Array.isArray(result.data))throw Error("Vínculos do Casal indisponíveis");
  transactions.push(...result.data.filter(t=>t.workspace_id===workspace&&batch.includes(t.id)));
 }
 return resolveExplicitPaidAmounts(transactions,[...known.values()],due,decisions).adjustments;
}

const partnerInvoiceMonth=m=>typeof m==="string"&&/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(m);
// O avulso não vira uma conta, não é baixado e não muda a fatura do Casal.
function sharedCardAvulsoPart({workspace,period,baseMonth,viewer,memberIds,cards,bundle,transactions,trace=false}){
 const empty=()=>trace?{cents:0,originalCents:0,items:[]}:0;
 const pair=[...new Set(memberIds)].sort();
 if(pair.length!==2||!pair.includes(viewer)||!partnerInvoiceMonth(period))return empty();
 const scopedCards=cards.filter(c=>c.workspace_id===workspace);
 const accounts=bundle.accounts.filter(c=>c.workspace_id===workspace);
 const known=new Set(accounts.map(c=>c.id));
 const payments=bundle.payments.filter(p=>known.has(p.conta_id));
 const decisions=bundle.decisions.filter(d=>known.has(d.conta_id));
 const ledger=buildRealizedExpenses(transactions.filter(t=>t.workspace_id===workspace),accounts,payments,{decisions,valueForMonth:(c,m)=>valorContaNoMes(c,m,payments)});
 const blocked=new Set(decisions.filter(d=>d.lancamento_id&&!d.manter_separado&&!(d.gastos_diferentes||[]).includes(d.lancamento_id)).map(d=>d.lancamento_id));
 const coverage={accounts,payments,decisions,baseMonth};
 for(let offset=-2;offset<=1;offset++){
  for(const match of monthlyAccountOverview(addMonths(period,offset),ledger,coverage).matches){
   if(!match.separate)blocked.add(match.transaction.id);
  }
 }
 let total=0;
 const items=[];
 for(const t of ledger.transactions){
  if(!t.id||t._purchaseAccount||t._paymentVirtual||t._reconciledPayment||t.despesa_fixa_id||t.conta_id||blocked.has(t.id)||normDesc(t.pagamento)!=="credito")continue;
  const card=projectionCardFor(t,scopedCards);
  const start=card?.rateio_avulsos_inicio_mes;
  if(!partnerInvoiceMonth(start)||period<start||effectiveInvoiceCycle(t,card)?.dueMonth!==period)continue;
  const cents=projectionCents(t.valor);
  // Uma cobrança do fim do mês pode cair na mesma fatura de uma
  // programada do mês seguinte. Aplica a mesma evidência usada na fatura:
  // cartão, competência, descrição e valor, sem unir gastos marcados distintos.
  const overlaps=accounts.some(c=>{
   if(c.compra_lancamento_id||!contaNoMes(c,period,payments,baseMonth).visivel)return false;
   const d=decisions.find(row=>row.conta_id===c.id&&row.mes===period);
   if((d?.gastos_diferentes||[]).includes(t.id)||(d?.manter_separado&&!(d.gastos_diferentes||[]).length&&(!d.lancamento_id||d.lancamento_id===t.id)))return false;
   const paid=payments.find(p=>p.conta_id===c.id&&p.mes===period);
   const method=normDesc(paid?.forma_registrada??c.forma_pagamento);
   const label=normDesc(paid?.conta_registrada||paid?.pagamento_registrado||c.conta_pagamento);
   const amount=projectionCents(paid?.valor_pago??valorContaNoMes(c,period,payments));
   return method==="credito"&&label===normDesc(card.nome)&&amount===cents&&
    [c.descricao,paid?.descricao_paga].some(name=>normDesc(name)&&normDesc(name)===normDesc(t.local));
  });
  if(cents>0&&!overlaps){
   total+=cents;
   if(trace)items.push({date:String(t.data||""),description:String(t.local||"").trim()||"Compra no crédito",card:String(card.nome||"").trim(),cents});
  }
 }
 if(!Number.isSafeInteger(total))throw Error("Total de avulsos indisponível.");
 const first=Math.ceil(total/2);
 const cents=viewer===pair[0]?first:total-first;
 return trace?{cents,originalCents:total,items:items.sort((a,b)=>b.date.localeCompare(a.date)||a.description.localeCompare(b.description,"pt-BR"))}:cents;
}

const sharedCardAvulsoPending=new Map();
async function loadSharedCardAvulsoPart(bundle,workspace,period,viewer,baseMonth){
 // A chamada só parte do Pessoal de quem pertence ao Casal indicado.
 // RLS aplica a mesma autorização usada nas abas Cartões e Histórico.
 const client=await Auth.client();
 const members=await client.from("workspace_members").select("workspace_id,user_id").eq("workspace_id",workspace);
 if(members.error||!Array.isArray(members.data))throw Error("Membros do Casal indisponíveis.");
 const ids=[...new Set(members.data.filter(m=>m.workspace_id===workspace).map(m=>m.user_id))];
 if(ids.length!==2||!ids.includes(viewer))return {cents:0,originalCents:0,items:[]};
 const result=await client.from("cartoes").select("workspace_id,nome,pessoa,fechamento_dia,vencimento_dia,rateio_avulsos_inicio_mes").eq("workspace_id",workspace);
 if(result.error||!Array.isArray(result.data))throw Error("Rateio de cartões indisponível.");
 const cards=result.data.filter(c=>c.workspace_id===workspace);
 if(!cards.some(c=>partnerInvoiceMonth(c.rateio_avulsos_inicio_mes)&&c.rateio_avulsos_inicio_mes<=period))return {cents:0,originalCents:0,items:[]};
 const transactions=[],start=addMonths(period,-2)+"-01",end=addMonths(period,1)+"-01",limit=250;
 for(let offset=0;;offset+=limit){
  const batch=await client.from("lancamentos").select("id,workspace_id,kind,data,valor,cartao,pessoa,local,pagamento,despesa_fixa_id,fatura_confirmada_mes")
   .eq("workspace_id",workspace).gte("data",start).lt("data",end).ilike("pagamento","cr_dito").order("id").range(offset,offset+limit-1);
  if(batch.error||!Array.isArray(batch.data))throw Error("Avulsos do Casal indisponíveis.");
  transactions.push(...batch.data.filter(t=>t.workspace_id===workspace&&t.data>=start&&t.data<end));
  if(batch.data.length<limit)break;
 }
 return sharedCardAvulsoPart({workspace,period,baseMonth,viewer,memberIds:ids,cards,bundle,transactions,trace:true});
}

// Explica somente a parte já calculada, sem buscar outro espaço ou criar baixa.
function renderDashboardShareTrace(card,period,scheduled,credit){
 if(!credit?.items.length)return;
 let details=card.card.querySelector("[data-couple-share-trace]");
 if(details){details.querySelector("[data-scheduled-share]").textContent="Tua parte nas contas do Casal: "+brl(scheduled/100);return;}
 details=document.createElement("details");
 details.className="sub";
 details.dataset.coupleShareTrace="";
 const summary=document.createElement("summary");
 summary.textContent="Ver origem do rateio";
 const note=document.createElement("p");
 note.textContent="Fatura de "+monthName(period)+". O rateio já está incluído na Sobra prevista.";
 const totals=document.createElement("div");
 const scheduledLine=document.createElement("span");
 scheduledLine.dataset.scheduledShare="";
 scheduledLine.textContent="Tua parte nas contas do Casal: "+brl(scheduled/100);
 totals.append(scheduledLine,document.createElement("br"),
  "Tua parte nas compras avulsas: "+brl(credit.cents/100),document.createElement("br"),
  "Compras avulsas no Casal antes do rateio: "+brl(credit.originalCents/100));
 const list=document.createElement("ul");
 list.style.paddingInlineStart="1.2em";
 list.style.overflowWrap="anywhere";
 list.setAttribute("aria-label","Compras originais do Casal");
 for(const item of credit.items){
  const row=document.createElement("li");
  row.textContent=[formatISODate(item.date),item.description,item.card,brl(item.cents/100)].filter(Boolean).join(" · ");
  list.append(row);
 }
 details.append(summary,note,totals,list);
 card.card.append(details);
}

// Movimentação já paga sem crédito: lançamentos pela data real e baixas
// pela data de pagamento. Nunca converte a previsão de uma conta em saída.
function dashboardPaidWithoutCredit(mes,today,bundle,ledger,withoutMethod=[],category=""){
 const inPeriod=day=>/^\d{4}-\d{2}-\d{2}$/.test(day)&&day.slice(0,7)===mes&&day<=today;
 const matches=new Map((ledger.matches||[]).filter(m=>m.payment&&!m.separate).map(m=>[m.key,m.transaction]));
 const accounts=new Map(bundle.accounts.map(c=>[c.id,c]));
 const purchases=new Map(ledger.transactions.filter(t=>t.id&&t._purchaseAccount).map(t=>[t.id,t]));
 const paymentDayFormat=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"});
 const paidDate=stamp=>{
  if(!stamp)return "";
  if(/^\d{4}-\d{2}-\d{2}$/.test(stamp))return stamp;
  const date=new Date(stamp);
  return Number.isNaN(date.getTime())?"":paymentDayFormat.format(date);
 };
 let sum=0;
 for(const p of bundle.payments){
  const c=accounts.get(p.conta_id),key=p.conta_id+":"+p.mes;
  const day=paidDate(p.pago_em);
  if(!c||!inPeriod(day))continue;
  const t=matches.get(key);
  const recorded=normDesc(p.forma_registrada??paymentFields({banco:p.banco_registrado,conta_pagamento:p.pagamento_registrado}).forma_pagamento);
  const unspecified=["","cartao","nao informado"].includes(recorded);
  let mode=dashboardPaymentBucket(unspecified?normDesc(t?.pagamento):recorded);
  // Compras vinculadas não geram matches de baixa no extrato. Se a própria
  // compra comprova crédito, a baixa antiga não é uma forma desconhecida.
  // Não atribui Pix/débito nem altera o dinheiro realmente pago.
  const purchase=c.compra_lancamento_id&&purchases.get(c.compra_lancamento_id);
  // Categoria do lançamento conciliado, senão a categoria histórica da baixa.
  if(category){
   const historic=p.categoria_gasto_paga;
   const accountCategory=historic==="Manutenção Veicular"&&["Financiamento Veicular","Seguro Veicular"].includes(c.categoria_gasto)
    ?c.categoria_gasto:historic||c.categoria_gasto||"Outros";
   if(String(t?.categoria||purchase?.categoria||accountCategory)!==category)continue;
  }
  if(unspecified&&mode==="undefinedMethod"&&purchase?._purchaseAccount===c.id&&
    (!c.workspace_id||!purchase.workspace_id||c.workspace_id===purchase.workspace_id)&&
    dashboardPaymentBucket(normDesc(purchase.pagamento))==="credit")mode="credit";
  const cents=ledger.paymentAdjustments?.get(key)?.actual??projectionCents(p.valor_pago??t?.valor??valorContaNoMes(c,p.mes,bundle.payments));
  if(mode==="other")sum+=cents;
  else if(mode==="undefinedMethod"&&cents>0)withoutMethod.push({label:p.descricao_paga||c.descricao||"Conta programada",cents,day,reference:p.mes});
 }
 for(const t of ledger.transactions){
  if(t._paymentVirtual||t._purchaseAccount||t._reconciledPayment||!inPeriod(t.data))continue;
  if((!category||String(t.categoria||"Outros")===category)&&dashboardPaymentBucket(normDesc(t.pagamento))==="other")sum+=projectionCents(t.valor);
 }
 return sum;
}

// Pendências das contas programadas, não o saldo da fatura.
function dashboardMonthPayments({period,baseMonth,bundle,cards,ledger,covered,decisions,workspaceId,today,category=""}){
 const coveredKeys=new Set(covered.filter(m=>m.key&&m.transaction&&!m.separate).map(m=>m.key));
 const own=row=>!workspaceId||!row.workspace_id||row.workspace_id===workspaceId;
 const accounts=bundle.accounts.filter(own),ids=new Set(accounts.map(c=>c.id));
 const payments=bundle.payments.filter(p=>ids.has(p.conta_id)&&own(p));
 const rows=[];
 for(const c of accounts){
  const state=contaNoMes(c,period,payments,baseMonth);
  if(!state.visivel||state.paga||(category&&String(c.categoria_gasto||"Outros")!==category))continue; // A baixa registrada vale para a competência, inclusive no crédito.
  const key=c.id+":"+period,label=c.descricao||"Conta programada",date=billDueDate(c,period);
  const value=valorContaNoMes(c,period,payments);
  const cents=value==null?null:projectionCents(value);
  const kind=coveredKeys.has(key)?"review":cents==null?"unknown-value":date<today?"late":"pending";
  rows.push({label,cents,date,kind});
 }
 const open=rows.filter(r=>r.kind==="late"||r.kind==="pending").reduce((n,r)=>n+r.cents,0);
 const withoutMethod=[];
 const paid=dashboardPaidWithoutCredit(period,today,{accounts,payments},{...ledger,transactions:ledger.transactions.filter(own)},withoutMethod,category);
 const forecast=category?null:buildCardInvoiceForecast({cards,accounts,payments,ledger,decisions,workspaceId,baseMonth:period<baseMonth?period:baseMonth});
 return {paid,open,rows,forecast,withoutMethod};
}

function renderDashboardPaidReview(card,rows){
 if(!rows.length)return;
 const details=document.createElement("details");details.className="dashboard-paid-review";
 const summary=document.createElement("summary");
 summary.textContent="Baixas sem forma · "+brl(rows.reduce((n,r)=>n+r.cents,0)/100);
 const note=document.createElement("p");note.textContent="Já baixadas. Não entram em Falta pagar nem na soma dos pagamentos sem crédito acima.";
 const list=document.createElement("ul");
 for(const row of [...rows].sort((a,b)=>a.day.localeCompare(b.day)||a.label.localeCompare(b.label,"pt-BR"))){
  const item=document.createElement("li");
  const name=document.createElement("strong");name.textContent=row.label+" · "+brl(row.cents/100);
  const timing=document.createElement("span");timing.textContent="Baixa em "+formatISODate(row.day)+" · Referência "+monthName(row.reference);
  item.append(name,timing);list.append(item);
 }
 details.append(summary,note,list);card.append(details);
}

function renderDashboardDueList(button,summary,period,space,category=""){
 const details=document.createElement("details");details.className="dashboard-due-list";
 details.id="dashboard-due-list";details.hidden=true;
 const title=document.createElement("summary");title.textContent="Pendências do mês";details.append(title);
 const caption=document.createElement("p");caption.className="muted";
 caption.textContent=(category?"Categoria: "+category+". ":"Somente deste espaço. ")+"Contas com baixa não entram; valores a conferir ficam fora da soma. A fatura inteira aparece separadamente.";
 details.append(caption);
 const groups=[
  ["Vencidas","late"],["Próximas","pending"],["Conferir baixa","review"],
  ["Valor a confirmar","unknown-value"]
 ];
 let visible=0;
 for(const [label,kind] of groups){
  const rows=summary.rows.filter(r=>r.kind===kind).sort((a,b)=>(a.date||"9999").localeCompare(b.date||"9999")||a.label.localeCompare(b.label,"pt-BR"));
  if(!rows.length)continue;
  visible+=rows.length;
  const group=document.createElement("div");group.className="dashboard-due-group";group.dataset.dueGroup=kind;
  const heading=document.createElement("h3");heading.textContent=label;
  const list=document.createElement("ul");
  for(const row of rows){
   const item=document.createElement("li"),name=document.createElement("span"),value=document.createElement("strong");
   const date=row.date?formatISODate(row.date):"";
   name.textContent=row.label+(date?" · "+date:"");
   value.textContent=row.cents==null?"A confirmar":brl(row.cents/100);item.append(name,value);list.append(item);
  }
  group.append(heading,list);details.append(group);
 }
 if(!visible){
  const empty=document.createElement("p");empty.className="muted";empty.textContent="Nenhuma pendência identificada neste mês.";details.append(empty);
 }
 const link=document.createElement("a");link.href="contas.html?"+new URLSearchParams({mes:period,espaco:space})+"#contas-mes-titulo";link.textContent=category?"Abrir Contas a pagar (todas)":"Abrir Contas a pagar";
 details.append(link);
 button.setAttribute("aria-controls",details.id);button.setAttribute("aria-expanded","false");
 button.addEventListener("click",()=>{
  details.hidden=false;details.open=!details.open;
  if(details.open){title.focus({preventScroll:true});details.scrollIntoView({block:"nearest"});}
 });
 details.addEventListener("toggle",()=>{button.setAttribute("aria-expanded",String(details.open));if(!details.open){if(details.contains(document.activeElement))button.focus({preventScroll:true});details.hidden=true;}});
 button.closest(".kpi").after(details);
}

// Apenas os lançamentos já carregados no próprio espaço podem aparecer na lista.
function dashboardInvoiceReviewItems(records,transactions,{workspace,space,uid}){
 if(!workspace)return [];
 const known=new Map(transactions.filter(t=>t.id&&(
  t.workspace_id===workspace || !t.workspace_id&&String(workspace||"").startsWith("local-")&&t.espaco===space
 )).map(t=>[t.id,t]));
 const rows=new Map();
 for(const record of records){
  const t=known.get(record.transaction?.id);
  if(!t||rows.has(t.id))continue;
  rows.set(t.id,{id:t.id,date:t.data,description:t.local||"Sem descrição",value:projectionCents(t.valor)/100,
   reason:record.reason,kind:record.kind,cardLabel:String(t.cartao||"").trim(),
   canEdit:Boolean(uid&&t.user_id===uid&&t.workspace_id===workspace&&!t.historico)});
 }
 return [...rows.values()].sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))||a.description.localeCompare(b.description,"pt-BR"));
}

function renderDashboardInvoiceReview(notice,rows,{workspace,period}){
 let details=document.getElementById("dashboard-invoice-review");
 if(!rows.length){details?.remove();return;}
 const signature=JSON.stringify([workspace,period,rows]);
 if(details?._reviewSignature===signature)return;
 if(!details){
  details=document.createElement("details");details.id="dashboard-invoice-review";details.className="dashboard-projection-note";
  notice.insertAdjacentElement("afterend",details);
 }
 if(details._reviewWorkspace!==workspace||details._reviewPeriod!==period)details.open=false;
 details._reviewSignature=signature;details._reviewWorkspace=workspace;details._reviewPeriod=period;
 const summary=document.createElement("summary");
 summary.textContent="Revisar "+rows.length+(rows.length===1?" compra":" compras");
 summary.style.cursor="pointer";summary.style.minHeight="36px";summary.style.paddingBlock="8px";
 const help=document.createElement("p");help.className="muted";
 help.textContent="Compare com a fatura do banco. Não mude a data da compra só para encaixar na fatura. Esta lista não altera pagamentos.";
 const list=document.createElement("ul");list.style.paddingInlineStart="1.25rem";
 for(const row of rows){
  const item=document.createElement("li");item.style.overflowWrap="anywhere";item.style.marginBlock=".6rem";
  const description=document.createElement("strong");description.textContent=row.description;
  const value=document.createTextNode(" · "+brl(row.value));
  const why=document.createElement("p");why.className="muted";
  const valid=/^\d{4}-\d{2}-\d{2}$/.test(row.date||"");
  why.textContent=(valid?formatISODate(row.date):"Data não informada")+" · "+row.reason;
  item.append(description,value,why);
  if(row.canEdit){
   const link=document.createElement("a");link.className="btn-ghost btn-mini";
   link.href="lancar.html?edit="+encodeURIComponent(row.id);
   link.textContent="Editar gasto";link.setAttribute("aria-label","Editar gasto: "+row.description);
   item.append(link);
  }
  list.append(item);
 }
 details.replaceChildren(summary,help,list);
 if(rows.some(row=>row.kind==="unknown")){
  const link=document.createElement("a");link.href="cartoes.html#invoice-review-list";link.textContent="Ver fila em Cartões";
  details.append(link);
 }
}

// Só muda como a projeção agregada é apresentada. Se as somas não
// puderem ser decompostas com segurança, mantém o total do Casal.
function dashboardJointCredit(next,projected,input,workspaceId,decisions){
 if(!workspaceId||!Number.isSafeInteger(projected.credit)||projected.credit<0)return null;
 const allowed=input.cards.filter(c=>!c.workspace_id||c.workspace_id===workspaceId);
 const joint=allowed.filter(c=>normDesc(c.nome)==="sicoob conjunta");
 if(joint.length!==1)return null;
 const forecast=buildCardInvoiceForecast({...input.bundle,cards:allowed,ledger:input.ledger,decisions,baseMonth:next,workspaceId});
 const groups=forecast.cards.map(group=>({group,cents:group.months.get(next)?.cents??0}));
 const primary=groups.find(item=>item.group.card===joint[0]);
 if(!primary)return null;
 const others=groups.filter(x=>x!==primary&&x.cents>0);
 const otherCents=others.reduce((sum,x)=>sum+x.cents,0);
 const unallocated=projected.credit-primary.cents-otherCents;
 if(!Number.isSafeInteger(unallocated)||unallocated<0)return null;
 return {primary:primary.cents,otherCents,unallocated};
}

let overviewBudgetSequence=0;
const overviewBudgetPending=new Map();
function overviewProjectionInput(mes,ledger=realizedLedger()){
 const personal=spaceTipo==="pessoal",memberIds=(membrosCasal||[]).map(m=>m.user_id),uid=Store.uid;
 const covered=[];
 // Reutiliza o vínculo já adotado em Contas, inclusive pendências com gasto
 // correspondente, sem reconciliar nem alterar a baixa nesta tela.
 for(let offset=-2;offset<=1;offset++){
  for(const match of monthlyAccountOverview(addMonths(mes,offset),ledger).matches){
   if(match.pending&&!match.separate)covered.push(match);
  }
 }
 const shared=personal&&uid?{accounts:contasOutro.contas||[],payments:contasOutro.pagamentos||[],decisions:contasOutro.reconciliacoes||[]}:null;
 return {period:mes,baseMonth:currentMonth(),bundle:{accounts:contas,payments:contasPag},shared,cards:cartoes,uid,memberIds,ledger,covered};
}
function renderOverviewBudget(host,mes,{compact=false}={}){
 const token=String(++overviewBudgetSequence);host.dataset.budgetRequest=token;
 const add=(key,label,value,note,explanation)=>{
  const card=document.createElement("div");card.className="kpi";card.dataset.overview=key;
  const title=document.createElement("div");title.className="label";title.textContent=label;
  let info=null;
  if(explanation){
   info=document.createElement("button");info.className="info-btn";info.type="button";info.textContent="i";
   info.dataset.info=explanation;info.setAttribute("aria-label","Como calculamos: "+label);
   title.append(info);
  }
  const amount=document.createElement(compact&&["credit-current","committed"].includes(key)?"a":"div");amount.className="value";amount.textContent=value;
  const sub=document.createElement("div");sub.className="sub";sub.textContent=note;
  card.append(title,amount,sub);host.append(card);return {amount,sub,info,card,title};
 };
 const input=overviewProjectionInput(mes);
 const personal=spaceTipo==="pessoal",uid=input.uid,ledger=input.ledger,next=addMonths(mes,1),shared=input.shared;
 const coupleSummary=compact&&!personal;
 const p=buildDashboardProjection(input);
 const estimate=x=>[
  x.unknownCount?"Projeção parcial: lançamentos no crédito ou marcados como Cartão, sem ciclo definido, ficaram fora.":"",
  x.cutoffCount?"Compras no dia do fechamento: confira a fatura.":""
 ].filter(Boolean).join(" ");
 // Como em Contas a pagar: só contas abertas que aparecem neste mês e espaço.
 // A projeção soma o mês seguinte e pode incluir rateio; nenhum dos dois é
 // pendência a confirmar na lista do mês e espaço selecionados.
 const needsMonthlyValue=compact&&input.bundle.accounts.some(c=>{
  const state=contaNoMes(c,mes,input.bundle.payments,input.baseMonth);
  return state.visivel&&!state.paga&&valorContaNoMes(c,mes,input.bundle.payments)==null;
 });
 const shortWarning=(value)=>[value.unknownCount?"Há compras sem dados do cartão.":null,value.cutoffCount?"Confira as compras do dia do fechamento.":null,needsMonthlyValue?"Há despesas recorrentes com valor a confirmar.":null,Store.status==="offline"?"Dados offline.":null].filter(Boolean).join(" ");
 const income=add("income","Entradas",personal?brl(totalEntradasMes(entradas,mes)/100):"Consultando…",compact?"Do mês selecionado":personal?"Base mensal da sua aba Entradas.":"Somente valores agregados autorizados pelos dois.",compact?(personal?"Soma as entradas da tua aba Entradas.":"Soma as entradas mensais dos dois, quando ambos autorizam compartilhar os totais."):null);
 const summary=compact?dashboardMonthPayments({...input,today:todayISO(),decisions:Store.reconciliacoes||[],workspaceId:Store.space?.workspaceId}):null;
 let dueButton=null;
 const brlCents=value=>brl(value/100);

 const detailedCredit=compact?summary.forecast.cards.reduce((n,g)=>n+(g.months.get(mes)?.cents||0),0):0;
 const creditWithoutDetail=compact?Math.max(0,p.month.ownCreditCents-detailedCredit):0;
 const currentCreditUnconfirmed=compact&&Boolean(p.month.unknownCount||p.month.cutoffCount||needsMonthlyValue||summary.rows.some(r=>r.cents==null)||Store.status==="offline");
 if(compact){
  add("spend-total","Total de gastos",brlCents(p.month.cents-p.month.sharedCents),currentCreditUnconfirmed?"Parcial · há dados a conferir":"Inclui faturas do mês",
    "Soma os gastos e as contas conhecidas deste espaço por mês de referência, com o crédito no mês da fatura, uma só vez. No Pessoal, tua parte do Casal está no cartão separado. Não é a soma de Já pago e Falta pagar: a data da baixa pode cair em outro mês.");
  const paidCard=add("outflow","Já pago",brlCents(summary.paid),"Sem crédito · pela data da baixa",
    "Gastos pagos sem crédito, pela data do lançamento avulso ou da baixa da conta programada. É o mesmo valor do antigo cartão Saídas. O app não confirma a quitação da fatura no banco.");
  renderDashboardPaidReview(paidCard.card,summary.withoutMethod);
 }
 const out=compact?null:add("outflow","Saídas do mês",brl(p.month.cents/100),
  (personal?"Crédito no mês da fatura. Inclui sua parte das contas do Casal; avulsos sem rateio ficam lá.":"Pagas e previstas do Casal. Crédito no mês da fatura.")+" "+estimate(p.month),null);
 if(compact){
  const hasOverdue=summary.rows.some(row=>row.kind==="late");
  const due=add("due","Falta pagar",brlCents(summary.open),hasOverdue?"Há contas vencidas":"Contas programadas sem baixa",
    "Soma as contas programadas em aberto deste mês, inclusive parcelas sem baixa. Não soma a fatura inteira nem contas com baixa. Gastos correspondentes ou valores a conferir aparecem à parte.");
  due.card.dataset.overdue=String(hasOverdue);
  dueButton=document.createElement("button");dueButton.type="button";dueButton.className="dashboard-due-action";
  dueButton.textContent="Ver pendências";due.card.append(dueButton);
 }
 const standardBalance=coupleSummary?null:add("balance",compact?"Sobra prevista":"Saldo projetado",personal?"":"Consultando…",compact?"Não é saldo bancário.":"Entradas menos as saídas previstas. Não é saldo bancário.",
  compact?("Soma as entradas e desconta os gastos e vencimentos do mês, inclusive faturas de crédito e contas ainda previstas. "+(personal?"Inclui tua parte das contas do Casal. ":"Inclui os totais pessoais autorizados. ")+"Por isso não é apenas Entrada menos Saiu da conta. Não é saldo bancário e não traz a sobra do mês anterior."):null);
 const balanceHelp="Entradas autorizadas dos dois menos os gastos do Casal previstos para o mês, inclusive faturas e contas ainda a pagar. Só desconta as contas pessoais quando os dois autorizam. Não é saldo bancário.";
 const balance=standardBalance||add("balance","Sobra prevista","Consultando…","Não é saldo bancário.",balanceHelp);
 let plannedValue=null,plannedLine=null;
 if(compact){
  plannedLine=document.createElement("div");plannedLine.className="dashboard-planned-spend";plannedLine.hidden=true;
  plannedValue=document.createElement("strong");
  plannedLine.append(document.createTextNode("Gastos previstos: "),plannedValue);
  balance.amount.after(plannedLine);
 }
 const presentBalance=(incomeCents,spendCents)=>{
  const result=(incomeCents-spendCents)/100;
  if(plannedValue){
   plannedValue.textContent=brl(spendCents/100);
   plannedLine.hidden=false;
  }
  balance.amount.textContent=brl(result);
  balance.amount.style.color=result<0?"var(--danger)":"";
  if(compact)balance.card.dataset.negative=String(result<0);
 };
 // Only explain the values already included by the projection. Do not load
 // additional totals or show individual members' entries or personal bills.
 let balanceDetails=null,balanceParts=null;
 const explainBalance=(items,result)=>{
  if(!compact)return;
  if(!balanceDetails){
   balanceDetails=document.createElement("details");
   balanceDetails.className="sub";
   const label=document.createElement("summary");label.textContent="Ver cálculo da sobra";
   balanceParts=document.createElement("div");
   balanceDetails.append(label,balanceParts);balance.card.append(balanceDetails);
  }
  const row=(label,cents,total=false)=>{
   const line=document.createElement("div"),value=document.createElement("strong");
   value.textContent=brl(cents/100);
   line.append(label+": ",value);
   if(total)line.style.marginTop=".25rem";
   return line;
  };
  balanceParts.replaceChildren(...items.map(([label,cents])=>row(label,cents)),row("Sobra prevista",result,true));
 };
 const createShareCard=()=>add("couple-share","Minha parte do Casal","","Contas pagas ou previstas",
   "Soma a tua parte nas contas do Casal e, nos cartões com rateio habilitado, metade das compras avulsas no crédito pelo mês da fatura. Já entra na Sobra prevista; não some outra vez. Não entra nos cartões de crédito do Pessoal.");
 let shareCard=compact&&personal&&shared&&shared.accounts.length?createShareCard():null;
 const invoiceLink=(month)=>{
  const link=document.createElement("a"),label=document.createElement("span"),amount=document.createElement("strong"),arrow=document.createElement("span");
  link.className="dashboard-invoice-link";link.dataset.invoiceMonth=month;
  link.href="cartoes.html?"+new URLSearchParams({fatura:month,visao:"compras",espaco:spaceTipo,resumo:mes})+"#invoice-movements";
  label.textContent=monthName(month);arrow.className="dashboard-invoice-arrow";arrow.setAttribute("aria-hidden","true");arrow.textContent="›";
  const due=document.createElement("small");due.className="dashboard-invoice-date";
  const dates=[...new Set((summary?.forecast.cards||[]).map(g=>g.months.get(month)?.dueDate).filter(Boolean))].sort();
  if(dates.length)due.textContent=dates.length===1?"Vence em "+formatISODate(dates[0]):"Vencem de "+formatISODate(dates[0])+" a "+formatISODate(dates.at(-1));
  due.hidden=!dates.length;
  link.append(label,amount,arrow,due);
  return {card:link,amount};
 };
 const currentCredit=compact?invoiceLink(mes):null;
 const upcomingCredit=compact?invoiceLink(next):add("committed","Já comprometido pro próximo mês","","",null);
 let creditSection=null;
 if(compact){
  host.dataset.creditPair=shareCard?"with-share":"standard";
  creditSection=document.createElement("section");
  creditSection.className="dashboard-invoice-band";
  creditSection.id="dashboard-invoices";
  creditSection.setAttribute("aria-labelledby","dashboard-invoice-heading");
  const heading=document.createElement("h3");
  heading.id="dashboard-invoice-heading";heading.textContent="Faturas de cartão";
  creditSection.append(heading,currentCredit.card,upcomingCredit.card);host.append(creditSection);
  renderDashboardDueList(dueButton,summary,mes,spaceTipo);
 }
 const renderCredit=(card,month,projected)=>{
  card.amount.textContent=brl((compact?(personal?projected.ownCreditCents:projected.credit):projected.cents)/100);
  if(compact){
   card.card.setAttribute("aria-label","Ver compras da fatura de "+monthName(month)+" · total estimado "+card.amount.textContent);
   return;
  }
  card.sub.textContent=monthName(month)+" · contas e compras já registradas. Não é uma fatura. "+estimate(projected)+(!personal?" Total do Casal, em todas as formas de pagamento.":"")+(Store.status==="offline"?" Dados offline.":"");
 };
 const drawCommitted=projection=>{
  if(currentCredit)renderCredit(currentCredit,mes,projection.month);
  renderCredit(upcomingCredit,next,projection.next);
  if(compact){
   const notice=el("dashboard-projection-note");
   if(notice){
    const future=projection.next;
    const warning=[shortWarning({unknownCount:p.month.unknownCount+future.unknownCount,cutoffCount:p.month.cutoffCount+future.cutoffCount}),creditWithoutDetail?brlCents(creditWithoutDetail)+" de crédito do mês não está detalhado por cartão.":""].filter(Boolean).join(" ");
    notice.textContent=warning;notice.hidden=!warning;
    const workspace=Store.space?.workspaceId;
    const undetailed=creditWithoutDetail?allTx().filter(t=>affectsExpenseTotal(t.kind||"expense")&&confirmedInvoiceMonth(t)===mes&&!projectionCardFor(t,input.cards)).map(transaction=>({
     transaction,kind:"unallocated",reason:"Mês de fatura confirmado, mas o cartão não foi encontrado neste espaço."
    })):[];
    const rows=dashboardInvoiceReviewItems([...(p.month.invoiceReview||[]),...(future.invoiceReview||[]),...undetailed],allTx(),{workspace,space:spaceTipo,uid});
    renderDashboardInvoiceReview(notice,rows,{workspace,period:mes});
   }
  }
 };
 drawCommitted(p);
 if(!compact&&Store.status==="offline"){out.sub.textContent+=" Dados offline; atualize quando conectar.";}
 if(personal){
  const incoming=totalEntradasMes(entradas,mes),balanceNote=balance.sub.textContent;
  let visibleProjection=p,avulsoPart=0,avulsoTrace=null,partial=false;
  const apply=()=>{
   const projected=visibleProjection;
   if(!compact)out.amount.textContent=brl(projected.month.cents/100);
   if(avulsoTrace?.items.length&&!shareCard&&compact){
    shareCard=createShareCard();
    balance.card.after(shareCard.card);
    host.dataset.creditPair="with-share";
   }
   if(shareCard){
    shareCard.amount.textContent=brl((projected.month.sharedCents+avulsoPart)/100);
    shareCard.sub.textContent=avulsoPart?"Inclui "+brl(avulsoPart/100)+" de avulsos no crédito":"Contas pagas ou previstas";
    renderDashboardShareTrace(shareCard,mes,projected.month.sharedCents,avulsoTrace);
   }
   drawCommitted(projected);
   const spendCents=projected.month.cents+avulsoPart;
   presentBalance(incoming,spendCents);
   balance.sub.textContent=balanceNote+(partial||(!compact&&projected.month.unknownCount)?" Projeção parcial.":"");
   const sharedPart=projected.month.sharedCents+avulsoPart;
   const parts=[["Entradas do Pessoal",incoming],["Saídas previstas do Pessoal",-(projected.month.cents-projected.month.sharedCents)]];
   if(sharedPart)parts.push(["Minha parte do Casal",-sharedPart]);
   explainBalance(parts,incoming-spendCents);
  };
  apply();
  const selectedWs=St…51062 tokens truncated… e pagamento, e Datas e divisão. Uma compra de 1x pode ser parcelada sem virar recorrente. Depois acompanhe os pagamentos em Contas a pagar.",
    "seletor": "#cadastro-conta"
  },
  {
    "pagina": "despesas-fixas.html",
    "titulo": "Preencher a conta",
    "texto": "Informe descrição, classe, categoria, valor e vencimento. O primeiro mês de pagamento pode ser diferente do mês da compra. Em Parcelado, marque Registrar o gasto no mês do lançamento para criar o gasto pelo valor total na data escolhida; as parcelas seguem o calendário sem contar o gasto novamente. No Casal, informe também o rateio.",
    "seletor": "#conta-form"
  },
  {
    "pagina": "contas.html",
    "titulo": "Configurar lembretes",
    "texto": "Habilite os lembretes e escolha quantos dias antes do vencimento deseja ver os avisos dentro do app. Suas preferências são próprias para cada espaço.",
    "seletor": "#reminder-form"
  },
  {
    "pagina": "cartoes.html",
    "titulo": "Cartões e faturas",
    "texto": "Os cartões visuais destacam banco, titular, fechamento e vencimento. Use Editar para corrigir o cadastro. O ciclo é opcional para contas sem fatura; quando informado, organiza as compras a crédito em faturas estimadas. Os valores não substituem a fatura oficial do banco.",
    "seletor": "#cartao-form"
  },
  {
    "pagina": "cartoes.html",
    "titulo": "Editar cartões e padronizar nomes",
    "texto": "Toque em Editar no cartão. Você pode renomear, ajustar banco, titular e ciclo. Para atualizar também contas e seus gastos editáveis com o mesmo nome, marque a opção do formulário. Históricos e gastos de outras pessoas são preservados.",
    "seletor": "#cartoes-list"
  },
  {
    "pagina": "cartoes.html",
    "titulo": "Ciclo de fatura",
    "texto": "Aqui você também configura fechamento e vencimento de cartões já cadastrados. As faturas são estimadas a partir dos gastos registrados como Crédito ou Cartão.",
    "seletor": "#invoice-settings"
  },
  {"pagina":"despesas-fixas.html","titulo":"Revisar cadastros incompletos","texto":"A área Revisar cadastros aponta banco, forma de pagamento, conta ou categoria que faltam nos registros deste espaço. Para dinheiro em espécie, conta e banco não são exigidos. Abra Revisar para ajustar o cadastro; nenhuma correção é feita automaticamente.","seletor":"#registration-review"},
  {
    "pagina":"lancamentos.html","titulo":"Busca única","texto":"Use Buscar (no Menu no celular) para encontrar gastos, cadastros de parcelas e pagamentos pelo nome. A busca considera apenas seu Pessoal e os espaços Casal autorizados. Ver registro abre uma consulta sem alterar os dados.","seletor":"#finance-search-open"
  },
  {
    "pagina":"despesas-fixas.html","titulo":"Histórico de alterações","texto":"Histórico de alterações (no Menu no celular) mostra quem cadastrou, alterou ou excluiu registros e o que mudou. Começa na ativação da função, mantém até 180 dias e respeita as permissões do espaço. Use Ver alterações para comparar os valores.","seletor":"#finance-history-open"
  },
  {
    "pagina":"lancar.html","titulo":"Lançar por voz","texto":"Abra Lançar por voz e use Ditar gasto quando o navegador permitir. Confira o texto e toque em Preencher lançamento. O ditado não salva a despesa. Se indisponível, use o microfone do teclado; no Telegram, envie o texto ditado, não um áudio gravado.","seletor":"#finance-voice"
  },
  {
    "pagina":"relatorio.html","titulo":"Resumo mensal do Casal","texto":"No espaço Casal, o resumo reúne gasto realizado, pagamentos pendentes, divisão das contas e uma simulação explicada. Não compartilha detalhes do Pessoal. Copiar resumo coloca o texto na área de transferência, sem enviar mensagens.","seletor":"#rel-mes-titulo"
  },
  {
    "pagina": "ajuda.html",
    "titulo": "Bot do Telegram",
    "texto": "Gere um código para vincular o Bot. Registre apenas gastos avulsos do dia a dia: 45,90 mercado no Pix, Casal. Confira o resumo antes de salvar. Contas fixas, variáveis e parceladas devem ser cadastradas no app em Despesas programadas. Para consultar, envie /resumo casal, /gastos mercado pessoal ou /pendentes casal 01/2027. Consultas preservam o rascunho e não alteram os registros.",
    "seletor": "#btn-gerar-codigo-tg"
  },
  {
    "pagina": "suporte.html",
    "titulo": "Suporte e melhorias",
    "texto": "Abra solicitações por tela ou visual, acompanhe respostas e valide as soluções. Se precisar de mais ajustes após a entrega, use Reabrir e explique o que falta.",
    "seletor": "#support-root"
  },
  {
    "pagina": "ajuda.html",
    "titulo": "Ajuda e assinatura",
    "texto": "Consulte as orientações do app e volte aqui para repetir o Tour. Os valores vigentes aparecem na tela de assinatura.",
    "seletor": "#btn-ver-tour"
  }
];
let tourIdx = 0;
let tourReturnFocus = null;
let tourKeyHandler = null;
function tourFechar(marcarVisto) {
  const overlay=document.getElementById("tour-overlay");
  overlay?.remove();
  if(tourKeyHandler){document.removeEventListener("keydown",tourKeyHandler);tourKeyHandler=null;}
  if(marcarVisto&&overlay){
    const target=tourReturnFocus?.isConnected?tourReturnFocus:document.getElementById("btn-ver-tour")||document.querySelector("[data-espaco].active")||document.querySelector(".nav-btn");
    target?.focus({preventScroll:true});tourReturnFocus=null;
  }
  document.querySelectorAll(".tour-highlight").forEach((e) => e.classList.remove("tour-highlight"));
  if (marcarVisto) { try { localStorage.setItem(tourStorageKey(), "visto"); } catch { /* segue */ } }
}
function tourMostrar(i) {
  const previousTourIdx = tourIdx;
  tourIdx = Math.max(0, Math.min(TOUR_STEPS.length - 1, i));
  const step = TOUR_STEPS[tourIdx];
  if (step.pagina) {
    const destino = new URL(step.pagina, location.href);
    const rota = (path) => path.replace(/\.html$/, "").replace(/\/index$/, "/");
    if (rota(location.pathname) !== rota(destino.pathname)) {
      destino.searchParams.set("tour", String(tourIdx));
      const current = document.getElementById("tour-overlay");
      if (current) {
        const progress=current.querySelector(".muted");
        if(progress)progress.textContent="Abrindo a próxima tela…";
        current.querySelectorAll("button").forEach(b=>b.disabled=true);
        setTimeout(()=>{if(current.isConnected){tourIdx=previousTourIdx;current.querySelectorAll("button").forEach(b=>b.disabled=false);if(progress)progress.textContent="A tela está demorando. Tente novamente ou pule o Tour."; }},10000);
      }
      location.assign(destino);
      return;
    }
  }
  tourFechar(false);
  const overlay = document.createElement("div");
  overlay.id = "tour-overlay";
  overlay.setAttribute("role","dialog");overlay.setAttribute("aria-modal","true");overlay.setAttribute("aria-labelledby","tour-title");
  overlay.innerHTML = `
    <div class="tour-card">
      <p class="muted">Passo ${tourIdx + 1} de ${TOUR_STEPS.length}</p>
      <h2 id="tour-title">${step.titulo}</h2>
      <p>${step.texto}</p>
      <div class="actions">
        ${tourIdx > 0 ? `<button class="btn" id="tour-voltar" type="button">Voltar</button>` : ""}
        ${tourIdx < TOUR_STEPS.length - 1
          ? `<button class="btn" id="tour-proximo" type="button">Próximo</button>`
          : `<button class="btn" id="tour-fim" type="button">Entendi, começar!</button>`}
        <button class="btn btn-link" id="tour-pular" type="button">Pular tour</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  tourKeyHandler=e=>{
    if(e.key==="Escape"){e.preventDefault();tourFechar(true);return;}
    if(e.key!=="Tab")return;
    const buttons=[...overlay.querySelectorAll("button:not(:disabled)")];
    if(!buttons.length){e.preventDefault();return;}
    const first=buttons[0],last=buttons[buttons.length-1];
    if(!overlay.contains(document.activeElement)||(!e.shiftKey&&document.activeElement===last)||(e.shiftKey&&document.activeElement===first)){
      e.preventDefault();(e.shiftKey?last:first).focus();
    }
  };
  document.addEventListener("keydown",tourKeyHandler);
  overlay.querySelector("button")?.focus({preventScroll:true});
  let alvo = step.seletor ? document.querySelector(step.seletor) : null;
  const mobileMenu = alvo?.closest("#mobile-menu-tools") && document.getElementById("finance-mobile-menu-open");
  if (mobileMenu?.getClientRects().length) alvo = mobileMenu;
  if (alvo) {
    let container = alvo.closest("details");
    while (container) { container.open = true; container = container.parentElement?.closest("details"); }
    alvo.classList.add("tour-highlight");
    try { alvo.scrollIntoView({ block: "center", behavior: "instant" }); } catch { /* segue */ }
  }
  document.getElementById("tour-voltar")?.addEventListener("click", () => tourMostrar(tourIdx - 1));
  document.getElementById("tour-proximo")?.addEventListener("click", () => tourMostrar(tourIdx + 1));
  document.getElementById("tour-fim")?.addEventListener("click", () => tourFechar(true));
  document.getElementById("tour-pular")?.addEventListener("click", () => tourFechar(true));
}
function tourIniciar() { tourReturnFocus=document.activeElement; tourMostrar(0); }
function initTour() {
  document.getElementById("btn-ver-tour")?.addEventListener("click", tourIniciar);
  // Vincular Telegram: gera o código de 6 dígitos (vale 60 minutos) e mostra o
  // botão que abre a conversa com o bot já com o código.
  document.getElementById("btn-gerar-codigo-tg")?.addEventListener("click", async () => {
    const msg = document.getElementById("tg-msg");
    const abrir = document.getElementById("btn-abrir-tg");
    try {
      const client = await Auth.client();
      const { data, error } = await client.rpc("gerar_codigo_telegram");
      if (error) throw error;
      const bot = (typeof window !== "undefined" && window.SEIVA_CONFIG && window.SEIVA_CONFIG.TELEGRAM_BOT) || "";
      if (msg) msg.textContent = `Seu código é ${data} (vale 60 minutos). Toque no botão para abrir o bot — o código já vai junto.`;
      if (abrir && bot) { abrir.href = `https://t.me/${bot}?start=${data}`; abrir.hidden = false; }
    } catch (e) {
      if (msg) msg.textContent = "Não foi possível gerar o código. Tente de novo.";
    }
  });
  const url = new URL(location.href);
  if (url.searchParams.has("tour")) {
    const passo = Number(url.searchParams.get("tour"));
    url.searchParams.delete("tour");
    history.replaceState(null, "", url);
    if (Number.isInteger(passo) && TOUR_STEPS[passo]) requestAnimationFrame(() => tourMostrar(passo));
    return;
  }
  // O tour detalhado só inicia pela Ajuda ou continua após navegação do próprio tour.
}

/* ---------- Admin (só o dono; sem nenhum dado financeiro) ---------- */
function initConta() {
  const btn = el("btn-cancelar-conta");
  if (!btn) return;
  btn.addEventListener("click", async () => {
    if (!confirm("Cancelar o teste e excluir sua conta? Seus lançamentos e espaços só seus serão apagados.")) return;
    if (!confirm("Tem certeza? Isso não pode ser desfeito.")) return;
    try {
      const client = await Auth.client();
      const { error } = await client.rpc("cancelar_conta");
      if (error) throw error;
      try {
        Object.keys(localStorage).filter((k) => k.startsWith("seiva-casal-")).forEach((k) => localStorage.removeItem(k));
      } catch { /* segue */ }
      await Auth.signOut();
      window.location.href = "login.html";
    } catch (e) {
      setText("conta-msg", "Não foi possível cancelar agora. Tente de novo.");
    }
  });
}
let adminRenderVersion=0;
let adminListPage=1;
function adminIndividualAccess(row,owners,now=Date.now()){
  if(owners.includes(row.user_id))return "indefinido";
  if(["bloqueada","cancelada"].includes(row.status))return "restrito";
  if(!["ativa","trial"].includes(row.status))return "indefinido";
  const raw=row.status==="trial"?row.trial_fim:row.acesso_ate;
  const deadline=raw?new Date(raw).getTime():NaN;
  if(!Number.isFinite(deadline))return "indefinido";
  return deadline>now?"vigente":"vencido";
}
function renderAdmin() {
  const host = el("admin-list");
  if (!host) return;
  const version=++adminRenderVersion, uid=Auth.getUserId();
  const directory=el("admin-directory"),pages=el("admin-pages");
  directory.hidden=true;pages.hidden=true;
  host.replaceChildren();setText("admin-resumo","");setText("admin-results","");setText("admin-page-label","");
  const authorized=()=>version===adminRenderVersion&&isOwner()&&Auth.getUserId()===uid;
  if (!isOwner()) {
    ["admin-search","admin-status","admin-access","admin-payment"].forEach(id=>{const field=el(id);field.value="";field.oninput=null;field.onchange=null;});
    el("admin-clear").onclick=null;el("admin-prev").onclick=null;el("admin-next").onclick=null;
    setText("admin-results","");setText("admin-page-label","");
    host.innerHTML = '<p class="muted">Você não tem acesso a esta página.</p>';
    setText("admin-resumo", "");
    return;
  }
  (async () => {
    try {
      const client = await Auth.client();if(!authorized())return;
      const { data, error } = await client.rpc("admin_listar_assinaturas");if(!authorized())return;
      if (error) throw error;
      const rows = data || [];
      const termsResult = await client.rpc("admin_aceites_termos");if(!authorized())return;
      const termsAccepted = new Map((termsResult.data || []).map((r) => [r.user_id, r]));
      const termsPending = termsResult.error ? null : rows.filter(r => !termsAccepted.has(r.user_id)).length;
      const confirmationResult = await client.rpc("admin_confirmacoes_email");if(!authorized())return;
      const confirmations = new Map((confirmationResult.data || []).map((r) => [r.user_id, r]));
      const confirmationFailed = Boolean(confirmationResult.error);
      const pendentes = rows.filter((r) => r.pagamento_pendente).length;
      const owners = cfgAssinatura().owners || [];
      const ativos = rows.filter(r=>adminIndividualAccess(r,owners)==="vigente").length;
      const eNovo = (r) => !owners.includes(r.user_id) && r.created_at && Date.now() - new Date(r.created_at).getTime() < 7 * 24 * 60 * 60 * 1000;
      const novos = rows.filter(eNovo).length;
      setText("admin-resumo", `${rows.length} usuário(s) · ${ativos} com prazo individual vigente.\n${termsPending === null ? "Aceites indisponíveis." : termsPending + " usuário(s) ainda não aceitaram os Termos vigentes."}\n${novos ? `${novos} conta(s) cadastrada(s) nos últimos 7 dias.\n` : ""}${pendentes ? `${pendentes} pagamento(s) informado(s) pelos usuários aguardando conferência do Pix.` : "Nenhum pagamento informado aguardando conferência do Pix."}`);
      const safe = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;", "'":"&#39;"}[c]));
      const known=["ativa","trial","bloqueada","cancelada"];
      const accessLabel={vigente:"Prazo vigente",vencido:"Prazo vencido",restrito:"Acesso individual restrito",indefinido:"Prazo não confirmado"};
      const statusLabel={ativa:"Ativa",trial:"Teste",bloqueada:"Bloqueada",cancelada:"Cancelada"};
      const nameOf=r=>typeof r.nome==="string"?r.nome:typeof r.name==="string"?r.name:"";
      const normalize=s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
      const controls=["admin-search","admin-status","admin-access","admin-payment"].map(el);
      const renderPage=()=>{
        if(!authorized()){if(version===adminRenderVersion){host.replaceChildren();directory.hidden=true;pages.hidden=true;}return;}
        const [search,status,access,payment]=controls.map(x=>x.value);
        const query=normalize(search), filtered=rows.filter(r=>(!query||normalize(nameOf(r)+" "+(r.email||"")).includes(query))&&(!status||(status==="outro"?!known.includes(r.status):r.status===status))&&(!access||adminIndividualAccess(r,owners)===access)&&(!payment||(payment==="pendente"?Boolean(r.pagamento_pendente):!r.pagamento_pendente)));
        const count=filtered.length,total=Math.max(1,Math.ceil(count/10));
        adminListPage=Math.min(Math.max(1,adminListPage),total);
        const start=(adminListPage-1)*10;
        setText("admin-results",count?("Mostrando "+(start+1)+"–"+Math.min(start+10,count)+" de "+count+" usuário(s) · "+rows.length+" cadastrados"):"Nenhum usuário corresponde aos filtros.");
        pages.hidden=count<=10;el("admin-prev").disabled=adminListPage<=1;el("admin-next").disabled=adminListPage>=total;setText("admin-page-label","Página "+adminListPage+" de "+total);
      host.innerHTML = filtered.slice(start,start+10).map((r) => {
        const pendente = r.pagamento_pendente ? ` <span class="badge badge-pendente">pagamento a confirmar${r.plano_solicitado ? ` (${safe(r.plano_solicitado)})` : ""}</span>` : "";
        const dono = owners.includes(r.user_id) ? ' <span class="badge badge-fixo">dono</span>' : "";
        const novo = eNovo(r) ? ' <span class="badge badge-fixo">🆕 Novo</span>' : "";
        const terms = termsAccepted.get(r.user_id);
        const termsLabel = termsResult.error ? "Aceite dos Termos indisponível" : terms ? "Termos aceitos · versão " + safe(terms.version) + " · " + safe(new Date(terms.accepted_at).toLocaleString("pt-BR", {timeZone:"America/Sao_Paulo"})) : "Termos ainda não aceitos";
        const confirmation = confirmations.get(r.user_id);
        const emailStatus = confirmationFailed || !confirmation
          ? '<span class="badge">Confirmação indisponível</span>'
          : confirmation.email_confirmado_em
            ? '<span class="badge badge-fixo">E-mail confirmado</span>'
            : '<span class="badge badge-pendente">Aguardando confirmação do e-mail</span>';
        const confirmedDate = confirmation?.email_confirmado_em ? ' · confirmado em ' + safe(new Date(confirmation.email_confirmado_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })) : "";
        const lastLogin = confirmation?.ultimo_acesso_em ? safe(new Date(confirmation.ultimo_acesso_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })) : (confirmationFailed || !confirmation ? "indisponível" : "ainda não entrou");
        return `<div class="admin-row">
          <div>${nameOf(r)?"<strong>"+safe(nameOf(r))+"</strong><br>":""}<b>${safe(r.email || "(sem e-mail)")}</b>${dono}${novo}${pendente}<br>${emailStatus}<span class="muted">${confirmedDate}<br>${termsLabel}<br>Último acesso: ${lastLogin}</span><br>
          <span class="muted">Plano: ${safe(r.plano || "individual")} · Status: ${safe(statusLabel[r.status]||r.status)} · ${owners.includes(r.user_id)?"Conta protegida":accessLabel[adminIndividualAccess(r,owners)]} · teste até ${formatISODate(String(r.trial_fim).slice(0, 10))} · acesso até ${formatISODate(String(r.acesso_ate).slice(0, 10))} · desde ${formatISODate(String(r.created_at).slice(0, 10))}<br>Identificador Pix: <b>${("SODOTARP" + String(r.user_id).replace(/-/g, "").slice(0, 8)).toUpperCase()}</b> — confira este código no extrato do banco</span></div>
          <div class="admin-actions">
            ${r.pagamento_pendente ? `<button class="btn" data-confirm="${safe(r.user_id)}" type="button">Confirmar pagamento (+30 dias)</button>` : ""}
            ${owners.includes(r.user_id) ? '<span class="muted">Conta protegida</span>' : `<details class="admin-user-menu"><summary class="btn btn-small">Gerenciar usuário</summary><div class="admin-menu-options">
              ${!confirmation?.email_confirmado_em ? `<button class="btn btn-small" data-user-action="reenviar" data-user="${safe(r.user_id)}" type="button">Reenviar confirmação de e-mail</button>` : ""}
              <button class="btn btn-small" data-user-action="liberar" data-user="${safe(r.user_id)}" type="button">Liberar acesso</button>
              <button class="btn btn-small" data-user-action="estender" data-user="${safe(r.user_id)}" type="button">Estender teste gratuito</button>
              <button class="btn btn-small" data-user-action="bloquear" data-user="${safe(r.user_id)}" type="button">Bloquear</button>
              <button class="btn btn-small" data-user-action="cancelar" data-user="${safe(r.user_id)}" type="button">Cancelar assinatura</button>
              <button class="btn btn-small btn-danger" data-user-action="excluir" data-user="${safe(r.user_id)}" type="button">Excluir usuário</button>
            </div></details>`}
          </div>
        </div>`;
      }).join("") || '<p class="muted">Nenhum usuário neste filtro.</p>';
      const run = async (button, action) => {
        if (button.disabled || !authorized()) return;
        button.disabled = true;
        try { await action(); renderAdmin(); }
        catch (e) { alert(e.message || "Não foi possível concluir. Atualize e tente novamente."); button.disabled = false; }
      };
      host.querySelectorAll("[data-confirm]").forEach((b) => b.addEventListener("click", () => run(b, async () => {
        if (!confirm("Confirmou o recebimento do Pix? Esta ação registra o pagamento e libera mais 30 dias.")) return;
        const { error } = await client.rpc("admin_confirmar_pagamento", { p_user_id: b.dataset.confirm });
        if (error) throw error;
      })));
      host.querySelectorAll("[data-user-action]").forEach((b) => b.addEventListener("click", () => run(b, async () => {
        const action = b.dataset.userAction;
        const row = rows.find((r) => r.user_id === b.dataset.user);
        if (!row) throw new Error("Usuário não encontrado. Atualize a lista.");
        if (action === "reenviar") {
          if (!confirm("Solicitar novo e-mail de confirmação para " + row.email + "?")) return;
          const {error}=await client.auth.resend({type:"signup",email:row.email,options:{emailRedirectTo:"https://finance.sodotarp.com.br/login"}});
          if(error) throw error;
          alert("Reenvio solicitado ao Supabase. O usuário deve verificar a caixa de entrada e o spam. O provedor pode limitar novos envios; a entrega não é confirmada por esta solicitação.");
          return;
        }
        let days = null;
        if (["liberar", "estender"].includes(action)) {
          const raw = prompt(action === "estender" ? "Quantos dias adicionar ao teste? Conta a partir do fim atual ou de hoje, se já venceu. Reativa o teste sem registrar pagamento." : "Quantos dias liberar? Conta a partir do fim do acesso atual ou de hoje, se já venceu. Não registra pagamento.", action === "estender" ? "7" : "30");
          if (raw === null) return;
          days = Number(raw);
          if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error("Informe um número inteiro entre 1 e 365 dias.");
        }
        const explanations = {
          bloquear: "Bloquear o acesso? Os dados serão mantidos.",
          cancelar: "Cancelar a assinatura e encerrar o acesso agora? Os dados serão mantidos. O acesso da outra pessoa pode terminar se depender deste plano Casal.",
          liberar: `Liberar mais ${days} dia(s) de acesso sem registrar pagamento?`,
          estender: `Adicionar ${days} dia(s) de teste gratuito e ativar o teste?`,
          excluir: "Excluir definitivamente o acesso e os dados pessoais? Não pode ser desfeito. Espaços compartilhados impedem esta exclusão para proteger a outra pessoa."
        };
        if (!confirm(`${row.email || "Usuário"}\n\n${explanations[action]}`)) return;
        if (action === "excluir" && prompt("Digite EXCLUIR para confirmar a exclusão definitiva:") !== "EXCLUIR") return;
        const { error } = await client.rpc("admin_gerenciar_usuario", { p_user_id: row.user_id, p_acao: action, p_dias: days });
        if (error) throw error;
      })));
      };
      const resetPage=()=>{adminListPage=1;renderPage();};
      controls[0].oninput=resetPage;controls.slice(1).forEach(x=>x.onchange=resetPage);
      el("admin-clear").onclick=()=>{controls.forEach(x=>x.value="");resetPage();controls[0].focus();};
      el("admin-prev").onclick=()=>{adminListPage--;renderPage();};
      el("admin-next").onclick=()=>{adminListPage++;renderPage();};
      directory.hidden=false;renderPage();
    } catch (e) {
      if(!authorized())return;
      host.innerHTML = '<p class="muted">Não foi possível carregar os usuários. Atualize a página.</p>';
    }
  })();
}

/* ---------- Render geral ---------- */

let mensalEditingWorkspace=null;
function renderMonthlyAccounts(){
 const host=el("mensais-list");if(!host)return;
 if(window.FinanceRegistrationReview)FinanceRegistrationReview.render();
 const form=el("conta-form");
 if(mensalEditingWorkspace && mensalEditingWorkspace!==Store.space.workspaceId){
  limparFormConta();mensalEditingWorkspace=null;
 }
 const review=fixas.filter(f=>!f.arquivada&&f.unificacao_revisar);
 const notice=el("mensais-review");notice.hidden=!review.length;
 notice.textContent=review.length?review.length+" cadastro(s) antigo(s) têm diferença de valor ou vencimento. Confira a conta correspondente em Editar; o valor anterior foi preservado.":"";
 setText("mensais-count",contas.length+" despesa(s) cadastrada(s) neste espaço");
 host.replaceChildren();
 const split=el("f-conta-split-row");if(split)split.hidden=spaceTipo!=="casal";
 const cat=el("f-conta-gasto-categoria");
 if(cat&&!cat.options.length)fillExpenseCategory("f-conta-gasto-categoria");
 const groupLabels={Fixa:"Fixas",Variável:"Variáveis",Extra:"Extras"};
 const summary=el("mensais-summary");
 if(summary){summary.replaceChildren();for(const kind of Object.keys(groupLabels)){const count=contas.filter(c=>c.classe===kind).length;const chip=document.createElement("span");chip.className="monthly-summary-chip";chip.textContent=groupLabels[kind]+" · "+count;summary.append(chip);}}
 if(!contas.length){host.innerHTML='<div class="monthly-empty"><h3>Organize seus próximos pagamentos</h3><p>Cadastre uma conta recorrente, uma compra parcelada ou um compromisso único.</p><a class="btn-ghost" href="#cadastro-conta">Ir para o cadastro</a></div>';}
 for(const kind of ["Fixa","Variável","Extra"]){
 const items=contas.filter(c=>c.classe===kind).sort((a,b)=>a.descricao.localeCompare(b.descricao,"pt-BR"));if(!items.length)continue;
 const group=document.createElement("section");group.className="monthly-group";
 const heading=document.createElement("h3");heading.className="monthly-group-heading";heading.textContent=groupLabels[kind]+" ("+items.length+")";group.append(heading);
 const grid=document.createElement("div");grid.className="monthly-grid";group.append(grid);host.append(group);
 for(const c of items){
  const row=document.createElement("article");row.className="monthly-account-card";
  const legacy=fixas.find(f=>f.conta_id===c.id&&!f.arquivada),parcelada=c.categoria==="Parcelado",n=totalParcelasConta(c);
  const paid=Math.min(n,contasPag.filter(p=>p.conta_id===c.id).length);
  const identity=paymentFields(c);
  const isFixed=contaFixaNaoParcelada(c),now=currentMonth();
  const variableMonth=!parcelada&&contaTemValorMensal(c,now);
  const amount=isFixed||variableMonth?valorContaNoMes(c,now):c.valor_parcela;
  const future=isFixed?Object.keys(c.valores_fixos_vigencias||{}).filter(m=>validEntradaMonth(m)&&m>now).sort()[0]:null;
  row.innerHTML='<div class="monthly-account-heading"><div><h4>'+fixaEscape(c.descricao)+'</h4><div class="monthly-account-tags"><span>'+(parcelada?n+" parcelas":c.recorrencia_variavel_desde?"Mensal · valor variável":c.classe==="Fixa"?"Mensal recorrente":"Pagamento único")+'</span>'+(c.ativa===false?'<span class="monthly-inactive">Inativa / quitada</span>':"")+'</div></div><div class="monthly-account-value"><small>'+(parcelada?"Parcela base":variableMonth?"Valor do mês":isFixed?"Valor vigente":c.recorrencia_variavel_desde?"Valor inicial":"Valor cadastrado")+'</small><strong>'+(amount==null?"Valor a confirmar":brl(amount))+'</strong></div></div>'+
   '<dl class="monthly-account-essential"><div><dt>Vencimento</dt><dd>Dia '+Number(c.dia)+'</dd></div><div><dt>Cartão / conta</dt><dd>'+fixaEscape(identity.conta_pagamento||"A definir")+'</dd></div></dl>'+
   (parcelada?'<div class="monthly-progress"><div><span>Pagamentos confirmados</span><strong>'+paid+' de '+n+'</strong></div><progress value="'+paid+'" max="'+n+'" aria-label="Pagamentos confirmados de '+fixaEscape(c.descricao)+'"></progress></div>':"")+
   '<details class="monthly-account-detail"><summary>Ver detalhes<span class="monthly-sr-only"> de '+fixaEscape(c.descricao)+'</span></summary><dl><div><dt>Categoria</dt><dd>'+fixaEscape(c.categoria_gasto||"Outros")+'</dd></div><div><dt>Banco</dt><dd>'+fixaEscape(identity.banco||"A definir")+'</dd></div><div><dt>Forma de pagamento</dt><dd>'+fixaEscape(identity.forma_pagamento||"A definir")+'</dd></div><div><dt>Primeiro pagamento</dt><dd>'+fixaEscape(monthName(c.inicio_mes||currentMonth()))+'</dd></div>'+(parcelada?'<div><dt>Valor total da compra</dt><dd>'+brl(c.valor_total)+'</dd></div>':"")+'</dl>'+purchaseTimeline(c)+
   (future?'<p class="muted">Próximo reajuste: '+brl(c.valores_fixos_vigencias[future])+' a partir de '+fixaEscape(monthName(future))+'.</p>':"")+(legacy?.tipo==="recorrente"?'<p class="muted">Recorrência anterior preservada.</p>':"")+(legacy?.unificacao_revisar?'<p class="monthly-review-note">Confira o cadastro anterior: '+brl(legacy.valor)+' · dia '+Number(legacy.dia)+'.</p>':"")+'</details>';
  const edit=document.createElement("button");edit.type="button";edit.className="btn-ghost btn-mini";edit.textContent="Editar";
  edit.addEventListener("click",()=>{mensalEditingWorkspace=Store.space.workspaceId;preencherFormConta(c.id);});
  const remove=document.createElement("button");remove.type="button";remove.className="btn-link";remove.textContent="Excluir";
  remove.addEventListener("click",async()=>{
   if(!appPronto || remove.disabled)return;
   if(!confirm('Excluir a despesa mensal "'+c.descricao+'"? O cadastro e suas baixas serão removidos. Os gastos já lançados ou importados serão preservados.'))return;
   const workspace=Store.space.workspaceId;
   remove.disabled=true;edit.disabled=true;
   const buttons=[...document.querySelectorAll("[data-espaco]")],previous=buttons.map(b=>b.disabled);
   buttons.forEach(b=>b.disabled=true);
   const ready=appPronto;appPronto=false;
   try{
    await persistContaRemove(c.id);
    if(el("f-conta-edit-id").value===c.id){limparFormConta();mensalEditingWorkspace=null;}
    if(Store.space.workspaceId===workspace){Store.fixas=await Store._loadFixasFor(Store.space);fixas=Store.fixas;}
    setText("conta-msg","Despesa mensal excluída. Os gastos registrados foram preservados.");render();
   }catch(err){setText("conta-msg","Não foi possível confirmar a exclusão: "+(err.message||"Confira a conexão."));remove.disabled=false;edit.disabled=false;}
   finally{appPronto=ready;buttons.forEach((b,i)=>b.disabled=previous[i]);}
  });
  const actions=document.createElement("div");actions.className="monthly-account-actions";actions.append(edit,remove);row.append(actions);grid.append(row);
 }
 }
 const requested=new URLSearchParams(location.search).get("editConta");
 if(requested && !form.dataset.requested && contas.some(c=>c.id===requested)){
   form.dataset.requested="1";mensalEditingWorkspace=Store.space.workspaceId;preencherFormConta(requested);
 }
}

function renderLocalRecovery(){
 const card=el("finance-local-recovery-card");if(!card)return;
 let data={};try{data=JSON.parse(localStorage.getItem(Store._dataKey("finance-local-recovery"))||"{}");}catch{}
 card.hidden=!Object.keys(data).length;
 const button=el("finance-local-recovery-download");
 if(button)button.onclick=()=>financeDownload(JSON.stringify(data,null,2),"application/json","Sodotarp-Finance-copias-locais.json");
}
function render() {
  if(el("f-mes-rel")){
    const prior=reportMes;
    if(syncReportMonthOptions(prior)&&prior!==reportMes)updateReportMonthUrl();
  }
  const all = realizedLedger().transactions;
  safe(syncReportFilterOptions,all);
  const filtered = reportFilteredTransactions(all);
  const per = txNoPeriodo(filtered);
  safe(renderPeriodo);
  if(!el("dashboard-visuals"))safe(renderKpis, per);
  safe(renderExpenseTotals,per,"dashboard-expense-totals");
  safe(renderPlannedTotals);
  safe(renderMonthly, filtered);
  safe(renderBars, "cat-chart", sumBy(per, (t) => t.categoria), per.reduce((s, t) => s + t.valor, 0));
  safe(renderBars, "pay-chart", sumBy(per, (t) => t.pagamento), per.reduce((s, t) => s + t.valor, 0));
  safe(renderBars, "card-chart", sumBy(per, (t) => t.cartao), per.reduce((s, t) => s + t.valor, 0));
  safe(renderDaily, per.filter(t=>!t._paymentVirtual));
  if (typeof renderExperience === "function") safe(renderExperience);
  if (typeof renderCoupleBudget === "function") safe(renderCoupleBudget);
  safe(renderList);
  safe(renderHistoryBulkDelete);
  safe(renderRecentNovos);
  safe(renderMetas);
  safe(renderFixas);
  safe(renderMonthlyAccounts);
  safe(renderCartoes);
  safe(renderContas);
  safe(renderAccountClassTotals);
  safe(renderEntradas);
  safe(renderReport);
  safe(renderLocalRecovery);
  safe(renderCasalSetup);
  safe(renderSyncBadge);
  if(typeof FinanceMoney!=="undefined")FinanceMoney.refresh();
  safe(renderPaymentSuggestions);
  if(window.FinanceOnboarding)safe(()=>FinanceOnboarding.render({
    space:spaceTipo,workspace:HAS_STORE?Store.space?.workspaceId:spaceTipo,user:HAS_AUTH?Auth.getUserId():null,
    ready:HAS_STORE&&Store.status!=="offline"&&Store.status!=="error"&&Store.status!=="partial",
    linked:spaceTipo!=="casal"||!HAS_AUTH||!Auth.isEnabled()||casalSetupStatus==="linked"||casalSetupStatus==="pending",
    counts:{income:entradas.length,cards:cartoes.length,bills:contas.length,expenses:expenseTx(allTx()).length,recorded:all.length}
  }));
}

/* ---------- Formulário rápido ---------- */
function fillSelect(id, options) {
  const n = el(id);
  if (!n) return;
  const anterior = n.value;
  n.replaceChildren(...options.map((o) => new Option(o, o)));
  if (options.includes(anterior)) n.value = anterior;
}

// Novos registros exigem decisão explícita. Editar conserva categorias antigas
// (inclusive rótulos que já não constam da lista), sem propagá-las a novos gastos.
function fillExpenseCategory(id, savedCategory=""){
  const select=el(id);if(!select)return;
  const placeholder=new Option("Escolha a categoria","",true,true);
  placeholder.disabled=true;
  select.replaceChildren(placeholder,...CATEGORIAS.map(c=>new Option(c,c)));
  select.value="";select.required=true;
  if(savedCategory){
   if(!CATEGORIAS.includes(savedCategory))select.add(new Option("Categoria anterior: "+savedCategory,savedCategory));
   select.value=savedCategory;
  }
}
function validExpenseCategory(value,savedCategory){
  return Boolean(value&&(CATEGORIAS.includes(value)||value===savedCategory));
}

function loadUltimoUso() {
  try { return JSON.parse(localStorage.getItem(LS_ULTIMO_USO)) || {}; } catch { return {}; }
}
function saveUltimoUso(o) {
  try { localStorage.setItem(LS_ULTIMO_USO, JSON.stringify(o)); } catch (e) { /* sem localStorage, segue */ }
}

const MANUAL_EXPENSE_METHODS=["Pix","Débito","Crédito","Dinheiro"];
function manualEntryDate(date){
 return /^[1-9]\d{3}-(0[1-9]|1[0-2])-([012]\d|3[01])$/.test(date||"")&&
   Number(date.slice(8,10))>=1&&Number(date.slice(8,10))<=daysInMonth(date.slice(0,7))&&date<=todayISO();
}
function manualEntryAmount(input){
 const text=String(input||"").trim().replace(/^R\$\s*/i,"").replace(/\s/g,"");
 if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(text)&&!/^\d+\.\d{1,2}$/.test(text))return NaN;
 const number=parseValor(input);
 return Number.isFinite(number)&&Number.isSafeInteger(Math.round(number*100))&&Math.round(number*100)>0?number:NaN;
}
// Preferência de escolha para novos gastos. Editar/visualizar registros antigos não passa por esta função.
const ENTRY_CARD_POLICY_UNAVAILABLE="Não consegui conferir os cartões autorizados. Tente novamente antes de salvar.";
let entryCardPolicyState=null;
function entryCardPolicyScope(){
 const workspace=HAS_STORE?String(Store.space?.workspaceId||""):"", user=HAS_STORE?String(Store.uid||""):"";
 return user&&workspace&&!workspace.startsWith("local-")?{workspace,key:user+":"+workspace}:null;
}
function decodeEntryCardPolicy(data){
 if(data?.mode==="legacy")return {mode:"legacy"};
 if(data?.mode==="restricted"&&Array.isArray(data.cards)&&data.cards.every(c=>typeof c.id==="string"&&typeof c.nome==="string")){
  const ids=new Map(data.cards.map(c=>[c.id,c.nome]));
  if(ids.size===data.cards.length)return {mode:"restricted",ids};
 }
 throw new Error(ENTRY_CARD_POLICY_UNAVAILABLE);
}
async function readEntryCardPolicy(scope=entryCardPolicyScope()){
 if(!scope)return {mode:"legacy"};
 if(!Store._isRemote())throw new Error(ENTRY_CARD_POLICY_UNAVAILABLE);
 try{
  const client=await Store._ensureClient();
  const {data,error}=await client.rpc("finance_expense_cards",{p_destination:scope.workspace});
  if(error||entryCardPolicyScope()?.key!==scope.key)throw new Error(ENTRY_CARD_POLICY_UNAVAILABLE);
  return decodeEntryCardPolicy(data);
 }catch{throw new Error(ENTRY_CARD_POLICY_UNAVAILABLE);}
}
function entryCardPolicySnapshot(retry=false){
 const scope=entryCardPolicyScope();
 if(!scope)return {mode:"legacy"};
 if(entryCardPolicyState?.key===scope.key&&(!retry||entryCardPolicyState.mode==="pending"))return entryCardPolicyState;
 const state=entryCardPolicyState={key:scope.key,mode:"pending"};
 readEntryCardPolicy(scope).then(result=>{
  if(entryCardPolicyState!==state||entryCardPolicyScope()?.key!==scope.key)return;
  Object.assign(state,result);syncManualExpenseChoices();renderPaymentSuggestions();
 }).catch(()=>{
  if(entryCardPolicyState!==state||entryCardPolicyScope()?.key!==scope.key)return;
  state.mode="unavailable";syncManualExpenseChoices();renderPaymentSuggestions();
 });
 return state;
}
function entryCardForPolicy(policy,card){
 return policy.mode==="legacy"||policy.mode==="restricted"&&Boolean(card&&policy.ids.get(card.id)===card.nome);
}
async function assertNewExpenseCard(card,method,wantsCard,scope){
 if(method!=="Crédito"&&!(method==="Débito"&&wantsCard))return;
 const refresh=policy=>{
  if(scope&&entryCardPolicyScope()?.key===scope.key){
   entryCardPolicyState={key:scope.key,...policy};
   syncManualExpenseChoices();renderPaymentSuggestions();
  }
 };
 let resolved;
 try{resolved=await readEntryCardPolicy(scope);}
 catch(error){refresh({mode:"unavailable"});throw error;}
 if(!entryCardForPolicy(resolved,card)){
  refresh(resolved);
  throw new Error("Este cartão já não está entre as opções deste espaço. Escolha novamente.");
 }
}
function entryCardsInCurrentSpace(){
 const workspace=HAS_STORE?Store.space?.workspaceId:null;
 return (cartoes||[]).filter(c=>(
   !c.workspace_id||c.workspace_id===workspace
 )&&String(c.nome||"").trim()&&!/^(nao se aplica|nao identificado|sem conta|outro|pix dinheiro)$/.test(normDesc(c.nome)));
}
function entryCardByLabel(label){
 const key=normDesc(label),cards=key?entryCardsInCurrentSpace().filter(c=>normDesc(c.nome)===key):[];
 return cards.length===1?cards[0]:null;
}
function syncManualExpenseChoices(event){
 const form=el("gasto-form"),method=el("f-pagamento"),select=el("f-cartao");
 if(!form||form._readOnlyManualExpense||!method||!select)return {};
 const old=form._manualExpenseEdit||null,value=method.value;
 const scope=String(HAS_STORE?Store.space?.workspaceId||spaceTipo:spaceTipo);
 const sameScope=form._manualExpenseScope===scope;
 const selected=sameScope?select.value:"";
 form._manualExpenseScope=scope;
 const legacyMethod=Boolean(old&&old.pagamento===value&&!MANUAL_EXPENSE_METHODS.includes(value));
 const show=value==="Crédito"||value==="Débito"||legacyMethod;
 el("gasto-cartao-field").hidden=!show;
 select.disabled=!show;
 select.required=value==="Crédito";
 el("gasto-cartao-cadastro").hidden=!show;
 const gateNew=!old&&show;
 const policy=gateNew?entryCardPolicySnapshot(event?.type==="change"&&event.target===method):{mode:"legacy"};
 const allowed=entryCardsInCurrentSpace().filter(c=>entryCardByLabel(c.nome)===c&&entryCardForPolicy(policy,c));
 select.replaceChildren(new Option(value==="Débito"?"Sem conta indicada":"Escolha o cartão / conta",""),...allowed.map(c=>new Option(c.nome,c.nome)));
 if(old&&old.pagamento===value&&old.cartao&&!Array.from(select.options).some(o=>o.value===old.cartao)){
   select.add(new Option("Salvo anteriormente: "+old.cartao,old.cartao));
 }
 if(show&&Array.from(select.options).some(o=>o.value===selected))select.value=selected;
 const card=allowed.find(c=>c.nome===select.value)||null;
 const date=el("f-data").value,unchanged=Boolean(old&&old.data===date&&old.pagamento===value&&old.cartao===select.value);
 const dateCycle=card&&projectionInvoiceCycle(date,card);
 const override=el("f-fatura-confirmada"),overrideRow=el("gasto-fatura-confirmada");
 if(override&&overrideRow){
  const month=date.slice(0,7);
  const context=[scope,value,select.value,date].join("|");
  const isLinked=Boolean(old&&contas.some(c=>c.compra_lancamento_id===old.id));
  const visible=value==="Crédito"&&Boolean(select.value)&&!isLinked&&Boolean(old||dateCycle?.atCutoff);
  if(form._invoiceContext!==context){override.value=unchanged?(confirmedInvoiceMonth(old)||""):"";form._invoiceContext=context;}
  overrideRow.hidden=!visible;override.disabled=!visible;
  if(manualEntryDate(date)){override.min=month;override.max=addMonths(month,2);}
  else{override.removeAttribute("min");override.removeAttribute("max");}
 }
 const hint=el("gasto-ciclo-aviso");
 hint.textContent=gateNew&&policy.mode==="pending"?"Conferindo os cartões deste espaço…":
   gateNew&&policy.mode==="unavailable"?ENTRY_CARD_POLICY_UNAVAILABLE+" Troque a forma de pagamento para tentar novamente.":
   gateNew&&policy.mode==="restricted"&&!allowed.length?"Não há cartão autorizado para este novo gasto. Escolha outra forma de pagamento.":
   override&&!override.disabled&&override.value?"O mês informado vale para a fatura. A data da compra no Histórico não muda.":
   value==="Crédito"&&dateCycle?"Fatura estimada: "+monthName(dateCycle.dueMonth)+" · vence em "+formatISODate(dateCycle.dueDate)+
    (dateCycle.atCutoff?". A compra no dia do fechamento ainda entra neste ciclo estimado. Se o banco mostrar outro mês, ajuste abaixo.":". Confira com o banco."):
   value==="Crédito"&&!card?"Escolha um cartão cadastrado neste espaço. Para adicionar um, abra Cartões.":
   value==="Crédito"&&!projectionInvoiceCycle(date,card)&&manualEntryDate(date)?"Cartão sem ciclo configurado: o gasto será salvo, mas não entra na projeção de faturas até configurar o ciclo.":
   legacyMethod?"Forma antiga preservada neste lançamento. Se quiser corrigi-la, escolha Crédito, Débito, Pix ou Dinheiro.":"";
 return {card};
}
function setManualExpenseLegacyOptions(form,tx){
 form._manualExpenseEdit=tx;
 const method=el("f-pagamento"),select=el("f-cartao");
 if(tx.pagamento&&!Array.from(method.options).some(o=>o.value===tx.pagamento))
  method.add(new Option("Forma anterior: "+tx.pagamento,tx.pagamento));
 method.value=tx.pagamento;
 syncManualExpenseChoices();
 if(Array.from(select.options).some(o=>o.value===tx.cartao))select.value=tx.cartao;
 syncManualExpenseChoices();
}

function initForm() {
  const form = el("gasto-form");
  if (!form) return;
  fillExpenseCategory("f-categoria");
  syncManualExpenseChoices();
  el("f-data").value = todayISO();
  el("f-data").max = todayISO();
  // Botão do Telegram na página de lançar: abre a conversa com o bot.
  const btnTg = el("btn-tg-lancar");
  const bot = (typeof window !== "undefined" && window.SEIVA_CONFIG && window.SEIVA_CONFIG.TELEGRAM_BOT) || "";
  if (btnTg && bot) btnTg.href = `https://t.me/${bot}`;
  // "Quem gastou": no Pessoal, só a pessoa logada; no Casal, os membros do espaço.
  fillPessoaOptions();
  // Pessoa pode reaparecer; categoria, pagamento e cartão são escolhidos a cada novo gasto.
  const ultimo = loadUltimoUso();
  if (ultimo.pessoa) { const sel = el("f-pessoa"); if (sel && [...sel.options].some((o) => o.value === ultimo.pessoa)) sel.value = ultimo.pessoa; }


  // Modo edição (?edit=<id>): pré-preenche o formulário com o lançamento
  // e o submit atualiza em vez de criar um novo. Só vale para lançamentos
  // feitos no app — o histórico não tem botão de editar.
  const editId = new URLSearchParams(location.search).get("edit") || "";
  // Os atalhos preenchem gastos novos; na edição, preserve o registro escolhido.
  if(editId){for(const id of ["launch-shortcuts","launch-shortcuts-link"]){const node=el(id);if(node)node.hidden=true;}}
  const candidate = editId ? novos.find(t => t.id === editId && !t.historico) : null;
  const editTx = candidate && (!Store.uid || candidate.user_id === Store.uid) ? candidate : null;
  const partnerMove = !editTx && !!candidate && spaceTipo === "casal" && HAS_STORE && Store.canMoveExpense(candidate);
  const moveTx = editTx || (partnerMove ? candidate : null);
  const expenseSpace = el("f-espaco");
  const moveButton = el("gasto-mover");
  if (editId && !editTx && !partnerMove) {
    form._readOnlyManualExpense=true;
    Array.from(form.elements).forEach(control => control.disabled = true);
    setText("form-msg", "Este lançamento não está disponível para edição nesta conta e neste espaço.");
    return;
  }
  if (expenseSpace && HAS_STORE) {
    const available = Store._remoteExpenseSpaces();
    if (available.length > 1 && (!moveTx || Store.canMoveExpense(moveTx))) {
      el("gasto-espaco-row").hidden = false;
      expenseSpace.value = spaceTipo;
      if (moveTx) {
        moveButton.hidden = false;
        if (partnerMove) {
          expenseSpace.options[0].textContent = "Pessoal de quem lançou";
          setText("gasto-espaco-ajuda", "O gasto vai para o Pessoal de quem lançou. Só essa pessoa poderá vê-lo depois.");
        } else setText("gasto-espaco-ajuda", "Escolha o destino para mover só este gasto, sem alterar os demais campos.");
        expenseSpace.addEventListener("change", () => {
          moveButton.disabled = expenseSpace.value === Store.space.tipo;
        });
        moveButton.addEventListener("click", async () => {
          if (moveButton.disabled || !appPronto || atualizando || Store.space.workspaceId !== moveTx.workspace_id) return;
          const to = expenseSpace.value, label = to === "casal" ? "Casal" : partnerMove ? "o Pessoal de quem lançou" : "Pessoal";
          const visibility = to === "casal" ? "A outra pessoa do casal poderá ver o gasto." : "Só quem lançou poderá ver o gasto.";
          if (!confirm("Mover este gasto para " + label + "? " + visibility + " A movimentação preserva os dados já salvos.")) return;
          const controls = [...form.elements, ...document.querySelectorAll("[data-espaco]")], disabled = controls.map(control => control.disabled);
          controls.forEach(control => control.disabled = true);
          appPronto = false;
          let moved = false;
          try {
            novos = await Store.moveExpense(moveTx.id, novos, to);
            moved = true;
            if (!partnerMove) Store._saveSpaceTipo(to);
            try { sessionStorage.setItem("finance-expense-moved", label); } catch {}
            location.href = "lancamentos.html";
          } catch(error) {
            setText("form-msg", moved ? "Gasto movido. Abra a Histórico de gastos no destino para conferir." : error.message);
          } finally {
            if (!moved) {
              controls.forEach((control,i) => control.disabled = disabled[i]);
              appPronto = true;
            }
          }
        });
      } else {
        setText("gasto-espaco-ajuda", "Confira se o gasto vai para você ou para o Casal.");
        expenseSpace.addEventListener("change", () => {
          const target = [...document.querySelectorAll("[data-espaco]")].find(button => button.dataset.espaco === expenseSpace.value && !button.disabled && !button.hidden);
          if (target && appPronto && !atualizando) {
            // Use the same switch as the header so people, cards and data all stay in scope.
            expenseSpace.value = Store.space.tipo;
            target.click();
          } else expenseSpace.value = Store.space.tipo;
        });
      }
    }
    if (moveTx) {
      for (const b of document.querySelectorAll("[data-espaco]")) {
        b.addEventListener("click", (event) => {
          if (b.dataset.espaco === Store.space.tipo) return;
          event.stopImmediatePropagation();
          setText("form-msg", "Use Espaço do gasto para mover, ou volte para Despesas para trocar de espaço.");
        }, true);
      }
    }
  }
  if (moveTx) {
    const editTx = moveTx;
    el("f-valor").value = formatMoneyValue(editTx.valor);
    el("f-local").value = editTx.local;
    el("f-data").value = editTx.data;
    if ([...el("f-pessoa").options].some((o) => o.value === editTx.pessoa)) el("f-pessoa").value = editTx.pessoa;
    setManualExpenseLegacyOptions(form,editTx);
    el("f-interna").checked=editTx.kind==="internal_transfer";
    fillExpenseCategory("f-categoria",editTx.categoria||"Outros");
    const btnSubmit = form.querySelector('button[type="submit"]');
    if (btnSubmit) btnSubmit.textContent = "Salvar edição";
    setText("form-msg", partnerMove
      ? "Gasto do Casal. Tu pode corrigir o espaço; os outros campos ficam com quem lançou."
      : `Editando: ${editTx.local} — ${brl(editTx.valor)} (${formatISODate(editTx.data)}).`);
  }
  if (partnerMove) {
    form._readOnlyManualExpense=true;
    for (const control of form.elements) {
      if (control !== expenseSpace && control !== moveButton) control.disabled = true;
    }
    form.querySelector('button[type="submit"]').hidden = true;
    if (el("favorite-save")) el("favorite-save").hidden = true;
    form.addEventListener("submit", event => event.preventDefault());
    return;
  }

  const repeatId=new URLSearchParams(location.search).get("repetir")||"";
  if(repeatId&&!editId){
    const original=novos.find(t=>t.id===repeatId&&(t.kind||"expense")==="expense");
    if(original){
      form.dataset.repeatSource=repeatId;
      el("f-valor").value=formatMoneyValue(original.valor);el("f-local").value=original.local;el("f-data").value=todayISO();el("f-interna").checked=false;
      const choose=(id,value,label)=>{const select=el(id);if([...select.options].some(o=>o.value===value)){select.value=value;return;}if(![...select.options].some(o=>o.value===""))select.prepend(new Option(label,""));select.value="";select.required=true;};
      choose("f-categoria",original.categoria,"Escolha a categoria");
      // Repetir é um novo gasto. Não copia forma ou cartão do registro antigo.
      el("f-pagamento").value="";el("f-cartao").value="";
      form.querySelector('button[type="submit"]').textContent="Salvar novo gasto";
      setText("form-msg","Repetindo: "+original.local+". A data é hoje e a pessoa segue sua seleção atual. Confira valor, categoria, pagamento e espaço antes de salvar. O original será preservado.");
    }else setText("form-msg","O gasto original não está disponível neste espaço. Preencha um novo lançamento; nenhum registro foi criado.");
  }

  for(const id of ["f-pagamento","f-cartao","f-data","f-interna","f-fatura-confirmada"])
    el(id)?.addEventListener("change",syncManualExpenseChoices);
  syncManualExpenseChoices();
  form.addEventListener("submit", financeGuardSubmit(async (e) => {
    e.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    if (submit.disabled || !appPronto || atualizando) return;
    if (editTx && editTx.workspace_id && Store.space.workspaceId !== editTx.workspace_id) return;
    setText("form-msg", "");
    const submitWorkspace=HAS_STORE?Store.space?.workspaceId:null;
    const expectedType=spaceTipo;
    const valor = manualEntryAmount(el("f-valor").value);
    if (!Number.isFinite(valor) || valor <= 0) { setText("form-msg", "Informe um valor válido maior que zero."); return; }
    const local = el("f-local").value.trim();
    if (!local) { setText("form-msg", "Informe o local / descrição."); return; }
    const data = el("f-data").value;
    if (!manualEntryDate(data)) { setText("form-msg", "Informe uma data válida, até hoje."); return; }
    const pagamento = el("f-pagamento").value, chosenCard=el("f-cartao").value;
    const pessoa=el("f-pessoa").value,categoria=el("f-categoria").value;
    if(!nomesDoEspaco.includes(pessoa)||!validExpenseCategory(categoria,editTx?.categoria)){
      setText("form-msg","Confira quem gastou e escolha uma categoria deste espaço.");return;
    }
    const interna = el("f-interna").checked;
    const unchangedPayment=Boolean(editTx&&editTx.pagamento===pagamento&&editTx.cartao===chosenCard);
    const oldUnknown=unchangedPayment&&!MANUAL_EXPENSE_METHODS.includes(pagamento);
    if(!pagamento||(!MANUAL_EXPENSE_METHODS.includes(pagamento)&&!oldUnknown)){
      setText("form-msg","Escolha Pix, Débito, Crédito ou Dinheiro. Cartão sem tipo não vale para um gasto novo.");return;
    }
    if(interna&&pagamento!=="Pix"){
      setText("form-msg","Para transferência interna entre contas, confirme a forma Pix; não registre cartão como transferência.");return;
    }
    const checkedCard=entryCardByLabel(chosenCard);
    const cardPolicyScope=entryCardPolicyScope();
    const keepOldCard=unchangedPayment&&data===editTx.data;
    if((pagamento==="Crédito"||pagamento==="Débito"&&chosenCard)&&!checkedCard&&!keepOldCard){
      setText("form-msg",pagamento==="Crédito"?"Crédito precisa de um cartão cadastrado neste espaço. Confira a opção em Cartões.":"Escolha uma conta deste espaço ou deixe Sem conta indicada.");return;
    }

    // Regra do Seiva (movement-semantics): transferência interna não é despesa.
    const kind = classifyMovement({ rail: railOf(pagamento), direction: "out", verifiedInternal: interna });
    const tx = {
      id:editTx?.id||(HAS_STORE?Store.newId():crypto.randomUUID()),
      data, hora: editTx ? (editTx.hora || "") : new Date().toTimeString().slice(0, 5),
      pessoa, origem: "App",
      pagamento, local, valor: Math.round(valor * 100) / 100,
      cartao: pagamento==="Pix"||pagamento==="Dinheiro"||pagamento==="Débito"&&!chosenCard?"Não se aplica":checkedCard?.nome||chosenCard,
      categoria, kind, base: false,
    };
    const invoiceInput=el("f-fatura-confirmada");
    const invoiceMonth=invoiceInput&&!invoiceInput.disabled?invoiceInput.value:"";
    if(invoiceMonth&&!confirmedInvoiceMonth({...tx,fatura_confirmada_mes:invoiceMonth})){
      setText("form-msg","Informe um mês de fatura entre o mês da compra e os dois seguintes.");return;
    }
    if(invoiceMonth)tx.fatura_confirmada_mes=invoiceMonth;
    // Na edição, só os campos do formulário mudam: a hora original, a origem
    // (App/Telegram) e o id ficam como estavam.
    const patch = editTx
      ? { data: tx.data, hora: tx.hora, pessoa: tx.pessoa, pagamento: tx.pagamento, local: tx.local, valor: tx.valor, cartao: tx.cartao, categoria: tx.categoria, kind: tx.kind }
      : tx;
    if(editTx&&(invoiceMonth||editTx.fatura_confirmada_mes)&&!contas.some(c=>c.compra_lancamento_id===editTx.id))
      patch.fatura_confirmada_mes=invoiceMonth||null;
    const salvar = async (dados) => {
      if(spaceTipo!==expectedType||HAS_STORE&&Store.space?.workspaceId!==submitWorkspace){
        throw new Error("O espaço mudou. Revise o lançamento antes de salvar.");
      }
      submit.disabled = true;
      const spaceControls = [expenseSpace, ...document.querySelectorAll("[data-espaco]")].filter(Boolean);
      const previousDisabled = spaceControls.map(control => control.disabled);
      spaceControls.forEach(control => control.disabled = true);
      const label = submit.textContent;
      submit.textContent = "Salvando…";
      try {
        if(!editTx){
         try{await assertNewExpenseCard(checkedCard,pagamento,Boolean(chosenCard),cardPolicyScope);}
         catch(error){setText("form-msg",error.message);return null;}
         if(spaceTipo!==expectedType||HAS_STORE&&Store.space?.workspaceId!==submitWorkspace)throw new Error("O espaço mudou. Revise o lançamento antes de salvar.");
         const signature=JSON.stringify({...dados,id:null,hora:null,workspace:Store.space.workspaceId});
         if(form._retryExpense?.signature===signature){dados.id=form._retryExpense.id;tx.id=dados.id;}else form._retryExpense={signature,id:dados.id};
        }
        const result=await (editTx ? storeUpdate(editId,dados,novos) : storeAdd(dados,novos));
        delete form._retryExpense;return result;
      } finally {
        spaceControls.forEach((control,i) => control.disabled = previousDisabled[i]);
        submit.disabled = false;
        submit.textContent = label;
      }
    };

    // Lembra as escolhas para o próximo lançamento rápido.
    saveUltimoUso({ pessoa: tx.pessoa, pagamento: tx.pagamento, cartao: tx.cartao });

    if (kind === "internal_transfer") {
      setText("form-msg", "Transferência interna registrada, mas não entra no total de despesas. Ela fica guardada para conferência futura.");
      novos = await salvar(patch);
      if (editTx) { location.href = "lancamentos.html"; return; }
      render();
      form.reset();
      fillExpenseCategory("f-categoria");
      if (expenseSpace) expenseSpace.value = spaceTipo;
      el("f-data").value = todayISO();
      syncManualExpenseChoices();
      return;
    }
    // Regra do Seiva (duplicate-candidate): avisar, nunca mesclar sozinho.
    const dup = allTx().find((t) => t.id !== editId && isPotentialDuplicate(tx, t));
    if (dup && !confirm(`Possível duplicata: já existe "${dup.local}" de ${brl(dup.valor)} em ${formatISODate(dup.data)} (${dup.pessoa}).\n\nLançar mesmo assim?`)) {
      setText("form-msg", `Não lancei de novo: já existe "${dup.local}" de ${brl(dup.valor)} em ${formatISODate(dup.data)}.`);
      return;
    }
    const result=await salvar(patch);if(!result)return;
    novos=result;
    if (editTx) { setText("form-msg", "Lançamento atualizado."); location.href = "lancamentos.html"; return; }
    render();
    // O usuário confirma se o gasto paga uma conta; nunca dá baixa por semelhança.
    submit.disabled=true;
    let contaBaixada;
    try{contaBaixada=await confirmarContaDoGasto(tx);}finally{submit.disabled=false;}
    setText("form-msg", `Gasto lançado: ${brl(tx.valor)} — ${tx.local} (${tx.pessoa}, ${formatISODate(tx.data)}).${contaBaixada ? ` Conta ${contaBaixada.descricao} marcada como paga ✓` : ""}`);
    form.reset();
    if (expenseSpace) expenseSpace.value = spaceTipo;
    el("f-data").value = todayISO();
    const u = loadUltimoUso();
    if (nomesDoEspaco.includes(u.pessoa)) el("f-pessoa").value = u.pessoa;
    fillExpenseCategory("f-categoria");
    syncManualExpenseChoices();
  }));
}

function fillPessoaOptions() {
  const sel = el("f-pessoa");
  if (!sel) return;
  if (el("f-mes")) {
    fillSelect("f-pessoa", ["todos", ...nomesDoEspaco]);
    sel.options[0].textContent = "Todas as pessoas";
    if (!nomesDoEspaco.includes(state.pessoa)) state.pessoa = "todos";
    sel.value = state.pessoa;
  } else {
    fillSelect("f-pessoa", nomesDoEspaco);
  }
}

// Repõe os dropdowns de cartão com os cartões do espaço atual (ao trocar
// de espaço), preservando a escolha se ela ainda existir na lista.
function atualizarSelectsCartao() {
  const lista = cartoesAtivos();
  if(el("gasto-form"))syncManualExpenseChoices();
  const selF = el("f-cartao-f");
  if (selF) {
    const atualF = selF.value;
    const listaF = ["todos", ...lista];
    fillSelect("f-cartao-f", listaF);
    if (listaF.includes(atualF)) selF.value = atualF;
  }
}

/* ---------- Exportação CSV ---------- */
function toCSVRow(t) {
  // Formato preservado: cada campo usa o mesmo serializador seguro do exportar dados.
  return financeCSVRow([t.data,t.hora,t.pessoa,t.origem,t.pagamento,t.local,brNum(t.valor),t.cartao,t.categoria],[6]);
}
function downloadCSV(rows, filename) {
  const header = "data;hora;pessoa;origem;pagamento;local;valor;cartao;categoria";
  const blob = new Blob(["\ufeff" + header + "\n" + rows.map(toCSVRow).join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------- Filtros (página Despesas) ---------- */
function initHistoryTrashShortcut(){
  // Open the same existing authorized recycle tool; no second data path.
  const existingTrash=el("finance-trash-open"),historyTrash=el("history-trash-open");
  if(existingTrash&&historyTrash&&!historyTrash.dataset.wired){
    historyTrash.dataset.wired="1";
    historyTrash.hidden=false;
    historyTrash.addEventListener("click",()=>existingTrash.click());
    el("finance-trash")?.addEventListener("close",()=>{if(!historyTrash.hidden)historyTrash.focus({preventScroll:true});});
  }
}

// Candidate scope reflects the existing Store.clear predicate; never use
// filtered results or count somebody else's records. No new delete path.
function historyBulkContext(){
 if(!HAS_STORE||!Store.space||!appPronto||atualizando)return {reason:"Aguarde a atualização ou reabra o Histórico."};
 const remote=Boolean(Store._isRemote()),workspace=Store.space.workspaceId,uid=Store.uid;
 if(!workspace||Store.space.tipo!==spaceTipo||Store._pendingWrites||Store._readFailed||
    (Store.configured&&(!remote||!uid))||(remote&&(Store.status!=="sync"||Auth.getUserId()!==uid)))
  return {reason:"Exclusão indisponível até confirmar a conexão e o espaço."};
 const own=novos.filter(t=>!t.historico&&(!remote||t.user_id===uid));
 if(!own.length)return {reason:"Nenhum registro novo seu para apagar neste espaço."};
 if(remote&&own.some(t=>t.workspace_id!==workspace))return {reason:"Atualize o Histórico para conferir os vínculos deste espaço."};
 const linked=new Set([...(contas||[]).map(c=>c.compra_lancamento_id),...(Store.reconciliacoes||[]).map(r=>r.lancamento_id)].filter(Boolean));
 if(own.some(t=>linked.has(t.id)||t.despesa_fixa_id||t.origem==="Compra parcelada"))
  return {reason:"Há registros ligados a despesas programadas ou pagamentos. Revise individualmente para não comprometer os vínculos."};
 const ids=own.map(t=>String(t.id)).sort(),idSet=new Set(ids);
 if(ids.some(id=>!id||id==="undefined")||idSet.size!==ids.length)return {reason:"Não consegui identificar os registros. Atualize antes de continuar."};
 return {remote,workspace,uid,tipo:spaceTipo,ids,kept:novos.filter(t=>!idSet.has(String(t.id))).map(t=>String(t.id)).sort(),count:own.length,signature:JSON.stringify(own.map(t=>[String(t.id),t.data,t.valor,t.local,t.kind,t.historico,t.user_id,t.workspace_id]).sort((a,b)=>a[0].localeCompare(b[0])))};
}
function sameHistoryBulkContext(a,b){
 return a&&!a.reason&&!b.reason&&a.workspace===b.workspace&&a.tipo===b.tipo&&a.uid===b.uid&&a.remote===b.remote&&a.signature===b.signature&&JSON.stringify(a.kept)===JSON.stringify(b.kept);
}
function historyBulkMarkupReady(btn){
 if(!btn)return false;
 const required=["history-bulk-dialog","history-bulk-form","history-bulk-confirm","history-bulk-submit","history-bulk-cancel","history-bulk-scope","history-bulk-count","history-bulk-status"];
 if(required.every(id=>el(id))&&typeof el("history-bulk-dialog").showModal==="function"&&typeof el("history-bulk-dialog").close==="function")return true;
 // Mixed-cache clients without the review controls must fail closed. This
 // action must never fall back to the old confirm-and-clear handler.
 btn.disabled=true;btn.setAttribute("aria-disabled","true");btn.title="Atualize a página para revisar a exclusão com segurança.";
 let status=el("history-bulk-status");
 if(!status){status=document.createElement("p");status.id="history-bulk-status";status.className="muted";status.setAttribute("role","status");btn.before(status);}
 status.textContent="Atualize a página para usar a revisão de exclusão em massa.";
 return false;
}
function renderHistoryBulkDelete(){
 const btn=el("btn-limpar-novos");if(!historyBulkMarkupReady(btn))return;
 const scope=HAS_STORE?String(Store.space?.workspaceId||"")+"|"+String(Store.uid||""):"";
 if(btn.dataset.scope!==scope){btn.dataset.scope=scope;delete btn.dataset.result;}
 const current=historyBulkContext();btn.disabled=Boolean(current.reason||btn.dataset.busy);
 if(!btn.dataset.result)setText("history-bulk-status",current.reason||current.count+" registro(s) novo(s) seu(s) no espaço atual.");
}
function initHistoryBulkDelete(){
 const btn=el("btn-limpar-novos"),dialog=el("history-bulk-dialog"),form=el("history-bulk-form"),input=el("history-bulk-confirm"),submit=el("history-bulk-submit");
 if(!historyBulkMarkupReady(btn)||btn.dataset.wired)return;btn.dataset.wired="1";
 let reviewed=null,busy=false;
 const status=message=>{btn.dataset.scope=String(Store.space?.workspaceId||"")+"|"+String(Store.uid||"");btn.dataset.result="1";setText("history-bulk-status",message);};
 const dismiss=()=>{reviewed=null;input.value="";submit.disabled=true;if(dialog.open)dialog.close();};
 dialog.addEventListener("close",()=>{reviewed=null;if(!btn.disabled)btn.focus({preventScroll:true});});
 dialog.addEventListener("cancel",e=>{e.preventDefault();if(!busy)dismiss();});
 el("history-bulk-cancel").addEventListener("click",()=>{if(!busy)dismiss();});
 input.addEventListener("input",()=>{submit.disabled=busy||input.value!=="APAGAR";});
 btn.addEventListener("click",async()=>{
  if(btn.disabled||busy)return;
  let initial=historyBulkContext();if(initial.reason){status(initial.reason);return;}
  btn.dataset.busy="1";btn.disabled=true;
  try{
   if(initial.remote&&!await atualizarDados({silencioso:true})){status("Não consegui confirmar os registros. Nenhuma exclusão foi solicitada.");return;}
   const current=historyBulkContext();
   if(current.reason||current.workspace!==initial.workspace||current.uid!==initial.uid||current.tipo!==initial.tipo){status(current.reason||"O espaço mudou. Revise novamente.");return;}
   reviewed=current;input.value="";submit.disabled=true;delete btn.dataset.result;
   setText("history-bulk-scope","Espaço: "+(current.tipo==="casal"?"Casal":"Pessoal")+". Apenas seus registros novos.");
   setText("history-bulk-count",current.count+" registro(s) a apagar; "+current.kept.length+" registro(s) a preservar na lista atual.");
   dialog.showModal();input.focus();
  }finally{delete btn.dataset.busy;renderHistoryBulkDelete();}
 });
 form.addEventListener("submit",async e=>{
  e.preventDefault();
  if(busy||submit.disabled||input.value!=="APAGAR"||!reviewed)return;
  const approved=reviewed;busy=true;submit.disabled=true;input.disabled=true;el("history-bulk-cancel").disabled=true;
  const controls=[...document.querySelectorAll("[data-espaco]")],prev=controls.map(c=>c.disabled);controls.forEach(c=>c.disabled=true);
  let writing=false,ready=appPronto,attempted=false;
  try{
   if(!sameHistoryBulkContext(approved,historyBulkContext())){status("Os registros ou o espaço mudaram. Nenhuma exclusão foi solicitada. Revise novamente.");return;}
   if(approved.remote&&!await atualizarDados({silencioso:true})){status("Sem confirmação da conexão. Nenhuma exclusão foi solicitada.");return;}
   if(!sameHistoryBulkContext(approved,historyBulkContext())){status("Os registros ou o espaço mudaram. Nenhuma exclusão foi solicitada. Revise novamente.");return;}
   ready=appPronto;appPronto=false;writing=true;attempted=true;
   novos=await storeClear();
   if(approved.remote){
    const data=await Store.refreshAll();
    if(Store.space.workspaceId!==approved.workspace||Store.uid!==approved.uid||Auth.getUserId()!==approved.uid||Store._readFailed||Store.status!=="sync")throw Error("Não foi possível conferir a exclusão no servidor.");
    syncStoreData(data);
   }
   const remaining=new Set(novos.map(t=>String(t.id)));
   if(approved.ids.some(id=>remaining.has(id))||approved.kept.some(id=>!remaining.has(id)))throw Error("A lista mudou ou parte da operação não foi confirmada.");
   status("Os registros revisados não constam mais na lista confirmada. Confira a lixeira, se disponível.");
  }catch(error){
   status(attempted?"Não consegui confirmar toda a exclusão. Atualize o Histórico e confira antes de repetir.":"Não consegui conferir os registros. Nenhuma exclusão foi solicitada.");
  }finally{
   if(writing)appPronto=ready;
   controls.forEach((c,i)=>c.disabled=prev[i]);busy=false;input.disabled=false;el("history-bulk-cancel").disabled=false;dismiss();render();
  }
 });
 renderHistoryBulkDelete();
}
function initFilters() {
  if (!el("f-mes")) return;
  try {
    const movedTo = sessionStorage.getItem("finance-expense-moved");
    if (["Pessoal", "Casal", "o Pessoal de quem lançou"].includes(movedTo)) {
      sessionStorage.removeItem("finance-expense-moved");
      const message = document.createElement("p");
      message.setAttribute("role","status");
      message.textContent = "Gasto movido para " + movedTo + ".";
      el("tx-body")?.before(message);
    }
  } catch {}

  fillSelect("f-categoria-f", ["todos", ...CATEGORIAS]);
  el("f-categoria-f").querySelector("option").textContent = "Todas as categorias";
  fillSelect("f-pagamento-f", ["todos", ...PAGAMENTOS]);
  el("f-pagamento-f").querySelector("option").textContent = "Todos os pagamentos";
  fillSelect("f-cartao-f", ["todos", ...cartoesAtivos()]);
  el("f-cartao-f").querySelector("option").textContent = "Todos os cartões";
  const bind = (id, key) => el(id).addEventListener("change", () => { state[key] = el(id).value; render(); });
  bind("f-mes", "mes"); bind("f-pessoa", "pessoa"); bind("f-categoria-f", "categoria");
  bind("f-pagamento-f", "pagamento"); bind("f-cartao-f", "cartao");
  el("f-busca").addEventListener("input", () => { state.busca = el("f-busca").value; render(); });
  el("history-record-type")?.addEventListener("change",event=>{historyView.recordType=event.target.value;render();});
  el("history-sort")?.addEventListener("change",event=>{historyView.dayOrder=event.target.value;renderList();});
  el("history-jump")?.addEventListener("change",event=>{el("history-jump-go").disabled=!event.target.value;});
  el("history-jump-go")?.addEventListener("click",()=>{
    const selected=el("history-jump").value;
    const heading=[...el("tx-body").querySelectorAll("[data-expense-day]")].find(node=>node.dataset.expenseDay===selected);
    heading?.focus({preventScroll:true});heading?.scrollIntoView({block:"start"});
  });
  el("history-clear-filters")?.addEventListener("click",()=>{
    Object.assign(state,{mes:"todos",pessoa:"todos",categoria:"todos",pagamento:"todos",cartao:"todos",busca:""});
    Object.assign(historyView,{recordType:"todos",dayOrder:"recent"});
    for(const id of ["f-mes","f-pessoa","f-categoria-f","f-pagamento-f","f-cartao-f","history-record-type"])if(el(id))el(id).value="todos";
    if(el("history-sort"))el("history-sort").value="recent";
    if(el("history-jump"))el("history-jump").value="";
    el("f-busca").value="";
    render();el("f-busca").focus();
  });
  initHistoryTrashShortcut();
  el("history-export-results")?.addEventListener("click",()=>{
    const rows=visibleHistoryRows();
    if(rows.length)downloadCSV(rows,"gastos_resultados.csv");
  });
  el("btn-export-novos").addEventListener("click", () => {
    const soApp = appTx(novos).filter((t) => t.kind === "expense");
    if (!soApp.length) { alert("Ainda não há lançamentos novos neste app para exportar."); return; }
    downloadCSV(soApp, "gastos_novos.csv");
  });
  el("btn-export-todos").addEventListener("click", () => {
    downloadCSV(expenseTx(allTx()), "gastos_completo.csv");
  });
  initHistoryBulkDelete();
}

/* ---------- Navegação ---------- */
/* ---------- Botões "i" de informação ---------- */
function initInfo() {
  if (initInfo.ready) return;
  initInfo.ready = true;
  // A single delegated controller also covers cards created after startup.
  let modal = el("info-modal");
  if (modal) modal.remove();
  modal = document.createElement("dialog");
  modal.className = "info-modal";
  modal.id = "info-modal";
  modal.setAttribute("aria-labelledby", "info-modal-title");
  modal.setAttribute("aria-describedby", "info-modal-text");
  modal.innerHTML = '<div class="info-modal-card"><h2 id="info-modal-title">Informações</h2><div class="info-modal-content"><p id="info-modal-text"></p></div><div class="info-modal-actions"><button class="btn" id="info-modal-fechar" type="button">Entendi</button></div></div>';
  document.body.appendChild(modal);
  const tooltip = document.createElement("div");
  tooltip.id = "finance-info-tooltip";
  tooltip.className = "finance-info-tooltip";
  tooltip.setAttribute("role", "tooltip");
  tooltip.hidden = true;
  document.body.appendChild(tooltip);
  let trigger = null, hoverTrigger = null, previousDescription = null;
  const hideTooltip = () => {
    tooltip.hidden = true;
    if (hoverTrigger) {
      if (previousDescription) hoverTrigger.setAttribute("aria-describedby", previousDescription);
      else hoverTrigger.removeAttribute("aria-describedby");
    }
    hoverTrigger = null; previousDescription = null;
  };
  const infoButton = target => target instanceof Element ? target.closest("[data-info]") : null;
  const titleFor = button => {
    if (button.dataset.infoTitle) return button.dataset.infoTitle;
    const heading = button.closest(".label, h2, h3, label");
    if (heading) {
      const copy = heading.cloneNode(true);
      copy.querySelectorAll("button,.info-tip").forEach(n => n.remove());
      const title = copy.textContent.trim();
      if (title) return title;
    }
    return "Informações";
  };
  const showTooltip = button => {
    hideTooltip();
    // Safari may synthesize :hover on tap. Only real hover pointers get a hint.
    if (modal.open || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const text = button.dataset.infoSummary || button.dataset.info;
    if (!text) return;
    hoverTrigger = button;
    previousDescription = button.getAttribute("aria-describedby");
    button.setAttribute("aria-describedby", tooltip.id);
    tooltip.textContent = text;
    tooltip.hidden = false;
    const buttonRect = button.getBoundingClientRect(), box = tooltip.getBoundingClientRect();
    const viewport = window.visualViewport;
    const leftEdge = viewport ? viewport.offsetLeft : 0;
    const topEdge = viewport ? viewport.offsetTop : 0;
    const width = viewport ? viewport.width : document.documentElement.clientWidth;
    const height = viewport ? viewport.height : window.innerHeight;
    tooltip.style.left = Math.max(leftEdge + 12, Math.min(buttonRect.left + buttonRect.width / 2 - box.width / 2, leftEdge + width - box.width - 12)) + "px";
    const above = buttonRect.top - box.height - 10;
    tooltip.style.top = Math.max(topEdge + 12, Math.min(above >= topEdge + 12 ? above : buttonRect.bottom + 10, topEdge + height - box.height - 12)) + "px";
  };
  const openInfo = button => {
    hideTooltip();
    trigger = button;
    button.setAttribute("aria-haspopup", "dialog");
    el("info-modal-title").textContent = titleFor(button);
    el("info-modal-text").textContent = button.dataset.info || "";
    document.body.classList.add("finance-info-open");
    if (!modal.open) modal.showModal();
    modal.querySelector(".info-modal-content").scrollTop = 0;
    el("info-modal-fechar").focus({ preventScroll: true });
  };
  modal.addEventListener("close", () => {
    hideTooltip();
    document.body.classList.remove("finance-info-open");
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    trigger = null;
  });
  modal.addEventListener("click", event => {
    if (event.target === modal || event.target.closest("#info-modal-fechar")) modal.close();
  });
  document.querySelectorAll("[data-info] .info-tip").forEach(n => n.remove());
  document.addEventListener("click", event => {
    const button = infoButton(event.target);
    if (!button) return;
    event.preventDefault(); event.stopPropagation();
    openInfo(button);
  });
  document.addEventListener("pointerover", event => {
    const button = infoButton(event.target);
    if (button && !button.contains(event.relatedTarget)) showTooltip(button);
  });
  document.addEventListener("pointerout", event => {
    if (hoverTrigger && !hoverTrigger.contains(event.relatedTarget)) hideTooltip();
  });
  document.addEventListener("focusin", event => {
    const button = infoButton(event.target);
    if (button) showTooltip(button);
  });
  document.addEventListener("focusout", event => {
    if (infoButton(event.target)) hideTooltip();
  });
  window.addEventListener("resize", hideTooltip);
  document.addEventListener("scroll", hideTooltip, true);
}

async function refreshSupportNav() {
  if (typeof Auth === "undefined" || !Auth.isEnabled()) return;
  try {
    const client = await Auth.client();
    const {data,error}=await client.from("finance_support_tickets").select("user_id,user_updated_at,admin_updated_at,user_read_at,admin_read_at");
    if (error) return;
    const owner=isOwner(), uid=Auth.getUserId();
    const own=(data||[]).filter(t=>t.user_id===uid&&t.admin_updated_at&&new Date(t.admin_updated_at)>new Date(t.user_read_at)).length;
    const queue=owner?(data||[]).filter(t=>!t.admin_read_at||new Date(t.user_updated_at)>new Date(t.admin_read_at)).length:0;
    document.querySelectorAll('[data-nav="suporte"]').forEach(n=>{n.textContent="Suporte"+(own?" ("+own+")":"");});
    document.querySelectorAll('[data-nav="admin-suporte"]').forEach(n=>{n.textContent="Admin · Suporte"+(queue?" ("+queue+")":"");});
  } catch { /* A navegação permanece disponível se a contagem falhar. */ }
}
function initBottomNavViewport() {
  const nav=document.querySelector(".bottomnav");
  if(!nav||nav.dataset.viewportPinned)return;
  nav.dataset.viewportPinned="true";
  const mobile=window.matchMedia("(max-width: 899px)");
  const viewport=window.visualViewport;
  let frame=0;
  const update=()=>{
    frame=0;
    if(!mobile.matches||viewport&&Math.abs(viewport.scale-1)>.01){
      nav.style.removeProperty("--finance-nav-top");
      nav.classList.remove("viewport-pinned","keyboard-open");
      document.body.classList.remove("has-pinned-bottomnav");
      return;
    }
    const height=nav.getBoundingClientRect().height;
    if(!height)return;
    const visibleHeight=viewport?viewport.height:window.innerHeight;
    const offset=viewport?viewport.offsetTop:0;
    nav.style.removeProperty("--finance-nav-top");
    nav.style.setProperty("top","auto");nav.style.setProperty("bottom","0");nav.style.setProperty("transform","none");
    document.body.style.setProperty("--finance-bottomnav-height",height+"px");
    nav.classList.remove("viewport-pinned");
    document.body.classList.add("has-pinned-bottomnav");
    const focus=document.activeElement;
    const editing=focus&&(focus.matches("input,textarea,select")||focus.isContentEditable);
    nav.classList.toggle("keyboard-open",Boolean(editing&&window.innerHeight-visibleHeight>150));
  };
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(update);};
  viewport?.addEventListener("resize",schedule,{passive:true});
  viewport?.addEventListener("scroll",schedule,{passive:true});
  window.addEventListener("scroll",schedule,{passive:true});
  window.addEventListener("resize",schedule,{passive:true});
  window.addEventListener("pageshow",schedule);
  document.addEventListener("focusin",schedule);
  document.addEventListener("focusout",schedule);
  mobile.addEventListener?.("change",schedule);
  if(typeof ResizeObserver!=="undefined")new ResizeObserver(schedule).observe(nav);
  update();
}

const FINANCE_NAV_ICONS = {
  dashboard: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  relatorio: "M4 3v17h17M9 15v-4m5 4V7m5 8V4",
  lancamentos: "M5 12h14m-6-6 6 6-6 6",
  entradas: "M19 12H5m6-6-6 6 6 6",
  contas: "M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  fixas: "M6 3v4m12-4v4M3 9h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z",
  cartoes: "M3 10h18M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z",
  mei: "M8 21h8a3 3 0 0 0 3-3V8a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v10a3 3 0 0 0 3 3ZM9 6V4h6v2M5 12h14m-9 0v2h4v-2",
  metas: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-5 0a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  lancar: "M5 12h14M12 5v14",
  telegram: "m3 10 18-6-5 16-5-5-4 3 1-6 9-6",
  menu: "M4 6h16M4 12h16M4 18h16",
  buscar: "M10.5 16a5.5 5.5 0 1 1 0-11 5.5 5.5 0 0 1 0 11Zm4-1 5 5",
  alteracoes: "M4 11a8 8 0 1 1 1.5 5M4 5v6h6m2-4v5l3 2",
  conferir: "M7 3h10v3h3v15H4V6h3V3Zm0 3h10m-9 8 2 2 5-5",
  lixeira: "M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13m-8 4v5m4-5v5",
};
function financeNavIcon(key) {
  const ns="http://www.w3.org/2000/svg";
  const svg=document.createElementNS(ns,"svg"), path=document.createElementNS(ns,"path");
  svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("width","18");svg.setAttribute("height","18");
  svg.setAttribute("aria-hidden","true");svg.setAttribute("focusable","false");
  path.setAttribute("d",FINANCE_NAV_ICONS[key]);path.setAttribute("fill","none");path.setAttribute("stroke","currentColor");
  path.setAttribute("stroke-width","1.7");path.setAttribute("stroke-linecap","round");path.setAttribute("stroke-linejoin","round");
  svg.append(path);return svg;
}
function marcarPaginaFinance(link) {
  const active=link.dataset.nav===(document.body.dataset.page||"dashboard");
  link.classList.toggle("active",active);
  if(active)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");
}
function agruparMenuFinance(links,status) {
  const take=(container,keys)=>keys.forEach(key=>{
    const link=links.querySelector('[data-nav="'+key+'"]');
    if(!link)return;
    const renamed={telegram:"Lançar pelo bot",lancamentos:"Histórico de gastos",fixas:"Despesas programadas",lancar:"Lançar gasto avulso"}[key];
    if(renamed){const text=link.querySelector("span");if(text)text.textContent=renamed;else link.textContent=renamed;}
    if(key==="telegram"){const bot=window.SEIVA_CONFIG?.TELEGRAM_BOT;if(typeof bot==="string"&&/^[A-Za-z0-9_]+$/.test(bot))link.href="https://t.me/"+bot;}
    if(FINANCE_NAV_ICONS[key])link.prepend(financeNavIcon(key));
    container.append(link);
  });
  const launch=document.createElement("div");launch.className="finance-nav-launch";
  take(launch,["lancar"]);links.prepend(launch);
  const group=(title,keys,extra="")=>{
    const area=document.createElement("section");area.className="finance-nav-group "+extra;
    const caption=document.createElement("h2");caption.textContent=title;area.append(caption);
    take(area,keys);links.append(area);return area;
  };
  group("Visão geral",["dashboard","relatorio"]);
  group("Movimentações",["lancamentos","entradas","contas","fixas","cartoes"]);
  group("Planejamento",["metas","mei"],"finance-nav-planning");
  const utilities=document.createElement("div");utilities.className="finance-nav-utilities";
  take(utilities,["telegram","ajuda","suporte","site"]);
  const logout=status?.querySelector(".nav-logout");if(logout)utilities.append(logout);
  links.append(utilities);
  group("Administração",["admin","admin-suporte"],"finance-nav-admin");
  links.classList.add("finance-menu-layout");
}
// Mantém a saída no cabeçalho mesmo nas páginas sem barra de notificações.
function initFinanceHeaderSignout(){
  if(!HAS_AUTH||!Auth.isEnabled()||!Auth.getUserId())return;
  const header=document.querySelector("body > header");
  if(!header)return;
  let toolbar=header.querySelector(".finance-header-actions");
  if(!toolbar){
    header.classList.add("finance-has-notifications");
    toolbar=document.createElement("div");toolbar.className="finance-header-actions";
    header.append(toolbar);
  }
  let logout=toolbar.querySelector(".finance-header-signout");
  if(!logout){
    logout=document.createElement("button");logout.type="button";logout.className="finance-header-signout";
    logout.addEventListener("click",()=>Auth.signOut());toolbar.append(logout);
  }
  logout.title="Sair";logout.setAttribute("aria-label","Sair");
  logout.innerHTML='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M11 5H5v14h6M14.5 8.5 18 12l-3.5 3.5M9 12h9"/></svg>';
}
function initMobileMoreNav() {
  const nav=document.querySelector(".bottomnav");
  const top=document.querySelector("nav.topnav");
  const panel=top?.querySelector(".mobile-menu-panel");
  const links=panel?.querySelector(".page-nav");
  const header=document.querySelector("body > header");
  if(!nav||!panel||!links||!header||document.getElementById("mobile-more-dialog"))return;
  const mobileLabels={dashboard:"Início",lancar:"Lançar",contas:"Contas a pagar",lancamentos:"Histórico",relatorio:"Relatório",mei:"MEI",telegram:"Bot"};
  nav.querySelectorAll("a[data-nav]").forEach(link=>{
    const key=link.dataset.nav;if(!mobileLabels[key]||!FINANCE_NAV_ICONS[key])return;
    const label=document.createElement("span");label.className="finance-bottom-label";
    if(key==="contas"){
      label.append("Contas",document.createElement("br"),"a pagar");
    }else label.textContent=mobileLabels[key];
    link.setAttribute("aria-label",key==="lancamentos"?"Histórico de gastos":key==="lancar"?"Lançar gasto avulso":mobileLabels[key]);
    link.replaceChildren(financeNavIcon(key),label);
  });
  const more=document.createElement("button"),moreLabel=document.createElement("span");
  more.type="button";more.id="finance-mobile-menu-open";more.className="mobile-more-button";
  moreLabel.className="finance-bottom-label";moreLabel.textContent="Menu";more.append(financeNavIcon("menu"),moreLabel);
  more.setAttribute("aria-haspopup","dialog");more.setAttribute("aria-controls","mobile-more-dialog");more.setAttribute("aria-expanded","false");
  nav.insertBefore(more,nav.querySelector('[data-nav="contas"]'));
  header.classList.add("finance-menu-header");
  const updateHeaderHeight=()=>top.style.setProperty("--finance-header-height",header.getBoundingClientRect().height+"px");
  updateHeaderHeight();
  if(typeof ResizeObserver!=="undefined")new ResizeObserver(updateHeaderHeight).observe(header);
  const dialog=document.createElement("dialog");
  dialog.id="mobile-more-dialog";dialog.className="mobile-more-dialog finance-menu-dialog";
  dialog.setAttribute("aria-labelledby","mobile-more-title");
  const heading=document.createElement("div");heading.className="mobile-more-heading";
  const title=document.createElement("h2");title.id="mobile-more-title";title.textContent="Menu";
  const close=document.createElement("button");close.type="button";close.className="btn-ghost";close.textContent="Fechar";
  heading.append(title,close);dialog.append(heading);
  const content=document.createElement("div");content.className="mobile-more-content";dialog.append(content);
  document.body.append(dialog);
  const tools=document.createElement("section"),toolsTitle=document.createElement("h2");
  tools.id="mobile-menu-tools";tools.className="finance-nav-group";toolsTitle.textContent="Ferramentas";
  tools.append(toolsTitle);content.append(tools);
  const status=panel.querySelector(".topnav-status");
  const mobile=window.matchMedia("(max-width: 899px)");
  const dismiss=()=>{if(dialog.open)dialog.close();};
  const sync=()=>{
    dismiss();
    const target=mobile.matches?content:panel;
    if(mobile.matches)links.querySelector(".finance-nav-planning")?.after(tools);
    else content.append(tools);
    target.append(links);if(status)target.append(status);
  };
  sync();mobile.addEventListener?.("change",sync);
  more.addEventListener("click",()=>{
    dialog.returnValue="";dialog.showModal();more.setAttribute("aria-expanded","true");
    document.body.classList.add("finance-more-open");close.focus({preventScroll:true});
  });
  close.addEventListener("click",dismiss);
  dialog.addEventListener("finance-tool-launch",()=>{
    if(dialog.open){dialog.close("finance-tool");document.body.classList.remove("finance-more-open");more.setAttribute("aria-expanded","false");}
  });
  dialog.addEventListener("close",()=>{
    if(dialog.open)return;
    document.body.classList.remove("finance-more-open");more.setAttribute("aria-expanded","false");
    if(mobile.matches&&dialog.returnValue!=="finance-tool")more.focus({preventScroll:true});
  });
  dialog.addEventListener("click",event=>{if(event.target!==dialog)return;const rect=dialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)dismiss();});
  content.addEventListener("click",event=>{if(!event.defaultPrevented&&event.target.closest("a[href]"))dismiss();});
  document.body.classList.add("finance-menu-ready");
}

function initNav() {
  // Garante a barra inferior mesmo numa página antiga em cache: o Safari
  // (e o ícone da tela de início) pode guardar o HTML de uma versão sem a
  // barra, enquanto o JS novo já carregou. Sem ela, o usuário só vê o menu
  // do topo. O estilo vai inline para valer mesmo com CSS antigo em cache.
  if (!document.querySelector(".bottomnav") && document.querySelector(".space-switch") && window.matchMedia("(max-width: 899px)").matches) {
    const nav = document.createElement("nav");
    nav.className = "bottomnav";
    nav.setAttribute("aria-label", "Navegação rápida");
    nav.innerHTML = `
      <a href="index.html" data-nav="dashboard"><span>Dashboard</span></a>
      <a href="lancar.html" data-nav="lancar"><span>Lançar</span></a>
      <a href="contas.html" data-nav="contas"><span>Contas a pagar</span></a>
      <a href="lancamentos.html" data-nav="lancamentos"><span>Histórico de gastos</span></a>
      <a href="relatorio.html" data-nav="relatorio"><span>Relatório</span></a>
      <a href="https://t.me/sodotarpfinance_bot" data-nav="telegram" target="_blank" rel="noopener"><span>Bot</span></a>`;
    nav.style.cssText = "display:flex;position:fixed;left:0;right:0;bottom:0;z-index:40;background:#fff;border-top:1px solid #ddd;box-shadow:0 -2px 12px rgba(0,0,0,.08);padding-bottom:env(safe-area-inset-bottom);";
    nav.querySelectorAll("a").forEach((a) => {
      a.style.cssText = "flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 2px 6px;color:#6b7c6b;text-decoration:none;font-size:.68rem;font-weight:700;";
    });
    nav.querySelectorAll(".nav-ico").forEach((s) => { s.style.fontSize = "1.3rem"; });
    document.body.appendChild(nav);
    document.body.style.paddingBottom = "76px";
  }
  const entryNav=document.querySelector(".page-nav");
  if(entryNav&&!entryNav.querySelector('[data-nav="entradas"]')){const a=document.createElement("a");a.href="entradas.html";a.dataset.nav="entradas";a.className="nav-btn";a.textContent="Entradas";entryNav.append(a);}
  if(entryNav&&!entryNav.querySelector('[data-nav="mei"]')){
    const link=document.createElement("a");link.href="mei.html";link.dataset.nav="mei";link.className="nav-btn";link.textContent="MEI";entryNav.append(link);
  }
  const quickNav=document.querySelector(".bottomnav");
  const botShortcut=quickNav?.querySelector('[data-nav="telegram"]');
  // Mantém seis atalhos no iPhone: Bot continua disponível no menu Mais.
  if(botShortcut&&!quickNav.querySelector('[data-nav="mei"]')&&entryNav){
    if(!entryNav.querySelector('[data-nav="telegram"]')){
      const bot=botShortcut.cloneNode(true);bot.className="nav-btn";bot.removeAttribute("style");entryNav.append(bot);
    }
    botShortcut.href="mei.html";botShortcut.dataset.nav="mei";botShortcut.removeAttribute("target");botShortcut.removeAttribute("rel");botShortcut.textContent="MEI";
  }
  const topnav = document.querySelector("nav.topnav");
  const links = topnav?.querySelector(".page-nav");
  const status = topnav?.querySelector(".topnav-status");
  if (links && !topnav.querySelector(".mobile-menu")) {
    const menu = document.createElement("details");
    menu.className = "mobile-menu";
    const summary = document.createElement("summary");
    summary.textContent = "Menu";
    const panel = document.createElement("div");
    panel.className = "mobile-menu-panel";
    panel.append(links);
    if (status) panel.append(status);
    menu.append(summary, panel);
    topnav.append(menu);
    // details fechado oculta o painel nativamente, mesmo com display: contents.
    const desktopMenu = window.matchMedia("(min-width: 900px)");
    const syncMenuViewport = () => { menu.open = desktopMenu.matches; };
    syncMenuViewport();
    if (desktopMenu.addEventListener) desktopMenu.addEventListener("change", syncMenuViewport);
    else desktopMenu.addListener(syncMenuViewport);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && menu.open && !desktopMenu.matches) { menu.open = false; summary.focus(); }
    });
  }
  const navLinks = topnav?.querySelector(".page-nav");
  if (navLinks && !navLinks.querySelector('[data-nav="suporte"]')) {
    const link=document.createElement("a");link.className="nav-btn";const screen=document.body.dataset.page;link.href="suporte.html"+(["dashboard","lancamentos","relatorio","metas","fixas","contas","cartoes","lancar","entradas","mei","ajuda"].includes(screen)?"?tela="+screen:"");link.dataset.nav="suporte";link.textContent="Suporte";navLinks.append(link);
  }
  if (navLinks && isOwner() && !navLinks.querySelector('[data-nav="admin-suporte"]')) {
    const link=document.createElement("a");link.className="nav-btn";link.href="admin-suporte.html";link.dataset.nav="admin-suporte";link.textContent="Admin · Suporte";navLinks.append(link);
  }
  if(navLinks)agruparMenuFinance(navLinks,status);
  if(document.body.dataset.page!=="mei")void refreshSupportNav();
  document.querySelectorAll("[data-nav]").forEach(marcarPaginaFinance);
}

/* ---------- Inicialização ---------- */
document.addEventListener("DOMContentLoaded", async () => {
  const loadingMain = document.querySelector("main");
  const loadingNotice = document.createElement("p");
  loadingNotice.id="page-loading";loadingNotice.className="muted";loadingNotice.setAttribute("role","status");
  loadingNotice.textContent="Carregando informações…";
  if(loadingMain){loadingMain.prepend(loadingNotice);loadingMain.setAttribute("aria-busy","true");}
  try {

  // 1. Guarda de login — só vale com Supabase configurado E Auth ligado.
  // Sem isso, o app segue exatamente como antes, sem login.
  try {
    if (HAS_AUTH && (await Auth.requireSession())) return; // redirecionou p/ login
  } catch (e) {
    showError("Não foi possível verificar o login. Atualize a página para tentar novamente.");
    return;
  }

  // Aceite individual vigente antes de carregar ou alterar dados.
  try {
    if (HAS_AUTH && !(await ensureFinanceTerms())) return;
  } catch (e) {
    showError("Não foi possível verificar os Termos. Atualize a página.");
    return;
  }

  // MEI usa o mesmo menu, mas nunca inicializa o Store Pessoal/Casal.
  if (document.body.dataset.page === "mei") {
    safe(initFinanceHeaderSignout);
    safe(initNav);
    safe(initMobileMoreNav);
    safe(initBottomNavViewport);
    safe(() => Auth.updateLogoutButton());
    try { await window.FinanceMei.init(); }
    catch { const status=document.getElementById("mei-status");if(status)status.textContent="Não consegui carregar o controle MEI."; }
    return;
  }

  // Navegação e Tour respondem antes das consultas financeiras mais demoradas.
  if(typeof FinanceNotifications!=="undefined")safe(FinanceNotifications.init);
  safe(initFinanceHeaderSignout);
  safe(initNav);
  safe(initMobileMoreNav);
  safe(initBottomNavViewport);
  if(window.FinanceTools)safe(FinanceTools.init);
  if(window.FinanceReliability)safe(FinanceReliability.init);
  if(window.FinanceVoice)safe(FinanceVoice.init);
  safe(initTour);

  // Suporte não carrega dados financeiros nem depende de assinatura ativa.
  if (["suporte","admin-suporte"].includes(document.body.dataset.page)) {
    Auth.updateLogoutButton();
    try { await initSupport(document.body.dataset.page === "admin-suporte"); }
    catch(error) { showError("Não foi possível carregar o suporte. Atualize a página."); }
    return;
  }

  // 2. Histórico e lançamentos vêm do Store (tabela `lancamentos` do
  // Supabase, quando configurado) — não há mais base embutida em data.js.
  // Se o Store falhar, o dashboard ainda renderiza (vazio), sem travar.

  // 3. Carrega lançamentos, metas, fixas e cartões do espaço atual. Qualquer
  // falha aqui NÃO pode impedir o dashboard de renderizar.
  if (HAS_STORE) {
    watchReportMonthProof();
    const monthRead=beginReportMonthRead("initial");
    try {
      novos = await Store.init();
      spaceTipo = Store.space ? Store.space.tipo : "casal";
      metas = Store.metas || {};
      fixas = Store.fixas || [];
      cartoes = Store.cartoes || [];
      syncContasFromStore();
      finishReportMonthRead(monthRead,novos);
      if (HAS_AUTH) safe(() => Auth.updateLogoutButton());
    } catch (e) {
      failReportMonthRead(monthRead);
      console.warn("Falha ao carregar dados do Store, usando base local:", e);
      try {
        novos = Store.loadLocal();
        metas = {};
        fixas = [];
        cartoes = [];
      } catch (e2) {
        console.warn("Falha no fallback local:", e2);
        novos = [];
      }
    }
  } else {
    console.warn("store.js não carregou — app em modo degradado (sem lançamentos).");
    showError("O arquivo de dados do app não carregou por completo — os lançamentos novos não vão aparecer. Atualize a página.");
  }

  await atualizarNomesDoEspaco();

  // 3b. Fixas recorrentes: lança sozinha no vencimento, se já passou do dia
  // e ainda não existe gasto igual no mês. Aguarda antes de renderizar,
  // para o gasto do mês já aparecer.
  if (HAS_STORE) {
    try { await processarFixasRecorrentes(); } catch (e) { console.warn("Falha ao processar fixas recorrentes:", e); }
  }

  // 3c. Assinatura: teste grátis de 30 dias + Pix mensal (R$ 19,99).
  // Quem está com o acesso vencido vê a tela de pagamento e o app não
  // renderiza. O dono nunca é travado.
  let acessoOk = true;
  try { acessoOk = await checkAssinatura(); } catch (e) { console.warn("Falha ao verificar assinatura:", e); }
  if (!acessoOk) return;

  // 4. Inicializa cada parte com proteção individual e renderiza sempre.
  safe(mostrarAvisoPagamentos);
  safe(initInfo);
  safe(initFinanceDataExport);
  safe(initPeriodo);
  ["dash-categoria","dash-pagamento","dash-cartao","dash-pessoa","report-detail-order"].forEach(id=>el(id)?.addEventListener("change",render));
  safe(initSpaceSwitch);
  safe(initFilters);
  safe(initForm);
  safe(initMetas);
  safe(initFixas);
  safe(initDashboardMonth);
  safe(initDashboardVisuals);
  safe(initCartoes);
  safe(initContas);
  safe(initReport);
  safe(initCasalSetup);
  safe(renderAdmin);
  safe(initConta);
  safe(initAtualizar);
  if (typeof initExperience === "function") await initExperience();
  if (typeof initCoupleBudget === "function") initCoupleBudget();
  try {
    render();
    appPronto = true;
    safe(renderHistoryBulkDelete);
    if(location.hash==="#dashboard-invoices")requestAnimationFrame(()=>el("dashboard-invoices")?.scrollIntoView({block:"start"}));
  } catch (e) {
    console.error("Falha ao renderizar o painel:", e);
    showError("Não foi possível mostrar o painel. Atualize a página — se continuar, limpe o cache do navegador.");
  }
  } finally { loadingNotice.remove(); loadingMain?.removeAttribute("aria-busy"); document.querySelectorAll("[data-espaco]").forEach(b => { b.disabled = false; }); }
});

