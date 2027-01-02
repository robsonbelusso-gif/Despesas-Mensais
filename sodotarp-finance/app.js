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
  const selectedWs=Store.space?.workspaceId;
  const sharedWs=(Store.spaces||[]).find(space=>space.tipo==="casal"&&space.workspaceId!==selectedWs)?.workspaceId;
  if(sharedWs&&shared&&HAS_AUTH&&Auth.isEnabled()){
   const note=out?.sub.textContent,stillCurrent=()=>host.dataset.budgetRequest===token&&spaceTipo==="pessoal"&&Store.uid===uid&&Store.space?.workspaceId===selectedWs&&(Store.spaces||[]).some(space=>space.tipo==="casal"&&space.workspaceId===sharedWs);
   if(shared.decisions.some(d=>d.lancamento_id&&[mes,next].includes(d.mes))){
    if(!compact)out.sub.textContent=note+" Conferindo baixas vinculadas do Casal…";
    loadSharedPaidMatches(shared,sharedWs,[mes,next]).then(adjustments=>{
     if(!stillCurrent())return;
     if(!compact)out.sub.textContent=note;
     if(adjustments.size){visibleProjection=buildDashboardProjection({...input,shared:{...shared,adjustments}});apply();}
    }).catch(()=>{
     if(!stillCurrent())return;
     if(!compact)out.sub.textContent=note+" Projeção parcial: não foi possível conferir as baixas vinculadas do Casal.";
     partial=true;apply();
    });
   }
   if(compact){
    const key=JSON.stringify([uid,sharedWs,mes,shared.accounts,shared.payments,shared.decisions]);
    if(!sharedCardAvulsoPending.has(key)){
     const request=loadSharedCardAvulsoPart(shared,sharedWs,mes,uid,input.baseMonth);
     sharedCardAvulsoPending.set(key,request);
     request.finally(()=>{if(sharedCardAvulsoPending.get(key)===request)sharedCardAvulsoPending.delete(key);}).catch(()=>{});
    }
    sharedCardAvulsoPending.get(key).then(trace=>{
     if(!stillCurrent()||!trace.items.length)return;
     avulsoPart=trace.cents;avulsoTrace=trace;apply();
    }).catch(()=>{
     if(!stillCurrent())return;
     partial=true;apply();
    });
   }
  }
  return;
 }
 const ws=Store.space?.workspaceId,key=uid+":"+ws+":"+mes;
 if(!uid||!ws||!HAS_AUTH||!Auth.isEnabled()){
  income.amount.textContent="Não disponível";balance.amount.textContent="Não disponível";return;
 }
 if(!overviewBudgetPending.has(key)){
  const request=Auth.client().then(client=>client.rpc("finance_orcamento_casal",{p_workspace:ws,p_mes:mes})).then(r=>{if(r.error)throw r.error;return r.data;});
  overviewBudgetPending.set(key,request);
  request.finally(()=>{if(overviewBudgetPending.get(key)===request)overviewBudgetPending.delete(key);}).catch(()=>{});
 }
 const stillCurrent=()=>host.dataset.budgetRequest===token&&spaceTipo==="casal"&&Store.uid===uid&&Store.space?.workspaceId===ws;
 overviewBudgetPending.get(key).then(data=>{
  if(!stillCurrent())return;
  const members=data?.membros||[],paired=members.length===2;
  const ready=field=>paired&&members.every(m=>m[field==="entradas"?"compartilha_entradas":"compartilha_contas"]&&m[field]!=null&&Number.isFinite(Number(m[field])));
  const incoming=ready("entradas")?members.reduce((n,m)=>n+projectionCents(m.entradas),0):null;
  income.amount.textContent=incoming==null?"Aguardando autorização":brl(incoming/100);
  const billsShared=ready("contas_pessoais");
  const personalBills=billsShared?members.reduce((n,m)=>n+projectionCents(m.contas_pessoais),0):null;
  if(coupleSummary){
   if(incoming==null){balance.amount.textContent="Aguardando autorização";return;}
   const coupleOnly=(incoming-p.month.cents)/100;
   if(!billsShared){
    presentBalance(incoming,p.month.cents);
    balance.sub.textContent="Só o Casal · contas pessoais não incluídas";
    balance.info.dataset.info=balanceHelp+" Sobra só do Casal: "+brl(coupleOnly)+". Contas pessoais não incluídas.";
    explainBalance([["Entradas autorizadas do Casal",incoming],["Saídas previstas do Casal",-p.month.cents]],incoming-p.month.cents);
    return;
   }
   balance.sub.textContent="Inclui contas pessoais compartilhadas";
   balance.info.dataset.info=balanceHelp+" Sobra só do Casal: "+brl(coupleOnly)+". Contas pessoais compartilhadas: "+brl(personalBills/100)+".";
  }
  if(!billsShared){balance.amount.textContent="Aguardando autorização";return;}
  const total=p.month.cents+personalBills;
  if(!compact){out.amount.textContent=brl(total/100);out.sub.textContent="Despesas do Casal por vencimento e contas pessoais autorizadas. "+estimate(p.month);}
  if(incoming==null){balance.amount.textContent="Aguardando autorização";return;}
  presentBalance(incoming,total);
  explainBalance([["Entradas autorizadas do Casal",incoming],["Saídas previstas do Casal",-p.month.cents],["Contas pessoais compartilhadas",-personalBills]],incoming-total);
  if(!compact&&p.month.unknownCount)balance.sub.textContent+=" Projeção parcial.";
 }).catch(()=>{
  if(!stillCurrent())return;
  income.amount.textContent="Não disponível";balance.amount.textContent="Não disponível";
  income.sub.textContent="Não foi possível consultar os totais autorizados. Atualize a tela.";
 });
}

function monthlyAccountOverview(mes,ledger,{accounts=contas,payments=contasPag,decisions=Store.reconciliacoes||[],baseMonth=currentMonth()}={}){
 const items=accounts.map(c=>({conta:c,st:contaNoMes(c,mes,payments,baseMonth)})).filter(x=>x.st.visivel).sort((a,b)=>a.conta.id.localeCompare(b.conta.id));
 const classes={Fixa:{total:0,paid:0,open:0,recorded:0},"Variável":{total:0,paid:0,open:0,recorded:0},Extra:{total:0,paid:0,open:0,recorded:0}};
 const real=realizedMonth(mes,ledger),used=new Set(real.matchedTransactionIds),matches=[...real.matches];
 const normalized=value=>String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\s+/g," ").trim();
 let total=0,paid=0,open=0,recorded=0,purchaseOpen=0,purchasePaid=0;
 for(const x of items){
  const payment=payments.find(p=>p.conta_id===x.conta.id&&p.mes===mes);
  const value=Number(payment?.valor_pago??valorContaNoMes(x.conta,mes,payments))||0,bucket=classes[payment?.classe_paga||x.conta.classe]||classes["Variável"];
  bucket.total+=value;total+=value;
  if(x.st.paga){paid+=value;bucket.paid+=value;if(x.conta.compra_lancamento_id)purchasePaid+=value;continue;}
  if(x.conta.compra_lancamento_id){open+=value;bucket.open+=value;purchaseOpen+=value;bucket.purchaseOpen=(bucket.purchaseOpen||0)+value;continue;}
  const decision=decisions.find(d=>d.conta_id===x.conta.id&&d.mes===mes);
  const differs=t=>(decision?.gastos_diferentes||[]).includes(t.id)||(decision?.manter_separado&&!(decision?.gastos_diferentes||[]).length&&(!decision?.lancamento_id||decision.lancamento_id===t.id));
  const candidates=real.transactions.filter(t=>!t._paymentVirtual&&!t._purchaseAccount&&!used.has(t._movement_id)&&Math.round(Number(t.valor)*100)===Math.round(value*100)&&normalized(t.local)===normalized(x.conta.descricao));
  for(const t of candidates.filter(differs))matches.push({key:x.conta.id+":"+mes,payment:{conta_id:x.conta.id,mes},account:x.conta,transaction:t,separate:true,pending:true});
  const match=candidates.find(t=>t.id===decision?.lancamento_id&&!differs(t))||candidates.find(t=>!differs(t));
  if(match){
   matches.push({key:x.conta.id+":"+mes,payment:{conta_id:x.conta.id,mes},account:x.conta,transaction:match,separate:false,pending:true});
   used.add(match._movement_id);x.coveredByExpense=true;recorded+=value;bucket.recorded+=value;continue;
  }
  open+=value;bucket.open+=value;
 }
 return {items,classes,total,paid,open,recorded,matches,purchaseOpen,purchasePaid};
}
function renderMonthlyAccountOverview(mes,cardsId,listId){
 const host=el(cardsId);if(!host)return;
 const data=monthlyAccountOverview(mes),realized=realizedMonth(mes);
 const realizedClasses={Fixa:0,"Variável":0,Extra:0};
 for(const t of realized.transactions)realizedClasses[t._expenseClass in realizedClasses?t._expenseClass:"Variável"]+=Number(t.valor)||0;
 const cards=[["Gasto realizado no mês",realized.total,"Compras pela data do gasto; parcelas não somam novamente"],["Contas pendentes",data.open,"Pagamentos ainda pendentes neste mês"],["Previsão de gasto",realized.total+data.open-data.purchaseOpen,"Realizado + pendências, sem repetir parcelas de compras já lançadas"]];
 for(const [name,value]of Object.entries(data.classes)){
  const actual=realizedClasses[name],pending=value.open-(value.purchaseOpen||0);
  cards.push([name==="Fixa"?"Fixas — previsão":name==="Extra"?"Extras — previsão":"Variáveis — previsão",actual+pending,"Realizado "+brl(actual)+" · pendente "+brl(pending)]);
 }
 if(data.purchaseOpen)cards.push(["Parcelas a pagar de compras lançadas",data.purchaseOpen,"Incluídas em Contas pendentes e no saldo previsto; não são outro gasto."]);
 if(data.purchasePaid)cards.push(["Parcelas pagas de compras lançadas",data.purchasePaid,"Pagamento confirmado neste mês; gasto reconhecido na data da compra."]);
 if(data.recorded)cards.push(["Contas com gasto já lançado",data.recorded,"O gasto já entra no realizado; falta confirmar a baixa da conta."]);
 host.innerHTML=cards.map(([label,value,sub],index)=>'<div class="kpi" data-overview="'+(index===0?"realized":index===1?"pending":"composition")+'"><div class="label">'+label+'</div><div class="value">'+brl(value)+'</div><div class="sub">'+sub+'</div></div>').join("");
 if(data.recorded&&el(listId)){
  const card=host.children[cards.length-1],details=document.createElement("details"),summary=document.createElement("summary");
  details.style.marginTop="10px";summary.textContent="Ver quais contas";details.append(summary);
  for(const m of data.matches.filter(m=>m.pending&&!m.separate)){
   const p=document.createElement("p");p.style.overflowWrap="anywhere";p.textContent=m.account.descricao+" · "+brl(m.transaction.valor)+" · gasto em "+formatISODate(m.transaction.data)+" ("+(m.transaction.origem||"Importado")+")";details.append(p);
  }
  const button=document.createElement("button");button.type="button";button.className="btn-ghost";button.textContent="Revisar e confirmar baixa";button.style.cssText="white-space:normal;max-width:100%";
  button.addEventListener("click",()=>{const review=el(listId)?.querySelector('[data-reconciliation]');if(review){review.open=true;review.scrollIntoView({behavior:"smooth",block:"center"});}});
  details.append(button);card.append(details);
 }
 renderOverviewBudget(host,mes);
 if(cardsId==="report-account-totals") renderReportPaymentStatus(data);
 const list=el(listId);if(!list)return;list.replaceChildren();
 const pending=data.items.filter(x=>!x.st.paga).sort((a,b)=>Number(a.conta.dia)-Number(b.conta.dia));
 if(!pending.length){const p=document.createElement("p");p.className="muted";p.textContent=data.items.length?"Todas as contas deste mês estão pagas.":"Nenhuma conta cadastrada para este mês.";list.append(p);}
 else{
  const title=document.createElement("h3");title.textContent="Pendências do mês";list.append(title);
  for(const {conta:c,st,coveredByExpense} of pending.slice(0,5)){
   const row=document.createElement("div");row.className="conta-row";
   const desc=document.createElement("span");desc.className="conta-desc";
   const overdue=st.vencida||mes<currentMonth()||(mes===currentMonth()&&Number(c.dia)<Number(todayISO().slice(8,10)));
   desc.textContent=c.descricao+" · "+c.classe+" · dia "+c.dia+(coveredByExpense?" · Gasto registrado: conferir baixa":overdue?" · Vencida":" · Pendente");
   const value=document.createElement("strong");value.textContent=valorContaNoMes(c,mes)==null?"Valor a confirmar":brl(valorContaNoMes(c,mes));row.append(desc,value);list.append(row);
  }
  if(pending.length>5){const p=document.createElement("p");p.className="muted";p.textContent="Mais "+(pending.length-5)+" conta(s) pendente(s).";list.append(p);}
 }
 renderReconciliation(list,mes);
 const link=document.createElement("a");link.href="contas.html?mes="+encodeURIComponent(mes);link.className="btn-ghost";link.textContent="Abrir Contas a pagar";list.append(link);
}


function renderPlannedClassChart(mes){
 if(!el("fx-card"))return;
 const data=monthlyAccountOverview(mes);
 const groups=[["fixo","Fixa"],["variavel","Variável"],["extra","Extra"]];
 for(const [id,classe] of groups){
  const value=data.classes[classe].total,pct=data.total?value/data.total*100:0;
  setText("fx-"+id,brl(value));setText("fx-"+id+"-pct",pct.toFixed(1).replace(".",",")+"% do previsto");
  const bar=el("fx-bar-"+(id==="variavel"?"var":id));if(bar)bar.style.width=pct+"%";
 }
 setText("fx-previsto",monthName(mes)+" · "+(spaceTipo==="casal"?"contas compartilhadas":"contas pessoais")+" · Total previsto: "+brl(data.total)+". Inclui contas pagas e pendentes.");
}

function renderReportPaymentStatus(data){
  const status=el("dashboard-payment-status");
  if(status){
   status.replaceChildren();
   const title=document.createElement("h3");title.textContent="Situação das contas do mês";
   const caption=document.createElement("p");caption.className="muted";caption.textContent="Pagamentos dos cadastros de Despesas programadas. Compras e parcelas seguem suas próprias datas.";
   const totals=document.createElement("div");totals.className="dashboard-payment-values";
   for(const [label,value] of [["Total previsto",data.total],["Baixas confirmadas",data.paid],["Sem baixa",Math.max(0,data.total-data.paid)]]){
    const item=document.createElement("div"),name=document.createElement("span"),amount=document.createElement("strong");name.textContent=label;amount.textContent=brl(value);item.append(name,amount);totals.append(item);
   }
   const progress=document.createElement("progress");progress.max=100;progress.value=data.total?Math.min(100,Math.max(0,data.paid/data.total*100)):0;progress.setAttribute("aria-label","Percentual do valor previsto com baixa confirmada");
   const note=document.createElement("p");note.className="muted";note.textContent=data.total?Math.round(progress.value)+"% do valor previsto com baixa confirmada"+(data.recorded?" · Há gastos já registrados que ainda precisam de conferência da baixa.":"."):"Nenhuma conta prevista neste mês.";
   status.append(title,caption,totals,progress,note);
  }
}

function renderDashboardTable(key, rows){
 const body=el("dashboard-table-"+key)?.querySelector("tbody");
 if(!body)return;
 if(!rows.length){
  const tr=document.createElement("tr"),td=document.createElement("td");
  td.colSpan=2;td.textContent="Nenhum dado neste período.";tr.append(td);body.replaceChildren(tr);return;
 }
 body.replaceChildren(...rows.map(([label,value,detail])=>{
  const row=document.createElement("tr"),name=document.createElement("th"),amount=document.createElement("td");
  name.scope="row";name.textContent=label;amount.textContent=brl(Number(value)||0);
  if(detail){const meta=document.createElement("small");meta.textContent=detail;name.append(meta);}
  row.append(name,amount);return row;
 }));
}

function renderDashboardTopSpend(transactions,total){
 const graph=el("dashboard-graph-top-spend");
 if(!graph)return;
 const movements=new Map();
 transactions.forEach((t,index)=>{
  const key=t._movement_id||t.id||"row:"+index, value=Number(t.valor)||0;
  const existing=movements.get(key);
  // Uma baixa rateada é um único gasto: soma as partes sem duplicar a linha.
  if(t._paymentVirtual&&existing){existing.value+=value;return;}
  const label=String(t.local||"Despesa sem descrição");
  const date=t._paymentVirtual?"Conta paga · "+monthName(monthOfDate(t.data)):formatISODate(t.data);
  movements.set(key,{label,value,date});
 });
 const top=[...movements.values()].sort((a,b)=>b.value-a.value).slice(0,8);
 renderBars("dashboard-graph-top-spend",top.map(item=>[item.label,item.value]),total);
 graph.querySelectorAll(".hbar-label").forEach((node,index)=>{
  const date=document.createElement("small");
  date.textContent=top[index].date;node.append(date);
 });
 renderDashboardTable("top-spend",top.map(item=>[item.label,item.value,item.date]));
}

function renderDashboardMonthly(months,scope){
 const chart=el("dashboard-month-bars"),readout=el("dashboard-month-readout");
 if(!chart||!readout)return;
 const unchanged=chart.dataset.scope===scope;
 const selected=unchanged&&months.some(([key])=>key===chart.dataset.selectedMonth)?chart.dataset.selectedMonth:"";
 const focused=unchanged&&chart.contains(document.activeElement)?document.activeElement.dataset.chartMonth:null;
 chart.dataset.scope=scope;chart.dataset.selectedMonth=selected;
 chart.style.setProperty("--month-bars",String(months.length||1));
 const max=Math.max(1,...months.map(([,value])=>value));
 const message=(month,value)=>monthName(month)+" · "+brl(value);
 const chosen=months.find(([month])=>month===selected);
 readout.textContent=chosen?message(...chosen):months.length?"Toque em uma barra para ver o total.":"Sem dados neste período.";
 chart.replaceChildren(...months.map(([month,value])=>{
  const button=document.createElement("button");button.type="button";
  button.className="vbar dashboard-month-bar";button.dataset.chartMonth=month;
  button.setAttribute("aria-pressed",String(month===selected));
  button.setAttribute("aria-label",monthName(month)+": "+brl(value));
  const track=document.createElement("span"),fill=document.createElement("span"),label=document.createElement("span"),amount=document.createElement("span");
  track.className="vbar-track";fill.className="vbar-fill";label.className="vbar-label";amount.className="vbar-value";
  for(const item of [track,label,amount])item.setAttribute("aria-hidden","true");
  fill.style.height=(value===0?0:Math.max(4,(value/max)*100))+"%";
  const [year,number]=month.split("-");
  label.textContent=new Intl.DateTimeFormat("pt-BR",{month:"short"}).format(new Date(Number(year),Number(number)-1,1)).replace(/\.$/,"")+"/"+year.slice(-2);
  amount.textContent=brl(value);track.append(fill);button.append(amount,track,label);
  button.onclick=()=>{
   if(chart.dataset.scope!==scope)return;
   chart.dataset.selectedMonth=month;
   for(const bar of chart.querySelectorAll("button"))bar.setAttribute("aria-pressed",String(bar===button));
   readout.textContent=message(month,value);
  };
  return button;
 }));
 if(focused)Array.from(chart.children).find(b=>b.dataset.chartMonth===focused)?.focus({preventScroll:true});
}

function clearDashboardMonthlySelection(){
 const chart=el("dashboard-month-bars"),readout=el("dashboard-month-readout");
 if(!chart||!readout)return;
 delete chart.dataset.scope;delete chart.dataset.selectedMonth;
 for(const button of chart.querySelectorAll("button[aria-pressed]"))button.setAttribute("aria-pressed","false");
 readout.textContent="";
}

function renderDashboardVisuals(mes, all = realizedLedger().transactions){
 const selector=el("dashboard-category");
 if(!el("dashboard-visuals"))return;
 const labels=[...new Set([...CATEGORIAS,...all.map(t=>String(t.categoria||"Outros")),...(selector?contas.map(c=>String(c.categoria_gasto||"Outros")):[])])].sort((a,b)=>a.localeCompare(b,"pt-BR"));
 const before=selector?.value,sig=JSON.stringify(labels);
 if(selector&&selector.dataset.options!==sig){
  selector.replaceChildren(new Option("Todas as categorias",""),...labels.map(label=>new Option(label,label)));
  selector.value=labels.includes(before)?before:"";selector.dataset.options=sig;
 }
 const filtered=selector?.value?all.filter(t=>(t.categoria||"Outros")===selector.value):all;
 const current=filtered.filter(t=>monthOfDate(t.data)===mes);
 const totals=current.reduce((total,t)=>total+Number(t.valor||0),0);
 const groups=[
  ["categories",t=>t.categoria||"Outros"],
  ["payment",t=>t.pagamento||"Não informado"],
  ["card",t=>t.cartao||"Sem cartão ou conta informada"],
  ["classes",t=>t._expenseClass||"Variável"]
 ];
 for(const [key,group] of groups){
  const rows=sumBy(current,group);
  renderBars("dashboard-graph-"+key,rows,totals);
  renderDashboardTable(key,rows);
 }
 renderDashboardTopSpend(current,totals);
 const firstMonth=addMonths(mes,-5);
 const windowRows=filtered.filter(t=>{const m=monthOfDate(t.data);return m>=firstMonth&&m<=mes;});
 const monthly=sumBy(windowRows,t=>monthOfDate(t.data)).sort((a,b)=>a[0].localeCompare(b[0]));
 renderDashboardMonthly(monthly,JSON.stringify([spaceTipo,HAS_STORE?Store.uid:null,HAS_STORE?Store.space?.workspaceId:null,mes,selector?.value||""]));
 renderDashboardTable("monthly",monthly.map(([label,value])=>[monthName(label),value]));
 const dated=current.filter(t=>!t._paymentVirtual);
 renderDaily(dated,{chartId:"dashboard-daily-bars",legendId:"dashboard-daily-legend",readoutId:"dashboard-daily-readout",month:mes});
 const daily=sumBy(dated,t=>t.data).sort((a,b)=>a[0].localeCompare(b[0]));
 renderDashboardTable("daily",daily.map(([date,value])=>{
  const detail=spaceTipo==="casal"?totaisPorPessoa(dated.filter(t=>t.data===date)).filter(([,amount])=>amount>0).map(([name,amount])=>name+" "+brl(amount)).join(" · "):"";
  return [formatISODate(date),value,detail];
 }));
 renderKpis(current);
}

function syncDashboardMonthOptions(select,selected){
  if(select.tagName!=="SELECT"){select.value=selected;return;}
  const valid=m=>typeof m==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(m);
  const current=currentMonth();
  const months=[...new Set([
    current,selected,...Array.from({length:37},(_,i)=>addMonths(current,i-18)),
    ...novos.map(t=>typeof t.data==="string"?t.data.slice(0,7):""),
    ...contas.map(c=>c.inicio_mes),...contasPag.map(p=>p.mes)
  ].filter(valid))].sort().reverse();
  const signature=months.join(",");
  if(select.dataset.months!==signature){
    select.replaceChildren(...months.map(month=>new Option(monthName(month),month)));
    select.dataset.months=signature;
  }
  select.value=valid(selected)?selected:current;
}

function initDashboardMonth(){
  const plannedMonth=el("dashboard-planned-month");
  if(!plannedMonth)return;
  const returnedMonth=new URLSearchParams(location.search).get("resumo");
  syncDashboardMonthOptions(plannedMonth,returnedMonth||currentMonth());
  plannedMonth.addEventListener("change",renderPlannedTotals);
  const monthReset=el("dashboard-month-current");
  const moveMonth=offset=>{
    const month=offset===0?currentMonth():addMonths(plannedMonth.value||currentMonth(),offset);
    syncDashboardMonthOptions(plannedMonth,month);
    if(offset===0&&document.activeElement===monthReset&&window.matchMedia("(max-width:899px)").matches)plannedMonth.focus({preventScroll:true});
    renderPlannedTotals();
  };
  el("dashboard-month-prev")?.addEventListener("click",()=>moveMonth(-1));
  monthReset?.addEventListener("click",()=>moveMonth(0));
  el("dashboard-month-next")?.addEventListener("click",()=>moveMonth(1));
}

function initDashboardVisuals(){
 const root=el("dashboard-visuals"),month=el("dashboard-planned-month"),category=el("dashboard-category");
 if(!root)return;
 if(month&&category)category.addEventListener("change",renderPlannedTotals);
 root.addEventListener("click",event=>{
  const control=event.target.closest("button[data-dashboard-mode]");
  if(!control||!root.contains(control))return;
  const chart=control.closest("[data-dashboard-chart]"),key=chart?.dataset.dashboardChart;
  if(!key)return;
  const table=control.dataset.dashboardMode==="table";
  el("dashboard-graph-"+key).hidden=table;el("dashboard-table-"+key).hidden=!table;
  chart.querySelectorAll("[data-dashboard-mode]").forEach(button=>button.setAttribute("aria-pressed",String(button===control)));
 });
}

// A categoria é um recorte do extrato, não um orçamento separado.
function renderDashboardCategoryOverview(host,mes,category,ledger){
 host.dataset.budgetRequest=String(++overviewBudgetSequence);
 delete host.dataset.creditPair;
 host.dataset.categoryView="true";
 const scoped=ledger.transactions.filter(t=>monthOfDate(t.data)===mes&&String(t.categoria||"Outros")===category);
 const sum=rows=>rows.reduce((n,t)=>n+projectionCents(t.valor),0);
 const input=overviewProjectionInput(mes,ledger);
 const summary=dashboardMonthPayments({...input,today:todayISO(),decisions:Store.reconciliacoes||[],workspaceId:Store.space?.workspaceId,category});
 const card=(key,label,cents,note)=>{
  const section=document.createElement("div");section.className="kpi";section.dataset.overview=key;
  const title=document.createElement("div");title.className="label";title.textContent=label;
  const value=document.createElement("div");value.className="value";value.textContent=brl(cents/100);
  const sub=document.createElement("div");sub.className="sub";sub.textContent=note;
  section.append(title,value,sub);host.append(section);return section;
 };
 card("category-recorded","Gastos registrados",sum(scoped),"Mesmo recorte dos gráficos · competência");
 const paid=card("category-paid","Já pago",summary.paid,"Sem crédito · pela data da baixa");
 renderDashboardPaidReview(paid,summary.withoutMethod);
 const due=card("category-due","Falta pagar",summary.open,"Contas programadas sem baixa");
 due.dataset.overdue=String(summary.rows.some(r=>r.kind==="late"));
 const action=document.createElement("button");action.type="button";action.className="dashboard-due-action";action.textContent="Ver pendências";due.append(action);
 card("category-credit","Gastos no crédito",sum(scoped.filter(t=>normDesc(t.pagamento)==="credito")),"Dentro dos gastos registrados · não é fatura");
 renderDashboardDueList(action,summary,mes,spaceTipo,category);
 const notice=el("dashboard-projection-note");
 if(notice){const warning=summary.rows.some(r=>r.cents==null)?"Há despesas recorrentes com valor a confirmar.":"";notice.textContent=warning+(Store.status==="offline"?" Dados offline.":"");notice.hidden=!notice.textContent;}
 el("dashboard-invoice-review")?.remove();
}
function renderPlannedTotals(){
 const host=el("dashboard-planned-totals"),monthControl=el("dashboard-planned-month");
 if(!host||!monthControl)return;
 const mes=monthControl.value||currentMonth();
 syncDashboardMonthOptions(monthControl,mes);
 const monthReset=el("dashboard-month-current");
 if(monthReset) monthReset.dataset.current=String(monthControl.value===currentMonth());
 const ledger=realizedLedger();
 renderDashboardVisuals(mes,ledger.transactions);
 const category=el("dashboard-category")?.value||"";
 setText("base-note",spaceTipo==="casal"?"Espaço Casal":"Espaço Pessoal");
 setText("dashboard-title",category?"Resumo da categoria":"Resumo do mês");
 const scope=el("dashboard-category-scope");
 if(scope){
  scope.hidden=!category;
  scope.textContent=category?"Categoria: "+category+". Entradas, sobra prevista, rateio e faturas inteiras estão em Todas as categorias.":"";
 }
 host.replaceChildren();
 if(category)renderDashboardCategoryOverview(host,mes,category,ledger);
 else {delete host.dataset.categoryView;renderOverviewBudget(host,mes,{compact:true});}
 const report=el("dashboard-open-report");
 if(report)report.href="relatorio.html?mes="+encodeURIComponent(mes);
 setText("dashboard-scope-label",category?"Gastos e pagamentos da categoria":"Compromissos e pagamentos do mês");
}
const historyView = { recordType: "todos", dayOrder: "recent" };
function visibleHistoryRows(){
  return filteredTx()
    .filter(t=>historyView.recordType==="todos" || Boolean(t.historico)===(historyView.recordType==="historico"))
    .sort((a,b)=>historyView.dayOrder==="oldest" ? a.data.localeCompare(b.data)||sortTxDesc(a,b) : sortTxDesc(a,b));
}
function renderHistoryDayOptions(days){
  const select=el("history-jump"), go=el("history-jump-go");
  if(!select||!go)return;
  const values=[...days.keys()], current=select.value;
  const signature=values.join(",");
  if(select.dataset.days!==signature){
    select.replaceChildren(new Option("Selecione um dia",""),...values.map(day=>new Option(formatISODate(day),day)));
    select.dataset.days=signature;
  }
  select.value=days.has(current)?current:"";
  select.disabled=!values.length;
  go.disabled=!select.value;
  el("history-export-results").disabled=!values.length;
}
function syncHistoryFilterControls(){
  // Rebuild only history month options when the workspace or records change.
  const month=el("f-mes");if(!month)return;
  const months=[...new Set([...allTx().map(t=>monthOfDate(t.data)),...(state.mes!=="todos"?[state.mes]:[])])].sort();
  const signature=months.join(",");
  if(month.dataset.historyMonths!==signature){
    month.replaceChildren(new Option("Todos os meses","todos"),...months.map(m=>new Option(monthName(m),m)));
    month.dataset.historyMonths=signature;
  }
  month.value=state.mes;
  const card=el("f-cartao-f");
  if(card){if(![...card.options].some(o=>o.value===state.cartao))state.cartao="todos";card.value=state.cartao;}
  const advanced=[state.pessoa,state.pagamento,state.cartao,historyView.recordType].filter(v=>v!=="todos").length+(historyView.dayOrder!=="recent"?1:0);
  const counter=el("history-advanced-count");
  if(counter){counter.hidden=advanced===0;counter.textContent=advanced?"("+advanced+" "+(advanced===1?"ativo":"ativos")+")":"";}
  const clear=el("history-clear-filters");
  if(clear)clear.hidden=!(advanced||state.mes!=="todos"||state.categoria!=="todos"||state.busca.trim());
}
function renderList() {
  const body = el("tx-body");
  if (!body) return;
  syncHistoryFilterControls();
  const list = visibleHistoryRows();
  const openDetails=new Set([...body.querySelectorAll("details[data-expense-id][open]")].map(d=>d.dataset.expenseId));
  const focusBefore=document.activeElement;
  const focusedDetail=body.contains(focusBefore)?focusBefore.closest("details[data-expense-id]"):null;
  renderExpenseTotals(list,"list-expense-totals");
  setText("list-count", `${list.length} lançamentos · ${brl(list.reduce((s, t) => s + t.valor, 0))}`);
  const days=new Map();
  for(const t of list){if(!days.has(t.data))days.set(t.data,[]);days.get(t.data).push(t);}
  renderHistoryDayOptions(days);
  body.innerHTML=[...days].map(([date,items],index)=>{
    const total=items.reduce((sum,t)=>sum+Number(t.valor),0);
    return `<section class="expense-day" aria-labelledby="expense-day-${index}">
      <div class="expense-day-heading"><h3 id="expense-day-${index}" tabindex="-1" data-expense-day="${fixaEscape(date)}">${fixaEscape(formatISODate(date))}<span>${items.length} lançamento${items.length===1?"":"s"}</span></h3><span class="expense-day-total">${brl(total)} <small>no dia</small></span></div>
      <ul class="expense-items">${items.map(t=>{
        const card=String(t.cartao||"").trim(),payment=String(t.pagamento||"").trim();
        const paymentLabel=[payment,!/^(não identificado|não se aplica|pix\/dinheiro)$/i.test(card)?card:""].filter(Boolean).join(" · ");
        return `<li><article class="expense-item">
          <div class="expense-item-heading"><h4>${fixaEscape(t.local||"Sem descrição")}</h4><strong class="expense-item-amount">${brl(t.valor)}</strong></div>
          <div class="expense-item-meta"><span class="expense-category">${fixaEscape(t.categoria||"Outros")}</span>${isFixo(t)?'<span class="expense-fixed">Fixa</span>':""}<span>${fixaEscape(nomeExibido(t.pessoa))}</span>${t.hora?`<time>${fixaEscape(t.hora)}</time>`:""}</div>
          <p class="expense-payment">${fixaEscape(paymentLabel||"Pagamento a conferir")}</p>
          <details class="expense-detail" data-expense-id="${fixaEscape(t.id)}"${openDetails.has(String(t.id))?" open":""}><summary>Ver detalhes<span class="sr-only"> de ${fixaEscape(t.local||"lançamento")}</span></summary>
            <dl><div><dt>Data</dt><dd>${fixaEscape(formatISODate(t.data))}${t.hora?" · "+fixaEscape(t.hora):""}</dd></div><div><dt>Forma de pagamento</dt><dd>${fixaEscape(payment||"Não informada")}</dd></div><div><dt>Cartão / conta</dt><dd>${fixaEscape(card||"Não informado")}</dd></div><div><dt>Origem</dt><dd>${t.historico?"Histórico importado":fixaEscape(t.origem||"Lançamento registrado")}</dd></div></dl>
            ${t.historico?'<p class="muted expense-history-note">Registro histórico disponível para consulta.</p>':""}
            <div class="expense-item-actions">${(t.kind||"expense")==="expense"?`<button class="btn-ghost btn-mini" type="button" data-repeat="${fixaEscape(t.id)}" aria-label="Repetir ${fixaEscape(t.local)}">Repetir gasto</button>`:""}${t.historico?"":`<button class="btn-ghost btn-mini" type="button" data-edit="${fixaEscape(t.id)}" aria-label="Editar ${fixaEscape(t.local)}">Editar</button><button class="btn-link" type="button" data-del="${fixaEscape(t.id)}" aria-label="Excluir ${fixaEscape(t.local)}">Excluir</button>`}</div>
          </details>
        </article></li>`;
      }).join("")}</ul></section>`;
  }).join("")||'<div class="expense-empty"><h3>Nenhum lançamento encontrado</h3><p>Confira o período e os filtros ou registre um novo gasto.</p><a class="btn-ghost" href="lancar.html">Lançar gasto</a></div>';
  if(focusedDetail){
    const equivalent=[...body.querySelectorAll("details[data-expense-id]")].find(d=>d.dataset.expenseId===focusedDetail.dataset.expenseId);
    const control=["data-repeat","data-edit","data-del"].find(name=>focusBefore.hasAttribute(name));
    (equivalent?.querySelector(control?`[${control}]`:"summary")||el("f-busca"))?.focus({preventScroll:true});
  }
  body.querySelectorAll("[data-repeat]").forEach(button=>button.addEventListener("click",()=>{location.href="lancar.html?repetir="+encodeURIComponent(button.dataset.repeat);}));
  document.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      location.href = `lancar.html?edit=${encodeURIComponent(btn.dataset.edit)}`;
    });
  });
  document.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", guardBillAction(btn,async () => {
      if (confirm("Excluir este lançamento novo? A base histórica não pode ser alterada.")) {
        const snapshot = novos.find((item) => item.id === btn.dataset.del);
        novos = await storeRemove(btn.dataset.del, novos);
        render();
        if (snapshot && typeof offerUndo === "function") offerUndo("Lançamento excluído.", () => restoreTransaction(snapshot));
      }
    }));
  });
}

let recentMerchantNamesSnapshot = null;
function financeRecentMerchantNames(current) {
  const snap=recentMerchantNamesSnapshot;
  if(!snap||!current?.uid||typeof Auth==='undefined'||typeof Auth.getUserId!=='function'||Auth.getUserId()!==current.uid||!appPronto||atualizando||typeof Store==='undefined'||typeof Store._isRemote!=='function'||!Store._isRemote()||Store._readFailed!==false||Store.uid!==current.uid||Store.space?.workspaceId!==current.workspace||Store.space?.tipo!==current.type||spaceTipo!==current.type||snap.uid!==current.uid||snap.workspace!==current.workspace||snap.type!==current.type)return [];
  return snap.names.slice();
}
function renderRecentNovos() {
  recentMerchantNamesSnapshot=null;
  const host = el("recent-list");
  if (!host) return;
  const recent = [...novos].filter((t) => !t.historico).sort(sortTxDesc).slice(0, 5);
  if(typeof Store!=='undefined'&&typeof Store._isRemote==='function'&&Store._isRemote()&&Store._readFailed===false&&Store.uid&&Store.space?.workspaceId&&Store.space.tipo===spaceTipo){
    recentMerchantNamesSnapshot={uid:Store.uid,workspace:Store.space.workspaceId,type:Store.space.tipo,
      names:recent.filter(t=>t.user_id===Store.uid&&t.workspace_id===Store.space.workspaceId&&t.espaco===Store.space.tipo&&t.kind==='expense'&&!t.historico&&typeof t.local==='string').map(t=>t.local)};
  }
  host.innerHTML = recent.length ? recent.map((t) => `
    <div class="recent-row">
      <span>${formatISODate(t.data)} · ${fixaEscape(t.local)} · ${fixaEscape(nomeExibido(t.pessoa))} · ${brl(t.valor)}</span>
      <span><button class="btn-link" data-edit="${t.id}">editar</button> <button class="btn-link" data-del="${t.id}">excluir</button></span>
    </div>`).join("") : '<p class="muted">Nenhum lançamento novo ainda.</p>';
  host.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      location.href = `lancar.html?edit=${encodeURIComponent(btn.dataset.edit)}`;
    });
  });
  host.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", guardBillAction(btn,async () => {
      if (confirm("Excluir este lançamento novo?")) {
        const snapshot = novos.find((item) => item.id === btn.dataset.del);
        novos = await storeRemove(btn.dataset.del, novos);
        render();
        if (snapshot && typeof offerUndo === "function") offerUndo("Lançamento excluído.", () => restoreTransaction(snapshot));
      }
    }));
  });
}

/* ---------- Metas mensais por categoria ---------- */
function renderMetas() {
  if(window.FinanceInsights){FinanceInsights.renderBudget();return;}
  const host = el("metas-list");
  if (!host) return;
  const mes = currentMonth();
  const all = expenseTx(allTx()).filter((t) => monthOfDate(t.data) === mes);
  const gastoPorCat = new Map(sumBy(all, (t) => t.categoria));
  // Mostra TODAS as categorias (não só as com gasto no mês), para a meta
  // poder ser definida antes do primeiro gasto da categoria no mês.
  const cats = [...CATEGORIAS];
  setText("metas-title", `Metas do mês — ${monthName(mes)}`);
  const totalGasto = [...gastoPorCat.values()].reduce((s, v) => s + v, 0);
  const totalMeta = Object.values(metas).reduce((s, v) => s + v, 0);
  setText("metas-resumo", `Gasto no mês: ${brl(totalGasto)} · Metas somadas: ${Object.keys(metas).length ? brl(totalMeta) : "—"}`);
  if (!cats.length) {
    host.innerHTML = '<p class="muted">Nenhum gasto neste mês ainda. Defina um teto por categoria abaixo.</p>';
    return;
  }
  host.innerHTML = cats.map((cat) => {
    const gasto = gastoPorCat.get(cat) || 0;
    const teto = metas[cat];
    // Zero é meta válida (não gastar nada): só falta meta quando é null/undefined.
    const temMeta = teto !== undefined && teto !== null;
    const pct = !temMeta ? null : teto === 0 ? (gasto > 0 ? 101 : 0) : Math.round((gasto / teto) * 100);
    const cls = pct === null ? "" : pct > 100 ? "over" : pct >= 80 ? "warn" : "";
    const status = !temMeta
      ? "sem meta definida"
      : pct > 100
        ? `⚠ estourou em ${brl(gasto - teto)}`
        : `${pct}% da meta`;
    return `<div class="meta-row">
      <span class="meta-cat">${fixaEscape(cat)}</span>
      <span class="meta-vals">${brl(gasto)}${temMeta ? ` de ${brl(teto)} · ${status}` : ` · ${status}`}</span>
      <div class="meta-track"><div class="meta-fill ${cls}" style="width:${temMeta ? Math.min(100, pct) : 0}%"></div></div>
      <label class="meta-edit">Teto R$ <input type="text" inputmode="decimal" class="meta-input" data-cat="${fixaEscape(cat)}" value="${temMeta ? formatMoneyValue(teto) : ""}" placeholder="1.500,00"></label>
      ${temMeta ? `<button class="btn-link" data-del-meta="${fixaEscape(cat)}" type="button">excluir</button>` : ""}
    </div>`;
  }).join("");
  host.querySelectorAll("[data-del-meta]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (confirm(`Excluir a meta de ${btn.dataset.delMeta}?`)) {
        await persistMeta(btn.dataset.delMeta, null);
        render();
      }
    });
  });
}

function initMetas(){
 const btn=el("btn-salvar-metas");if(!btn)return;
 el("budget-filter")?.addEventListener("change",()=>window.FinanceInsights?.filterBudget());
 window.FinanceInsights?.initBudgetPicker();
 btn.addEventListener("click",async()=>{
  if(btn.disabled)return;
  const changes=[];
  for(const input of document.querySelectorAll(".meta-input")){
   const category=input.dataset.cat,value=input.value.trim()?parseValor(input.value):null;
   if(value!==null&&(!Number.isFinite(value)||value<0)){setText("metas-msg","Informe um limite válido em reais para "+category+".");if(window.FinanceInsights)FinanceInsights.revealBudgetInput(input);else input.focus();return;}
   if((metas[category]??null)!==value)changes.push([category,value]);
  }
  btn.disabled=true;
  const wasReady=appPronto,controls=[...document.querySelectorAll('.meta-input,#budget-filter,#budget-open-add,#budget-search,#budget-category,#budget-add,[data-espaco]')],states=controls.map(n=>n.disabled);appPronto=false;controls.forEach(n=>n.disabled=true);
  try{for(const [category,value]of changes)await persistMeta(category,value);setText("metas-msg","Limites salvos. Eles se repetem a cada mês neste espaço.");render();}
  catch(error){setText("metas-msg","Não foi possível concluir. Alguns limites podem ter sido salvos; o preenchimento foi mantido. Confira a conexão antes de tentar novamente.");}
  finally{appPronto=wasReady;controls.forEach((n,i)=>n.disabled=states[i]);btn.disabled=false;}
 });
}

/* ---------- Despesas fixas ---------- */
function fixaMesAtivo(f,mes) {
  if(!f.parcelas)return true;
  const n=monthDiff(f.inicio_mes,mes);
  return n>=0 && n<Number(f.parcelas);
}
function fixaValorMes(f,mes) {
  if(!f.parcelas)return Number(f.valor);
  const n=monthDiff(f.inicio_mes,mes),total=Math.round(Number(f.valor_total)*100),base=Math.floor(total/Number(f.parcelas));
  return (n===Number(f.parcelas)-1?total-base*(Number(f.parcelas)-1):base)/100;
}
function fixaLancamentoMes(f,mes) {
  return expenseTx(allTx()).find(t=>monthOfDate(t.data)===mes && (t.despesa_fixa_id===f.id ||
    (!t.despesa_fixa_id && normDesc(t.local)===normDesc(f.descricao) && Math.abs(t.valor-fixaValorMes(f,mes))<0.01)));
}
function fixaPagaNoMes(fixa,mes) { return !!fixaLancamentoMes(fixa,mes); }
// Gasto "parecido" no mês: mesmo valor e mesma categoria, mesmo com
// descrição diferente (ex.: o débito veio pela automação do banco).
// Serve para não lançar a fixa duas vezes.
function fixaSimilarNoMes(fixa, mes) {
  return expenseTx(allTx()).find(
    (t) =>
      monthOfDate(t.data) === mes &&
      t.categoria === fixa.categoria &&
      Math.abs(t.valor - fixaValorMes(fixa,mes)) < 0.01,
  );
}
function fixaTipo(f) { return f.tipo === "recorrente" ? "recorrente" : "fixa"; }
// Um lançamento é fixo quando foi lançado a partir de uma despesa fixa
// (fixo: true) ou quando casa com uma fixa cadastrada (mesma descrição,
// categoria e valor) — isso reconhece também os fixos já lançados antes,
// como o aluguel que já estava na base.
function isFixo(tx) {
  if (!tx || tx.kind !== "expense") return false;
  if (tx.fixo === true || tx.despesa_fixa_id) return true;
  return fixas.some((f) =>
    normDesc(tx.local) === normDesc(f.descricao) &&
    tx.categoria === f.categoria &&
    Math.abs(tx.valor - f.valor) < 0.01);
}
function fixoVariavel(list) {
  const fixo = list.filter(isFixo).reduce((s, t) => s + t.valor, 0);
  const total = list.reduce((s, t) => s + t.valor, 0);
  return { fixo, variavel: total - fixo, total };
}
function criarGastoFixa(fixa, mes) {
  const dia = Math.min(fixa.dia, daysInMonth(mes));
  const ultimo = loadUltimoUso();
  return {
    despesa_fixa_id: fixa.id,
    data: `${mes}-${String(dia).padStart(2, "0")}`,
    hora: new Date().toTimeString().slice(0, 5),
    pessoa: ultimo.pessoa || nomesDoEspaco[0] || nomePessoal(),
    origem: "App",
    pagamento: "Débito",
    local: fixa.descricao,
    valor: fixaValorMes(fixa,mes),
    cartao: "Não identificado",
    categoria: fixa.categoria,
    kind: "expense",
    base: false,
    fixo: true,
  };
}
// Recorrentes: lança sozinha no vencimento, quando o app abre, e só se
// ainda não existir gasto igual no mês.
async function processarFixasRecorrentes() {
  const mes = currentMonth();
  const hoje = Number(todayISO().slice(8, 10));
  for (const fixa of fixas) {
    if (fixa.arquivada || fixa.unificacao_revisar || fixaTipo(fixa) !== "recorrente" || !fixaMesAtivo(fixa,mes)) continue;
    if(fixa.conta_id && contasPag.some(p=>p.conta_id===fixa.conta_id && p.mes===mes))continue;
    if (hoje < Math.min(fixa.dia,daysInMonth(mes))) continue;
    if (fixaPagaNoMes(fixa, mes) || fixaSimilarNoMes(fixa, mes)) continue;
    const tx = criarGastoFixa(fixa, mes);
    const dup = allTx().find((t) => isPotentialDuplicate(tx, t));
    if (dup) continue;
    novos = await storeAdd(tx, novos);
  }
}

function fixaEscape(value) { return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function resetFixaForm() {
  const form=el("fixa-form");if(!form)return;
  form.reset();delete form.dataset.editId;delete form.dataset.workspace;
  el("fixa-submit").textContent="Adicionar despesa fixa";
  el("fixa-cancel").hidden=true;el("fixa-parcelas-fields").hidden=true;
  el("f-fixa-parcelas").required=false;el("f-fixa-inicio").required=false;
  el("f-fixa-inicio").value=currentMonth();
  el("fixa-valor-label").textContent="Valor mensal (R$)";
}
function renderFixas() {
 const host=el("fixas-list");if(!host)return;
 const form=el("fixa-form");
 if(form?.dataset.workspace && form.dataset.workspace!==Store.space.workspaceId)resetFixaForm();
 const mes=currentMonth();setText("fixas-title","Despesas fixas — "+monthName(mes));
 const active=fixas.filter(f=>fixaMesAtivo(f,mes));
 setText("fixas-resumo",active.length+" ativa(s) neste mês · "+brl(active.reduce((sum,f)=>sum+fixaValorMes(f,mes),0)));
 if(!fixas.length){host.innerHTML='<p class="muted">Nenhuma despesa fixa cadastrada neste espaço. Adicione uma abaixo.</p>';return;}
 host.innerHTML=fixas.map(f=>{
  const active=fixaMesAtivo(f,mes),paid=fixaPagaNoMes(f,mes),tx=fixaLancamentoMes(f,mes);
  const n=f.parcelas?monthDiff(f.inicio_mes,mes)+1:null;
  const note=f.parcelas?(n<1?"Inicia em "+monthName(f.inicio_mes):n>f.parcelas?"Período de parcelas encerrado":"Parcela "+n+"/"+f.parcelas):"Sem prazo final";
  return '<div class="fixa-row"><span class="fixa-desc">'+fixaEscape(f.descricao)+' <span class="muted">· '+fixaEscape(f.categoria)+' · dia '+f.dia+' · '+(fixaTipo(f)==="recorrente"?"Recorrente":"Manual")+' · '+fixaEscape(note)+'</span></span><span class="fixa-valor">'+brl(fixaValorMes(f,mes))+'</span><span class="badge">'+(!active?"Fora do período":paid?"Paga ✓":"Pendente")+'</span>'+
   (active && fixaTipo(f)!=="recorrente"?'<button type="button" class="btn-ghost btn-mini" data-lancar-fixa="'+f.id+'" '+(paid?"disabled":"")+'>Lançar agora</button>':active?'<span class="muted">Lança sozinha</span>':'')+
   '<button type="button" class="btn-link" data-edit-fixa="'+f.id+'">Editar cadastro</button>'+
   (tx&&!tx.historico?'<a class="btn-link" href="lancar.html?edit='+encodeURIComponent(tx.id)+'">Editar gasto do mês</a>':'')+
   '<button type="button" class="btn-link" data-del-fixa="'+f.id+'">excluir</button></div>';
 }).join("");
 host.querySelectorAll("[data-edit-fixa]").forEach(btn=>btn.addEventListener("click",()=>{
   if(!appPronto)return;
   const f=fixas.find(f=>f.id===btn.dataset.editFixa);if(!f)return;
   form.dataset.editId=f.id;form.dataset.workspace=Store.space.workspaceId;
   el("f-fixa-desc").value=f.descricao;el("f-fixa-valor").value=formatMoneyValue(f.parcelas?f.valor_total:f.valor);
   el("f-fixa-categoria").value=f.categoria;el("f-fixa-dia").value=f.dia;el("f-fixa-tipo").value=fixaTipo(f);
   el("f-fixa-parcelada").checked=!!f.parcelas;el("f-fixa-parcelas").value=f.parcelas||"";
   el("f-fixa-inicio").value=f.inicio_mes||currentMonth();
   el("f-fixa-parcelada").dispatchEvent(new Event("change"));
   el("fixa-submit").textContent="Salvar alterações";el("fixa-cancel").hidden=false;
   setText("fixas-msg","Editando o cadastro. Os gastos já registrados não serão alterados. Para corrigir um deles, use Editar gasto do mês.");
   form.scrollIntoView({block:"center",behavior:"smooth"});el("f-fixa-desc").focus();
 }));
 host.querySelectorAll("[data-lancar-fixa]").forEach(btn=>btn.addEventListener("click",async()=>{
   if(!appPronto)return;
   const f=fixas.find(f=>f.id===btn.dataset.lancarFixa);if(!f||!fixaMesAtivo(f,mes)||fixaPagaNoMes(f,mes))return;
   const similar=fixaSimilarNoMes(f,mes);if(similar&&!confirm("Já há um gasto parecido neste mês. Lançar esta despesa mesmo assim?"))return;
   const tx=criarGastoFixa(f,mes);if(allTx().some(t=>isPotentialDuplicate(tx,t))){setText("fixas-msg","Já existe um gasto igual neste mês.");return;}
   btn.disabled=true;
   try{novos=await storeAdd(tx,novos);setText("fixas-msg","Lançado: "+brl(tx.valor)+" — "+tx.local);render();}
   catch(e){setText("fixas-msg","Não foi possível confirmar o lançamento. Atualize a tela antes de tentar novamente.");btn.disabled=false;}
 }));
 host.querySelectorAll("[data-del-fixa]").forEach(btn=>btn.addEventListener("click",async()=>{
   if(!appPronto)return;
   if(confirm("Excluir o cadastro desta despesa fixa? Os gastos já lançados serão preservados.")){
     await persistFixaRemove(btn.dataset.delFixa);if(form.dataset.editId===btn.dataset.delFixa)resetFixaForm();render();
   }
 }));
}
function initFixas() {
 const form=el("fixa-form");if(!form)return;
 const sel=el("f-fixa-categoria");sel.innerHTML=CATEGORIAS.map(c=>'<option>'+fixaEscape(c)+'</option>').join("");
 el("f-fixa-inicio").value=currentMonth();
 el("f-fixa-parcelada").addEventListener("change",()=>{
   const yes=el("f-fixa-parcelada").checked;el("fixa-parcelas-fields").hidden=!yes;
   el("f-fixa-parcelas").required=yes;el("f-fixa-inicio").required=yes;
   el("fixa-valor-label").textContent=yes?"Valor total (R$)":"Valor mensal (R$)";
 });
 el("fixa-cancel").addEventListener("click",resetFixaForm);
 form.addEventListener("submit",financeGuardSubmit(async e=>{
   e.preventDefault();
   const id=form.dataset.editId||null;
   if(id&&form.dataset.workspace!==Store.space.workspaceId){resetFixaForm();setText("fixas-msg","O espaço mudou. Abra a edição novamente.");return;}
   const descricao=el("f-fixa-desc").value.trim(),total=parseValor(el("f-fixa-valor").value),dia=Number(el("f-fixa-dia").value);
   const parcelada=el("f-fixa-parcelada").checked,parcelas=parcelada?Number(el("f-fixa-parcelas").value):null,inicio=parcelada?el("f-fixa-inicio").value:null;
   if(!descricao||descricao.length>200||!Number.isFinite(total)||total<=0||!Number.isInteger(dia)||dia<1||dia>31){setText("fixas-msg","Confira descrição, valor e dia do mês.");return;}
   if(parcelada&&(!Number.isInteger(parcelas)||parcelas<1||parcelas>600||!/^\\d{4}-(0[1-9]|1[0-2])$/.test(inicio)||Math.round(total*100)<parcelas)){setText("fixas-msg","Informe de 1 a 600 parcelas, primeiro mês válido e pelo menos R$ 0,01 por parcela.");return;}
   const payload={descricao,valor:parcelada?Math.floor(Math.round(total*100)/parcelas)/100:Math.round(total*100)/100,categoria:sel.value,dia,tipo:el("f-fixa-tipo").value,parcelas,inicio_mes:inicio,valor_total:parcelada?Math.round(total*100)/100:null};
   const button=el("fixa-submit");button.disabled=true;
   try{
    if(id){
      const original=fixas.find(f=>f.id===id),existing=original?fixaLancamentoMes(original,currentMonth()):null;
      if(existing && !existing.despesa_fixa_id && !existing.historico){
        const client=await Store._ensureClient();
        const linked=await client.from("lancamentos").update({despesa_fixa_id:id}).eq("id",existing.id).eq("workspace_id",Store.space.workspaceId).select("id");
        if(linked.error)throw linked.error;
        if(!linked.data?.length)throw new Error("Não foi possível vincular o gasto já registrado. Atualize a tela.");
        existing.despesa_fixa_id=id;
      }
      if(existing?.historico && payload.tipo==="recorrente")throw new Error("O gasto deste mês é histórico. Use modo manual neste mês para evitar novo lançamento.");
      fixas=await Store.updateFixa(id,payload);
    }else await persistFixaAdd(payload);
    resetFixaForm();setText("fixas-msg",id?"Cadastro atualizado. Os gastos anteriores foram preservados.":"Despesa cadastrada. Cada parcela será lançada no mês correspondente.");render();
   }catch(err){setText("fixas-msg","Não foi possível salvar: "+(err.message||"Confira sua conexão."));}
   finally{button.disabled=false;}
 }));
}

/* ---------- Cartões e contas ---------- */
// "De quem é": no Pessoal, só a pessoa logada; no Casal, os membros do espaço.
function fillCartaoPessoaOptions() {
  fillSelect("f-cartao-pessoa", nomesDoEspaco);
}

function renderCartoes() {
  const host = el("cartoes-list");
  if (!host) return;
  setText("cartoes-title", "Cartões e contas");
  if (!cartoes.length) {
    host.innerHTML = '<div class="payment-account-empty"><h3>Seus cartões e contas em um só lugar</h3><p>Cadastre nome, banco e titular. Não é necessário informar números ou senhas.</p><a class="btn-ghost" href="#cartao-form">Ir para cadastro</a></div>';
    setText("cartoes-resumo", "");
  } else {
    setText("cartoes-resumo", `${cartoes.length} cartão(ões) / conta(s) neste espaço`);
    host.innerHTML = [...cartoes].sort((a,b)=>a.nome.localeCompare(b.nome,"pt-BR")).map((c) => `
      <article class="payment-account-card">
        <div class="payment-account-bank"><span class="payment-bank-mark" aria-hidden="true">${fixaEscape((c.banco||"C").slice(0,2).toLocaleUpperCase("pt-BR"))}</span><span>${fixaEscape(c.banco||"Banco não informado")}</span></div>
        <h3>${fixaEscape(c.nome)}</h3><dl><div><dt>Titular</dt><dd>${fixaEscape(nomeExibido(c.pessoa))}</dd></div><div><dt>Fechamento</dt><dd>${c.fechamento_dia?"Dia "+Number(c.fechamento_dia):"Não definido"}</dd></div><div><dt>Vencimento</dt><dd>${c.vencimento_dia?"Dia "+Number(c.vencimento_dia):"Não definido"}</dd></div></dl>
        <p class="payment-account-cycle">${c.fechamento_dia&&c.vencimento_dia?"Ciclo de fatura configurado":c.fechamento_dia||c.vencimento_dia?"Confira os dados do ciclo da fatura":"Sem ciclo de fatura · opcional para contas sem fatura"}</p>
        <div class="payment-account-actions"><button class="btn-ghost btn-mini" data-edit-cartao="${fixaEscape(c.id)}" type="button" aria-label="Editar ${fixaEscape(c.nome)}">Editar</button><button class="btn-link" data-del-cartao="${fixaEscape(c.id)}" type="button" aria-label="Excluir ${fixaEscape(c.nome)}">Excluir</button></div>
      </article>`).join("");
    host.querySelectorAll("[data-edit-cartao]").forEach(button=>button.addEventListener("click",()=>editCard(button.dataset.editCartao)));
    host.querySelectorAll("[data-del-cartao]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (confirm("Excluir este cartão?")) {
          await persistCartaoRemove(btn.dataset.delCartao);
          render();
        }
      });
    });
  }
  if(!el("cartao-form")?.dataset.editId)safe(fillCartaoPessoaOptions);
  const requested=new URLSearchParams(location.search).get("editCard"),form=el("cartao-form");
  if(form&&requested&&!form.dataset.requestedCard&&cartoes.some(c=>c.id===requested)){form.dataset.requestedCard="1";editCard(requested);}
}
function resetCardForm(){
 const form=el("cartao-form");if(!form)return;form.reset();delete form.dataset.editId;delete form.dataset.original;delete form.dataset.workspace;
 el("cartao-submit").textContent="Adicionar cartão / conta";el("cartao-cancel").hidden=true;el("cartao-propagate-row").hidden=true;safe(fillCartaoPessoaOptions);
}
function editCard(id){
 const card=cartoes.find(c=>c.id===id);if(!card)return;const form=el("cartao-form");
 const wallet=el("wallet-details");if(wallet)wallet.open=true;
 form.dataset.editId=id;form.dataset.original=card.nome;form.dataset.workspace=Store.space.workspaceId;
 fillCartaoPessoaOptions();el("f-cartao-nome").value=card.nome;el("f-cartao-banco").value=card.banco;
 if(![...el("f-cartao-pessoa").options].some(o=>o.value===card.pessoa))el("f-cartao-pessoa").add(new Option(card.pessoa,card.pessoa));
 el("f-cartao-pessoa").value=card.pessoa;el("f-cartao-fechamento").value=card.fechamento_dia||"";el("f-cartao-vencimento").value=card.vencimento_dia||"";
 el("cartao-submit").textContent="Salvar edição";el("cartao-cancel").hidden=false;el("cartao-propagate-row").hidden=false;el("f-cartao-propagate").checked=false;form.scrollIntoView({behavior:"smooth",block:"start"});
}
function initCartoes() {
  const form = el("cartao-form");
  if (!form) return;
  safe(fillCartaoPessoaOptions);
  const revealWallet=()=>{const wallet=el("wallet-details");if(wallet)wallet.open=true;if(location.hash==="#invoice-settings"){const settings=el("invoice-settings")?.closest("details");if(settings)settings.open=true;}};
  el("invoice-wallet-link")?.addEventListener("click",revealWallet);
  if(["#carteira","#cartao-form","#cartoes-list","#invoice-settings"].includes(location.hash))revealWallet();
  window.addEventListener("hashchange",()=>{if(["#carteira","#cartao-form","#cartoes-list","#invoice-settings"].includes(location.hash))revealWallet();});
  el("cartao-cancel")?.addEventListener("click",resetCardForm);
  form.addEventListener("submit", financeGuardSubmit(async (e) => {
    e.preventDefault();
    const nome = el("f-cartao-nome").value.trim();
    const banco = el("f-cartao-banco").value.trim();
    const pessoa = el("f-cartao-pessoa").value;
    if (!nome) { setText("cartoes-msg", "Informe o nome do cartão."); return; }
    if (!banco) { setText("cartoes-msg", "Informe o banco."); return; }
    if (!pessoa) { setText("cartoes-msg", "Informe de quem é o cartão."); return; }
    const fechamento = Number(el("f-cartao-fechamento")?.value) || null;
    const vencimento = Number(el("f-cartao-vencimento")?.value) || null;
    if (Boolean(fechamento) !== Boolean(vencimento)) { setText("cartoes-msg", "Informe fechamento e vencimento juntos, ou deixe os dois em branco."); return; }
    if(FORMAS_PAGAMENTO.includes(banco)&&banco!=="Outro"){setText("cartoes-msg","Informe a instituição no campo Banco, por exemplo Sicoob.");return;}
    if(cartoes.some(c=>c.id!==form.dataset.editId&&c.nome.trim().toLocaleLowerCase("pt-BR")===nome.toLocaleLowerCase("pt-BR"))){setText("cartoes-msg","Já existe um cartão / conta com esse nome neste espaço.");return;}
    const button=el("cartao-submit");button.disabled=true;
    try{
     if(form.dataset.editId){
      if(form.dataset.workspace!==Store.space.workspaceId)throw Error("O espaço mudou. Abra a edição novamente.");
      const result=await Store.editCartao(form.dataset.editId,{nome,banco,pessoa,fechamento_dia:fechamento,vencimento_dia:vencimento,original:form.dataset.original},el("f-cartao-propagate").checked);
      cartoes=Store.cartoes;setText("cartoes-msg",`Cadastro atualizado. ${result.contas} conta(s) e ${result.gastos} gasto(s) atualizado(s). Gastos históricos e de outras pessoas foram preservados.`);
     }else{await persistCartaoAdd({ nome, banco, pessoa, fechamento_dia: fechamento, vencimento_dia: vencimento });setText("cartoes-msg",`Cartão "${nome}" adicionado.`);}
     resetCardForm();await refreshPaymentSuggestions();render();
    }catch(error){setText("cartoes-msg","Não consegui confirmar a gravação: "+(error.message||"Tente novamente."));}
    finally{button.disabled=false;}
  }));
}

/* ---------- Contas: fixas, parceladas, entradas e resumo do mês ---------- */
// A aba Contas é genérica: qualquer usuário abre vazia e cadastra as
// próprias contas. Os dados só existem dentro do espaço (Pessoal ou
// Casal) de quem cadastrou — workspace_id + RLS isolam tudo.
// Fixas: mesmo valor todo mês. Parceladas: valor_total em N parcelas
// mensais; a parcela do mês M deriva de inicio_mes (primeiro mês).
// "Dar baixa" só registra o pagamento daquele mês — NÃO cria lançamento,
// para nunca duplicar com os gastos. A divisão do Casal é editável por
// conta (padrão 50/50): split_user_id fica com split_pct %, o outro
// membro fica com o resto.
const LS_CONTAS_FALLBACK = "seiva-casal-contas-v1";
const LS_CONTAS_PAG_FALLBACK = "seiva-casal-contas-pag-v1";
const LS_ENTRADAS_FALLBACK = "seiva-casal-entradas-v1";
const CONTAS_PAGAMENTO_OPCOES = ["Conta Conjunta", "Outro"];
const FORMAS_PAGAMENTO = ["Pix", "Boleto", "Crédito", "Débito", "Débito automático", "Dinheiro", "Outro"];
function paymentFields(c={}) {
 const forma=v=>FORMAS_PAGAMENTO.filter(f=>f!=="Outro").find(f=>f.toLocaleLowerCase("pt-BR")===String(v||"").trim().toLocaleLowerCase("pt-BR"))||"";
 return {conta_pagamento:forma(c.conta_pagamento)?"":c.conta_pagamento||"",banco:forma(c.banco)?"":c.banco||"",forma_pagamento:c.forma_pagamento||forma(c.banco)||forma(c.conta_pagamento)};
}
function syncPaymentBank(){
 const label=el("f-conta-pagamento")?.value.trim();
 const credit=el("f-conta-forma")?.value==="Crédito";
 const card=credit?entryCardByLabel(label):[...cartoes,...paymentSuggestionCards].find(c=>c.nome===label);
 if(el("f-conta-banco")&&card?.banco)el("f-conta-banco").value=card.banco;
}
const CONTAS_BANCO_OPCOES = ["Banco do Brasil", "Bradesco", "C6 Bank", "Caixa", "Cresol", "Inter", "Itaú", "Mercado Pago", "Nubank", "Santander", "Sicoob", "Sicredi", "Outro"];
let paymentSuggestionAccounts=[],paymentSuggestionCards=[];
function buildPaymentSuggestions(accounts,cards,current={}){
 const unique=values=>{
  const map=new Map();
  for(const raw of values){const value=String(raw||"").trim();if(value&&!/^não (identificado|se aplica)$/i.test(value)&&!map.has(value.toLocaleLowerCase("pt-BR")))map.set(value.toLocaleLowerCase("pt-BR"),value);}
  return [...map.values()].sort((a,b)=>a.localeCompare(b,"pt-BR"));
 };
 // Só o cadastro no espaço atual pode substituir o atalho genérico.
 // Sugestões do outro espaço e registros com banco diferente não contam.
 const exact=(value,label)=>String(value||"").trim().toLocaleLowerCase("pt-BR")===label;
 const isRegisteredSicoob=(label,bank)=>exact(label,"sicoob conjunta")&&exact(bank,"sicoob");
 const canonicalJoint=current.type==="casal"&&(
   (current.cards||[]).some(c=>isRegisteredSicoob(c.nome,c.banco))||
   (current.accounts||[]).some(c=>{const p=paymentFields(c);return isRegisteredSicoob(p.conta_pagamento,p.banco);})
 );
 const defaults=canonicalJoint?CONTAS_PAGAMENTO_OPCOES.filter(n=>n!=="Conta Conjunta"):CONTAS_PAGAMENTO_OPCOES;
 return {
  banks:unique([...CONTAS_BANCO_OPCOES,...accounts.map(c=>paymentFields(c).banco),...cards.map(c=>c.banco)]),
  payments:unique([...defaults,...accounts.map(c=>paymentFields(c).conta_pagamento),...cards.map(c=>c.nome)])
 };
}
function renderPaymentSuggestions(){
 if(!document.querySelector("#conta-pagamento-list,#conta-banco-list,#bancos-list,#f-cartao,#f-cartao-f"))return;
 const values=buildPaymentSuggestions([...paymentSuggestionAccounts,...contas],[...paymentSuggestionCards,...cartoes],{type:spaceTipo,accounts:contas,cards:cartoes});
 const method=el("f-conta-forma")?.value,credit=method==="Crédito",cardMethod=credit||method==="Débito";
 const edit=el("f-conta-edit-id")?.value;
 const createsExpense=Boolean(el("f-conta-registrar-gasto")?.checked)&&!contas.some(c=>c.id===edit&&c.compra_lancamento_id);
 const policy=createsExpense&&cardMethod?entryCardPolicySnapshot():{mode:"legacy"};
 const paymentOptions=credit||createsExpense&&cardMethod&&policy.mode!=="legacy"
  ?entryCardsInCurrentSpace().filter(c=>entryCardByLabel(c.nome)===c&&entryCardForPolicy(policy,c)).map(c=>c.nome)
  :values.payments;
 for(const [id,list] of [["conta-pagamento-list",paymentOptions],["conta-banco-list",values.banks],["bancos-list",values.banks]]){
  const host=el(id);if(host)host.replaceChildren(...list.map(value=>new Option(value,value)));
 }
 atualizarSelectsCartao();
}
async function refreshPaymentSuggestions(){
 if(!document.querySelector("#conta-pagamento-list,#conta-banco-list,#bancos-list,#f-cartao,#f-cartao-f"))return;
 paymentSuggestionAccounts=[];paymentSuggestionCards=[];renderPaymentSuggestions();
 if(!HAS_STORE||!Store._isRemote())return;
 const uid=Store.uid,spaces=[...(Store.spaces||[])],key=spaces.map(s=>s.workspaceId).sort().join(":");
 try{
  const client=await Store._ensureClient();
  // Only own/member spaces supplied by Auth; never the other member's Pessoal.
  const ids=[...new Set(spaces.map(s=>s.workspaceId).filter(Boolean))];
  const results=await Promise.allSettled(ids.map(async id=>{
   const [accounts,cards]=await Promise.all([
    client.from("contas").select("banco,conta_pagamento,forma_pagamento").eq("workspace_id",id),
    client.from("cartoes").select("nome,banco").eq("workspace_id",id)
   ]);
   return {accounts:accounts.error?[]:accounts.data||[],cards:cards.error?[]:cards.data||[]};
  }));
  if(Store.uid!==uid||(Store.spaces||[]).map(s=>s.workspaceId).sort().join(":")!==key)return;
  paymentSuggestionAccounts=results.flatMap(r=>r.status==="fulfilled"?r.value.accounts:[]);
  paymentSuggestionCards=results.flatMap(r=>r.status==="fulfilled"?r.value.cards:[]);
  renderPaymentSuggestions();
 }catch{ /* Generic choices and current-space records remain available. */ }
}
function monthDiff(a, b) { // meses de a até b ("2026-12" -> "2027-01" = 1)
  const [y1, m1] = a.split("-").map(Number);
  const [y2, m2] = b.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}
function addMonths(ym, n) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
// Parcelado com 1 parcela se comporta como Única: a recorrência vem da
// classe (Fixa repete todo mês; Extra/Variável é avulsa, só no início).
function categoriaEfetiva(c){return c?.categoria==="Parcelado"?"Parcelado":"Única";}
function totalParcelasConta(c,pagamentos=contasPag){
 if(Number(c.parcelas_total)>0)return Number(c.parcelas_total);
 const paid=(pagamentos||[]).filter(p=>p.conta_id===c.id).length;
 return Math.max(1,Number(c.parcelas)+paid-(c.ativa===false?1:0));
}
function contaTemValorMensal(c,mes){return Boolean(c.recorrencia_variavel_desde&&mes>=c.recorrencia_variavel_desde);}
function contaFixaNaoParcelada(c){return c?.classe==="Fixa"&&c?.categoria==="Única";}
function valorContaNoMes(c,mes,pagamentos=contasPag){
 if(contaTemValorMensal(c,mes)){
  const value=c.valores_mensais?.[mes];return Number.isFinite(value)&&value>0?value:null;
 }
 if(contaFixaNaoParcelada(c)){
  const values=c.valores_fixos_vigencias||{};
  const month=Object.keys(values).filter(m=>validEntradaMonth(m)&&m>=c.inicio_mes&&m<=mes&&Number.isFinite(values[m])&&values[m]>0).sort().at(-1);
  if(month)return values[month];
 }
 const n=totalParcelasConta(c,pagamentos),v=Number(c.valor_parcela),total=Number(c.valor_total);
 if(c.categoria==="Parcelado"&&c.inicio_mes&&monthDiff(c.inicio_mes,mes)===n-1&&Math.abs(total-v*n)<=n*0.01+0.000001)return arredondar(total-v*(n-1));
 return v;
}
function faltamNoMes(c,mes,atual){
 if(c?.categoria!=="Parcelado")return null;
 return Math.max(0,totalParcelasConta(c)-Math.max(0,monthDiff(c.inicio_mes||atual,mes)));
}
function ultimoMesConta(c,atual){
 if(c.categoria==="Parcelado")return addMonths(c.inicio_mes||atual,totalParcelasConta(c)-1);
 return c.classe==="Fixa"||c.recorrencia_variavel_desde?null:(c.inicio_mes||atual);
}
function contaPagaNoMes(c,mes,pagamentos){return (pagamentos||[]).some(p=>p.conta_id===c.id&&p.mes===mes);}
function contaNoMes(c,mes,pagamentos,atual){
 const paga=contaPagaNoMes(c,mes,pagamentos),inicio=c.inicio_mes||atual;
 if(paga)return {visivel:true,faltam:faltamNoMes(c,mes,atual),paga:true,vencida:false};
 if(mes<inicio)return {visivel:false,faltam:null,paga:false,vencida:false};
 const ultimo=c.categoria==="Parcelado"?addMonths(inicio,totalParcelasConta(c,pagamentos)-1):c.classe==="Fixa"||contaTemValorMensal(c,mes)?null:inicio;
 const visivel=c.ativa!==false&&(!ultimo||mes<=ultimo);
 return {visivel,faltam:visivel?faltamNoMes(c,mes,atual):null,paga:false,vencida:false};
}
function contaQuitada(c,atual,pagamentos){return c.ativa===false;}
// Minha parte (%) numa conta do Casal: o membro guardado em split_user_id
// fica com split_pct; o outro fica com o resto. Sem divisão guardada, 50/50.
function minhaPartePct(conta) {
  if (spaceTipo !== "casal") return 100;
  const uid = (typeof Store !== "undefined" && Store.uid) || (typeof Auth !== "undefined" && Auth.getUserId && Auth.getUserId()) || null;
  if (!conta.split_user_id) return 50;
  return conta.split_user_id === uid ? Number(conta.split_pct ?? 50) : 100 - Number(conta.split_pct ?? 50);
}
function nomeDeMembro(uid) {
  const m = (membrosCasal || []).find((x) => x.user_id === uid);
  if (m && m.nome) return m.nome;
  const eu = (typeof Store !== "undefined" && Store.uid) || null;
  if (uid === eu) return (typeof Auth !== "undefined" && Auth.displayName) ? Auth.displayName() : "Você";
  return "Outra pessoa";
}
async function carregarMembrosCasal() {
  membrosCasal = [];
  if (!HAS_AUTH || !Auth.isEnabled()) return;
  try {
    const casal = (typeof Store !== "undefined" && Store.spaces) ? Store.spaces.find((s) => s.tipo === "casal") : null;
    const id = (casal && casal.workspaceId) || (typeof Store !== "undefined" && Store.space && Store.space.workspaceId) || null;
    if (!id || String(id).startsWith("local-")) return;
    const client = await Auth.client();
    const { data, error } = await client.from("workspace_members").select("user_id,nome").eq("workspace_id", id);
    if (error) throw error;
    membrosCasal = (data || []).map((m) => ({ user_id: m.user_id, nome: String(m.nome || "").trim() })).filter((m) => m.nome);
  } catch (e) { console.warn("Não foi possível carregar os membros do casal:", e); }
}
// Resumo do mês (os dois espaços): entradas e despesas pessoais + parte
// do casal + caixa final — igual ao "Resumo Mensal" da planilha.
function percentualParteCasal(conta,uid){
 if(!conta.split_user_id)return 50;
 const pct=Number(conta.split_pct??50),valid=Number.isFinite(pct)?Math.min(100,Math.max(0,pct)):50;
 return conta.split_user_id===uid?valid:100-valid;
}

function valorParteCasal(conta,uid){
 const total=Math.round(Number(conta.valor_parcela)*100);
 const members=(membrosCasal||[]).map(m=>m.user_id).filter(Boolean).sort();
 const anchor=conta.split_user_id||members[0]||uid;
 const percent=conta.split_user_id?percentualParteCasal(conta,anchor):50;
 const anchorValue=Math.round(total*percent/100);
 return (uid===anchor?anchorValue:total-anchorValue)/100;
}

// A projeção, o resumo e o cartão exibem o mesmo valor confirmado, sem
// alterar o valor original da baixa nem incluir o lançamento duas vezes.
function billForPeriod(c,p,mes,payments,adjustments){
 const expected=valorContaNoMes(c,mes,payments);
 if(!p)return {...c,valor_parcela:expected};
 const confirmed=adjustments?.get(c.id+":"+mes)?.actual;
 return {...c,...billSplitSnapshot(c,p),descricao:p.descricao_paga||c.descricao,
   classe:p.classe_paga||c.classe,valor_parcela:confirmed==null?Number(p.valor_pago??expected):confirmed/100,
   // Proveniência apenas de apresentação: nunca altera o valor ou a forma usados nos cálculos.
   _billAmountSource:confirmed!=null||p.valor_pago!=null?"recorded":Number.isFinite(expected)?"estimated":"unavailable",
   _billMethodFromAccount:p.forma_registrada==null&&Boolean(c.forma_pagamento),
   pago_em:p.pago_em||null,forma_pagamento:p.forma_registrada??c.forma_pagamento,
   conta_pagamento:p.conta_registrada??p.pagamento_registrado??c.conta_pagamento,
   banco:p.banco_registrado??c.banco};
}

function resumoContas(mes,{currentAdjustments=realizedLedger().paymentAdjustments,sharedAdjustments=null}={}) {
  const same={contas,pagamentos:contasPag,entradas,adjustments:currentAdjustments};
  const pessoal=spaceTipo==="pessoal"?same:contasOutro;
  const casal=spaceTipo==="casal"?same:{...contasOutro,adjustments:sharedAdjustments};
  const somaVisivel = (bundle) => (bundle.contas || [])
    .map(c=>{
      const payments=bundle.pagamentos||[],p=payments.find(p=>p.conta_id===c.id&&p.mes===mes);
      return {conta:billForPeriod(c,p,mes,payments,bundle.adjustments),st:contaNoMes(c,mes,payments,currentMonth())};
    })
    .filter((x) => x.st.visivel);
  const pess = somaVisivel(pessoal);
  const cas = somaVisivel(casal);
  // Valores exatos primeiro; cada número exibido é arredondado "meio para
  // cima" a partir do exato (nunca a partir de outro número já arredondado),
  // para dezembro mostrar parte 2184,05 e caixa 4350,47 — nunca 4350,46.
  const entradasExato = totalEntradasMes(pessoal.entradas||[],mes)/100;
  const despPessoalExato = pess.reduce((s, x) => s + Number(x.conta.valor_parcela || 0), 0);
  const totalCasalExato = cas.reduce((s, x) => s + Number(x.conta.valor_parcela || 0), 0);
  const parteEuExato = cas.reduce((s, x) => s + valorParteCasal(x.conta,Store.uid), 0);
  const totalEuExato = despPessoalExato + parteEuExato;
  const entradasEu = arredondar(entradasExato);
  const despPessoal = arredondar(despPessoalExato);
  const totalCasal = arredondar(totalCasalExato);
  const parteEu = arredondar(parteEuExato);
  const parteOutro = arredondar(totalCasalExato - parteEuExato);
  const totalEu = arredondar(totalEuExato);
  const caixa = arredondar(entradasExato - totalEuExato);
  const pagasPess = pess.filter((x) => x.st.paga).length;
  const pagasCasal = cas.filter((x) => x.st.paga).length;
  // Partes por membro (para mostrar "Robson R$ X · Yanca R$ Y" no Casal).
  // Acumula o valor exato de cada membro e arredonda só no fim, para a
  // parte de cada um bater com o resumo (dezembro: 2184,05 para cada um).
  const partes = {};
  const idsMembros = (membrosCasal || []).map((m) => m.user_id);
  for(const x of cas){
    if(idsMembros.length>=2){
      const first=idsMembros[0],second=idsMembros[1],v=Number(x.conta.valor_parcela)||0;
      const mine=valorParteCasal(x.conta,first);partes[first]=(partes[first]||0)+mine;partes[second]=(partes[second]||0)+arredondar(v-mine);
    }else if(idsMembros.length===1){
      const mine=valorParteCasal(x.conta,idsMembros[0]);partes[idsMembros[0]]=(partes[idsMembros[0]]||0)+mine;partes.__outro=(partes.__outro||0)+arredondar(Number(x.conta.valor_parcela)-mine);
    }
  }
  for (const k of Object.keys(partes)) partes[k] = arredondar(partes[k]);
  return { entradasEu, despPessoal, totalCasal, parteEu, parteOutro, totalEu, caixa, pagasPess, totalPess: pess.length, pagasCasal, totalCasalN: cas.length, partes };
}


function purchaseTimeline(c){
 if(c.categoria!=="Parcelado")return "";
 const first=c.inicio_mes||currentMonth(),last=addMonths(first,Math.max(1,totalParcelasConta(c))-1);
 const recognition=c.compra_lancamento_id&&c.data_gasto?"Compra registrada em "+monthName(c.data_gasto.slice(0,7))+" · "+brl(c.valor_total):"Somente previsão de pagamentos";
 return '<div class="purchase-timeline"><strong>'+fixaEscape(recognition)+'</strong><span>Parcelas de '+fixaEscape(monthName(first))+' a '+fixaEscape(monthName(last))+'</span><small>'+(c.compra_lancamento_id?"A compra entra uma vez nas despesas. Cada baixa confirma um pagamento, sem repetir o gasto.":"O gasto realizado acompanha os pagamentos confirmados, sem antecipar o total da compra.")+'</small></div>';
}

function billDueDate(c,month){
 const [year,number]=month.split("-").map(Number),day=Math.min(Number(c.dia)||1,new Date(year,number,0).getDate());
 return month+"-"+String(day).padStart(2,"0");
}
function billDueHint(c,month,paid){
 if(paid)return "Pagamento confirmado para esta competência";
 const iso=billDueDate(c,month),days=Math.round((Date.parse(iso+"T12:00:00Z")-Date.parse(todayISO()+"T12:00:00Z"))/86400000);
 return days===0?"Vence hoje":days<0?"Venceu há "+Math.abs(days)+" dia(s)":"Vence em "+days+" dia(s)";
}

function billFilterMode(c){
 const mode=dashboardPaymentBucket(normDesc(c.forma_pagamento));
 return mode==="credit"?"credit":mode==="other"?"other":"unknown";
}
function renderBillCard(c,st) {
 const escape=fixaEscape,parcelada=categoriaEfetiva(c)==="Parcelado",due=billDueDate(c,contasMes);
 const overdue=!st.paga&&(st.vencida||due<todayISO()),missing=!st.paga&&c.valor_parcela==null;
 const variableMonth=contaTemValorMensal(c,contasMes),mode=billFilterMode(c);
 const method=c.forma_pagamento||(mode==="unknown"?"Meio não definido":"");
 const amountSource=st.paga?(c._billAmountSource==="estimated"?"Estimativa do cadastro":c._billAmountSource==="unavailable"?"Valor histórico indisponível":""):"";
 const methodText=method+(st.paga&&c._billMethodFromAccount?" (cadastro; baixa sem forma)":"");
 const stamp=c.pago_em&&new Date(c.pago_em);
 const snapshotDay=stamp&&!Number.isNaN(stamp.getTime())?new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(stamp):"";
 const dateText=st.paga&&/^\d{4}-\d{2}-\d{2}$/.test(snapshotDay)?"Pago em "+formatISODate(snapshotDay):"Vencimento "+formatISODate(due);
 let split="";
 if(spaceTipo==="casal"&&!missing){
  const percent=minhaPartePct(c),mine=valorParteCasal(c,Store.uid),other=arredondar(c.valor_parcela-mine);
  const name=nomeDeMembro(Store.uid),partner=(membrosCasal||[]).map(m=>m.nome).find(n=>n&&n!==name)||"Outra pessoa";
  split='<div class="bill-split"><span><small>Sua parte ('+percent+'%)</small><strong>'+brl(mine)+'</strong></span><span><small>'+escape(partner)+'</small><strong>'+brl(other)+'</strong></span></div>';
 }
 const form=variableMonth&&!st.paga?'<form class="actions bill-month-value" data-monthly-bill="'+escape(c.id)+'"><label>Valor de '+escape(monthName(contasMes))+'<input name="valor" inputmode="decimal" required placeholder="0,00" value="'+(missing?'':escape(formatMoneyValue(c.valor_parcela)))+'"></label><button type="submit" class="btn-ghost">Salvar valor do mês</button></form>':'';
 const controls=st.paga?'<button class="btn-ghost btn-mini" data-desfazer-baixa="'+escape(c.id)+'" type="button">Desfazer baixa</button>':missing?'':'<button class="btn bill-pay-primary" data-dar-baixa="'+escape(c.id)+'" type="button">Dar baixa</button>';
 return '<article class="bill-card bills-line" data-bill-id="'+escape(c.id)+'" data-bill-state="'+(st.paga?'paid':missing?'unconfirmed':overdue?'overdue':'upcoming')+'">'+
 '<div class="bill-heading"><div class="bill-line-name"><h3>'+escape(c.descricao)+'</h3><p class="bills-line-meta"><span>'+escape(dateText)+'</span> <span data-payment-mode="'+mode+'">'+escape(methodText)+'</span></p></div>'+
 '<div class="bill-amount"><strong>'+(missing?'A confirmar':brl(c.valor_parcela))+'</strong>'+(amountSource?'<small class="muted" style="display:block">'+escape(amountSource)+'</small>':'')+'</div></div>'+
 (controls?'<div class="bill-actions bills-line-primary">'+controls+'</div>':'')+(missing?form:'')+
 '<details class="bills-line-detail"><summary>Detalhes <span class="bills-sr-only">de '+escape(c.descricao)+'</span></summary>'+
 '<dl class="bill-details"><div><dt>Vencimento</dt><dd>'+escape(formatISODate(due))+'</dd></div><div><dt>Tipo</dt><dd>'+escape(c.classe+" · "+(parcelada?"Parcelada":variableMonth?"Mensal, valor variável":c.classe==="Fixa"?"Mensal":"Pagamento único"))+'</dd></div><div><dt>Cartão / conta</dt><dd>'+escape(c.conta_pagamento||"Não informado")+'</dd></div>'+(c.banco?'<div><dt>Banco</dt><dd>'+escape(c.banco)+'</dd></div>':"")+(parcelada?'<div><dt>Parcelas restantes</dt><dd>'+escape(st.faltam??Number(c.parcelas))+'</dd></div><div><dt>Valor total cadastrado</dt><dd>'+brl(c.valor_total)+'</dd></div>':'')+'</dl>'+purchaseTimeline(c)+split+(!missing?form:'')+
 '<div class="bill-actions bills-line-secondary"><button class="btn-ghost btn-mini" data-edit-conta="'+escape(c.id)+'" type="button">Editar cadastro</button><button class="btn-link" data-del-conta="'+escape(c.id)+'" type="button">Excluir</button></div></details></article>';
}

function guardBillAction(button,action){
 return async()=>{
  if(button.disabled)return;button.disabled=true;
  const controls=[...document.querySelectorAll("[data-espaco]")],states=controls.map(b=>b.disabled);
  controls.forEach(b=>b.disabled=true);
  try{await action();}catch(error){const message="Não foi possível confirmar: "+(error.message||"Confira a conexão.");if(el("contas-msg"))setText("contas-msg",message);else alert(message);}
  finally{button.disabled=false;controls.forEach((b,i)=>b.disabled=states[i]);}
 };
}

function renderEarlierUnpaidBills(){
 const target=el("contas-vencidas-list")?.closest(".card");if(!target)return;
 let host=el("contas-anteriores");if(!host){host=document.createElement("section");host.id="contas-anteriores";host.className="card";target.before(host);}
 const groups=new Map();
 for(const c of contas){
  const start=c.inicio_mes;if(!start||start>=contasMes)continue;
  const end=c.categoria==="Parcelado"?addMonths(start,totalParcelasConta(c)-1):c.classe==="Fixa"||c.recorrencia_variavel_desde?addMonths(contasMes,-1):start;
  const count=Math.min(600,Math.max(0,monthDiff(start,end)+1));
  for(let i=0;i<count;i++){
   const month=addMonths(start,i);if(month>=contasMes)break;
   const st=contaNoMes(c,month,contasPag,currentMonth());
   if(st.visivel&&!st.paga){
    const g=groups.get(month)||{count:0,value:0,unconfirmed:0};
    const value=valorContaNoMes(c,month);
    g.count++;if(value===null)g.unconfirmed++;else g.value+=value;groups.set(month,g);
   }
  }
 }
 host.hidden=!groups.size;host.replaceChildren();if(!groups.size)return;
 const title=document.createElement("h3");title.textContent="Pendências de meses anteriores";
 const note=document.createElement("p");note.className="muted";note.textContent="Estas contas continuam na competência original. Escolha o mês para conferir e dar baixa; elas não são somadas novamente à previsão do mês exibido.";
 host.append(title,note);
 for(const [month,g] of [...groups.entries()].sort((a,b)=>b[0].localeCompare(a[0]))){
  const row=document.createElement("div");row.className="conta-row";row.style.flexWrap="wrap";
  const text=document.createElement("span");text.textContent=monthName(month)+" · "+g.count+" conta(s) · "+brl(g.value)+(g.unconfirmed?" · "+g.unconfirmed+" com valor a confirmar":"");
  const button=document.createElement("button");button.type="button";button.className="btn-ghost";button.textContent="Conferir mês";button.addEventListener("click",()=>{contasMes=month;render();el("contas-mes-titulo")?.scrollIntoView({block:"start",behavior:"smooth"});});
  row.append(text,button);host.append(row);
 }
}

let billsSummarySequence=0;
const billsSummaryPending=new Map();
function renderContas() {
  if (!el("contas-vencidas-list") && !el("contas-fixas-list")) return;
  if (HAS_STORE && !Store.contasPorEspaco) {
    Store.loadContasAll({ reuseCurrent: true }).then(() => { syncContasFromStore(); render(); }).catch((e) => console.warn("Falha ao carregar contas dos dois espaços:", e));
  }
  setText("contas-mes-periodo",monthName(contasMes));
  setText("bills-space",spaceTipo==="casal"?"Casal · contas compartilhadas":"Pessoal · só contas deste espaço");
  renderEarlierUnpaidBills();
  const review=el("bills-reconciliation");
  if(review){
   review.replaceChildren();
   renderReconciliation(review,contasMes);
   review.hidden=!review.childElementCount;
  }
  const mesAtual = currentMonth();
  const ehCasal = spaceTipo === "casal", selectedMonth=contasMes;
  const currentAdjustments=realizedLedger().paymentAdjustments;
  const writeSummary=(sharedAdjustments=null)=>{
    const r=resumoContas(selectedMonth,{currentAdjustments,sharedAdjustments});
    const kpiContasPessoais=el("kpi-contas-pessoais");
    if(kpiContasPessoais)kpiContasPessoais.hidden=ehCasal;
    const entradasCard=el("entradas-card");if(entradasCard)entradasCard.hidden=ehCasal;
    setText("ct-contas-pessoais",brl(r.despPessoal));
    setText("ct-contas-pessoais-sub",r.pagasPess+" de "+r.totalPess+" pagas");
    setText("ct-casal-total",brl(r.totalCasal));
    const parts=Object.entries(r.partes).map(([uid,v])=>(uid==="__outro"?"Outra pessoa":nomeDeMembro(uid))+" "+brl(v));
    setText("ct-casal-sub",!r.totalCasalN?"Sem contas no Casal neste mês":ehCasal?(parts.join(" · ")||"Sem divisão disponível neste mês"):"Sua parte: "+brl(r.parteEu));
    const suffix=selectedMonth<mesAtual?" · mês passado":selectedMonth>mesAtual?" · mês futuro":"";
    setText("ct-resumo",(ehCasal?"":"Pessoal: "+r.pagasPess+"/"+r.totalPess+" paga(s) · ")+"Casal: "+r.pagasCasal+"/"+r.totalCasalN+" paga(s)"+suffix);
  };
  writeSummary();
  const token=++billsSummarySequence,viewer=Store.uid,workspace=Store.space?.workspaceId;
  const sharedSpace=(Store.spaces||[]).find(s=>s.tipo==="casal"&&s.workspaceId!==workspace)?.workspaceId;
  const shared=contasOutro;
  const hasDecisions=(shared.reconciliacoes||[]).some(d=>d.mes===selectedMonth&&d.lancamento_id&&!d.manter_separado);
  if(!ehCasal&&viewer&&sharedSpace&&hasDecisions&&HAS_AUTH&&Auth.isEnabled()){
    const stillCurrent=()=>token===billsSummarySequence&&contasMes===selectedMonth&&spaceTipo==="pessoal"&&Store.uid===viewer&&Store.space?.workspaceId===workspace&&(Store.spaces||[]).some(s=>s.tipo==="casal"&&s.workspaceId===sharedSpace);
    const key=JSON.stringify([viewer,sharedSpace,selectedMonth,(shared.reconciliacoes||[]).filter(d=>d.mes===selectedMonth),(shared.pagamentos||[]).filter(p=>p.mes===selectedMonth)]);
    if(!billsSummaryPending.has(key)){
      const request=loadSharedPaidMatches({accounts:shared.contas,payments:shared.pagamentos,decisions:shared.reconciliacoes},sharedSpace,[selectedMonth]);
      billsSummaryPending.set(key,request);
      request.finally(()=>{if(billsSummaryPending.get(key)===request)billsSummaryPending.delete(key);}).catch(()=>{});
    }
    billsSummaryPending.get(key).then(adjustments=>{
      if(stillCurrent())writeSummary(adjustments);
    }).catch(()=>{
      if(stillCurrent()){
        const status=el("ct-resumo");
        if(status)status.textContent+=" · Não foi possível conferir os valores conciliados do Casal.";
      }
    });
  }

  const renderLista = (hostId, lista, vazioTxt) => {
    const host = el(hostId);
    if (!host) return;
    if (!lista.length) {
      host.innerHTML = `<p class="muted">${vazioTxt}</p>`;
      return;
    }
    host.innerHTML = lista.map(({conta,st})=>renderBillCard(conta,st)).join("");
    host.querySelectorAll("[data-monthly-bill]").forEach(form=>{
      form.addEventListener("submit",async event=>{
        event.preventDefault();
        const amount=manualEntryAmount(form.elements.valor.value);
        if(!Number.isFinite(amount)||amount<=0){setText("contas-msg","Informe o valor real do mês, maior que zero.");return;}
        const mes=contasMes,workspace=Store.space.workspaceId;
        await guardBillAction(form.querySelector('button[type="submit"]'),async()=>{
         await Store.definirValorContaMes(form.dataset.monthlyBill,mes,amount);
         if(Store.space?.workspaceId!==workspace||contasMes!==mes)return;
         syncContasFromStore();render();setText("contas-msg","Valor do mês salvo. Faça a baixa só depois de pagar.");
         const id=form.dataset.monthlyBill;
         [...document.querySelectorAll("[data-dar-baixa]")].find(b=>b.dataset.darBaixa===id)?.focus({preventScroll:true});
        })();
      });
    });
    host.querySelectorAll("[data-dar-baixa]").forEach((btn) => {
      btn.addEventListener("click", guardBillAction(btn,async () => {
        const paidId = btn.dataset.darBaixa;
        const paidMonth = contasMes;
        const paidWorkspace = Store.space.workspaceId;
        await persistBaixa(paidId, paidMonth);
        if (typeof offerUndo === "function") offerUndo("Baixa registrada.", async () => {
          if (Store.space.workspaceId !== paidWorkspace) throw new Error("Volte ao espaço original para desfazer.");
          await persistDesfazerBaixa(paidId, paidMonth);
        }, 5000);
        setText("contas-msg", "Baixa registrada — só marca como paga, não cria lançamento.");
        const feedback=el("contas-msg");
        if(feedback){clearTimeout(feedback.financeFeedbackTimer);feedback.financeFeedbackTimer=setTimeout(()=>{if(feedback.textContent==="Baixa registrada — só marca como paga, não cria lançamento.")feedback.textContent="";},5000);}
        render();
        el("contas-msg")?.focus({preventScroll:true});
      }));
    });
    host.querySelectorAll("[data-desfazer-baixa]").forEach((btn) => {
      btn.addEventListener("click", guardBillAction(btn,async () => {
        await persistDesfazerBaixa(btn.dataset.desfazerBaixa, contasMes);
        const id=btn.dataset.desfazerBaixa;
        setText("contas-msg", "Baixa desfeita — a conta voltou para Pendente.");
        render();
        [...document.querySelectorAll("[data-dar-baixa]")].find(b=>b.dataset.darBaixa===id)?.focus({preventScroll:true});
      }));
    });
    host.querySelectorAll("[data-edit-conta]").forEach((btn) => {
      btn.addEventListener("click", () => { preencherFormConta(btn.dataset.editConta); });
    });
    host.querySelectorAll("[data-del-conta]").forEach((btn) => {
      btn.addEventListener("click", guardBillAction(btn,async () => {
        const c = contas.find((x) => x.id === btn.dataset.delConta);
        if (c && confirm(`Excluir a conta "${c.descricao}"? As baixas dela também somem.`)) {
          await persistContaRemove(c.id);
          setText("contas-msg", `Conta "${c.descricao}" excluída.`);
          render();
        }
      }));
    });
  };

  const visiveis = contas
    .map(c=>{
      const st=contaNoMes(c,contasMes,contasPag,mesAtual),p=st.paga?contasPag.find(p=>p.conta_id===c.id&&p.mes===contasMes):null;
      return {conta:billForPeriod(c,p,contasMes,contasPag,currentAdjustments),st};
    })
    .filter((x) => x.st.visivel);
  const mode=el("bills-payment-filter")?.value||"";
  const shown=mode?visiveis.filter(item=>billFilterMode(item.conta)===mode):visiveis;
  const estaVencida=item=>!item.st.paga&&(item.st.vencida||billDueDate(item.conta,contasMes)<todayISO());
  const missing=item=>!item.st.paga&&item.conta.valor_parcela==null;
  const grupos=[
   ["vencidas",shown.filter(item=>!missing(item)&&estaVencida(item))],
   ["semvalor",shown.filter(missing)],
   ["proximas",shown.filter(item=>!item.st.paga&&!missing(item)&&!estaVencida(item))],
   ["pagas",shown.filter(item=>item.st.paga)],
  ];
  for(const [nome,itens] of grupos){
   itens.sort((a,b)=>Number(a.conta.dia)-Number(b.conta.dia)||a.conta.descricao.localeCompare(b.conta.descricao,"pt-BR"));
   const group=el("bills-"+nome);if(group)group.hidden=!itens.length;
   const count=itens.length+(itens.length===1?" conta":" contas");
   const estimated=nome==="pagas"&&itens.some(item=>["estimated","unavailable"].includes(item.conta._billAmountSource));
   setText("contas-"+nome+"-total",!itens.length?"":nome==="semvalor"?count:count+" · "+brl(itens.reduce((sum,item)=>sum+Number(item.conta.valor_parcela),0))+(estimated?" · há valores sem registro":""));
   renderLista("contas-"+nome+"-list",itens,"");
  }
  if(window.FinanceBillsAgenda)window.FinanceBillsAgenda.render({
   month:contasMes,space:spaceTipo,workspace:Store.space?.workspaceId||spaceTipo,today:todayISO(),
   entries:shown.filter(item=>!item.st.paga).map(item=>({id:item.conta.id,name:item.conta.descricao,
    date:billDueDate(item.conta,contasMes),overdue:estaVencida(item),value:item.conta.valor_parcela,
    method:item.conta.forma_pagamento||"Meio não definido"})),money:brl,dateLabel:formatISODate
  });
  const empty=el("bills-empty-month");
  if(empty){
   empty.hidden=shown.length>0;
   empty.replaceChildren();
   if(!shown.length){
    const title=document.createElement("h2"),note=document.createElement("p");note.className="muted";
    title.textContent=visiveis.length?"Nenhuma conta com esse filtro":"Nenhuma conta neste mês";
    note.textContent=visiveis.length?"Escolha Todos os meios para ver a lista completa.":"Troque o mês ou cadastre uma conta em Despesas programadas.";
    empty.append(title,note);
   }
  }
  const quitadas = contas.filter((c) => contaQuitada(c, mesAtual, contasPag));
  const qCard = el("contas-quitadas-card");
  if (qCard) qCard.hidden = !quitadas.length;
  if (quitadas.length) {
    const host = el("contas-quitadas-list");
    if (host) {
      host.innerHTML = quitadas.map((c) => {
        const pagas = (contasPag || []).filter((p) => p.conta_id === c.id).length;
        return `<div class="conta-row"><span class="conta-desc">${fixaEscape(c.descricao)} <span class="muted">· ${fixaEscape(c.categoria)} · total ${brl(c.valor_total)} · ${pagas} baixa(s) registrada(s)</span></span>
        <span class="badge badge-paga">Quitada ✓</span>
        <button class="btn-link" data-del-conta="${c.id}" type="button">excluir</button></div>`;
      }).join("");
      host.querySelectorAll("[data-del-conta]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const c = contas.find((x) => x.id === btn.dataset.delConta);
          if (c && confirm(`Excluir a conta "${c.descricao}"?`)) {
            await persistContaRemove(c.id);
            render();
          }
        });
      });
    }
  }
  // Divisão só existe no Casal; no Pessoal a conta é 100% da pessoa.
  const splitRow = el("f-conta-split-row");
  if (splitRow) splitRow.hidden = spaceTipo !== "casal";
  const splitLabel = el("f-conta-split-label");
  if (splitLabel && spaceTipo === "casal") {
    const eu = (typeof Auth !== "undefined" && Auth.isEnabled && Auth.isEnabled() && Auth.displayName) ? Auth.displayName() : "Minha parte";
    splitLabel.textContent = `Minha parte — ${eu} (%)`;
  }
}

function preencherFormConta(id) {
  if(!el("conta-form")){location.href="despesas-fixas.html?editConta="+encodeURIComponent(id);return;}
  const c = contas.find((x) => x.id === id);
  if (!c) return;
  el("f-conta-edit-id").value = c.id;
  el("f-conta-desc").value = c.descricao;
  fillExpenseCategory("f-conta-gasto-categoria",c.categoria_gasto||"Outros");
  el("f-conta-classe").value = c.classe;
  el("f-conta-categoria").value = c.categoria;
  if(el("f-conta-recorrente"))el("f-conta-recorrente").checked=Boolean(c.recorrencia_variavel_desde);
  el("f-conta-pagamento").value = c.conta_pagamento;
  el("f-conta-banco").value = paymentFields(c).banco;
  if(el("f-conta-forma"))el("f-conta-forma").value=paymentFields(c).forma_pagamento;
  if(el("conta-payment-note"))el("conta-payment-note").textContent=c.pagamento_legado?"Dados anteriores preservados para conferir: conta "+(c.pagamento_legado.conta||"sem identificação")+"; banco/forma "+(c.pagamento_legado.banco||"sem identificação")+". Confira os campos separados antes de salvar.":"";
  el("f-conta-dia").value = String(c.dia);
  const amount=el("f-conta-total");
  const editingAmount=contaFixaNaoParcelada(c)?valorContaNoMes(c,currentMonth()):c.valor_total;
  amount.value=formatMoneyValue(editingAmount);amount.dataset.editingAmount=String(editingAmount);
  if(el("f-conta-fixa-vigencia"))el("f-conta-fixa-vigencia").value="";
  el("f-conta-parcelas").value = String(totalParcelasConta(c));
  el("f-conta-inicio").value = c.inicio_mes || contasMes;
  if(el("f-conta-registrar-gasto")){
    el("f-conta-registrar-gasto").checked=!!c.compra_lancamento_id;
    el("f-conta-data-gasto").value=c.data_gasto||todayISO();
  }
  el("f-conta-split").value = String(minhaPartePct(c));
  atualizarFormConta();
  const btn = el("conta-submit-btn");
  if (btn) btn.textContent = "Salvar edição";
  const cancel = el("conta-cancel-edit");
  if (cancel) cancel.hidden = false;
  setText("conta-msg", `Editando: ${c.descricao} — ${brl(c.valor_total)}.`);
  el("conta-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function limparFormConta() {
  resetPurchaseSchedule();
  const form = el("conta-form");
  if (form) form.reset();
  fillExpenseCategory("f-conta-gasto-categoria");
  el("f-conta-edit-id").value = "";
  delete el("f-conta-total").dataset.editingAmount;
  if(el("conta-payment-note"))el("conta-payment-note").textContent="";
  el("f-conta-parcelas").value = "1";
  el("f-conta-inicio").value = contasMes;
  if(el("f-conta-registrar-gasto")){
    el("f-conta-registrar-gasto").checked=false;
    el("f-conta-data-gasto").value=todayISO();
  }
  el("f-conta-split").value = "50";
  const btn = el("conta-submit-btn");
  if (btn) btn.textContent = "Adicionar despesa mensal";
  const cancel = el("conta-cancel-edit");
  if (cancel) { cancel.hidden = false; cancel.textContent = "Cancelar"; }
  atualizarFormConta();
}

function atualizarFormConta() {
  const cat = el("f-conta-categoria")?.value || "Única";
  const parcRow = el("f-conta-parcelas-row");
  if (parcRow) parcRow.hidden = cat !== "Parcelado";
  const recurring=el("f-conta-recorrente"),recRow=el("conta-recorrente-row");
  const fixed=el("f-conta-classe")?.value==="Fixa";
  const fixedRow=el("conta-fixa-vigencia-row"),fixedField=el("f-conta-fixa-vigencia");
  if(fixedRow&&fixedField){
   const edit=contas.find(c=>c.id===el("f-conta-edit-id")?.value);
   const applicable=contaFixaNaoParcelada(edit)&&fixed&&cat==="Única";
   const shown=Number(el("f-conta-total").dataset.editingAmount);
   const amount=manualEntryAmount(el("f-conta-total").value);
   fixedRow.hidden=!applicable;fixedField.disabled=!applicable;
   fixedField.min=applicable?(edit.inicio_mes||""):"";
   fixedField.required=applicable&&Number.isFinite(amount)&&Math.round(amount*100)!==Math.round(shown*100);
   if(applicable){
    const upcoming=Object.keys(edit.valores_fixos_vigencias||{}).filter(m=>validEntradaMonth(m)&&m>currentMonth()).sort()[0];
    setText("conta-fixa-vigencia-nota","Os meses anteriores e as baixas não mudam."+(upcoming?" Já há reajuste a partir de "+monthName(upcoming)+".":""));
   }
  }
  if(recurring&&recRow){
   const existing=contas.find(c=>c.id===el("f-conta-edit-id")?.value);
   recRow.hidden=cat==="Parcelado"||fixed;recurring.disabled=Boolean(existing?.recorrencia_variavel_desde)||cat==="Parcelado"||fixed;
   if(existing?.recorrencia_variavel_desde)recurring.checked=true;
   if((cat==="Parcelado"||fixed)&&!existing?.recorrencia_variavel_desde)recurring.checked=false;
   const from=el("f-conta-inicio")?.value;
   const next=validEntradaMonth(from)?addMonths(from,1):null;
   const effective=existing?.recorrencia_variavel_desde||(existing&&next&&next<addMonths(currentMonth(),1)?addMonths(currentMonth(),1):next);
   setText("conta-recorrente-nota",recurring.checked&&effective?"Valores a confirmar a partir de "+monthName(effective)+". O primeiro valor não é repetido.":"Informe o valor inicial acima; os próximos são confirmados em Contas a pagar.");
  }
  const total = parseValor(el("f-conta-total")?.value || "");
  const parc = Number(el("f-conta-parcelas")?.value || 1);
  const schedule=syncPurchaseSchedule();
  updatePurchaseOption(schedule.active);
  const info = el("conta-parcela-info");
  if (info) {
    if (cat === "Parcelado" && Number.isFinite(total) && total > 0 && parc >= 1) {
      // Na edição, o valor mensal é o já cadastrado (o restante não muda
      // a parcela); na criação, é total/restantes.
      const editId = el("f-conta-edit-id")?.value;
      const editConta = editId ? contas.find((x) => x.id === editId) : null;
      const mensal = Math.floor(Math.round(total*100)/parc)/100;
      const amount=document.createElement("strong");
      amount.className="installment-amount";amount.textContent=brl(mensal);
      info.replaceChildren(document.createTextNode(`Total em ${parc} parcela(s) de `),amount,
        document.createTextNode(". Eventual diferença de centavos fica na última; baixas anteriores são preservadas."));
      const start=el("f-conta-inicio")?.value;
      if(/^\d{4}-(0[1-9]|1[0-2])$/.test(start||"")&&Number.isInteger(parc)&&parc<=600){
       const details=document.createElement("details"),summary=document.createElement("summary"),list=document.createElement("ol");list.tabIndex=0;list.setAttribute("aria-label","Vencimentos e valores das parcelas");details.className="installment-schedule";summary.textContent="Conferir calendário das "+parc+" parcelas";details.append(summary,list);
       for(let i=0;i<parc;i++){
        const month=addMonths(start,i),last=i===parc-1,cents=Math.round(total*100),amount=last?cents-Math.floor(cents/parc)*(parc-1):Math.floor(cents/parc);
        const row=document.createElement("li"),day=Math.min(Number(el("f-conta-dia")?.value)||1,daysInMonth(month));row.textContent=(i+1)+"/"+parc+" · "+String(day).padStart(2,"0")+"/"+month.slice(5)+"/"+month.slice(0,4)+" · "+brl(amount/100);list.append(row);
       }
       info.append(details);
      }

    } else if (Number.isFinite(total) && total > 0) {
      info.textContent = `Valor mensal: ${brl(total)}`;
    } else {
      info.textContent = "";
    }
  }
  window.FinanceProgramadasUX?.sync();
}

// Só preenche novos parcelamentos do espaço ativo. A data real do banco
// pode ser selecionada manualmente sem alterar o ciclo cadastrado no cartão.
let purchaseScheduleState=null;
function resetPurchaseSchedule(){purchaseScheduleState=null;}
function syncPurchaseSchedule(){
 const row=el("conta-ciclo-cartao");if(!row)return {active:false};
 const date=el("f-conta-data-gasto"), day=el("f-conta-dia"), start=el("f-conta-inicio");
 const confirmation=el("f-conta-confirmar-corte"), confirmationRow=el("conta-confirmar-corte");
 const register=el("f-conta-registrar-gasto"), reset=el("conta-recalcular-ciclo");
 const editing=Boolean(el("f-conta-edit-id")?.value);
 const active=!editing&&el("f-conta-categoria")?.value==="Parcelado"&&el("f-conta-forma")?.value==="Crédito";
 row.hidden=!active;
 if(!active){
  const prev=purchaseScheduleState;
  if(prev&&!editing){
   if(!prev.manualDates){day.value=prev.previousDay;start.value=prev.previousStart;}
   if(prev.defaultRegistered&&!prev.manualRegistration)register.checked=false;
  }
  resetPurchaseSchedule();
  confirmation.checked=false;confirmation.required=false;confirmationRow.hidden=true;
  return {active:false};
 }
 const scope=String(Store.space?.workspaceId||spaceTipo);
 let state=purchaseScheduleState;
 if(state?.scope!==scope){
  const changedScope=Boolean(state);
  state=purchaseScheduleState={scope,previousDay:changedScope?state.previousDay:day.value,
   previousStart:changedScope?state.previousStart:start.value,manualDates:false,manualRegistration:false,
   defaultRegistered:false,signature:""};
  if(changedScope){register.checked=false;confirmation.checked=false;}
 }
 const label=normDesc(el("f-conta-pagamento")?.value);
 const card=entryCardByLabel(label);
 const cycle=card?projectionInvoiceCycle(date.value,card):null;
 if(!state.manualDates){
  day.value=cycle?String(card.vencimento_dia):"";
  start.value=cycle?cycle.dueMonth:"";
 }
 if(cycle&&!state.manualRegistration&&!state.defaultRegistered&&HAS_STORE&&Store._isRemote()){
  register.checked=true;state.defaultRegistered=true;
 }
 const signature=[card?.id||"",label,date.value,card?.fechamento_dia||"",card?.vencimento_dia||"",day.value,start.value].join("|");
 if(signature!==state.signature){confirmation.checked=false;state.signature=signature;}
 const atCutoff=Boolean(cycle?.atCutoff);
 confirmationRow.hidden=!atCutoff;
 confirmation.required=atCutoff;
 reset.hidden=!cycle||!state.manualDates;
 const note=el("conta-ciclo-nota");
 note.textContent=cycle?(state.manualDates?"Datas ajustadas manualmente. ":"Primeira parcela estimada em "+formatISODate(cycle.dueDate)+". ")+
  (atCutoff?"A compra é do dia do corte. Confira a fatura do banco antes de salvar.":"Se a fatura do banco indicar outra data, ajuste os campos abaixo."):
  !date.value?"Informe a data da compra para estimar o vencimento.":
  "Sem ciclo confirmado para este cartão neste espaço. Preencha dia e primeiro mês conforme a fatura do banco.";
 return {active:true,atCutoff};
}

function updatePurchaseOption(needsPurchaseDate=false){
 const section=el("conta-compra-fields"),checkbox=el("f-conta-registrar-gasto"),date=el("f-conta-data-gasto");
 if(!section||!checkbox||!date)return;
 const account=contas.find(c=>c.id===el("f-conta-edit-id")?.value),linked=!!account?.compra_lancamento_id;
 section.hidden=el("f-conta-categoria")?.value!=="Parcelado";
 checkbox.disabled=linked;
 el("f-conta-categoria").disabled=linked;
 date.disabled=linked;
 if(linked)checkbox.checked=true;
 const enabled=!section.hidden&&checkbox.checked;
 el("conta-data-gasto-field").hidden=!(enabled||needsPurchaseDate);
 date.required=(enabled||needsPurchaseDate)&&!linked;
 const preview=el("conta-compra-preview"),value=parseValor(el("f-conta-total")?.value||""),start=el("f-conta-inicio")?.value;
 const valid=/^\d{4}-\d{2}-\d{2}$/.test(date.value)&&/^\d{4}-(0[1-9]|1[0-2])$/.test(start||"");
 preview.textContent=linked?"Compra já registrada no Histórico de gastos. Este formulário altera os pagamentos; para corrigir o gasto, abra o Histórico de gastos.":
  enabled&&valid&&Number.isFinite(value)&&value>0?brl(value)+" no Histórico de gastos de "+monthName(date.value.slice(0,7))+". Pagamentos a partir de "+monthName(start)+".":
  !enabled?"Somente o calendário de pagamentos será cadastrado. Nenhum novo gasto será criado.":"Informe a data do gasto e o primeiro mês de pagamento.";
}


function renderAccountClassTotals(){
 const host=el("account-class-totals");if(!host)return;
 const overview=monthlyAccountOverview(contasMes);
 const sums={Fixa:overview.classes.Fixa.total,Extra:overview.classes.Extra.total,"Variável":overview.classes["Variável"].total};
 const labels=[["Fixas",sums.Fixa],["Extras",sums.Extra],["Variáveis",sums["Variável"]],["Total das contas",sums.Fixa+sums.Extra+sums["Variável"]]];
 host.innerHTML=labels.map(([label,value])=>'<div class="kpi"><div class="label">'+label+'</div><div class="value">'+brl(value)+'</div><div class="sub">'+monthName(contasMes)+' · '+(spaceTipo==="casal"?"contas compartilhadas":"contas pessoais")+'</div></div>').join("");
}

function validEntradaMonth(mes){return /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(mes||"");}
function entradaVigente(e,mes){
  if(e.inicio_mes&&mes<e.inicio_mes)return null;
  const when=Object.keys(e.vigencias||{}).sort().reverse().find(m=>validEntradaMonth(m)&&m<=mes&&typeof e.vigencias[m]?.valor==="number"&&Number.isFinite(e.vigencias[m].valor));
  if(!when)return e;
  const v=e.vigencias[when];
  return {...e,descricao:typeof v.descricao==="string"?v.descricao:e.descricao,valor:v.valor,
    dia:Number.isInteger(v.dia)&&v.dia>=1&&v.dia<=31?v.dia:null,pessoa:typeof v.pessoa==="string"?v.pessoa:e.pessoa};
}
function totalEntradasMes(lista,mes){
  return lista.reduce((sum,e)=>sum+projectionCents(entradaVigente(e,mes)?.valor??0),0);
}
function entradaMesConsultado(){
  const filter=el("f-entrada-mes-exibicao");return validEntradaMonth(filter?.value)?filter.value:currentMonth();
}
function renderEntradas() {
  const card=el("entradas-card");if(!card)return;
  card.hidden=false;
  const pessoal=spaceTipo==="pessoal";
  el("entrada-form").hidden=!pessoal;
  el("entradas-casal-info").hidden=pessoal;
  const filter=el("f-entrada-mes-exibicao"),vigencia=el("f-entrada-vigencia");
  el("entradas-periodo").hidden=!pessoal;
  if(!filter.value)filter.value=currentMonth();
  if(!vigencia.value&&!el("f-entrada-edit-id").value)vigencia.value=currentMonth();
  const mes=entradaMesConsultado();
  const total=el("entradas-total");total.hidden=!pessoal;
  if(!pessoal){el("entradas-list").replaceChildren();return;}
  total.textContent="Total previsto em "+monthName(mes)+": "+brl(totalEntradasMes(entradas,mes)/100);
  const eHost = el("entradas-list");
  if (eHost) {
    if (!entradas.length) {
      eHost.innerHTML = '<p class="muted">Nenhuma entrada cadastrada neste espaço. Adicione o salário abaixo.</p>';
    } else {
      eHost.innerHTML = entradas.map((base) => {
        const vigente=entradaVigente(base,mes),e=vigente||base;
        const nota=vigente?"":" · começa em "+monthName(base.inicio_mes);
        return `<div class="conta-row">
        <span class="conta-desc">${fixaEscape(e.descricao)} <span class="muted">${e.pessoa ? `· ${fixaEscape(nomeExibido(e.pessoa))}` : ""}${e.dia ? ` · dia ${e.dia}` : " · sem dia fixo"}${fixaEscape(nota)}</span></span>
        <span class="conta-valor">${vigente?brl(e.valor):"Não começou"}</span>
        <button class="btn-ghost btn-mini" data-edit-entrada="${e.id}" type="button">editar</button>
        <button class="btn-link" data-del-entrada="${e.id}" type="button">excluir</button>
      </div>`;}).join("");
      eHost.querySelectorAll("[data-edit-entrada]").forEach((btn) => {
        btn.addEventListener("click", () => { preencherFormEntrada(btn.dataset.editEntrada); });
      });
      eHost.querySelectorAll("[data-del-entrada]").forEach((btn) => {
        btn.addEventListener("click", guardBillAction(btn,async () => {
          const e = entradas.find((x) => x.id === btn.dataset.delEntrada);
          if (e && confirm(`Excluir a entrada "${e.descricao}" de todos os meses, inclusive os anteriores?`)) {
            await persistEntradaRemove(e.id);
            render();
          }
        }));
      });
    }
  }
}

function preencherFormEntrada(id) {
  const base = entradas.find((x) => x.id === id);
  if (!base) return;
  const mes=entradaMesConsultado(),from=base.inicio_mes&&base.inicio_mes>mes?base.inicio_mes:mes,e=entradaVigente(base,from);
  el("f-entrada-edit-id").value = base.id;
  const start=el("f-entrada-vigencia");start.value=from;start.min=base.inicio_mes||"";
  el("f-entrada-desc").value = e.descricao;
  el("f-entrada-valor").value = formatMoneyValue(e.valor);
  el("f-entrada-dia").value = e.dia ? String(e.dia) : "";
  const sel = el("f-entrada-pessoa");
  if (sel && e.pessoa && [...sel.options].some((o) => o.value === e.pessoa)) sel.value = e.pessoa;
  const btn = el("entrada-submit-btn");
  if (btn) btn.textContent = "Salvar a partir do mês escolhido";
  updateEntradaVigenciaHint();
  setText("entrada-msg", `Editando: ${e.descricao} — ${brl(e.valor)}.`);
  el("entrada-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function limparFormEntrada() {
  const form = el("entrada-form");
  if (form) form.reset();
  el("f-entrada-edit-id").value = "";
  const btn = el("entrada-submit-btn");
  if (btn) btn.textContent = "Adicionar entrada";
  const start=el("f-entrada-vigencia");start.value=currentMonth();start.min="";
  updateEntradaVigenciaHint();
}
function updateEntradaVigenciaHint(){
  const start=el("f-entrada-vigencia"),e=entradas.find(x=>x.id===el("f-entrada-edit-id")?.value);
  const next=e&&validEntradaMonth(start?.value)?Object.keys(e.vigencias||{}).sort().find(m=>m>start.value&&validEntradaMonth(m)):null;
  setText("entrada-vigencia-nota","Os meses anteriores não mudam."+(next?" A partir de "+monthName(next)+", continua valendo a alteração já programada.":""));
}

function fillEntradaPessoaOptions() {
  fillSelect("f-entrada-pessoa", nomesDoEspaco);
}


function monthlyDuplicateCandidates(candidate,records,excludeId=null){
 const normalize=value=>String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR").replace(/\s+/g," ").trim();
 const moneyEqual=(a,b)=>Number.isFinite(Number(a))&&Number.isFinite(Number(b))&&Math.round(Number(a)*100)===Math.round(Number(b)*100);
 return records.filter(r=>r.id!==excludeId).map(r=>{
  const name=normalize(r.descricao)===normalize(candidate.descricao);
  const value=moneyEqual(r.valor_parcela,candidate.valor_parcela);
  const day=Number(r.dia??r.dia_vencimento)===Number(candidate.dia);
  if(!name && !(value&&day))return null;
  const reasons=[];
  if(name)reasons.push("nome");
  if(value)reasons.push("valor mensal");
  if(moneyEqual(r.valor_total,candidate.valor_total))reasons.push("valor total");
  if(day)reasons.push("dia do vencimento");
  if(r.categoria===candidate.categoria)reasons.push("forma de cobrança");
  if(r.categoria==="Parcelado"&&candidate.categoria==="Parcelado"&&Number(r.parcelas)===Number(candidate.parcelas))reasons.push("quantidade de parcelas");
  if(r.inicio_mes===candidate.inicio_mes)reasons.push("primeiro mês");
  return {record:r,reasons};
 }).filter(Boolean);
}
function confirmMonthlyDuplicates(candidate,records,excludeId=null){
 const matches=monthlyDuplicateCandidates(candidate,records,excludeId);if(!matches.length)return true;
 const descriptions=matches.slice(0,4).map(({record:r,reasons})=>'"'+r.descricao+'" — '+brl(r.valor_parcela)+'/mês, dia '+(r.dia??r.dia_vencimento)+(r.ativa===false?" (inativa/quitada)":"")+"\nCoincide: "+reasons.join(", ")+".");
 return confirm("Encontrei "+matches.length+" despesa(s) parecida(s) neste espaço.\n\n"+descriptions.join("\n\n")+(matches.length>4?"\n\nE mais "+(matches.length-4)+" cadastro(s).":"")+"\n\nDeseja "+(excludeId?"salvar a alteração":"cadastrar outra despesa")+" mesmo assim? Isso pode duplicar os valores previstos.\nCancelar mantém o formulário preenchido para você revisar.");
}

function initContas() {
  el("bills-overview")?.addEventListener("click",event=>{if(event.target.closest('a[href="#bills-pagas"]')&&el("bills-pagas"))el("bills-pagas").open=true;});
  const requestedMonth=new URLSearchParams(location.search).get("mes");
  if(/^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth||""))contasMes=requestedMonth;
  const form = el("conta-form");
  if(!form && !el("btn-mes-ant") && !el("entrada-form"))return;
  // Resumo combinado precisa dos dois espaços (Pessoal + Casal).
  if (HAS_STORE) {
    Store.loadContasAll()
      .then(() => { syncContasFromStore(); render(); })
      .catch((e) => console.warn("Falha ao carregar contas:", e));
  }
  safe(() => carregarMembrosCasal().then(() => { fillEntradaPessoaOptions(); render(); }));
  safe(fillEntradaPessoaOptions);
  if(form){
  fillExpenseCategory("f-conta-gasto-categoria");
  el("f-conta-inicio").value = contasMes;
  if(el("f-conta-data-gasto"))el("f-conta-data-gasto").value=todayISO();
  el("f-conta-split").value = "50";
  el("f-conta-pagamento")?.addEventListener("change",()=>{
   syncPaymentBank();atualizarFormConta();
  });
  el("f-conta-pagamento")?.addEventListener("input",atualizarFormConta);
  const onCat = () => { atualizarFormConta(); renderPaymentSuggestions(); };
  for(const id of ["f-conta-categoria","f-conta-data-gasto"])
    el(id)?.addEventListener("change",onCat);
  el("f-conta-forma")?.addEventListener("change",()=>{syncPaymentBank();onCat();});
  el("f-conta-registrar-gasto")?.addEventListener("change",()=>{
   if(purchaseScheduleState)purchaseScheduleState.manualRegistration=true;
   onCat();
  });
  el("conta-recalcular-ciclo")?.addEventListener("click",()=>{
   if(purchaseScheduleState)purchaseScheduleState.manualDates=false;
   onCat();
  });
  for(const id of ["f-conta-dia","f-conta-inicio"]){
   el(id)?.addEventListener("input",()=>{
    if(purchaseScheduleState)purchaseScheduleState.manualDates=true;
    onCat();
   });
  }
  el("f-conta-total")?.addEventListener("input",onCat);
  el("f-conta-recorrente")?.addEventListener("change",onCat);
  el("f-conta-classe")?.addEventListener("change",onCat);
  el("f-conta-parcelas")?.addEventListener("input",onCat);
  el("btn-cadastrar-conta")?.addEventListener("click", () => {
    el("cadastro-conta")?.scrollIntoView({ block: "start", behavior: "smooth" });
    el("conta-form")?.querySelector("input")?.focus({ preventScroll: true });
  });
  atualizarFormConta();

  el("conta-cancel-edit")?.addEventListener("click", () => { limparFormConta(); mensalEditingWorkspace=null; setText("conta-msg", "Formulário limpo. Nenhuma alteração foi salva."); });
  form.addEventListener("submit", financeGuardSubmit(async (e) => {
    e.preventDefault();
    if(!appPronto||atualizando||el("conta-submit-btn")?.disabled)return;
    // Nova intenção é confirmação visual, não uma regra financeira.
    // Se o painel não carregou por completo, não assumir uma despesa recorrente.
    if(el("conta-intencao")&&!el("f-conta-edit-id")?.value&&!window.FinanceProgramadasUX?.confirmed()){
      setText("conta-msg","Escolha o tipo de despesa antes de salvar. Se o seletor não funcionar, atualize a página.");return;
    }
    const schedule=syncPurchaseSchedule();
    if(schedule.atCutoff&&!el("f-conta-confirmar-corte")?.checked){
     setText("conta-msg","Confira o mês da compra na fatura do banco e confirme antes de salvar.");return;
    }
    const descricao = el("f-conta-desc").value.trim();
    const total = manualEntryAmount(el("f-conta-total").value);
    const dia = Number(el("f-conta-dia").value);
    const categoria = el("f-conta-categoria").value;
    const classe=el("f-conta-classe").value;
    if(!["Única","Parcelado"].includes(categoria)||!["Fixa","Variável","Extra"].includes(classe)){
      setText("conta-msg","Confira a classe e a forma de cobrança da despesa.");return;
    }
    // "Parcelas" = quantas FALTAM (número da planilha). O valor da parcela
    // é fixo: na criação é total/restantes; na edição, preserva o valor
    // mensal já cadastrado (corrigir o restante não muda a parcela).
    const parcelas = categoria === "Parcelado" ? Number(el("f-conta-parcelas").value) : 1;
    const editId = el("f-conta-edit-id").value;
    const atual = editId ? contas.find((x) => x.id === editId) : null;
    const expenseCategory=el("f-conta-gasto-categoria")?.value||"";
    if(!validExpenseCategory(expenseCategory,atual?.categoria_gasto)){
      setText("conta-msg","Escolha a categoria do gasto (ou Outros, se for o caso).");return;
    }
    const inicio = el("f-conta-inicio").value;
    const forma=el("f-conta-forma")?.value||"",cardLabel=el("f-conta-pagamento").value.trim();
    const existingDetails=atual?paymentFields(atual):null;
    const preserveLegacy=Boolean(existingDetails&&existingDetails.forma_pagamento===forma&&existingDetails.conta_pagamento===cardLabel);
    if((!forma||!FORMAS_PAGAMENTO.includes(forma))&&!preserveLegacy){
      setText("conta-msg","Escolha a forma de pagamento. Não vou assumir a forma de uma despesa nova.");return;
    }
    const pickedCard=entryCardByLabel(cardLabel);
    if((forma==="Crédito"||forma==="Débito"&&cardLabel)&&!pickedCard&&!preserveLegacy){
      setText("conta-msg",forma==="Crédito"?"Crédito precisa de um cartão cadastrado neste espaço. Confira a opção em Cartões.":"Use uma conta deste espaço ou deixe o débito sem conta indicada.");return;
    }
    const registerPurchase=categoria==="Parcelado"&&!!el("f-conta-registrar-gasto")?.checked;
    const purchaseDate=registerPurchase?(atual?.data_gasto||el("f-conta-data-gasto")?.value):null;
    if (!descricao) { setText("conta-msg", "Informe a descrição da conta."); return; }
    if (!Number.isFinite(total) || total <= 0) { setText("conta-msg", "Informe um valor total válido maior que zero."); return; }
    if (!Number.isInteger(dia) || dia < 1 || dia > 31) { setText("conta-msg", "O dia do vencimento vai de 1 a 31."); return; }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(inicio)) { setText("conta-msg", "Informe o primeiro mês (AAAA-MM)."); return; }
    const scheduleDate=schedule.active?el("f-conta-data-gasto")?.value:purchaseDate;
    if((registerPurchase||schedule.active)&&(!manualEntryDate(scheduleDate)||scheduleDate.slice(0,7)>inicio)){
      setText("conta-msg","Informe a data do gasto. O primeiro mês de pagamento deve ser no mesmo mês do gasto ou depois.");return;
    }
    if(registerPurchase&&!atual?.compra_lancamento_id&&(!HAS_STORE||!Store._isRemote())){
      setText("conta-msg","Conecte-se para salvar a compra e suas parcelas juntas com segurança.");return;
    }
    const uid = (typeof Store !== "undefined" && Store.uid) || (typeof Auth !== "undefined" && Auth.getUserId && Auth.getUserId()) || null;
    const rawSplit=Number(el("f-conta-split").value);
    const splitPct=spaceTipo==="casal"&&Number.isFinite(rawSplit)?Math.min(100,Math.max(0,rawSplit)):50;
    if(FORMAS_PAGAMENTO.includes(el("f-conta-banco").value.trim())&&el("f-conta-banco").value.trim()!=="Outro"){setText("conta-msg","Informe o banco no campo Banco e selecione Pix, boleto ou cartão em Forma de pagamento.");return;}
    const isFixed=contaFixaNaoParcelada(atual)&&classe==="Fixa"&&categoria==="Única";
    const currentBase=Number(el("f-conta-total").dataset.editingAmount);
    const changedFixedAmount=isFixed&&Math.round(currentBase*100)!==Math.round(total*100);
    const effectiveMonth=isFixed?el("f-conta-fixa-vigencia")?.value:"";
    const revisesFixed=isFixed&&Boolean(changedFixedAmount||effectiveMonth);
    const hasFixedHistory=Boolean(Object.keys(atual?.valores_fixos_vigencias||{}).length);
    if((hasFixedHistory||revisesFixed)&&(!isFixed||inicio!==atual.inicio_mes)){
     setText("conta-msg","Preserve o tipo e o primeiro mês desta despesa para não alterar o histórico.");return;
    }
    if(revisesFixed&&(!validEntradaMonth(effectiveMonth)||effectiveMonth<atual.inicio_mes)){
     setText("conta-msg","Escolha o mês em Novo valor a partir de.");return;
    }
    if(revisesFixed&&total>999999999.99){setText("conta-msg","Informe um valor válido para o reajuste.");return;}
    const recorrente=Boolean(atual?.recorrencia_variavel_desde||el("f-conta-recorrente")?.checked);
    if(recorrente&&(categoria==="Parcelado"||classe==="Fixa")){setText("conta-msg","Não altere a despesa mensal variável para fixa ou parcelada.");return;}
    if(atual?.recorrencia_variavel_desde&&inicio!==atual.inicio_mes){setText("conta-msg","Preserve o primeiro mês para manter o histórico desta despesa.");return;}
    const nextInicio=addMonths(inicio,1),nextAtual=addMonths(currentMonth(),1);
    const vigencia=recorrente?(atual?.recorrencia_variavel_desde||(atual&&nextInicio<nextAtual?nextAtual:nextInicio)):null;
    const dados = {
      descricao,
      categoria_gasto: expenseCategory,
      classe,
      categoria,
      conta_pagamento: (forma==="Crédito"||forma==="Débito")&&pickedCard?pickedCard.nome:cardLabel,
      forma_pagamento: forma,
      banco: (forma==="Crédito"||forma==="Débito")&&pickedCard?pickedCard.banco||"":el("f-conta-banco").value.trim(),
      dia,
      valor_total: isFixed?atual.valor_total:Math.round(total * 100) / 100,
      ...(revisesFixed?{vigencia_fixa:{mes:effectiveMonth,valor:Math.round(total*100)/100}}:{}),
      parcelas:categoria==="Parcelado"?Math.max(1,parcelas-contasPag.filter(p=>p.conta_id===editId).length):1,
      parcelas_total:parcelas,
      valor_parcela:isFixed?atual.valor_parcela:categoria==="Parcelado"?Math.floor(Math.round(total*100)/parcelas)/100:Math.round(total*100)/100,
      split_user_id: spaceTipo === "casal" ? uid : null,
      split_pct: splitPct,
      inicio_mes: inicio,
      recorrencia_variavel_desde:vigencia,
      data_gasto:purchaseDate,
      compra_lancamento_id:atual?.compra_lancamento_id||null,
      ativa: categoria!=="Parcelado"||contasPag.filter(p=>p.conta_id===editId).length<parcelas,
    };
    if(!Number.isInteger(parcelas)||parcelas<1||parcelas>600||Math.round(total*100)<parcelas){setText("conta-msg","Informe de 1 a 600 parcelas e ao menos R$ 0,01 por parcela.");return;}
    if(atual&&contasPag.some(p=>p.conta_id===editId)&&(inicio!==atual.inicio_mes||categoria!==atual.categoria||(categoria==="Parcelado"&&parcelas<contasPag.filter(p=>p.conta_id===editId).length))){setText("conta-msg","Há baixas neste cadastro. Preserve o primeiro mês e o tipo, e não informe menos parcelas que as já pagas.");return;}
    const submit=el("conta-submit-btn");submit.disabled=true;
    const originalReady=appPronto,workspace=Store.space.workspaceId;
    const spaceButtons=[...document.querySelectorAll("[data-espaco]")],buttonStates=spaceButtons.map(b=>b.disabled);
    appPronto=false;spaceButtons.forEach(b=>b.disabled=true);
    try {
      let existing=contas;
      if(HAS_STORE&&Store._isRemote()){
        const client=await Store._ensureClient();
        const result=await client.from("contas").select("id,descricao,valor_parcela,valor_total,dia_vencimento,categoria,parcelas,inicio_mes,ativa").eq("workspace_id",workspace);
        if(result.error)throw result.error;
        existing=result.data||[];
      }
      if(Store.space.workspaceId!==workspace)throw new Error("O espaço mudou. Revise o cadastro novamente.");
      if(!confirmMonthlyDuplicates(dados,existing,editId||null)){
        setText("conta-msg","Não salvei a duplicação. O formulário continua preenchido para revisão.");return;
      }
      if(registerPurchase&&!atual?.compra_lancamento_id){
         const paymentName=normDesc(dados.conta_pagamento);
         const sameDayValue=expenseTx(allTx()).filter(t=>t.data===purchaseDate&&Math.round(t.valor*100)===Math.round(total*100));
         const compatible=t=>!paymentName||!normDesc(t.cartao)||normDesc(t.cartao)===paymentName;
         const matches=sameDayValue.filter(t=>compatible(t)&&String(t.local||"").trim().toLowerCase()===descricao.toLowerCase());
         const aliases=paymentName?sameDayValue.filter(t=>normDesc(t.cartao)===paymentName&&!matches.includes(t)):[];
         if(!matches.length&&aliases.length){
           const names=aliases.slice(0,3).map(t=>String(t.local||"sem descrição")).join(" · ");
           if(!confirm("Já tem gasto de mesmo valor, data e cartão no Histórico: "+names+". Se for a mesma compra, cancele e use a descrição do lançamento para vinculá-lo. Deseja continuar apenas se for outra compra?")){
             setText("conta-msg","Cadastro não salvo. Revise a compra existente no Histórico antes de continuar.");return;
           }
         }
        if(matches.length>1){setText("conta-msg","Há mais de um gasto com esse nome, data e valor. Confira os lançamentos no Histórico de gastos antes de cadastrar as parcelas.");return;}
        if(matches.length===1){
          if(!confirm("Este gasto já está registrado no Histórico de gastos: "+descricao+" — "+brl(total)+" em "+formatISODate(purchaseDate)+". Usar esse lançamento para as parcelas, sem criar outro gasto?")){
            setText("conta-msg","Nenhuma alteração salva. Revise o gasto antes de continuar.");return;
          }
          dados.compra_lancamento_id=matches[0].id;
        }
      }
      const createsLinkedExpense=registerPurchase&&!dados.compra_lancamento_id;
      if(createsLinkedExpense){
       await assertNewExpenseCard(pickedCard,forma,Boolean(cardLabel),entryCardPolicyScope());
      }
      if(Store.space.workspaceId!==workspace)throw new Error("O espaço mudou. Revise o cadastro novamente.");
      if(editId){await persistContaUpdate(editId,dados);setText("conta-msg","Despesa mensal atualizada. Os pagamentos anteriores foram preservados.");}
      else {await persistContaAdd(dados);setText("conta-msg","Despesa mensal cadastrada. Ela já aparece em Contas a pagar.");}
      if(HAS_STORE){
        Store.fixas=await Store._loadFixasFor(Store.space);fixas=Store.fixas;
        if(registerPurchase){
          try{syncStoreData(await Store.refreshAll());}
          catch{setText("conta-msg","Cadastro salvo. Atualize a tela para conferir o gasto e as parcelas antes de cadastrar novamente.");limparFormConta();render();return;}
          setText("conta-msg","Gasto registrado em "+monthName(purchaseDate.slice(0,7))+"; parcelas a partir de "+monthName(inicio)+". O valor não será contado novamente nas baixas.");
        }
      }
      limparFormConta();render();
    }catch(err){setText("conta-msg","Não foi possível salvar: "+(err.message||"Confira a conexão."));}
    finally{submit.disabled=false;appPronto=originalReady;spaceButtons.forEach((b,i)=>b.disabled=buttonStates[i]);}

  }));
  }
  el("bills-payment-filter")?.addEventListener("change",renderContas);
  el("btn-mes-ant")?.addEventListener("click", () => { contasMes = addMonths(contasMes, -1); render(); });
  el("btn-mes-prox")?.addEventListener("click", () => { contasMes = addMonths(contasMes, 1); render(); });
  el("btn-mes-atual")?.addEventListener("click", () => { contasMes = currentMonth(); render(); });
  const eForm = el("entrada-form");
  if (eForm) {
    el("f-entrada-mes-exibicao")?.addEventListener("change",renderEntradas);
    el("f-entrada-vigencia")?.addEventListener("input",updateEntradaVigenciaHint);
    el("entrada-cancel")?.addEventListener("click",()=>{limparFormEntrada();setText("entrada-msg","Formulário limpo. Nenhuma alteração foi salva.");});
    eForm.addEventListener("submit", financeGuardSubmit(async (e) => {
      e.preventDefault();
      if(spaceTipo!=="pessoal"){setText("entrada-msg","Cadastre suas entradas no espaço Pessoal.");return;}
      const descricao = el("f-entrada-desc").value.trim();
      const valor = parseValor(el("f-entrada-valor").value);
      const diaRaw = el("f-entrada-dia").value.trim();
      const dia = diaRaw === "" ? null : Number(diaRaw);
      if (!descricao) { setText("entrada-msg", "Informe a descrição da entrada."); return; }
      if (!Number.isFinite(valor) || valor <= 0) { setText("entrada-msg", "Informe um valor válido maior que zero."); return; }
      if (dia !== null && (!Number.isFinite(dia) || dia < 1 || dia > 31)) { setText("entrada-msg", "O dia do recebimento vai de 1 a 31 (ou deixe vazio)."); return; }
      const dados = { descricao, valor: Math.round(valor * 100) / 100, dia, pessoa: el("f-entrada-pessoa")?.value || "" };
      const editId = el("f-entrada-edit-id").value,mes=el("f-entrada-vigencia").value;
      if(!validEntradaMonth(mes)){setText("entrada-msg","Escolha o mês em A partir de.");return;}
      if (editId) {
        await persistEntradaUpdate(editId, {...dados,vigencia:mes});
        setText("entrada-msg", `Entrada "${descricao}" atualizada a partir de ${monthName(mes)}. Os meses anteriores não mudaram.`);
      } else {
        await persistEntradaAdd({...dados,inicio_mes:mes});
        setText("entrada-msg", `Entrada "${descricao}" adicionada.`);
      }
      limparFormEntrada();
      el("f-entrada-mes-exibicao").value=mes;
      render();
    }));
  }
}

/* ---------- Persistência de Contas/Entradas (com fallback local) ---------- */
async function persistContaAdd(conta) {
  if (HAS_STORE) { contas = await Store.addConta(conta); syncContasFromStore(); return contas; }
  const item = { ...conta, id: `conta-${Date.now()}`, espaco: spaceTipo };
  contas = [...contas, item];
  const all = lsGet(LS_CONTAS_FALLBACK, []).filter((c) => (c.espaco || "casal") !== spaceTipo);
  lsSet(LS_CONTAS_FALLBACK, [...all, ...contas]);
  return contas;
}
async function persistContaUpdate(id, patch) {
  if (HAS_STORE) { contas = await Store.updateConta(id, patch); syncContasFromStore(); return contas; }
  const {vigencia_fixa:revision,...fields}=patch;
  contas = contas.map(c=>{
   if(c.id!==id)return c;
   if(revision)return {...c,...fields,valor_total:c.valor_total,valor_parcela:c.valor_parcela,valores_fixos_vigencias:{...c.valores_fixos_vigencias,[revision.mes]:revision.valor}};
   return {...c,...fields};
  });
  const all = lsGet(LS_CONTAS_FALLBACK, []).filter((c) => (c.espaco || "casal") !== spaceTipo);
  lsSet(LS_CONTAS_FALLBACK, [...all, ...contas]);
  return contas;
}
async function persistContaRemove(id) {
  if (HAS_STORE) { contas = await Store.removeConta(id); syncContasFromStore(); return contas; }
  contas = contas.filter((c) => c.id !== id);
  contasPag = contasPag.filter((p) => p.conta_id !== id);
  const all = lsGet(LS_CONTAS_FALLBACK, []).filter((c) => (c.espaco || "casal") !== spaceTipo);
  lsSet(LS_CONTAS_FALLBACK, [...all, ...contas]);
  return contas;
}
// Consumo/devolução de parcela no modo local (sem Store) — espelha
// Store.darBaixa/desfazerBaixa. "Parcelas" = quantas faltam: a baixa
// consome 1; zerou, vira Quitada. Desfazer devolve 1, exceto o padrão
// repetitivo Fixa de 1 parcela, que nunca consome.
function aplicarBaixaLocal(conta, mes, desfazer) {
  if (!conta) return;
  let mudou = false;
  if (conta.categoria === "Parcelado") {
    if (desfazer) {
      if (conta.ativa === false) {
        if (Number(conta.parcelas) === 0) conta.parcelas = 1; // última parcela de volta
        conta.ativa = true;
        mudou = true;
      } else if (!(conta.classe === "Fixa" && Number(conta.parcelas) <= 1)) {
        conta.parcelas = Number(conta.parcelas) + 1;
        mudou = true;
      }
    } else if (Number(conta.parcelas) > 1) {
      conta.parcelas = Math.max(0, Number(conta.parcelas) - 1);
      mudou = true;
    } else if (mes === (conta.inicio_mes || mes)) {
      // 1 parcela no mês de início: avulsa de 1x (não Fixa quita;
      // Fixa repete todo mês e não consome nada).
      if (conta.classe !== "Fixa") { conta.ativa = false; mudou = true; }
    } else {
      // Última parcela de uma parcelada (começou em mês anterior).

      conta.ativa = false;
      mudou = true;
    }
  } else if (desfazer) {
    if (conta.ativa === false) { conta.ativa = true; mudou = true; }
  } else if (conta.classe !== "Fixa" && mes === (conta.inicio_mes || mes)) {
    conta.ativa = false; // avulsa (Única) paga no mês de início
    mudou = true;
  }
  if (mudou) {
    const all = lsGet(LS_CONTAS_FALLBACK, []).filter((c) => (c.espaco || "casal") !== spaceTipo);
    lsSet(LS_CONTAS_FALLBACK, [...all, ...contas]);
  }
}
async function persistBaixa(contaId, mes) {
  if (HAS_STORE) { contasPag = await Store.darBaixa(contaId, mes); syncContasFromStore(); return contasPag; }
  if (contasPag.some((p) => p.conta_id === contaId && p.mes === mes)) return contasPag;
  contasPag = [...contasPag, { conta_id: contaId, mes, pago_em: new Date().toISOString(), espaco: spaceTipo }];
  aplicarBaixaLocal(contas.find((c) => c.id === contaId), mes, false);
  const all = lsGet(LS_CONTAS_PAG_FALLBACK, []).filter((p) => (p.espaco || "casal") !== spaceTipo);
  lsSet(LS_CONTAS_PAG_FALLBACK, [...all, ...contasPag]);
  return contasPag;
}
async function persistDesfazerBaixa(contaId, mes) {
  if (HAS_STORE) { contasPag = await Store.desfazerBaixa(contaId, mes); syncContasFromStore(); return contasPag; }
  contasPag = contasPag.filter((p) => !(p.conta_id === contaId && p.mes === mes));
  aplicarBaixaLocal(contas.find((c) => c.id === contaId), mes, true);
  const all = lsGet(LS_CONTAS_PAG_FALLBACK, []).filter((p) => (p.espaco || "casal") !== spaceTipo);
  lsSet(LS_CONTAS_PAG_FALLBACK, [...all, ...contasPag]);
  return contasPag;
}

// ---------- Baixa automática ----------
// Quando um gasto é lançado (no app ou no bot), o app procura uma conta
// na aba Contas que seja aquele gasto — e marca a conta como paga sozinha.
// Só valem as contas da aba Contas (fixas ou parceladas): gasto variável
// do dia a dia nunca é candidato, porque a busca só olha a tabela contas.
// Regras: mesmo espaço, mesmo mês do gasto, valor igual até o centavo e
// descrição igual (ou uma contém a outra, palavra a palavra). Tem que
// casar com UMA conta só: zero ou mais de uma, não faz nada — aí a baixa
// é manual, em Contas.
function descricaoCasaCom(descGasto, descConta) {
  const g = normDesc(descGasto);
  const c = normDesc(descConta);
  if (!g || !c) return false;
  if (g === c || g.includes(c) || c.includes(g)) return true;
  const palavrasG = new Set(g.split(" ").filter((w) => w.length > 2));
  const palavrasC = c.split(" ").filter((w) => w.length > 2);
  return palavrasC.length > 0 && palavrasC.every((w) => palavrasG.has(w));
}
// A conta vale naquele mês para a baixa automática: a partir do início;
// avulsa (categoria Única, não Fixa) só no mês de início; parcelada
// (categoria crua Parcelado, mesmo com 1 restante) enquanto ainda
// faltar parcela (ativa) — a última parcela pode ser paga com atraso.
function contaValeNoMesAuto(conta, mes) {
  if (!conta || conta.ativa === false) return false;
  const inicio = conta.inicio_mes || mes;
  if (mes < inicio) return false;
  if (conta.categoria === "Parcelado" && Number(conta.parcelas) <= 0) return false;
  if (conta.categoria !== "Parcelado" && conta.classe !== "Fixa" && mes !== inicio) return false;
  return true;
}
// Encontra a ÚNICA conta que casa com o lançamento; zero ou mais de uma → null.
function encontrarContaParaBaixa(tx, listaContas, pagamentos) {
  const mes = monthOfDate(tx.data);
  const candidatos = (listaContas || []).filter((c) =>
    contaValeNoMesAuto(c, mes) &&
    Math.round(Number(tx.valor) * 100) === Math.round(Number(c.valor_parcela) * 100) &&
    descricaoCasaCom(tx.local, c.descricao) &&
    !(pagamentos || []).some((p) => p.conta_id === c.id && p.mes === mes)
  );
  return candidatos.length === 1 ? candidatos[0] : null;
}
// Tenta a baixa automática de um lançamento recém-salvo. Devolve a conta
// baixada ou null. Nunca cria lançamento e nunca baixa duas vezes no mês:
// persistBaixa/Store.darBaixa já são idempotentes por (conta, mês).
function accountCandidatesForExpense(tx,accounts,payments){
 const norm=v=>String(v||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\s+/g," ").trim();
 const mes=monthOfDate(tx.data);
 return accounts.filter(c=>c.compra_lancamento_id!==tx.id&&contaNoMes(c,mes,payments,currentMonth()).visivel &&
  Math.round(Number(tx.valor)*100)===Math.round(valorContaNoMes(c,mes)*100) && norm(tx.local)===norm(c.descricao));
}
function askAccountForExpense(tx,candidates,payments){
 return new Promise(resolve=>{
  const dialog=document.createElement("dialog");dialog.setAttribute("aria-label","Este gasto paga uma conta?");
  dialog.style.cssText="width:min(520px,calc(100vw - 32px));max-height:85vh;overflow:auto;box-sizing:border-box;border:1px solid #ddd;border-radius:16px;padding:24px";
  const title=document.createElement("h2");title.textContent="Este gasto paga uma conta?";
  const note=document.createElement("p");note.textContent="O gasto "+tx.local+" de "+brl(tx.valor)+" já foi salvo. Encontramos conta(s) com o mesmo nome e valor em "+monthName(monthOfDate(tx.data))+". Escolha para evitar contar o pagamento duas vezes.";
  dialog.append(title,note);
  const finish=value=>{dialog.close();dialog.remove();resolve(value);};
  for(const c of candidates){
   const paid=payments.some(p=>p.conta_id===c.id&&p.mes===monthOfDate(tx.data));
   const b=document.createElement("button");b.type="button";b.className="btn-ghost";b.style.cssText="display:block;width:100%;white-space:normal;margin:10px 0;min-height:44px";
   b.textContent="É o pagamento de "+c.descricao+(paid?" (já com baixa)":" — confirmar baixa");b.addEventListener("click",()=>finish(c));dialog.append(b);
  }
  const other=document.createElement("button");other.type="button";other.className="btn-ghost";other.textContent="É outro gasto";other.style.cssText="white-space:normal;margin:8px 8px 0 0";other.addEventListener("click",()=>finish("different"));
  const later=document.createElement("button");later.type="button";later.className="btn-link";later.textContent="Revisar depois";later.addEventListener("click",()=>finish(null));
  dialog.append(other,later);dialog.addEventListener("cancel",e=>{e.preventDefault();finish(null);});
  document.body.append(dialog);dialog.showModal();
 });
}
async function confirmarContaDoGasto(tx){
 if(!tx||tx.kind==="internal_transfer"||Store.status==="offline")return null;
 const workspace=Store.space.workspaceId;
 try{
  await Store.loadContasAll();syncContasFromStore();
  const candidates=accountCandidatesForExpense(tx,contas,contasPag);if(!candidates.length)return null;
  const choice=await askAccountForExpense(tx,candidates,contasPag);
  if(!choice)return null;
  if(Store.space.workspaceId!==workspace)throw new Error("O espaço mudou. Revise a conta no espaço original.");
  const mes=monthOfDate(tx.data);
  for(const c of candidates)await saveAccountDecision(c.id,mes,choice==="different"||choice.id!==c.id,tx.id);
  if(choice==="different"){render();return null;}
  if(!contasPag.some(p=>p.conta_id===choice.id&&p.mes===mes))await persistBaixa(choice.id,mes);
  render();return Store.status==="offline"?null:choice;
 }catch(error){console.warn("Gasto salvo; vínculo da conta aguarda revisão:",error);alert("O gasto foi salvo. Não foi possível confirmar a baixa da conta. Confira em Contas a pagar.");return null;}
}
async function persistEntradaAdd(entrada) {
  if (HAS_STORE) { entradas = await Store.addEntrada(entrada); syncContasFromStore(); return entradas; }
  const item = { ...entrada, id: `entrada-${Date.now()}`, espaco: spaceTipo };
  entradas = [...entradas, item];
  const all = lsGet(LS_ENTRADAS_FALLBACK, []).filter((e) => (e.espaco || "casal") !== spaceTipo);
  lsSet(LS_ENTRADAS_FALLBACK, [...all, ...entradas]);
  return entradas;
}
async function persistEntradaUpdate(id, patch) {
  if (HAS_STORE) { entradas = await Store.updateEntrada(id, patch); syncContasFromStore(); return entradas; }
  const {vigencia,...fields}=patch;
  const entry=entradas.find(e=>e.id===id);
  if(!entry||!validEntradaMonth(vigencia)||(entry.inicio_mes&&vigencia<entry.inicio_mes))throw new Error("Escolha um mês a partir do início da entrada.");
  entradas = entradas.map((e) => (e.id === id ? {...e,vigencias:{...e.vigencias,[vigencia]:fields}} : e));
  const all = lsGet(LS_ENTRADAS_FALLBACK, []).filter((e) => (e.espaco || "casal") !== spaceTipo);
  lsSet(LS_ENTRADAS_FALLBACK, [...all, ...entradas]);
  return entradas;
}
async function persistEntradaRemove(id) {
  if (HAS_STORE) { entradas = await Store.removeEntrada(id); syncContasFromStore(); return entradas; }
  entradas = entradas.filter((e) => e.id !== id);
  const all = lsGet(LS_ENTRADAS_FALLBACK, []).filter((e) => (e.espaco || "casal") !== spaceTipo);
  lsSet(LS_ENTRADAS_FALLBACK, [...all, ...entradas]);
  return entradas;
}

/* ---------- Relatório mensal ---------- */
// A lista histórica não é uma lista global: só a leitura concluída do
// espaço autenticado pode habilitá-la. Não reaproveita cache nem fallback.
let reportMonthProof=null,reportMonthPending=null,reportMonthInitialRequest=null,reportMonthUiReady=false;
function reportMonthTarget(tipo){
  if(!HAS_STORE||!HAS_AUTH||!Auth.isEnabled()||!["pessoal","casal"].includes(tipo))return null;
  const uid=Auth.getUserId(),spaces=Store.spaces;
  if(!uid||Store.uid!==uid||Auth._privatePageClosed||Auth._signOutPending||!Array.isArray(spaces))return null;
  const targets=spaces.filter(s=>s?.tipo===tipo&&s.workspaceId&&!String(s.workspaceId).startsWith("local-"));
  if(targets.length!==1)return null;
  const workspace=targets[0].workspaceId;
  if(tipo==="pessoal"&&workspace!==uid)return null;
  return JSON.stringify([uid,workspace,tipo]);
}
function reportMonthBinding(){
  if(document.hidden||navigator.onLine===false||!HAS_STORE||Store.status!=="sync"||Store._readFailed)return null;
  const target=reportMonthTarget(spaceTipo);
  if(!target||Store.space?.tipo!==spaceTipo||JSON.parse(target)[1]!==Store.space.workspaceId)return null;
  const sameWorkspace=list=>Array.isArray(list)&&list.every(row=>row&&row.workspace_id===Store.space.workspaceId);
  if(!sameWorkspace(novos)||!sameWorkspace(contas)||novos!==Store.novos||contas!==Store.contas||contasPag!==Store.contasPag)return null;
  const ids=new Set(contas.map(c=>c.id));
  if(!Array.isArray(contasPag)||!contasPag.every(p=>p&&ids.has(p.conta_id)))return null;
  return target;
}
function readReportMonthProof(){
  const p=reportMonthProof;
  if(!p||p.epoch!==reportOrganizationEpoch||p.binding!==reportMonthBinding()||
    p.novos!==novos||p.contas!==contas||p.pag!==contasPag)return null;
  return p;
}
function reportHistoricalMonths(){
  return [...new Set([
    ...expenseTx(allTx()).map(t=>typeof t.data==="string"?monthOfDate(t.data):null),
    ...contas.map(c=>c.inicio_mes),...contasPag.map(p=>p.mes)
  ].filter(m=>typeof m==="string"&&validEntradaMonth(m)))];
}
function reportAvailableMonths(proof){
  return [...new Set([
    currentMonth(),...proof.months,
    ...Array.from({length:25},(_,i)=>addMonths(currentMonth(),i-12))
  ].filter(validEntradaMonth))].sort().reverse();
}
function syncReportMonthNavigation(sel){
  for(const [id,offset] of [["report-month-prev",1],["report-month-next",-1]]){
    const button=el(id),option=sel.options[sel.selectedIndex+offset];
    if(!button)continue;
    button.disabled=sel.disabled||!option;
    button.title=button.disabled?"":option.textContent;
  }
  const now=el("report-month-now");if(now)now.disabled=sel.disabled;
}
function updateReportMonthUrl(){
  const url=new URL(location.href);
  if(reportMonthUiReady&&readReportMonthProof())url.searchParams.set("mes",reportMes);
  else url.searchParams.delete("mes");
  if(url.href!==location.href)try{history.replaceState(history.state,"",url);}catch{/* seletor continua disponível */}
}
function clearReportMonthOptions(){
  const sel=el("f-mes-rel");if(!sel)return;
  reportMes=currentMonth();
  delete sel.dataset.months;
  sel.replaceChildren(new Option("Atualize os dados",reportMes));
  sel.disabled=true;sel.title="Atualize os dados para escolher outro mês.";syncReportMonthNavigation(sel);
  updateReportMonthUrl();
  // Retire também o período histórico dos rótulos/links do relatório.
  setText("rel-mes-titulo","Relatório — atualize os dados");
  for(const id of ["report-open-commitments","report-open-accounts"]){
    const link=el(id);if(link){link.removeAttribute("href");link.setAttribute("aria-disabled","true");}
  }
}
function revokeReportMonthProof(){
  if(!el("f-mes-rel"))return;
  reportMonthProof=null;reportMonthPending=null;reportMonthInitialRequest=null;
  clearReportMonthOptions();
}
function beginReportMonthRead(kind,tipo=null){
  if(!el("f-mes-rel"))return null;
  const prior=readReportMonthProof(),selected=reportMes;
  const requested=kind==="initial"?new URLSearchParams(location.search).get("mes"):kind==="refresh"&&prior?selected:null;
  const uid=HAS_AUTH&&Auth.isEnabled()?Auth.getUserId():null;
  const target=kind==="initial"?null:reportMonthTarget(tipo);
  invalidateReportOrganization();
  const op={kind,uid,target,epoch:reportOrganizationEpoch,requested};
  reportMonthPending=op;
  return op;
}
function finishReportMonthRead(op,result){
  if(!op||op!==reportMonthPending||op.epoch!==reportOrganizationEpoch)return false;
  reportMonthPending=null;
  const binding=reportMonthBinding();
  const correctResult=op.kind==="initial"?result===novos:result?.novos===novos&&result.contas===contas&&result.contasPag===contasPag;
  if(!binding||!op.uid||op.uid!==Auth.getUserId()||!correctResult||(op.kind!=="initial"&&op.target!==binding)){
    invalidateReportOrganization();return false;
  }
  markReportOrganizationFresh(binding,op.epoch);
  if(reportOrganizationNeedsSync){revokeReportMonthProof();return false;}
  reportMonthProof={binding,epoch:op.epoch,novos,contas,pag:contasPag,months:Object.freeze(reportHistoricalMonths())};
  reportMonthInitialRequest=op.requested;
  if(reportMonthUiReady){
    syncReportMonthOptions(reportMonthInitialRequest);
    reportMonthInitialRequest=null;
    updateReportMonthUrl();
  }
  return true;
}
function failReportMonthRead(op){
  if(op&&op===reportMonthPending)invalidateReportOrganization();
}
function syncReportMonthOptions(requested){
  const sel=el("f-mes-rel");if(!sel)return false;
  if(!reportMonthUiReady){clearReportMonthOptions();return false;}
  const proof=readReportMonthProof();
  if(!proof){
    if(reportMonthProof)invalidateReportOrganization();else clearReportMonthOptions();
    return false;
  }
  const months=reportAvailableMonths(proof),signature=months.join(",");
  if(sel.dataset.months!==signature){
    sel.replaceChildren(...months.map(m=>new Option(monthName(m),m)));
    sel.dataset.months=signature;
  }
  sel.disabled=false;sel.title="";
  sel.value=months.includes(requested)?requested:currentMonth();
  reportMes=sel.value;
  syncReportMonthNavigation(sel);
  return true;
}
let reportMonthWatchInstalled=false;
function watchReportMonthProof(){
  if(reportMonthWatchInstalled||!el("f-mes-rel"))return;
  reportMonthWatchInstalled=true;
  document.addEventListener("visibilitychange",()=>{if(document.hidden)invalidateReportOrganization();else showReportOrganizationRefreshNotice();});
  window.addEventListener("pagehide",invalidateReportOrganization);
  window.addEventListener("pageshow",event=>{if(event.persisted){invalidateReportOrganization();showReportOrganizationRefreshNotice();}});
  window.addEventListener("offline",invalidateReportOrganization);
  window.addEventListener("storage",event=>{if(event.key===null||event.key?.startsWith("sb-"))invalidateReportOrganization();});
  el("btn-sair")?.addEventListener("click",invalidateReportOrganization,{capture:true});
  document.querySelector(".finance-header-signout")?.addEventListener("click",invalidateReportOrganization,{capture:true});
  if(HAS_STORE)Store.onStatusChange?.(status=>{
    if(["offline","error","partial","local"].includes(status)||(reportMonthProof&&!readReportMonthProof()))invalidateReportOrganization();
  });
  // A sessão do SDK pode mudar sem passar pelo botão de saída.
  if(HAS_AUTH&&Auth._client?.auth?.onAuthStateChange)Auth._client.auth.onAuthStateChange((event,session)=>{
    const uid=session?.user?.id;
    if(event==="SIGNED_OUT"||uid!==Auth.getUserId()||
      (reportMonthProof&&!readReportMonthProof())||
      (reportMonthPending&&uid!==reportMonthPending.uid))invalidateReportOrganization();
  });
}
function initReport() {
  const sel = el("f-mes-rel");
  if (!sel) return;
  watchReportMonthProof();
  reportMonthUiReady=true;
  syncReportMonthOptions(reportMonthInitialRequest??reportMes);
  reportMonthInitialRequest=null;
  updateReportMonthUrl();
  void carregarMembrosCasal().then(()=>{if(typeof renderCoupleSummary==="function")renderCoupleSummary();});
  function showMonth(){
    if(!syncReportMonthOptions(sel.value))return;
    updateReportMonthUrl();
    render();
    if(typeof renderCoupleSummary==="function")renderCoupleSummary();
  }
  sel.addEventListener("change",showMonth);
  sel.addEventListener("focus",()=>syncReportMonthOptions(reportMes));
  sel.addEventListener("pointerdown",()=>syncReportMonthOptions(reportMes));
  function stepMonth(buttonId,offset){
    el(buttonId)?.addEventListener("click",()=>{
      const option=sel.options[sel.selectedIndex+offset];
      if(option){sel.value=option.value;showMonth();}
    });
  }
  stepMonth("report-month-prev",1);
  stepMonth("report-month-next",-1);
  el("report-month-now")?.addEventListener("click",()=>{if(syncReportMonthOptions(currentMonth()))showMonth();});
  el("report-clear-filters")?.addEventListener("click",()=>{
    for(const [id] of REPORT_EXPENSE_FILTERS) if(el(id))el(id).value="";
    render();
    el("report-filters-summary")?.focus();
  });
  el("report-clear-category")?.addEventListener("click",clearReportCategoryFromDetail);
  syncReportMonthNavigation(sel);
}

function clearReportCategoryFromDetail(){
  const select=el("dash-categoria");
  if(!select?.value)return;
  select.value="";
  render();
  const title=el("report-categories-title");
  title?.focus({preventScroll:true});
  title?.scrollIntoView({block:"start"});
}

function reportCategoryChanges(current,previous){
 const totals=items=>{const out=new Map();for(const t of items){const key=t.categoria||"Outros";out.set(key,(out.get(key)||0)+Number(t.valor||0));}return out;};
 const now=totals(current),before=totals(previous);
 return [...new Set([...now.keys(),...before.keys()])].map(category=>({category,current:now.get(category)||0,previous:before.get(category)||0,change:arredondar((now.get(category)||0)-(before.get(category)||0))})).filter(r=>Math.abs(r.change)>=.01).sort((a,b)=>Math.abs(b.change)-Math.abs(a.change)||a.category.localeCompare(b.category,"pt-BR"));
}
function renderReportComparison(current,previous,total,totalAnt){
 const diff=arredondar(total-totalAnt),direction=diff>0?"up":diff<0?"down":"same",value=el("report-change-value"),note=el("report-change-note");
 if(value){value.textContent=(diff>0?"+ ":diff<0?"− ":"")+brl(Math.abs(diff));value.dataset.direction=direction;}
 if(note)note.textContent=totalAnt>0?(diff===0?"Sem variação":Math.abs(diff/totalAnt*100).toLocaleString("pt-BR",{maximumFractionDigits:1})+"% de "+(diff>0?"aumento":"redução"))+" em relação ao mês anterior":"Sem base de valor no mês anterior para calcular percentual";
 const host=el("report-category-changes"),more=el("report-category-changes-more"),remaining=el("report-category-changes-remaining"),summary=el("report-category-changes-more-summary");
 if(more){more.hidden=true;more.open=false;}
 if(remaining)remaining.replaceChildren();
 if(summary)summary.textContent="Outras categorias";
 if(!host)return;
 const changes=reportCategoryChanges(current,previous);
 const visibleChanges=changes.slice(0,6),extraChanges=changes.slice(6),scope=el("report-category-changes-scope");
 const canShowMore=Boolean(extraChanges.length&&more&&remaining&&summary);
 if(scope)scope.textContent=canShowMore
  ? "6 maiores de "+changes.length+" categorias com variação, pela diferença em reais (aumento ou redução). As demais estão abaixo."
  : changes.length
  ? "Mostrando "+visibleChanges.length+" de "+changes.length+" "+(changes.length===1?"categoria":"categorias")+" com variação, pela maior diferença em reais (aumento ou redução)."
  : "Comparação com o mês anterior, no recorte atual.";
 const row=r=>'<li class="report-change-row"><div><h3>'+fixaEscape(r.category)+'</h3><p>'+brl(r.previous)+' → '+brl(r.current)+'</p></div><div class="report-change-amount" data-direction="'+(r.change>0?"up":"down")+'"><strong>'+(r.change>0?"+ ":"− ")+brl(Math.abs(r.change))+'</strong><span>'+(r.previous>0?Math.abs(r.change/r.previous*100).toLocaleString('pt-BR',{maximumFractionDigits:1})+'% de '+(r.change>0?'aumento':'redução'):'Sem base anterior')+'</span></div></li>';
 host.innerHTML=visibleChanges.map(row).join("")||'<li class="report-change-empty">Nenhuma variação de valor entre as categorias destes dois meses.</li>';
 if(canShowMore){
  remaining.innerHTML=extraChanges.map(row).join("");
  summary.textContent="Mais "+extraChanges.length+" "+(extraChanges.length===1?"categoria":"categorias");
  more.hidden=false;
 }
}

const REPORT_EXPENSE_FILTERS = [["dash-categoria","categoria"],["dash-pagamento","pagamento"],["dash-cartao","cartao"],["dash-pessoa","pessoa"]];
function reportFilterValue(t,key){
  return String(t[key]||({categoria:"Outros",pagamento:"Não informado",cartao:"Sem cartão ou conta informada"}[key]||""));
}
function reportActiveFilters() {
  if(!el("dashboard-filters"))return [];
  return REPORT_EXPENSE_FILTERS.flatMap(([id,key])=>{
    const select=el(id);
    if(key==="pessoa" && document.body.dataset.page==="relatorio" && spaceTipo!=="casal")return [];
    return select?.value ? [{key,value:select.value,label:select.selectedOptions[0]?.textContent||select.value}] : [];
  });
}
function reportFilteredTransactions(all,filters=reportActiveFilters()) {
  return all.filter(t=>filters.every(({key,value})=>reportFilterValue(t,key)===value));
}
function renderReportFilterState(filters,unfilteredMonthCount,filteredMonthCount){
  const detail=filters.map(({label})=>label).join(" · ");
  const status=el("report-active-filters"),clear=el("report-clear-filters");
  if(status){
    const label=filters.length ? "Em uso: "+detail : "";
    if(status.textContent!==label) status.textContent=label;
  }
  if(clear)clear.hidden=!filters.length;
  const notice=el("report-empty-notice");
  if(notice){
    const message=filteredMonthCount ? "" : unfilteredMonthCount
      ? "Nenhum gasto corresponde a esses filtros. Limpe ou ajuste os filtros para ver outros lançamentos."
      : "Ainda não há gastos lançados em "+monthName(reportMes)+" neste espaço.";
    if(notice.textContent!==message)notice.textContent=message;
    notice.hidden=!message;
  }
  const comparison=el("report-comparison-scope");
  if(comparison){
    comparison.hidden=!filters.length;
    const message=filters.length ? "A comparação usa os mesmos filtros de gastos nos dois meses." : "";
    if(comparison.textContent!==message)comparison.textContent=message;
  }
}

function syncReportFilterOptions(all) {
  const base=[
    ["dash-categoria","categoria","Todas as categorias",CATEGORIAS],
    ["dash-pagamento","pagamento","Todos os pagamentos",PAGAMENTOS],
    ["dash-cartao","cartao","Todos os cartões e contas",[]],
    ["dash-pessoa","pessoa","Todas as pessoas",nomesDoEspaco]
  ];
  for(const [id,key,label,known] of base){
    const select=el(id);if(!select)continue;
    const values=[...new Set([...known,...all.map(t=>reportFilterValue(t,key)).filter(Boolean)])].sort((a,b)=>a.localeCompare(b,"pt-BR"));
    const sig=JSON.stringify(values);
    if(key==="pessoa" && document.body.dataset.page==="relatorio" && spaceTipo!=="casal")select.value="";
    if(select.dataset.options===sig)continue;
    const previous=select.value;
    select.replaceChildren(new Option(label,""),...values.map(v=>new Option(v,v)));
    select.value=values.includes(previous)?previous:"";
    select.dataset.options=sig;
  }
}

// Apenas leitura: cada movimento do ledger já deduplicado aparece uma vez.
function reportDetailRows(items,order="recent"){
 const grouped=new Map();
 items.forEach((t,i)=>{
   const key=t._movement_id||t.id||"row:"+i;
   const prior=grouped.get(key),amount=Number(t.valor||0);
   if(prior){prior.valor+=amount;return;}
   grouped.set(key,{...t,valor:amount});
 });
 const rows=[...grouped.values()];
 // A competência das baixas virtuais não representa dia/hora de pagamento.
 // Em um mesmo dia, movimentos reais seguem a ordem cronológica do Histórico.
 const byDate=(a,b)=>String(b.data).localeCompare(String(a.data));
 const recent=(a,b)=>byDate(a,b)
   || Number(Boolean(a._paymentVirtual))-Number(Boolean(b._paymentVirtual))
   || (!a._paymentVirtual&&!b._paymentVirtual?sortTxDesc(a,b):0)
   || b.valor-a.valor;
 return rows.sort(order==="amount"?(a,b)=>b.valor-a.valor||byDate(a,b):recent);
}
function renderReportDetail(items,total,filters){
 const categories=el("report-category-breakdown"),list=el("report-detail-list");
 if(!categories||!list)return;
 const categoryRows=sumBy(items,t=>reportFilterValue(t,"categoria"));
 const activeCategory=filters.find(f=>f.key==="categoria");
 const categoryContext=el("report-detail-category-context"),categoryLabel=el("report-detail-category-label");
 if(categoryContext)categoryContext.hidden=!activeCategory;
 if(categoryLabel)categoryLabel.textContent=activeCategory?"Categoria filtrada: "+activeCategory.label:"";
 categories.replaceChildren(...categoryRows.map(([category,value])=>{
   const item=document.createElement("li"),button=document.createElement("button");
   button.type="button";button.className="report-category-row";
   const top=document.createElement("span"),name=document.createElement("strong"),amount=document.createElement("strong");
   top.className="report-category-line";name.textContent=category;amount.textContent=brl(value);
   top.append(name,amount);
   const meter=document.createElement("span"),fill=document.createElement("span"),percent=document.createElement("small");
   meter.className="report-category-meter";meter.setAttribute("aria-hidden","true");
   const pct=total?value/total*100:0;fill.style.width=Math.max(0,Math.min(100,pct))+"%";meter.append(fill);
   percent.textContent=pct.toLocaleString("pt-BR",{maximumFractionDigits:1})+"% dos gastos filtrados";
   button.append(top,meter,percent);button.setAttribute("aria-label","Ver gastos de "+category+" — "+brl(value));
   button.addEventListener("click",()=>{
     const select=el("dash-categoria");if(!select)return;
     select.value=category;render();el("report-details-title")?.focus({preventScroll:true});el("report-details-title")?.scrollIntoView({block:"start"});
   });
   item.append(button);return item;
 }));
 if(!categoryRows.length){const li=document.createElement("li");li.className="muted";li.textContent="Nenhuma categoria com gastos neste recorte.";categories.append(li);}
 setText("report-category-scope",activeCategory?"Categoria selecionada. Limpe esse filtro para voltar a comparar as categorias do recorte.":"Toque em uma categoria para ver os respectivos gastos.");
 const rows=reportDetailRows(items,el("report-detail-order")?.value);
 setText("report-detail-count",rows.length+" gasto(s) · "+brl(total));
 list.replaceChildren(...rows.map(t=>{
   const li=document.createElement("li"),description=document.createElement("div"),name=document.createElement("strong"),meta=document.createElement("p"),source=document.createElement("small"),amount=document.createElement("strong");
   li.className="report-detail-row";description.className="report-detail-description";name.textContent=t.local||"Sem descrição";
   const when=t._paymentVirtual?monthName(monthOfDate(t.data))+" (competência)":"Lançado em "+formatISODate(t.data);
   const method=reportFilterValue(t,"pagamento"),card=t.cartao||"";
   meta.textContent=[when,reportFilterValue(t,"categoria"),method,card].filter(Boolean).join(" · ");
   source.textContent=t._paymentVirtual?(filters.some(f=>f.key==="pessoa")?"Conta com baixa · parte do rateio filtrado":"Conta com baixa · não identifica quem pagou"):
      [t._purchaseAccount?"Compra vinculada às parcelas · valor na data do lançamento":t._reconciledPayment?"Lançamento correspondente à baixa · contado uma vez":"Gasto registrado",method==="Crédito"?"Crédito · não comprova quitação da fatura":"",spaceTipo==="casal"&&t.pessoa?t.pessoa:""].filter(Boolean).join(" · ");
   amount.textContent=brl(t.valor);amount.className="report-detail-amount";
   description.append(name,meta,source);li.append(description,amount);return li;
 }));
 if(!rows.length){const li=document.createElement("li");li.className="muted";li.textContent="Nenhum gasto para detalhar.";list.append(li);}
}
// Visão adicional: somente dados já carregados do espaço atual, sem alterar o motor.
let reportOrganizationNeedsSync=false,reportOrganizationEpoch=0,reportOrganizationRenderedScope=null;
function reportOrganizationScope(mes){
 const binding=reportOrganizationBinding();
 if(!binding||document.hidden||reportOrganizationNeedsSync||Store.status!=="sync"||Store._readFailed||!validEntradaMonth(mes))return null;
 return JSON.stringify([binding,mes,reportOrganizationEpoch]);
}
function reportOrganizationDisclosure(mes){
 const scope=reportOrganizationScope(mes),host=el("report-organization"),body=el("report-organization-content");
 if(!scope||scope!==reportOrganizationRenderedScope||!host||host.hidden||!body)return null;
 const openGroups=["fixed","variable"].filter(group=>body.querySelector('[data-report-org-group="'+group+'"]')?.open===true);
 return {scope,openGroups};
}
function clearReportOrganization(){
 reportOrganizationRenderedScope=null;
 const host=el("report-organization"),body=el("report-organization-content");
 if(host)host.hidden=true;
 if(body)body.replaceChildren();
}
function invalidateReportOrganization(){
 reportOrganizationNeedsSync=true;reportOrganizationEpoch++;clearReportOrganization();
 if(typeof revokeReportMonthProof==="function")revokeReportMonthProof();
}
function reportOrganizationBinding(){
 if(!el("report-organization")||!HAS_STORE||!HAS_AUTH||!Store.uid||Auth.getUserId()!==Store.uid||
    !Store.space?.workspaceId||String(Store.space.workspaceId).startsWith("local-")||Store.space.tipo!==spaceTipo||!["pessoal","casal"].includes(spaceTipo))return null;
 return JSON.stringify([Store.uid,Store.space.workspaceId,spaceTipo]);
}
function markReportOrganizationFresh(binding,epoch){
 if(!binding||document.hidden||epoch!==reportOrganizationEpoch||binding!==reportOrganizationBinding()||Store.status!=="sync"||Store._readFailed)return;
 reportOrganizationNeedsSync=false;
}
function showReportOrganizationRefreshNotice(){
 const host=el("report-organization"),body=el("report-organization-content");
 if(!host||!body||document.hidden||!reportOrganizationNeedsSync||!reportOrganizationBinding())return;
 const title=document.createElement("h2");title.textContent="Organização do mês";
 const note=document.createElement("p");note.className="muted";note.textContent="Atualize os dados para consultar a organização do espaço atual.";
 const button=document.createElement("button");button.type="button";button.className="btn-ghost";button.textContent="Atualizar dados";
 button.addEventListener("click",()=>atualizarDados());body.replaceChildren(title,note,button);host.hidden=false;
}
function renderReportOrganization(mes,ledger,disclosure=null){
 const host=el("report-organization"),body=el("report-organization-content");
 if(!host||!body)return;
 clearReportOrganization();
 if(reportOrganizationNeedsSync){showReportOrganizationRefreshNotice();return;}
 if(document.hidden||!HAS_STORE||!HAS_AUTH||Store.status!=="sync"||Store._readFailed||
    !Store.uid||Auth.getUserId()!==Store.uid||!Store.space?.workspaceId||String(Store.space.workspaceId).startsWith("local-")||
    Store.space.tipo!==spaceTipo||!["pessoal","casal"].includes(spaceTipo)||!validEntradaMonth(mes))return;
 const workspace=Store.space.workspaceId;
 const sameWorkspace=list=>Array.isArray(list)&&list.every(row=>row&&row.workspace_id===workspace);
 if(!sameWorkspace(novos)||!sameWorkspace(contas)||!sameWorkspace(fixas))return;
 const accountIds=new Set(contas.map(c=>c.id));
 if(!Array.isArray(contasPag)||!contasPag.every(p=>p&&accountIds.has(p.conta_id)))return;
 const txIds=new Set(novos.map(t=>t.id));
 if(!Array.isArray(Store.reconciliacoes)||!Store.reconciliacoes.every(r=>r&&accountIds.has(r.conta_id)&&(!r.lancamento_id||txIds.has(r.lancamento_id))&&(r.gastos_diferentes==null||(Array.isArray(r.gastos_diferentes)&&r.gastos_diferentes.every(id=>txIds.has(id))))))return;
 const month=realizedMonth(mes,ledger);
 const expenses={fixed:0,variable:0,other:0,pet:0};let otherCount=0;
 // Detalhamento somente visual do mesmo conjunto de despesas realizadas.
 // Em valores fora da precisão de centavos, omitimos só o detalhe do grupo.
 const categories={fixed:new Map(),variable:new Map()};
 const collectCategory=(group,t)=>{
  const map=categories[group];if(!map)return;
  const cents=Math.round(t.valor*100);
  if(!Number.isSafeInteger(cents)||Math.abs(t.valor-cents/100)>1e-8){categories[group]=null;return;}
  const key=typeof t.categoria==="string"&&t.categoria.trim()?t.categoria:null;
  const total=(map.get(key)??0)+cents;
  if(!Number.isSafeInteger(total)){categories[group]=null;return;}
  map.set(key,total);
 };
 for(const t of month.transactions){
  if(typeof t.valor!=="number"||!Number.isFinite(t.valor))return;
  if(t._expenseClass==="Fixa"){expenses.fixed+=t.valor;collectCategory("fixed",t);}
  else if(t._expenseClass==="Variável"||t._expenseClass==="Extra"){expenses.variable+=t.valor;collectCategory("variable",t);}
  else {expenses.other+=t.valor;otherCount++;}
  if(t.categoria==="Animais")expenses.pet+=t.valor;
 }
 if(!Number.isFinite(month.total)||!Object.values(expenses).every(Number.isFinite))return;
 const accounts=monthlyAccountOverview(mes,ledger);
 if(!Number.isFinite(accounts.open)||!Number.isFinite(accounts.recorded))return;
 const unknown=accounts.items.some(({conta,st,coveredByExpense})=>!st.paga&&!coveredByExpense&&valorContaNoMes(conta,mes)==null);
 let forecast=null;
 // Nunca buscar ou combinar entradas pessoais de membros no espaço Casal.
 if(spaceTipo==="pessoal"&&sameWorkspace(entradas)&&entradas.every(e=>e.user_id===Store.uid)){
  const cents=totalEntradasMes(entradas,mes);
  if(Number.isSafeInteger(cents))forecast=cents/100;
 }
 const node=(tag,cls,content)=>{
  const x=document.createElement(tag);if(cls)x.className=cls;if(content!==undefined)x.textContent=content;return x;
 };
 const grid=node("div","kpis report-comparison");
 const add=(label,value,detail,ratioAmount=null,categoryGroup=null)=>{
  const card=node("div","kpi");card.append(node("div","label",label),node("div","value",value),node("div","sub",detail));
  if(forecast>0&&ratioAmount!==null){
   const pct=ratioAmount/forecast*100;
   if(Number.isFinite(pct)){
    const track=node("div","hbar-track"),fill=node("div","hbar-fill");track.setAttribute("aria-hidden","true");
    fill.style.width=Math.min(100,Math.max(0,pct))+"%";track.append(fill);
    card.append(track,node("div","hbar-value",pct.toLocaleString("pt-BR",{minimumFractionDigits:1,maximumFractionDigits:1})+"% da renda prevista"));
   }
  }
  const categoryMap=categoryGroup?categories[categoryGroup]:null;
  if(categoryMap?.size){
   const rows=[...categoryMap];
   const sum=rows.reduce((total,[,cents])=>total+cents,0);
   const expected=Math.round(expenses[categoryGroup]*100);
   if(Number.isSafeInteger(sum)&&Number.isSafeInteger(expected)&&sum===expected){
    const details=node("details","report-org-categories");
    details.setAttribute("data-report-org-group",categoryGroup);
    const scope=reportOrganizationScope(mes);
    details.open=Boolean(scope&&disclosure?.scope===scope&&Array.isArray(disclosure.openGroups)&&disclosure.openGroups.includes(categoryGroup));
    details.append(node("summary","","Categorias de "+label.toLowerCase()+" ("+rows.length+")"));
    const list=node("dl","report-org-category-list");
    rows.sort((a,b)=>b[1]-a[1]||String(a[0]??"").localeCompare(String(b[0]??""),"pt-BR"));
    for(const [key,cents] of rows){
     const pair=node("div","");
     pair.append(node("dt","",key===null?"Categoria não informada":key),node("dd","",brl(cents/100)));
     list.append(pair);
    }
    details.append(list);card.append(details);
   }
  }
  grid.append(card);
 };
 add(forecast==null?"Ganhos":"Ganhos · previsão",forecast==null?"Não disponível":brl(forecast),forecast==null?"Receitas recebidas não confirmadas neste espaço.":"Entradas previstas no Pessoal. Recebimentos ainda não confirmados.");
 add("Fixas",brl(expenses.fixed),"Despesas fixas registradas neste mês.",expenses.fixed,"fixed");
 add("Variáveis",brl(expenses.variable),"Despesas variáveis e extras registradas neste mês.",expenses.variable,"variable");
 add("Dívidas · pendências do mês",brl(accounts.open),unknown?"Valor conhecido de contas pendentes neste mês; há valores a confirmar. Não é saldo total de dívidas. Pode incluir parcelas de compras já lançadas; não some às despesas.":"Contas pendentes neste mês. Não é saldo total de dívidas nem prazo para quitar. Pode incluir parcelas de compras já lançadas; não some às despesas.");
 add("Investimentos","A configurar","Aportes, resgates e posições ainda não disponíveis.");
 const scope=node("p","muted",(spaceTipo==="pessoal"?"Espaço Pessoal":"Espaço Casal")+" · "+monthName(mes)+". Quadro do mês completo; os filtros do relatório não alteram este quadro. Este quadro não integra o PDF filtrado.");
 const total=node("p","muted","Despesas registradas no mês: "+brl(month.total)+(otherCount>0?" · "+brl(expenses.other)+" a classificar":"")+". Compras pela data do gasto e contas com baixa pela competência, sem repetir parcelas.");
 const ratio=node("p","muted report-organization-basis",forecast>0
  ?"Os percentuais exibidos usam a renda prevista, não a renda recebida. Recebimentos ainda não confirmados neste espaço e mês."
  :"Percentuais da renda indisponíveis neste recorte. Recebimentos ainda não confirmados neste espaço e mês.");
 const pet=node("p","muted","🐾 Pet (categoria Animais): "+brl(expenses.pet)+" · já incluído nas despesas do mês. Subcategorias ainda não disponíveis.");
 body.replaceChildren(node("h2","","Organização do mês"),scope,ratio,grid,total,pet);
 reportOrganizationRenderedScope=reportOrganizationScope(mes);
 host.hidden=false;
}
function renderReport() {
  if (!el("rel-total")) return;
  let organizationDisclosure=null;
  try{
    if (!reportMes) reportMes = currentMonth();
    organizationDisclosure=reportOrganizationDisclosure(reportMes);
  }finally{clearReportOrganization();}
  const organizationLedger=realizedLedger();
  const ledger=organizationLedger.transactions;
  safe(()=>renderReportOrganization(reportMes,organizationLedger,organizationDisclosure));
  const activeFilters=reportActiveFilters();
  const all = reportFilteredTransactions(ledger,activeFilters);
  const mesTx = all.filter((t) => monthOfDate(t.data) === reportMes);
  const antTx = all.filter((t) => monthOfDate(t.data) === prevMonth(reportMes));
  renderReportFilterState(activeFilters,ledger.filter(t=>monthOfDate(t.data)===reportMes).length,mesTx.length);
  const total = mesTx.reduce((s, t) => s + t.valor, 0);
  const totalAnt = antTx.reduce((s, t) => s + t.valor, 0);
  const diff = total - totalAnt;
  const diffPct = totalAnt ? ((diff / totalAnt) * 100).toFixed(1).replace(".", ",") : null;

  setText("rel-mes-titulo", `Relatório — ${monthName(reportMes)}`);
  renderExpenseTotals(mesTx,"report-expense-totals");
  renderDashboardVisuals(reportMes,all);
  const dashboardLink=el("report-open-commitments");
  if(dashboardLink){dashboardLink.href="index.html?resumo="+encodeURIComponent(reportMes)+"#dashboard-monthly";dashboardLink.removeAttribute("aria-disabled");}
  const accountsLink=el("report-open-accounts");
  if(accountsLink){accountsLink.href="contas.html?mes="+encodeURIComponent(reportMes);accountsLink.removeAttribute("aria-disabled");}
  renderMonthlyAccountOverview(reportMes,"report-account-totals");
  renderPlannedClassChart(reportMes);
  if(window.FinanceInsights)FinanceInsights.renderComparison(reportMes);
  setText("rel-total", brl(total));
  setText("rel-total-sub", realizedMovementCount(mesTx)+" despesa(s), sem repetir contas já lançadas");
  setText("rel-ant", brl(totalAnt));
  setText(
    "rel-ant-sub",
    totalAnt
      ? `${diff >= 0 ? "+" : "−"} ${brl(Math.abs(diff))} (${diffPct}% vs ${monthName(prevMonth(reportMes))})`
      : `sem dados em ${monthName(prevMonth(reportMes))}`,
  );
  renderReportComparison(mesTx,antTx,total,totalAnt);
  renderReportDetail(mesTx,total,activeFilters);
  if(el("report-people-period")){
    const peopleRange=periodRange(), reportRange=monthPeriodRange(reportMes);
    const peopleTx=txNoPeriodo(reportNamedPurchases(all,nomesDoEspaco),peopleRange), peopleTotal=peopleTx.reduce((sum,t)=>sum+Number(t.valor||0),0);
    setText("report-people-period",peopleRange.rotulo+" · "+brl(peopleTotal));
    const notice=el("report-people-period-notice");
    if(notice)notice.hidden=peopleRange.inicio===reportRange.inicio&&peopleRange.fim===reportRange.fim;
    renderBars("rel-pessoa",peopleTx.length?totaisPorPessoa(peopleTx):[],peopleTotal);
  }else renderBars("rel-pessoa", totaisPorPessoa(mesTx), total);
  renderBars("rel-cat", sumBy(mesTx, (t) => t.categoria), total);
  const fv = fixoVariavel(mesTx);
  const fixoPrevisto = fixas.reduce((s, f) => s + f.valor, 0);
  setText("rel-fixo", brl(fv.fixo));
  setText("rel-fixo-pct", total ? `${((fv.fixo / total) * 100).toFixed(1).replace(".", ",")}% do mês` : "—");
  setText("rel-variavel", brl(fv.variavel));
  setText("rel-variavel-pct", total ? `${((fv.variavel / total) * 100).toFixed(1).replace(".", ",")}% do mês` : "—");
  const relBarFixo = el("rel-bar-fixo");
  const relBarVar = el("rel-bar-var");
  if (relBarFixo) relBarFixo.style.width = total ? `${(fv.fixo / total) * 100}%` : "0%";
  if (relBarVar) relBarVar.style.width = total ? `${(fv.variavel / total) * 100}%` : "0%";
  setText("rel-previsto", fixas.length
    ? `Fixos cadastrados: ${brl(fixoPrevisto)}/mês · já lançados neste mês: ${brl(fv.fixo)}`
    : "Nenhuma despesa fixa cadastrada neste espaço.");
  const ranked=new Map();
  for(const t of mesTx){
    const key=t._movement_id||t.id;
    if(t._paymentVirtual && ranked.has(key)){ranked.get(key).valor+=Number(t.valor);ranked.get(key).pessoa="Rateio do Casal";}
    else ranked.set(key,{...t});
  }
  const top=[...ranked.values()].sort((a,b)=>b.valor-a.valor).slice(0,5);
  const body = el("rel-top-body");
  if (body) {
    body.innerHTML = top.map((t,index) => `
      <li class="report-top-item"><span class="report-rank" aria-label="Posição ${index+1}">${index+1}</span><div><h3>${fixaEscape(t.local)}</h3><p>${fixaEscape(t._paymentVirtual?monthName(monthOfDate(t.data))+" (competência)":formatISODate(t.data))} · ${fixaEscape(nomeExibido(t.pessoa))}</p><span>${fixaEscape(t.categoria)}${t._paymentVirtual?" · conta paga":""}</span></div><strong>${brl(t.valor)}</strong></li>`).join("") || '<li class="muted">Nenhum lançamento neste mês.</li>';
  }
}

/* ---------- Espaço Casal: configuração, sem convite na tela inicial ---------- */
let casalSetupStatus="unknown",casalSetupVersion=0,casalSetupOpen=false,casalSetupSaving=false;
function renderCasalSetup() {
  const entry=el("casal-setup-entry"),card=el("casal-setup");
  if(!entry||!card)return;
  entry.hidden=!(HAS_AUTH&&Auth.isEnabled()&&Auth.getUserId()&&spaceTipo==="casal"&&["unlinked","pending"].includes(casalSetupStatus));
  setText("casal-setup-entry-label",casalSetupStatus==="pending"?"O convite está pendente.":"Crie um Casal ou entre com um convite.");
  card.hidden=!casalSetupOpen;
  el("casal-setup-criar").hidden=casalSetupStatus!=="unlinked";
  el("casal-setup-entrar").hidden=casalSetupStatus!=="unlinked";
  el("casal-setup-show-code").hidden=casalSetupStatus!=="pending";
  el("casal-setup-check").hidden=casalSetupStatus!=="unavailable";
  setText("casal-setup-status",({
    loading:"Verificando o vínculo…",
    linked:"Espaço Casal vinculado. Os dois membros têm acesso ao espaço compartilhado.",
    pending:"A outra pessoa ainda não entrou no espaço Casal.",
    unlinked:"Crie um Casal ou entre com um código de convite.",
    disconnected:"A outra pessoa não está mais neste espaço Casal.",
    unavailable:"Não foi possível confirmar o vínculo. Tente novamente."
  })[casalSetupStatus]||"");
}
function clearCasalSetupInvite(){
  setText("casal-setup-codigo","");
  const input=el("casal-setup-codigo-input");
  if(input)input.value="";
}
function casalSetupWorkspace(){
  const workspace=HAS_STORE?Store.spaces?.find(s=>s.tipo==="casal")?.workspaceId:null;
  return workspace&&!String(workspace).startsWith("local-")?workspace:null;
}
async function refreshCasalSetup({showInvite=false}={}){
  if(!el("casal-setup")||!HAS_AUTH||!Auth.isEnabled())return null;
  const uid=Auth.getUserId(),workspace=casalSetupWorkspace(),version=++casalSetupVersion;
  setText("casal-setup-codigo","");
  casalSetupStatus="loading";renderCasalSetup();
  try{
    const result=await Auth.checkCasalSetup({showInvite,expectedWorkspace:workspace});
    if(version!==casalSetupVersion||!uid||Auth.getUserId()!==uid||casalSetupWorkspace()!==workspace)return null;
    casalSetupStatus=result.status;renderCasalSetup();
    if(showInvite&&casalSetupOpen&&result.status==="pending")
      setText("casal-setup-codigo",result.invite?"Código de convite: "+result.invite:"Código de convite indisponível.");
    return result;
  }catch{
    if(version===casalSetupVersion&&Auth.getUserId()===uid&&casalSetupWorkspace()===workspace){casalSetupStatus="unavailable";renderCasalSetup();}
    return null;
  }
}
function showCasalSetup(settingsSlot){
  const card=el("casal-setup");if(!card||!settingsSlot)return;
  if(card.parentElement!==settingsSlot)settingsSlot.append(card);
  casalSetupOpen=true;clearCasalSetupInvite();setText("casal-setup-msg","");void refreshCasalSetup();
}
function closeCasalSetup(){
  if(!casalSetupOpen)return;
  casalSetupOpen=false;casalSetupVersion++;clearCasalSetupInvite();setText("casal-setup-msg","");
  if(casalSetupStatus==="loading")casalSetupStatus="unknown";
  renderCasalSetup();
}
function initCasalSetup() {
  if(!el("casal-setup"))return;
  el("casal-setup-entry-button")?.addEventListener("click",()=>window.FinanceNotifications?.openCasalSetup?.());
  el("casal-setup-check")?.addEventListener("click",()=>void refreshCasalSetup());
  el("casal-setup-show-code")?.addEventListener("click",()=>{if(casalSetupOpen&&casalSetupStatus==="pending")void refreshCasalSetup({showInvite:true});});
  const buttons=[el("btn-criar-casal"),el("btn-entrar-casal")];
  const apply=async creating=>{
    if(casalSetupSaving||!casalSetupOpen||casalSetupStatus!=="unlinked")return;
    const uid=Auth.getUserId();
    if(!uid)return;
    const name=(el("casal-setup-nome")?.value||"Casal").trim()||"Casal",code=(el("casal-setup-codigo-input")?.value||"").trim();
    if(!creating&&!code){setText("casal-setup-msg","Informe o código de convite.");return;}
    casalSetupSaving=true;
    if(el("f-mes-rel"))invalidateReportOrganization();
    buttons.forEach(b=>{if(b)b.disabled=true;});
    setText("casal-setup-msg",creating?"Criando o espaço Casal…":"Entrando no espaço Casal…");
    try{
      const status=await refreshCasalSetup();
      if(!status||status.status!=="unlinked"||!casalSetupOpen||Auth.getUserId()!==uid)return;
      if(creating)await Auth.createCasalWorkspace(name);
      else await Auth.joinCasalWorkspace(code);
      if(Auth.getUserId()!==uid)return;
      clearCasalSetupInvite();
      const updated=await refreshCasalSetup();
      if(updated?.spaces&&HAS_STORE&&Auth.getUserId()===uid){
        Store.spaces=updated.spaces;
        const monthRead=beginReportMonthRead("switch","casal");
        try{
          const data=await Store.switchSpace("casal");
          if(Auth.getUserId()!==uid){failReportMonthRead(monthRead);return;}
          syncStoreData(data,monthRead);spaceTipo="casal";updateSpaceUI();
          finishReportMonthRead(monthRead,data);render();
        }catch(err){failReportMonthRead(monthRead);throw err;}
      }
      if(casalSetupOpen&&Auth.getUserId()===uid)setText("casal-setup-msg",creating?"Espaço criado.":"Você entrou no espaço Casal.");
    }catch{
      if(casalSetupOpen&&Auth.getUserId()===uid)setText("casal-setup-msg",creating?"Não foi possível criar o espaço. Confira o vínculo e tente novamente.":"Não foi possível entrar. Confira o código e tente novamente.");
    }finally{casalSetupSaving=false;buttons.forEach(b=>{if(b)b.disabled=false;});}
  };
  buttons[0]?.addEventListener("click",()=>void apply(true));
  buttons[1]?.addEventListener("click",()=>void apply(false));
  const hideSensitive=()=>{casalSetupVersion++;clearCasalSetupInvite();casalSetupStatus="unknown";renderCasalSetup();};
  document.addEventListener("visibilitychange",()=>{if(document.hidden)hideSensitive();else void refreshCasalSetup();});
  window.addEventListener("pagehide",hideSensitive);
  window.addEventListener("pageshow",event=>{if(event.persisted)void refreshCasalSetup();});
  void refreshCasalSetup();
  if(location.hash==="#configurar-casal"){
    history.replaceState(null,"",location.pathname+location.search);
    window.FinanceNotifications?.openCasalSetup?.();
  }
}
window.FinanceCasalSetup={show:showCasalSetup,close:closeCasalSetup};

/* ---------- Seletor de espaço (Pessoal / Casal) ---------- */
function updateSpaceUI() {
  document.querySelectorAll("[data-espaco]").forEach((b) => {
    b.classList.toggle("active", b.dataset.espaco === spaceTipo);
  });
  updateHeaderNames();
}

// Cabeçalho dinâmico: no Pessoal mostra o nome da pessoa logada; no Casal,
// os nomes dos membros do espaço. Tocar no subtítulo permite corrigir o nome.
async function updateHeaderNames() {
  const sub = document.getElementById("app-subtitle");
  if (!sub) return;
  if (typeof Auth === "undefined" || !Auth.isEnabled || !Auth.isEnabled()) return;
  try {
    const session = await Auth.getSession();
    if (!session || !session.user) return;
    const memberName = await Auth.ownMemberName().catch(() => null);
    const meuNome = memberName || Auth.displayName();
    if (spaceTipo === "pessoal") {
      sub.textContent = `${meuNome} — espaço Pessoal`;
    } else {
      const wsId = (typeof Store !== "undefined" && Store.space && Store.space.workspaceId) || null;
      const nomes = wsId ? await Auth.casalMemberNames(wsId) : [];
      const lista = nomes.length ? nomes : [meuNome];
      sub.textContent = `${lista.join(" & ")} — workspace Casal`;
    }
    if (!sub.dataset.wired) {
      sub.dataset.wired = "1";
      sub.style.cursor = "pointer";
      sub.title = "Toque para corrigir seu nome";
      sub.addEventListener("click", async () => {
        const novo = prompt("Seu nome:", Auth.displayName());
        if (novo && novo.trim()) {
          await Auth.saveDisplayName(novo.trim());
          updateHeaderNames();
        }
      });
    }
  } catch (e) { console.warn("Não foi possível atualizar o cabeçalho:", e); }
}

function syncStoreData(data,monthRead=null) {
  if(el("f-mes-rel")&&(!monthRead||monthRead!==reportMonthPending||monthRead.epoch!==reportOrganizationEpoch))invalidateReportOrganization();
  clearReportOrganization();
  if (!data) return;
  if(window.FinanceTools)window.FinanceTools.invalidate();
  if(window.FinanceReliability)window.FinanceReliability.invalidate();
  novos = data.novos || [];
  metas = data.metas || {};
  fixas = data.fixas || [];
  cartoes = data.cartoes || [];
  syncContasFromStore();
}

// Contas: espelha os dados do Store nas variáveis locais. Mantém o
// pacote dos dois espaços atualizado com o espaço atual recarregado.
function syncContasFromStore() {
  clearReportOrganization();
  if (!HAS_STORE) return;
  contas = Store.contas || [];
  contasPag = Store.contasPag || [];
  entradas = Store.entradas || [];
  const tipo=Store.space?.tipo||spaceTipo;
  spaceTipo=tipo;
  const porEspaco = Store.contasPorEspaco;
  if (porEspaco) {
    porEspaco[tipo] = { contas, pagamentos: contasPag, entradas, reconciliacoes:Store.reconciliacoes||[] };
    const outro = tipo === "pessoal" ? "casal" : "pessoal";
    contasOutro = porEspaco[outro] || { contas: [], pagamentos: [], entradas: [] };
  }
}

function initSpaceSwitch() {
  let switching = false;
  document.querySelectorAll("[data-espaco]").forEach(b => { b.disabled = !appPronto; });
  document.querySelectorAll("[data-espaco]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tipo = btn.dataset.espaco;
      if (tipo === spaceTipo || switching || atualizando || !appPronto) return;
      if (!HAS_STORE) {
        showError("A troca de espaço precisa do arquivo store.js — atualize a página.");
        return;
      }
      switching = true;
      const monthRead=beginReportMonthRead("switch",tipo);
      if(!monthRead)invalidateReportOrganization();
      const organizationSwitchEpoch=reportOrganizationEpoch,organizationSwitchUid=Store.uid;
      clearDashboardMonthlySelection();
      const readyBeforeSwitch = appPronto;
      appPronto = false;
      const main = document.querySelector("main"), wasInert = main?.inert;
      if (main) { main.inert = true; main.setAttribute("aria-busy", "true"); }
      const originalLabel = btn.textContent;
      btn.textContent = "Abrindo…";
      const buttons = [...document.querySelectorAll("[data-espaco]")];
      buttons.forEach(b => { b.disabled = true; });
      try {
        const data = await Store.switchSpace(tipo);
        spaceTipo = tipo;
        syncStoreData(data,monthRead);
        const needsPreferences = document.querySelector("#forecast-content, #reminder-form, #favorites-list");
        const preferences = needsPreferences && typeof reloadExperiencePreferences === "function" ? reloadExperiencePreferences() : Promise.resolve();
        state.mes = "todos";
        updateSpaceUI();
        await Promise.all([atualizarNomesDoEspaco(), preferences]);
        safe(atualizarSelectsCartao);
        const expenseSpace = el("f-espaco");
        if(expenseSpace && !new URLSearchParams(location.search).has("edit")) expenseSpace.value = spaceTipo;
        if(el("conta-form"))safe(atualizarFormConta);
        if(organizationSwitchUid&&Store.uid===organizationSwitchUid&&spaceTipo===tipo)markReportOrganizationFresh(reportOrganizationBinding(),organizationSwitchEpoch);
        finishReportMonthRead(monthRead,data);
        render();
      } catch (e) {
        failReportMonthRead(monthRead);
        console.error("Falha ao trocar de espaço:", e);
        showError("Não foi possível trocar de espaço. Atualize a página e tente de novo.");
      } finally {
        switching = false; appPronto = readyBeforeSwitch;
        safe(renderHistoryBulkDelete);
        btn.textContent = originalLabel;
        if(main){main.inert=wasInert;main.removeAttribute("aria-busy");}
        buttons.forEach(b => { b.disabled = false; });
      }
    });
  });
  updateSpaceUI();
}

/* ---------- Assinaturas: teste grátis + Pix mensal ---------- */
let assinatura = null; // {status, trial_fim, acesso_ate, pagamento_pendente}
function cfgAssinatura() {
  const cfg = (typeof window !== "undefined" && window.SEIVA_CONFIG) || {};
  return {
    owners: cfg.OWNER_USER_IDS || [],
    preco: Number(cfg.PRECO_MENSAL || 19.99),
    precoCasal: Number(cfg.PRECO_CASAL || 29.99),
    trialDias: Number(cfg.TRIAL_DIAS || 30),
    pixChave: cfg.PIX_CHAVE || "",
    pixNome: cfg.PIX_NOME || "",
    pixCidade: cfg.PIX_CIDADE || "",
  };
}
function isOwner() {
  const uid = (typeof Auth !== "undefined" && Auth.getUserId && Auth.getUserId()) || null;
  return !!uid && cfgAssinatura().owners.includes(uid);
}
function acessoLiberado() {
  if (isOwner()) return true;
  if (!assinatura) return true; // sem assinatura carregada, não trava
  if (["bloqueada", "cancelada"].includes(assinatura.status)) return false;
  if (assinatura.acesso_casal === true) return true; // parceiro(a) paga o plano casal
  const agora = new Date();
  if (assinatura.status === "bloqueada") return false;
  if (assinatura.status === "ativa") return new Date(assinatura.acesso_ate) > agora;
  if (assinatura.status === "trial") return new Date(assinatura.trial_fim) > agora;
  return new Date(assinatura.acesso_ate) > agora;
}
function diasRestantes(fimISO) {
  if (!fimISO) return 0;
  return Math.max(0, Math.ceil((new Date(fimISO) - new Date()) / 86400000));
}
// Gera o código Pix copia e cola (BR Code / EMV) a partir da chave em config.js.
function emv(id, val) { return id + String(val.length).padStart(2, "0") + val; }
function crc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
    crc &= 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
function pixCopiaECola(preco) {
  const c = cfgAssinatura();
  if (!c.pixChave) return "";
  const valor = Number(preco || c.preco);
  // Identificador único por usuário (8 primeiros caracteres do id): ele
  // aparece no extrato do banco, então dá para saber exatamente quem pagou.
  const uid = (typeof Auth !== "undefined" && Auth.getUserId && Auth.getUserId()) || "";
  const txid = ("SODOTARP" + uid.replace(/-/g, "").slice(0, 8)).toUpperCase().slice(0, 25);
  const gui = emv("00", "br.gov.bcb.pix") + emv("01", c.pixChave);
  let p = emv("00", "01") + emv("26", gui) + emv("52", "0000") + emv("53", "986")
    + emv("54", valor.toFixed(2)) + emv("58", "BR")
    + emv("59", c.pixNome.slice(0, 25)) + emv("60", (c.pixCidade || "BRASIL").slice(0, 15))
    + emv("62", emv("05", txid)) + "6304";
  return p + crc16(p);
}
function mostrarLinkAdmin() {
  if (!isOwner()) return;
  const nav = document.querySelector(".page-nav");
  if (!nav || nav.querySelector('[data-nav="admin"]')) return;
  const a = document.createElement("a");
  a.className = "nav-btn";
  a.href = "admin.html";
  a.dataset.nav = "admin";
  a.innerHTML = '<span>Admin</span>';
  marcarPaginaFinance(a);
  (nav.querySelector(".finance-nav-admin") || nav).append(a);
}
function mostrarAvisoTrial() {
  if (!assinatura || assinatura.status !== "trial") return;
  const main = document.querySelector("main");
  if (!main || document.getElementById("trial-banner")) return;
  const dias = diasRestantes(assinatura.trial_fim);
  const c = cfgAssinatura();
  const urgente = dias <= 3;
  const div = document.createElement("div");
  div.id = "trial-banner";
  div.className = "trial-banner" + (urgente ? " trial-banner-urgente" : "");
  div.innerHTML = urgente
    ? `<b>⚠️ Seu teste grátis acaba em ${dias} dia(s) (até ${formatISODate(String(assinatura.trial_fim).slice(0, 10))}).</b> Se não pagar, o app bloqueia e você perde o acesso até confirmar o pagamento. <button class="btn btn-small" id="trial-pagar" type="button">Pagar agora</button>`
    : `Teste grátis: faltam ${dias} dia(s) (até ${formatISODate(String(assinatura.trial_fim).slice(0, 10))}). Depois, ${brl(c.preco)}/mês no Pix (Individual) ou ${brl(c.precoCasal)}/mês (Casal).`;
  main.prepend(div);
  document.getElementById("trial-pagar")?.addEventListener("click", mostrarPaywall);
}
/* ---------- Aviso de pagamentos aguardando confirmação (só o dono) ---------- */
// Selo com o número no botão Admin do menu + banner no topo do <main>.
// Falha em silêncio se o RPC não responder: sem selo, sem banner, sem quebrar o app.
async function mostrarAvisoPagamentos() {
  if (!isOwner()) return;
  const owner=Auth.getUserId();
  let rows = [];
  try {
    const client = await Auth.client();
    const { data, error } = await client.rpc("admin_listar_assinaturas");
    if (error) throw error;
    rows = data || [];
  } catch (e) {
    return;
  }
  if(!isOwner()||Auth.getUserId()!==owner)return;
  const owners = cfgAssinatura().owners || [];
  const n = rows.filter((r) => r.pagamento_pendente).length;
  const seenKey = "sodotarp-admin-cadastros:" + Auth.getUserId();
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem(seenKey)) || {}; } catch { /* storage unavailable */ }
  const recentes = rows.filter((r) => !owners.includes(r.user_id) && r.created_at && Date.now() - new Date(r.created_at).getTime() < 7 * 24 * 60 * 60 * 1000);
  const abriuAdmin = document.body.dataset.page === "admin";
  if (abriuAdmin) {
    try {
      localStorage.setItem(seenKey, JSON.stringify(Object.fromEntries(recentes.map((r) => [r.user_id, r.created_at]))));
    } catch { /* storage unavailable */ }
  }
  const novos = abriuAdmin ? 0 : recentes.filter((r) => seen[r.user_id] !== r.created_at).length;
  const total = n + novos;
  if (!total) return;
  const adminBtn = document.querySelector('[data-nav="admin"]');
  if (adminBtn && !adminBtn.querySelector(".admin-badge")) {
    const b = document.createElement("span");
    b.className = "admin-badge";
    b.textContent = String(total);
    adminBtn.appendChild(b);
  }
  if(abriuAdmin)return; // Admin já exibe as pendências na própria lista.
  const main = document.querySelector("main");
  if (!main || document.getElementById("pagamento-banner")) return;
  const partes = [];
  if (novos) partes.push(`<b>🆕 ${novos} cadastro(s) novo(s)</b>`);
  if (n) partes.push(`<b>💰 ${n} pagamento(s) informado(s) — conferir Pix</b>`);
  const div = document.createElement("div");
  div.id = "pagamento-banner";
  div.className = "trial-banner trial-banner-urgente admin-notice";
  div.innerHTML = `<span class="admin-notice-text">${partes.join(" · ")} — veja no Admin.</span><a class="btn btn-small" href="admin.html">Abrir Admin</a>`;
  main.prepend(div);
}
function mostrarAcessoPausado() {
  if (document.getElementById("paywall")) return;
  const overlay = document.createElement("div");
  overlay.id = "paywall";
  overlay.innerHTML = `
    <div class="paywall-card">
      <h2>Sodotarp Finance</h2>
      <p>O acesso a esta conta está pausado. Não faça pagamento para tentar desbloquear.</p>
      <p><a href="suporte.html">Falar com o suporte</a></p>
      <button class="btn btn-ghost" id="acesso-pausado-sair" type="button">Sair</button>
    </div>`;
  document.body.appendChild(overlay);
  document.body.classList.add("paywall-on");
  overlay.querySelector("#acesso-pausado-sair")?.addEventListener("click", () => Auth.signOut());
}
function mostrarPaywall() {
  if (document.getElementById("paywall")) return;
  const c = cfgAssinatura();
  const pixInd = pixCopiaECola(c.preco);
  const pixCasal = pixCopiaECola(c.precoCasal);
  const bloco = (plano, preco, pix, descricao) => `
    <div class="paywall-plano">
      <p><b>${plano} — ${brl(preco)}/mês</b><br><span class="muted">${descricao}</span></p>
      ${pix
        ? `<textarea id="pix-code-${plano === "Individual" ? "ind" : "casal"}" readonly rows="3">${pix}</textarea>
           <div class="actions"><button class="btn" data-copiar="${plano === "Individual" ? "ind" : "casal"}" type="button">Copiar código Pix</button>
           <button class="btn" data-paguei="${plano === "Individual" ? "individual" : "casal"}" type="button">Já paguei</button></div>`
        : `<p class="muted">O pagamento via Pix será liberado em breve.</p>`}
    </div>`;
  const overlay = document.createElement("div");
  overlay.id = "paywall";
  overlay.innerHTML = `
    <div class="paywall-card">
      <h2>💰 Sodotarp Finance</h2>
      <p>Seu teste grátis de ${c.trialDias} dias acabou. Escolha um plano para continuar:</p>
      ${bloco("Individual", c.preco, pixInd, "Só você usa o app.")}
      ${bloco("Casal", c.precoCasal, pixCasal, "Vocês dois usam o mesmo espaço Casal — basta um pagar.")}
      <p><a href="suporte.html">Precisa de ajuda? Abrir Suporte</a></p>
      <p id="paywall-msg" role="status"></p>
      <p class="muted">Depois que o pagamento for confirmado, seu acesso libera por mais 30 dias.</p>
    </div>`;
  document.body.appendChild(overlay);
  document.body.classList.add("paywall-on");
  overlay.querySelectorAll("[data-copiar]").forEach((b) => b.addEventListener("click", async () => {
    const code = document.getElementById(`pix-code-${b.dataset.copiar}`);
    try { await navigator.clipboard.writeText(code.value); } catch { code.select(); document.execCommand("copy"); }
    setText("paywall-msg", "Código copiado!");
  }));
  overlay.querySelectorAll("[data-paguei]").forEach((b) => b.addEventListener("click", async () => {
    try {
      const client = await Auth.client();
      const { error } = await client.rpc("registrar_pagamento", { p_plano: b.dataset.paguei });
      if (error) throw error;
      setText("paywall-msg", "Pagamento registrado! Assim que for confirmado, seu acesso libera por 30 dias.");
    } catch (e) {
      setText("paywall-msg", "Não foi possível registrar. Tente de novo.");
    }
  }));
}
async function checkAssinatura() {
  if (!HAS_AUTH || !Auth.isEnabled()) return true;
  if (isOwner()) { mostrarLinkAdmin(); return true; }
  try {
    const client = await Auth.client();
    const { data, error } = await client.rpc("minha_assinatura");
    if (error) { console.warn("Assinatura indisponível:", error); return true; }
    assinatura = Array.isArray(data) ? data[0] : data;
    if (!assinatura) return true;
    if (assinatura.status === "bloqueada") { mostrarAcessoPausado(); return false; }
    if (acessoLiberado()) { mostrarAvisoTrial(); return true; }
    mostrarPaywall();
    return false;
  } catch (e) {
    console.warn("Falha ao verificar assinatura, seguindo sem travar:", e);
    return true;
  }
}
/* ---------- Tour inicial ---------- */
// Ao adicionar ou alterar um fluxo do app, atualize seus passos, destinos e o alvo do Tour.
const LS_TOUR = "sodotarp-finance-tour-v7";
const tourStorageKey = () => LS_TOUR + ":" + (Auth.getUserId() || "local");
const TOUR_STEPS = [
  {
    "pagina": "",
    "titulo": "Bem-vindo ao Sodotarp Finance",
    "texto": "Aprenda a navegar e registrar seus primeiros dados.",
    "seletor": ".space-switch"
  },
  {"pagina":"index.html","titulo":"Confirmação de salvamento","texto":"Durante uma gravação, o app mostra Salvando. Salvo e confirmado só aparece após resposta do servidor. Em falhas, o formulário permanece preenchido. Se a conexão caiu durante o envio, atualize e confira o registro antes de tentar outra vez.","seletor":"#sync-badge"},
  {"pagina":"despesas-fixas.html","titulo":"Conferir parcelas antes de salvar","texto":"Ao escolher Parcelado, informe o total, a quantidade, o primeiro mês e o dia de pagamento. Abra Conferir calendário para ver as parcelas e o ajuste de centavos na última. Confira separadamente o mês do gasto e o início dos pagamentos. A prévia não grava nada.","seletor":"#conta-form"},
  {"pagina":"index.html","titulo":"Recuperar exclusões","texto":"Use Lixeira no topo (no Menu no celular). Despesas programadas, cartões/contas e seus lançamentos excluídos a partir da ativação podem ser recuperados por 30 dias. Ao recuperar uma conta, suas baixas históricas também voltam. Escolha o espaço correto; a lixeira respeita Pessoal e Casal.","seletor":"#finance-trash-open"},
  {"pagina":"index.html","titulo":"Conferência do mês","texto":"Use Conferir mês (no Menu no celular) para revisar contas sem baixa, possíveis lançamentos repetidos e cadastros incompletos. Escolha o mês e abra cada tela para corrigir. É uma conferência: não paga, exclui nem fecha o mês automaticamente.","seletor":"#finance-month-review-open"},
  {
    "pagina": "index.html",
    "titulo": "Pessoal e Casal",
    "texto": "Alterne entre Pessoal e Casal. Crie o Casal ou entre com um convite. Na engrenagem Configurações, ao lado do sino, cada pessoa pode marcar ou desmarcar os totais de suas entradas e contas pessoais e salvar a escolha, mantendo os detalhes privados. O saldo previsto soma as rendas e desconta as contas pessoais e compartilhadas sem duplicar o rateio.",
    "seletor": ".space-switch"
  },
  {
    "pagina": "relatorio.html",
    "titulo": "Filtros e períodos do Relatório",
    "texto": "Em Gastos por pessoa, escolha um dos meses rápidos ou Personalizado. As datas aparecem só no período personalizado. O mês e os filtros do restante do relatório não mudam quando você troca o período desse gráfico.",
    "seletor": "#report-period-presets"
  },
  {
    "pagina": "index.html",
    "titulo": "Realizado, pendências e saldo",
    "texto": "O Dashboard mostra Entradas, Total de gastos, Já pago, Falta pagar e Sobra prevista. Escolha uma categoria no topo para filtrar os gastos, pagamentos sem crédito, pendências e gráficos. Entradas, sobra prevista, rateio e faturas inteiras aparecem em Todas as categorias. Ver relatório abre os detalhes mantendo o mês.",
    "seletor": "#dashboard-planned-totals"
  },
  {
    "pagina": "lancar.html",
    "titulo": "Lançar gasto avulso e favoritos",
    "texto": "Preencha valor, descrição, categoria e pagamento e salve o gasto. Salvar como favorito guarda o preenchimento para reutilizar, com a data de hoje, depois da sua conferência.",
    "seletor": "#gasto-form"
  },
  {
    "pagina": "lancamentos.html",
    "titulo": "Consultar lançamentos",
    "texto": "Os gastos estão agrupados por dia. Em Ver detalhes, use Repetir gasto para abrir um novo lançamento com a data de hoje, sem alterar o original. Confira a pessoa, valor, pagamento e espaço antes de salvar. Editar e Excluir continuam disponíveis quando permitidos.",
    "seletor": "#expense-list"
  },
  {
    "pagina": "relatorio.html",
    "titulo": "Relatório",
    "texto": "Compare o gasto do mês, o mês anterior e a variação em reais e percentual. A comparação acompanha o mês selecionado no Relatório. Veja as categorias com os maiores aumentos e reduções em reais e percentual. Quando não há base anterior, o percentual não é calculado. No Casal, consulte também o rateio e a simulação de compensação.",
    "seletor": "main .card"
  },
  {"pagina":"relatorio.html","titulo":"Comparar meses","texto":"Abra Ver situação das contas e comparação detalhada. A comparação acompanha o mês escolhido no topo. Veja a variação total e as mudanças por categoria em reais e percentual. Sem base anterior, não há percentual. O mês atual pode estar incompleto; categorias extras ficam em Ver outras categorias.","seletor":"#report-account-detail > summary"},
  {
    "pagina": "metas.html",
    "titulo": "Metas",
    "texto": "Em Metas, veja o gasto consolidado, quanto ainda pode gastar e o alerta a partir de 80% do limite. Filtre categorias com limite ou em alerta. Zero significa não gastar; campo vazio remove o limite. Os limites atuais se repetem a cada mês, separados por espaço.",
    "seletor": "#metas-list"
  },
  {
    "pagina": "entradas.html",
    "titulo": "Entradas",
    "texto": "Cadastre salários e outras receitas mensais no Pessoal. O total alimenta os resumos e só é compartilhado com o Casal mediante sua autorização.",
    "seletor": "#entradas-card"
  },
  {
    "pagina": "despesas-fixas.html",
    "titulo": "Despesas programadas",
    "texto": "Os cartões estão separados em Fixas, Variáveis e Extras. Confira o valor, o vencimento e a conta de pagamento. Nas parceladas, a barra mostra quantos pagamentos já foram confirmados. Abra Ver detalhes para ver os dados completos. Editar e Excluir ficam no rodapé do cartão.",
    "seletor": "#mensais-list"
  },
  {
    "pagina": "despesas-fixas.html",
    "titulo": "Uma compra, dois momentos",
    "texto": "A data do gasto define quando o total entra nas despesas. O primeiro mês de pagamento define as parcelas. O detalhe mostra Compra registrada em e Parcelas de… a…. Dar baixa confirma o pagamento sem repetir a compra.",
    "seletor": "#conta-form"
  },
  {
    "pagina": "despesas-fixas.html",
    "titulo": "Conta, banco e forma de pagamento",
    "texto": "Escolha a conta ou cartão, por exemplo Sicoob Conjunta. O banco é a instituição; a forma de pagamento é Pix, boleto, crédito, débito ou dinheiro. Escolher uma conta cadastrada preenche o banco.",
    "seletor": "#conta-payment-fields"
  },
  {
    "pagina": "contas.html",
    "titulo": "Contas a pagar e lembretes",
    "texto": "No resumo, toque em Vencidas, Próximas ou Pagas para ir à seção. Cada conta mostra a data completa e a proximidade do vencimento. Dar baixa confirma o pagamento no mês escolhido. As pagas ficam recolhidas para facilitar a leitura; abra para consultar ou desfazer uma baixa.",
    "seletor": "#ct-resumo"
  },
  {
    "pagina": "despesas-fixas.html",
    "titulo": "Cadastrar conta",
    "texto": "O formulário está organizado em Descrição e valor, Conta e pagamento, e Datas e divisão. Uma compra de 1x pode ser parcelada sem virar recorrente. Depois acompanhe os pagamentos em Contas a pagar.",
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

