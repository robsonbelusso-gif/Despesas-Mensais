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
 * A base histórica (lançamentos históricos, período histórico) também vive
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

const CATEGORIAS = ["Casa","Mercado","Farmácia","Lazer","Animais","Saúde/Bem-estar","Combustível","Manutenção Veicular","Restaurante/Delivery","Padaria","Pessoal","Presente","Vestuário","Outros"];
// (A lista fixa antiga de cartões do casal foi removida: sem cartão
// cadastrado, o dropdown mostra só as opções genéricas — ver cartoesAtivos.)
const PAGAMENTOS = ["Pix","Débito","Crédito","Cartão","Dinheiro"];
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
  if (rail === "cash" && direction === "out") return "expense";
  return "review";
}
const affectsExpenseTotal = (kind) => kind === "expense"; // movement-semantics.ts

function railOf(pagamento) {
  if (pagamento === "Pix") return "pix";
  if (pagamento === "Dinheiro") return "cash";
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

// Histórico: os lançamentos históricos antigos (período histórico, [total privado])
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
let spaceTipo = "casal"; // 'casal' | 'pessoal' — espelhado de Store.space
function expenseTx(list) { return list.filter((t) => affectsExpenseTotal(t.kind)); }

/* ---------- Formatação ---------- */
const brl = (v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const brNum = (v) => v.toFixed(2).replace(".", ",");
function parseValor(str) {
  if (typeof str !== "string") return NaN;
  const s = str.trim().replace(/\s/g, "").replace("R$", "");
  if (!s) return NaN;
  // aceita "45,90" e "45.90"; "1.234,56" -> 1234.56
  const clean = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const v = Number(clean);
  return Number.isFinite(v) ? v : NaN;
}

/* ---------- Estado de filtros ---------- */
const state = { mes: "todos", pessoa: "todos", categoria: "todos", pagamento: "todos", cartao: "todos", busca: "" };

/* ---------- Filtro de período do Dashboard ---------- */
// Padrão: mês atual. Salvo no aparelho; o Dashboard sempre abre no mês atual
// quando ainda não há escolha salva.
const LS_PERIODO = "seiva-casal-periodo-v1";
let periodo = { tipo: "mes-atual", inicio: "", fim: "" };
try {
  const saved = JSON.parse(localStorage.getItem(LS_PERIODO) || "null");
  if (saved && ["mes-atual", "mes-anterior", "ano-atual", "personalizado"].includes(saved.tipo)) periodo = saved;
} catch { /* sem localStorage, segue o padrão */ }
function periodRange() {
  const hoje = todayISO();
  const ano = hoje.slice(0, 4);
  const mes = currentMonth();
  if (periodo.tipo === "mes-anterior") {
    const m = prevMonth(mes);
    return { inicio: `${m}-01`, fim: `${m}-${String(daysInMonth(m)).padStart(2, "0")}`, rotulo: monthName(m) };
  }
  if (periodo.tipo === "ano-atual") {
    return { inicio: `${ano}-01-01`, fim: `${ano}-12-31`, rotulo: `Ano de ${ano}` };
  }
  if (periodo.tipo === "personalizado" && periodo.inicio && periodo.fim && periodo.inicio <= periodo.fim) {
    return { inicio: periodo.inicio, fim: periodo.fim, rotulo: `${formatISODate(periodo.inicio)} a ${formatISODate(periodo.fim)}` };
  }
  return { inicio: `${mes}-01`, fim: `${mes}-${String(daysInMonth(mes)).padStart(2, "0")}`, rotulo: monthName(mes) };
}
function txNoPeriodo(list) {
  const { inicio, fim } = periodRange();
  return list.filter((t) => t.data >= inicio && t.data <= fim);
}
function renderPeriodo() {
  const resumo = el("periodo-resumo");
  if (!resumo) return;
  const r = periodRange();
  setText("periodo-resumo", `Mostrando: ${r.rotulo} (${formatISODate(r.inicio)} – ${formatISODate(r.fim)})`);
  document.querySelectorAll("[data-periodo]").forEach((b) => b.classList.toggle("active", b.dataset.periodo === periodo.tipo));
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
}
let reportMes = "";

function filteredTx() {
  return expenseTx(allTx()).filter((t) => {
    if (state.mes !== "todos" && monthOfDate(t.data) !== state.mes) return false;
    if (state.pessoa !== "todos" && t.pessoa !== state.pessoa) return false;
    if (state.categoria !== "todos" && t.categoria !== state.categoria) return false;
    if (state.pagamento !== "todos" && t.pagamento !== state.pagamento) return false;
    if (state.cartao !== "todos" && t.cartao !== state.cartao) return false;
    if (state.busca && !normDesc(t.local).includes(normDesc(state.busca))) return false;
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
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}
function lsSet(key, val) {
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
  const nomes = cartoesDoEspaco();
  return [...nomes, "Pix/Dinheiro", "Não identificado", "Não se aplica"];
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
    offline: "Sem conexão — salvo só aqui",
  };
  badge.textContent = labels[status] || status;
  badge.classList.toggle("offline", status === "offline");
  badge.classList.toggle("local", status === "local");
}

function renderKpis(list) {
  if (!el("kpi-total")) return;
  const all = list || expenseTx(allTx());
  const total = all.reduce((s, t) => s + t.valor, 0);
  const byPerson = sumBy(all, (t) => t.pessoa);
  const robson = byPerson.find(([p]) => p === "Robson")?.[1] || 0;
  const yanca = byPerson.find(([p]) => p === "Yanca")?.[1] || 0;

  setText("kpi-total", brl(total));
  setText("kpi-count", `${all.length} lançamentos`);
  setText("kpi-robson", brl(robson));
  setText("kpi-robson-sub", total ? `${((robson / total) * 100).toFixed(1).replace(".", ",")}% do total` : "—");
  setText("kpi-yanca", brl(yanca));
  setText("kpi-yanca-sub", total ? `${((yanca / total) * 100).toFixed(1).replace(".", ",")}% do total` : "—");
  // No Pessoal, mostra só a pessoa logada — nunca os dois.
  const cardR = el("kpi-card-robson"), cardY = el("kpi-card-yanca");
  if (spaceTipo === "pessoal") {
    const eu = (typeof Auth !== "undefined" && Auth.isEnabled && Auth.isEnabled() && Auth.displayName) ? String(Auth.displayName() || "").trim() : "";
    const pessoas = byPerson.map(([p]) => p);
    const nome = pessoas.includes(eu) ? eu : (pessoas[0] || eu || "");
    if (nome && nome !== "Robson" && nome !== "Yanca") {
      // Usuário novo: reaproveita o primeiro cartão com o nome dele.
      const valor = byPerson.find(([p]) => p === nome)?.[1] || 0;
      setText("kpi-robson-label", nome);
      setText("kpi-robson", brl(valor));
      setText("kpi-robson-sub", total ? `${((valor / total) * 100).toFixed(1).replace(".", ",")}% do total` : "—");
      if (cardR) cardR.hidden = false;
      if (cardY) cardY.hidden = true;
    } else if (nome === "Robson") {
      if (cardR) cardR.hidden = false;
      if (cardY) cardY.hidden = true;
    } else if (nome === "Yanca") {
      if (cardR) cardR.hidden = true;
      if (cardY) cardY.hidden = false;
    }
    // Sem nome conhecido, mantém os dois (não esconde nada sem saber quem é).
  } else {
    if (cardR) cardR.hidden = false;
    if (cardY) cardY.hidden = false;
    setText("kpi-robson-label", "Robson");
    setText("kpi-yanca-label", "Yanca");
  }
  setText("kpi-ticket", brl(all.length ? total / all.length : 0));
  setText("kpi-ticket-sub", "ticket médio por lançamento");
  // "No app": SÓ os lançamentos feitos no app — o histórico migrado não entra.
  const soApp = appTx(novos);
  setText("kpi-novos", String(soApp.length));
  setText("kpi-novos-sub", soApp.length ? `${brl(soApp.reduce((s, t) => s + t.valor, 0))} lançados neste app` : "nenhum lançamento novo ainda");
  // Fixos x Variáveis no período filtrado
  const fv = fixoVariavel(all);
  const fixoPrevisto = fixas.reduce((s, f) => s + f.valor, 0);
  setText("fx-fixo", brl(fv.fixo));
  setText("fx-fixo-pct", fv.total ? `${((fv.fixo / fv.total) * 100).toFixed(1).replace(".", ",")}% do total` : "—");
  setText("fx-variavel", brl(fv.variavel));
  setText("fx-variavel-pct", fv.total ? `${((fv.variavel / fv.total) * 100).toFixed(1).replace(".", ",")}% do total` : "—");
  const barFixo = el("fx-bar-fixo");
  const barVar = el("fx-bar-var");
  if (barFixo) barFixo.style.width = fv.total ? `${(fv.fixo / fv.total) * 100}%` : "0%";
  if (barVar) barVar.style.width = fv.total ? `${(fv.variavel / fv.total) * 100}%` : "0%";
  setText("fx-previsto", fixas.length
    ? `Fixos cadastrados: ${fixas.length} · ${brl(fixoPrevisto)}/mês · já lançados neste período: ${brl(fv.fixo)}`
    : "Nenhuma despesa fixa cadastrada neste espaço — cadastre aluguel, internet, banho dos cachorros etc. em Despesas fixas.");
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
  setText("base-note", `Espaço ${espacoNome} · ${baseTxt}${soApp.length ? ` + ${soApp.length} novo(s) neste app` : ""}.`);
}

function renderMonthly(all) {
  const host = el("monthly-chart");
  if (!host) return;
  const byMonth = sumBy(all, (t) => monthOfDate(t.data)).sort((a, b) => a[0].localeCompare(b[0]));
  const max = Math.max(...byMonth.map(([, v]) => v), 1);
  host.innerHTML = byMonth.map(([m, v]) => `
    <div class="vbar" title="${monthName(m)}: ${brl(v)}">
      <div class="vbar-value">${brl(v)}</div>
      <div class="vbar-track"><div class="vbar-fill" style="height:${Math.max(4, (v / max) * 100)}%"></div></div>
      <div class="vbar-label">${m.slice(5)}/${m.slice(2, 4)}</div>
    </div>`).join("") || '<p class="muted">Sem dados neste espaço.</p>';
}

function renderBars(id, entries, total) {
  const host = el(id);
  if (!host) return;
  const max = Math.max(...entries.map(([, v]) => v), 1);
  host.innerHTML = entries.map(([k, v]) => `
    <div class="hbar-row">
      <span class="hbar-label">${k}</span>
      <div class="hbar-track"><div class="hbar-fill" style="width:${(v / max) * 100}%"></div></div>
      <span class="hbar-value">${brl(v)} · ${total ? ((v / total) * 100).toFixed(1).replace(".", ",") : "0"}%</span>
    </div>`).join("") || '<p class="muted">Sem dados.</p>';
}

function renderDaily(all) {
  const host = el("daily-chart");
  if (!host) return;
  // Evolução diária do mês selecionado (ou do mês mais recente com dados)
  const months = [...new Set(all.map((t) => monthOfDate(t.data)))].sort();
  const mes = state.mes !== "todos" ? state.mes : months[months.length - 1];
  if (!mes) {
    setText("daily-title", "Evolução diária");
    host.innerHTML = '<p class="muted">Sem dados neste espaço.</p>';
    return;
  }
  const list = all.filter((t) => monthOfDate(t.data) === mes);
  const days = [...new Set(list.map((t) => t.data))].sort();
  setText("daily-title", `Evolução diária — ${monthName(mes)}`);
  const max = Math.max(...days.map((d) => list.filter((t) => t.data === d).reduce((s, t) => s + t.valor, 0)), 1);
  host.innerHTML = days.map((d) => {
    const dayTx = list.filter((t) => t.data === d);
    const r = dayTx.filter((t) => t.pessoa === "Robson").reduce((s, t) => s + t.valor, 0);
    const y = dayTx.filter((t) => t.pessoa === "Yanca").reduce((s, t) => s + t.valor, 0);
    const tot = r + y;
    return `<div class="vbar" title="${formatISODate(d)}: ${brl(tot)} (Robson ${brl(r)} · Yanca ${brl(y)})">
      <div class="vbar-value">${brl(tot)}</div>
      <div class="vbar-track"><div class="vbar-fill vbar-r" style="height:${(r / max) * 100}%"></div><div class="vbar-fill vbar-y" style="height:${(y / max) * 100}%"></div></div>
      <div class="vbar-label">${d.slice(8, 10)}</div>
    </div>`;
  }).join("");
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

function renderList() {
  const body = el("tx-body");
  if (!body) return;
  const list = filteredTx().slice().sort(sortTxDesc);
  setText("list-count", `${list.length} lançamentos · ${brl(list.reduce((s, t) => s + t.valor, 0))}`);
  body.innerHTML = list.map((t) => `
    <tr>
      <td data-label="Data">${formatISODate(t.data)}${t.hora ? `<br><span class="muted">${t.hora}</span>` : ""}</td>
      <td data-label="Local">${t.local}${isFixo(t) ? ' <span class="badge badge-fixo">fixo</span>' : ""}${t.historico ? "" : ' <span class="badge">novo</span>'}</td>
      <td data-label="Quem">${t.pessoa}</td>
      <td data-label="Categoria">${t.categoria}</td>
      <td data-label="Pagto.">${t.pagamento}</td>
      <td data-label="Cartão">${t.cartao}</td>
      <td class="num" data-label="Valor">${brl(t.valor)}</td>
      <td class="tx-actions">${t.historico ? "" : `<button class="btn-link" data-edit="${t.id}" title="Editar este lançamento">editar</button> <button class="btn-link" data-del="${t.id}" title="Excluir este lançamento novo">excluir</button>`}</td>
    </tr>`).join("") || `<tr><td colspan="8" class="muted">Nenhum lançamento com esses filtros.</td></tr>`;
  document.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      location.href = `lancar.html?edit=${encodeURIComponent(btn.dataset.edit)}`;
    });
  });
  document.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (confirm("Excluir este lançamento novo? A base histórica não pode ser alterada.")) {
        novos = await storeRemove(btn.dataset.del, novos);
        render();
      }
    });
  });
}

function renderRecentNovos() {
  const host = el("recent-list");
  if (!host) return;
  const recent = [...novos].filter((t) => !t.historico).sort(sortTxDesc).slice(0, 5);
  host.innerHTML = recent.length ? recent.map((t) => `
    <div class="recent-row">
      <span>${formatISODate(t.data)} · ${t.local} · ${t.pessoa} · ${brl(t.valor)}</span>
      <span><button class="btn-link" data-edit="${t.id}">editar</button> <button class="btn-link" data-del="${t.id}">excluir</button></span>
    </div>`).join("") : '<p class="muted">Nenhum lançamento novo ainda.</p>';
  host.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      location.href = `lancar.html?edit=${encodeURIComponent(btn.dataset.edit)}`;
    });
  });
  host.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (confirm("Excluir este lançamento novo?")) {
        novos = await storeRemove(btn.dataset.del, novos);
        render();
      }
    });
  });
}

/* ---------- Metas mensais por categoria ---------- */
function renderMetas() {
  const host = el("metas-list");
  if (!host) return;
  const mes = currentMonth();
  const all = expenseTx(allTx()).filter((t) => monthOfDate(t.data) === mes);
  const gastoPorCat = new Map(sumBy(all, (t) => t.categoria));
  // Mostra TODAS as categorias (não só as com gasto no mês), para a meta
  // poder ser definida antes do primeiro gasto da categoria no mês.
  const cats = [...CATEGORIAS].sort(
    (a, b) => (gastoPorCat.get(b) || 0) - (gastoPorCat.get(a) || 0),
  );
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
      <span class="meta-cat">${cat}</span>
      <span class="meta-vals">${brl(gasto)}${temMeta ? ` de ${brl(teto)} · ${status}` : ` · ${status}`}</span>
      <div class="meta-track"><div class="meta-fill ${cls}" style="width:${temMeta ? Math.min(100, pct) : 0}%"></div></div>
      <label class="meta-edit">Teto R$ <input type="number" min="0" step="0.01" inputmode="decimal" class="meta-input" data-cat="${cat}" value="${temMeta ? teto : ""}" placeholder="ex.: 1500"></label>
      ${temMeta ? `<button class="btn-link" data-del-meta="${cat}" type="button">excluir</button>` : ""}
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

function initMetas() {
  const btn = el("btn-salvar-metas");
  if (!btn) return;
  btn.addEventListener("click", async () => {
    const inputs = document.querySelectorAll(".meta-input");
    for (const input of inputs) {
      const cat = input.dataset.cat;
      const v = parseValor(input.value.replace(".", ","));
      await persistMeta(cat, v);
    }
    setText("metas-msg", "Metas salvas.");
    render();
  });
}

/* ---------- Despesas fixas ---------- */
function fixaPagaNoMes(fixa, mes) {
  return expenseTx(allTx()).some(
    (t) =>
      monthOfDate(t.data) === mes &&
      normDesc(t.local) === normDesc(fixa.descricao) &&
      Math.abs(t.valor - fixa.valor) < 0.01,
  );
}
// Gasto "parecido" no mês: mesmo valor e mesma categoria, mesmo com
// descrição diferente (ex.: o débito veio pela automação do banco).
// Serve para não lançar a fixa duas vezes.
function fixaSimilarNoMes(fixa, mes) {
  return expenseTx(allTx()).find(
    (t) =>
      monthOfDate(t.data) === mes &&
      t.categoria === fixa.categoria &&
      Math.abs(t.valor - fixa.valor) < 0.01,
  );
}
function fixaTipo(f) { return f.tipo === "recorrente" ? "recorrente" : "fixa"; }
// Um lançamento é fixo quando foi lançado a partir de uma despesa fixa
// (fixo: true) ou quando casa com uma fixa cadastrada (mesma descrição,
// categoria e valor) — isso reconhece também os fixos já lançados antes,
// como o aluguel que já estava na base.
function isFixo(tx) {
  if (!tx || tx.kind !== "expense") return false;
  if (tx.fixo === true) return true;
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
    data: `${mes}-${String(dia).padStart(2, "0")}`,
    hora: new Date().toTimeString().slice(0, 5),
    pessoa: ultimo.pessoa || "Robson",
    origem: "App",
    pagamento: "Débito",
    local: fixa.descricao,
    valor: fixa.valor,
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
    if (fixaTipo(fixa) !== "recorrente") continue;
    if (hoje < fixa.dia) continue;
    if (fixaPagaNoMes(fixa, mes) || fixaSimilarNoMes(fixa, mes)) continue;
    const tx = criarGastoFixa(fixa, mes);
    const dup = allTx().find((t) => isPotentialDuplicate(tx, t));
    if (dup) continue;
    novos = await storeAdd(tx, novos);
  }
}

function renderFixas() {
  const host = el("fixas-list");
  if (!host) return;
  const mes = currentMonth();
  setText("fixas-title", `Despesas fixas — ${monthName(mes)}`);
  if (!fixas.length) {
    host.innerHTML = '<p class="muted">Nenhuma despesa fixa cadastrada neste espaço. Adicione uma abaixo.</p>';
    return;
  }
  const total = fixas.reduce((s, f) => s + f.valor, 0);
  const pagas = fixas.filter((f) => fixaPagaNoMes(f, mes)).length;
  setText("fixas-resumo", `${fixas.length} fixas · ${brl(total)}/mês · ${pagas} paga(s) neste mês`);
  host.innerHTML = fixas.map((f) => {
    const paga = fixaPagaNoMes(f, mes);
    const tipo = fixaTipo(f);
    return `<div class="fixa-row">
      <span class="fixa-desc">${f.descricao} <span class="muted">· ${f.categoria} · dia ${f.dia} · ${tipo === "recorrente" ? "Recorrente" : "Fixa"}</span></span>
      <span class="fixa-valor">${brl(f.valor)}</span>
      <span class="badge ${paga ? "badge-paga" : "badge-pendente"}">${paga ? "Paga ✓" : "Pendente"}</span>
      ${tipo === "recorrente"
        ? '<span class="muted">Lança sozinha</span>'
        : `<button class="btn-ghost btn-mini" data-lancar-fixa="${f.id}" type="button" ${paga ? "disabled" : ""}>Lançar agora</button>`}
      <button class="btn-link" data-del-fixa="${f.id}" type="button">excluir</button>
    </div>`;
  }).join("");
  host.querySelectorAll("[data-lancar-fixa]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const fixa = fixas.find((f) => f.id === btn.dataset.lancarFixa);
      if (!fixa || fixaPagaNoMes(fixa, mes)) return;
      const similar = fixaSimilarNoMes(fixa, mes);
      if (similar && !confirm(`Já existe um gasto de ${brl(similar.valor)} em ${similar.categoria} neste mês ("${similar.local}", ${formatISODate(similar.data)}). Lançar "${fixa.descricao}" mesmo assim?`)) return;
      const tx = criarGastoFixa(fixa, mes);
      const dup = allTx().find((t) => isPotentialDuplicate(tx, t));
      if (dup) {
        setText("fixas-msg", `Já existe "${dup.local}" de ${brl(dup.valor)} em ${formatISODate(dup.data)} — não lancei de novo.`);
        return;
      }
      novos = await storeAdd(tx, novos);
      setText("fixas-msg", `Lançado: ${brl(tx.valor)} — ${tx.local} (${formatISODate(tx.data)}).`);
      render();
    });
  });
  host.querySelectorAll("[data-del-fixa]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (confirm("Excluir esta despesa fixa?")) {
        await persistFixaRemove(btn.dataset.delFixa);
        render();
      }
    });
  });
}

function initFixas() {
  const form = el("fixa-form");
  if (!form) return;
  const sel = el("f-fixa-categoria");
  if (sel && !sel.options.length) {
    sel.innerHTML = CATEGORIAS.map((o) => `<option value="${o}">${o}</option>`).join("");
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const descricao = el("f-fixa-desc").value.trim();
    const valor = parseValor(el("f-fixa-valor").value);
    const dia = Number(el("f-fixa-dia").value);
    if (!descricao) { setText("fixas-msg", "Informe a descrição da despesa fixa."); return; }
    if (!Number.isFinite(valor) || valor <= 0) { setText("fixas-msg", "Informe um valor válido maior que zero."); return; }
    if (!Number.isFinite(dia) || dia < 1 || dia > 31) { setText("fixas-msg", "O dia do mês vai de 1 a 31."); return; }
    await persistFixaAdd({
      descricao,
      valor: Math.round(valor * 100) / 100,
      categoria: el("f-fixa-categoria").value,
      dia,
      tipo: el("f-fixa-tipo")?.value === "recorrente" ? "recorrente" : "fixa",
    });
    setText("fixas-msg", `Despesa fixa "${descricao}" adicionada.`);
    form.reset();
    render();
  });
}

/* ---------- Cartões e contas ---------- */
// "De quem é": no Pessoal, só a pessoa logada; no Casal, os membros do espaço.
async function fillCartaoPessoaOptions() {
  const sel = el("f-cartao-pessoa");
  if (!sel) return;
  const eu = (typeof Auth !== "undefined" && Auth.isEnabled && Auth.isEnabled() && Auth.displayName) ? String(Auth.displayName() || "").trim() : "";
  if (spaceTipo === "pessoal") {
    if (eu) fillSelect("f-cartao-pessoa", [eu]);
    return;
  }
  try {
    const wsId = (typeof Store !== "undefined" && Store.space && Store.space.workspaceId) || null;
    const nomes = wsId ? await Auth.casalMemberNames(wsId) : [];
    if (nomes && nomes.length) fillSelect("f-cartao-pessoa", nomes);
  } catch { /* mantém Robson/Yanca do HTML */ }
}
function renderCartoes() {
  const host = el("cartoes-list");
  if (!host) return;
  setText("cartoes-title", "Cartões e contas");
  if (!cartoes.length) {
    host.innerHTML = '<p class="muted">Nenhum cartão cadastrado neste espaço. Adicione um abaixo.</p>';
    setText("cartoes-resumo", "");
  } else {
    setText("cartoes-resumo", `${cartoes.length} cartão(ões) cadastrado(s) neste espaço`);
    host.innerHTML = cartoes.map((c) => `
      <div class="cartao-row">
        <span class="cartao-desc">${c.nome} <span class="muted">· ${c.banco} · ${c.pessoa}</span></span>
        <button class="btn-link" data-del-cartao="${c.id}" type="button">excluir</button>
      </div>`).join("");
    host.querySelectorAll("[data-del-cartao]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (confirm("Excluir este cartão?")) {
          await persistCartaoRemove(btn.dataset.delCartao);
          render();
        }
      });
    });
  }
  safe(fillCartaoPessoaOptions);
}
function initCartoes() {
  const form = el("cartao-form");
  if (!form) return;
  safe(fillCartaoPessoaOptions);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nome = el("f-cartao-nome").value.trim();
    const banco = el("f-cartao-banco").value.trim();
    const pessoa = el("f-cartao-pessoa").value;
    if (!nome) { setText("cartoes-msg", "Informe o nome do cartão."); return; }
    if (!banco) { setText("cartoes-msg", "Informe o banco."); return; }
    if (!pessoa) { setText("cartoes-msg", "Informe de quem é o cartão."); return; }
    await persistCartaoAdd({ nome, banco, pessoa });
    setText("cartoes-msg", `Cartão "${nome}" adicionado.`);
    form.reset();
    render();
  });
}

/* ---------- Relatório mensal ---------- */
function initReport() {
  const sel = el("f-mes-rel");
  if (!sel) return;
  const months = [...new Set(expenseTx(allTx()).map((t) => monthOfDate(t.data)))].sort().reverse();
  const cur = currentMonth();
  if (!months.includes(cur)) months.unshift(cur);
  sel.innerHTML = months.map((m) => `<option value="${m}">${monthName(m)}</option>`).join("");
  reportMes = sel.value;
  sel.addEventListener("change", () => {
    reportMes = sel.value;
    renderReport();
  });
}

function renderReport() {
  if (!el("rel-total")) return;
  if (!reportMes) reportMes = currentMonth();
  const all = expenseTx(allTx());
  const mesTx = all.filter((t) => monthOfDate(t.data) === reportMes);
  const antTx = all.filter((t) => monthOfDate(t.data) === prevMonth(reportMes));
  const total = mesTx.reduce((s, t) => s + t.valor, 0);
  const totalAnt = antTx.reduce((s, t) => s + t.valor, 0);
  const diff = total - totalAnt;
  const diffPct = totalAnt ? ((diff / totalAnt) * 100).toFixed(1).replace(".", ",") : null;

  setText("rel-mes-titulo", `Relatório — ${monthName(reportMes)}`);
  setText("rel-total", brl(total));
  setText("rel-total-sub", `${mesTx.length} lançamentos`);
  setText("rel-ant", brl(totalAnt));
  setText(
    "rel-ant-sub",
    totalAnt
      ? `${diff >= 0 ? "+" : "−"} ${brl(Math.abs(diff))} (${diffPct}% vs ${monthName(prevMonth(reportMes))})`
      : `sem dados em ${monthName(prevMonth(reportMes))}`,
  );
  renderBars("rel-pessoa", sumBy(mesTx, (t) => t.pessoa), total);
  renderBars("rel-cat", sumBy(mesTx, (t) => t.categoria).slice(0, 8), total);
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
  const top = mesTx.slice().sort((a, b) => b.valor - a.valor).slice(0, 5);
  const body = el("rel-top-body");
  if (body) {
    body.innerHTML = top.map((t) => `
      <tr>
        <td data-label="Data">${formatISODate(t.data)}</td>
        <td data-label="Local">${t.local}</td>
        <td data-label="Quem">${t.pessoa}</td>
        <td data-label="Categoria">${t.categoria}</td>
        <td class="num" data-label="Valor">${brl(t.valor)}</td>
      </tr>`).join("") || `<tr><td colspan="5" class="muted">Nenhum lançamento neste mês.</td></tr>`;
  }
}

/* ---------- Espaço Casal: criar / entrar (só com login ligado) ---------- */
function renderCasalSetup() {
  const card = el("casal-setup");
  if (!card) return;
  const authOn = HAS_AUTH && Auth.isEnabled();
  const isCasal = spaceTipo === "casal";
  const ws = HAS_STORE && Store.space ? Store.space : null;
  const hasWs = isCasal && ws && ws.workspaceId && !String(ws.workspaceId).startsWith("local-");
  if (!authOn || !isCasal) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  setText("casal-setup-codigo", hasWs && ws.codigo ? `Código de convite deste espaço: ${ws.codigo} — passe para a outra pessoa entrar com ele.` : "");
  const createBox = el("casal-setup-criar");
  const joinBox = el("casal-setup-entrar");
  if (createBox) createBox.hidden = !!hasWs;
  if (joinBox) joinBox.hidden = !!hasWs;
}

function initCasalSetup() {
  const btnCriar = el("btn-criar-casal");
  if (btnCriar) {
    btnCriar.addEventListener("click", async () => {
      if (!HAS_AUTH) return;
      const nome = (el("casal-setup-nome")?.value || "Casal").trim() || "Casal";
      setText("casal-setup-msg", "Criando o espaço Casal…");
      try {
        const ws = await Auth.createCasalWorkspace(nome);
        setText("casal-setup-msg", `Espaço "${ws.nome}" criado! Código de convite: ${ws.codigo_convite} — passe para a outra pessoa.`);
        if (HAS_STORE) {
          const data = await Store.switchSpace("casal");
          syncStoreData(data);
          spaceTipo = "casal";
          updateSpaceUI();
        }
        render();
      } catch (e) {
        setText("casal-setup-msg", "Não foi possível criar o espaço: " + (e.message || "tente de novo."));
      }
    });
  }
  const btnEntrar = el("btn-entrar-casal");
  if (btnEntrar) {
    btnEntrar.addEventListener("click", async () => {
      if (!HAS_AUTH) return;
      const codigo = el("casal-setup-codigo-input")?.value || "";
      setText("casal-setup-msg", "Entrando no espaço Casal…");
      try {
        const ws = await Auth.joinCasalWorkspace(codigo);
        setText("casal-setup-msg", `Você entrou no espaço "${ws.nome}". Agora vocês dois veem os mesmos dados.`);
        if (HAS_STORE) {
          const data = await Store.switchSpace("casal");
          syncStoreData(data);
          spaceTipo = "casal";
          updateSpaceUI();
        }
        render();
      } catch (e) {
        setText("casal-setup-msg", "Não foi possível entrar: " + (e.message || "verifique o código."));
      }
    });
  }
}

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

function syncStoreData(data) {
  if (!data) return;
  novos = data.novos || [];
  metas = data.metas || {};
  fixas = data.fixas || [];
  cartoes = data.cartoes || [];
}

function initSpaceSwitch() {
  document.querySelectorAll("[data-espaco]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tipo = btn.dataset.espaco;
      if (tipo === spaceTipo) return;
      if (!HAS_STORE) {
        showError("A troca de espaço precisa do arquivo store.js — atualize a página.");
        return;
      }
      try {
        const data = await Store.switchSpace(tipo);
        syncStoreData(data);
        spaceTipo = tipo;
        state.mes = "todos";
        updateSpaceUI();
        safe(fillPessoaOptions);
        safe(atualizarSelectsCartao);
        render();
      } catch (e) {
        console.error("Falha ao trocar de espaço:", e);
        showError("Não foi possível trocar de espaço. Atualize a página e tente de novo.");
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
    precoCasal: Number(cfg.PRECO_CASAL || 29.90),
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
  a.innerHTML = '<span class="nav-ico">🛠️</span><span>Admin</span>';
  nav.appendChild(a);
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
  let rows = [];
  try {
    const client = await Auth.client();
    const { data, error } = await client.rpc("admin_listar_assinaturas");
    if (error) throw error;
    rows = data || [];
  } catch (e) {
    return;
  }
  const owners = cfgAssinatura().owners || [];
  const n = rows.filter((r) => r.pagamento_pendente).length;
  const novos = rows.filter((r) => !owners.includes(r.user_id) && r.created_at && Date.now() - new Date(r.created_at).getTime() < 7 * 24 * 60 * 60 * 1000).length;
  const total = n + novos;
  if (!total) return;
  const adminBtn = document.querySelector('[data-nav="admin"]');
  if (adminBtn && !adminBtn.querySelector(".admin-badge")) {
    const b = document.createElement("span");
    b.className = "admin-badge";
    b.textContent = String(total);
    adminBtn.appendChild(b);
  }
  const main = document.querySelector("main");
  if (!main || document.getElementById("pagamento-banner")) return;
  const partes = [];
  if (novos) partes.push(`<b>🆕 ${novos} cadastro(s) novo(s)</b>`);
  if (n) partes.push(`<b>💰 ${n} pagamento(s) aguardando confirmação</b>`);
  const div = document.createElement("div");
  div.id = "pagamento-banner";
  div.className = "trial-banner trial-banner-urgente";
  div.innerHTML = `${partes.join(" · ")} — veja no Admin. <a class="btn btn-small" href="admin.html">Abrir Admin</a>`;
  main.prepend(div);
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
    if (acessoLiberado()) { mostrarAvisoTrial(); return true; }
    mostrarPaywall();
    return false;
  } catch (e) {
    console.warn("Falha ao verificar assinatura, seguindo sem travar:", e);
    return true;
  }
}
/* ---------- Tour inicial ---------- */
const LS_TOUR = "seiva-casal-tour-v2";
const TOUR_STEPS = [
  { titulo: "Bem-vindo ao Sodotarp Finance! 💰", texto: "Aqui você controla as despesas da casa, sozinho ou em casal. Este tour rápido mostra onde fica cada coisa. Leva menos de 1 minuto.", seletor: null },
  { titulo: "Espaços: Pessoal e Casal", texto: "No Pessoal, só os seus gastos, só você vê. No Casal, os gastos dos dois juntos, no mesmo lugar. Troque aqui em cima quando quiser.", seletor: ".space-switch" },
  { titulo: "Lançar gasto", texto: "É por aqui que você registra um gasto: valor, local, forma de pagamento, cartão e categoria. A data já vem preenchida com hoje e o app lembra suas últimas escolhas.", seletor: '[data-nav="lancar"]' },
  { titulo: "Lançar pelo Bot 🤖", texto: "Novidade: dá para lançar gasto pelo Telegram também! Gere o código em Ajuda → Telegram, abra o bot e envie a foto da notinha ou digite como você fala (ex.: 45,90 Bono Mercado ou gastei 30 reais no futebol). Ele lê, você escolhe a categoria, o pagamento (só se ele não ler da nota) e o cartão (se foi no cartão), depois o espaço (Pessoal ou Casal) e o gasto aparece lá.", seletor: '[data-nav="telegram"]' },
  { titulo: "Cadastre seus cartões 💳", texto: "Em Cartões você cadastra os cartões e contas que usa — só o nome do cartão, o banco e de quem é (sem número e sem senha). O app e o bot passam a oferecer os seus cartões na hora de lançar.", seletor: '[data-nav="cartoes"]' },
  { titulo: "Filtro de período e Fixos x Variáveis", texto: "Escolha ver o mês atual, o anterior, o ano ou um período personalizado. Logo abaixo, o cartão Fixos x Variáveis mostra quanto é gasto fixo (aluguel, internet...) e quanto é variável (mercado, lazer...).", seletor: "#periodo-card" },
  { titulo: "Metas, Cartões, Despesas fixas e Relatório", texto: "Em Metas você define um teto por categoria. Em Cartões cadastra os cartões e contas que usa. Em Despesas fixas cadastra aluguel, internet, banho dos cachorros... e em Relatório vê o resumo do mês, por pessoa e por categoria.", seletor: '[data-nav="metas"]' },
  { titulo: "Teste grátis e assinatura", texto: "Você tem 30 dias grátis para testar tudo. Depois, a assinatura é de R$ 19,99/mês (Individual) ou R$ 29,90/mês (Casal, vale para os dois), no Pix. Sem cartão cadastrado e sem cobrança automática. Para rever este tour, vá em Ajuda. Bom uso! 🎉", seletor: null },
];
let tourIdx = 0;
function tourFechar(marcarVisto) {
  document.getElementById("tour-overlay")?.remove();
  document.querySelectorAll(".tour-highlight").forEach((e) => e.classList.remove("tour-highlight"));
  if (marcarVisto) { try { localStorage.setItem(LS_TOUR, "visto"); } catch { /* segue */ } }
}
function tourMostrar(i) {
  tourIdx = Math.max(0, Math.min(TOUR_STEPS.length - 1, i));
  const step = TOUR_STEPS[tourIdx];
  tourFechar(false);
  const overlay = document.createElement("div");
  overlay.id = "tour-overlay";
  overlay.innerHTML = `
    <div class="tour-card">
      <p class="muted">Passo ${tourIdx + 1} de ${TOUR_STEPS.length}</p>
      <h2>${step.titulo}</h2>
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
  const alvo = step.seletor ? document.querySelector(step.seletor) : null;
  if (alvo) {
    alvo.classList.add("tour-highlight");
    try { alvo.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* segue */ }
  }
  document.getElementById("tour-voltar")?.addEventListener("click", () => tourMostrar(tourIdx - 1));
  document.getElementById("tour-proximo")?.addEventListener("click", () => tourMostrar(tourIdx + 1));
  document.getElementById("tour-fim")?.addEventListener("click", () => tourFechar(true));
  document.getElementById("tour-pular")?.addEventListener("click", () => tourFechar(true));
}
function tourIniciar() { tourMostrar(0); }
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
  // Primeira vez no Dashboard: mostra o tour sozinho.
  const page = document.body.dataset.page || "dashboard";
  if (page !== "dashboard") return;
  let visto = null;
  try { visto = localStorage.getItem(LS_TOUR); } catch { /* segue */ }
  if (!visto) setTimeout(tourIniciar, 600);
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
function renderAdmin() {
  const host = el("admin-list");
  if (!host) return;
  if (!isOwner()) {
    host.innerHTML = '<p class="muted">Você não tem acesso a esta página.</p>';
    setText("admin-resumo", "");
    return;
  }
  (async () => {
    try {
      const client = await Auth.client();
      const { data, error } = await client.rpc("admin_listar_assinaturas");
      if (error) throw error;
      const rows = data || [];
      const pendentes = rows.filter((r) => r.pagamento_pendente).length;
      const ativos = rows.filter((r) => r.status === "ativa" || (r.status === "trial" && new Date(r.trial_fim) > new Date())).length;
      const owners = cfgAssinatura().owners || [];
      const eNovo = (r) => !owners.includes(r.user_id) && r.created_at && Date.now() - new Date(r.created_at).getTime() < 7 * 24 * 60 * 60 * 1000;
      const novos = rows.filter(eNovo).length;
      setText("admin-resumo", `${rows.length} usuário(s) · ${ativos} com acesso liberado · ${pendentes} pagamento(s) aguardando confirmação${novos ? ` · ${novos} novo(s)` : ""}`);
      host.innerHTML = rows.map((r) => {
        const pendente = r.pagamento_pendente ? ` <span class="badge badge-pendente">pagamento a confirmar${r.plano_solicitado ? ` (${r.plano_solicitado})` : ""}</span>` : "";
        const dono = owners.includes(r.user_id) ? ' <span class="badge badge-fixo">dono</span>' : "";
        const novo = eNovo(r) ? ' <span class="badge badge-fixo">🆕 Novo</span>' : "";
        return `<div class="admin-row">
          <div><b>${r.email || "(sem e-mail)"}</b>${dono}${novo}${pendente}<br>
          <span class="muted">Plano: ${r.plano || "individual"} · Status: ${r.status} · teste até ${formatISODate(String(r.trial_fim).slice(0, 10))} · acesso até ${formatISODate(String(r.acesso_ate).slice(0, 10))} · desde ${formatISODate(String(r.created_at).slice(0, 10))}<br>Identificador Pix: <b>${("SODOTARP" + String(r.user_id).replace(/-/g, "").slice(0, 8)).toUpperCase()}</b> — confira este código no extrato do banco</span></div>
          <div class="admin-actions">
            ${r.pagamento_pendente ? `<button class="btn" data-confirm="${r.user_id}" type="button">Confirmar pagamento (+30 dias)</button>` : ""}
            ${r.status === "bloqueada"
              ? `<button class="btn" data-unblock="${r.user_id}" type="button">Liberar</button>`
              : `<button class="btn btn-danger" data-block="${r.user_id}" type="button">Bloquear</button>`}
          </div>
        </div>`;
      }).join("") || '<p class="muted">Nenhum usuário ainda.</p>';
      host.querySelectorAll("[data-confirm]").forEach((b) => b.addEventListener("click", async () => {
        await client.rpc("admin_confirmar_pagamento", { p_user_id: b.dataset.confirm });
        renderAdmin();
      }));
      host.querySelectorAll("[data-block]").forEach((b) => b.addEventListener("click", async () => {
        if (!confirm("Bloquear este usuário? Ele perde o acesso ao app.")) return;
        await client.rpc("admin_bloquear", { p_user_id: b.dataset.block, p_bloquear: true });
        renderAdmin();
      }));
      host.querySelectorAll("[data-unblock]").forEach((b) => b.addEventListener("click", async () => {
        await client.rpc("admin_bloquear", { p_user_id: b.dataset.unblock, p_bloquear: false });
        renderAdmin();
      }));
    } catch (e) {
      host.innerHTML = '<p class="muted">Não foi possível carregar os usuários. Atualize a página.</p>';
    }
  })();
}

/* ---------- Aviso de novidade: bot do Telegram (some após 2 dias) ---------- */
const LS_NOVIDADE_TG = "seiva-casal-novidade-tg-v1";
function mostrarNovidadeTelegram() {
  const main = document.querySelector("main");
  if (!main || document.getElementById("novidade-tg")) return;
  try {
    const raw = localStorage.getItem(LS_NOVIDADE_TG);
    const st = raw ? JSON.parse(raw) : {};
    if (st.fechado) return;
    const agora = Date.now();
    const visto = st.visto || agora;
    if (!st.visto) localStorage.setItem(LS_NOVIDADE_TG, JSON.stringify({ visto: agora }));
    if (agora - visto > 2 * 24 * 60 * 60 * 1000) return; // some após 2 dias
  } catch { /* sem localStorage, mostra mesmo assim */ }
  const bot = (typeof window !== "undefined" && window.SEIVA_CONFIG && window.SEIVA_CONFIG.TELEGRAM_BOT) || "sodotarpfinance_bot";
  const div = document.createElement("div");
  div.className = "novidade-banner";
  div.id = "novidade-tg";
  div.innerHTML = `<div class="novidade-texto">🆕 <b>Novidade: lançar gasto pelo Telegram!</b> Envie a foto da notinha ou digite o valor no bot — ele aparece no seu Pessoal.</div><a class="btn btn-small" href="https://t.me/${bot}" target="_blank" rel="noopener">Abrir o bot</a><button type="button" class="novidade-fechar" aria-label="Fechar aviso">✕</button>`;
  div.querySelector(".novidade-fechar").addEventListener("click", () => {
    try { localStorage.setItem(LS_NOVIDADE_TG, JSON.stringify({ visto: Date.now(), fechado: true })); } catch { /* segue */ }
    div.remove();
  });
  main.prepend(div);
}

/* ---------- Render geral ---------- */
function render() {
  const all = expenseTx(allTx());
  const per = txNoPeriodo(all);
  safe(renderPeriodo);
  safe(mostrarNovidadeTelegram);
  safe(renderKpis, per);
  safe(renderMonthly, all);
  safe(renderBars, "cat-chart", sumBy(per, (t) => t.categoria), per.reduce((s, t) => s + t.valor, 0));
  safe(renderBars, "pay-chart", sumBy(per, (t) => t.pagamento), per.reduce((s, t) => s + t.valor, 0));
  safe(renderBars, "card-chart", sumBy(per, (t) => t.cartao), per.reduce((s, t) => s + t.valor, 0));
  safe(renderDaily, per);
  safe(renderList);
  safe(renderRecentNovos);
  safe(renderMetas);
  safe(renderFixas);
  safe(renderCartoes);
  safe(renderReport);
  safe(renderCasalSetup);
  safe(renderSyncBadge);
}

/* ---------- Formulário rápido ---------- */
function fillSelect(id, options) {
  const n = el(id);
  if (!n) return;
  n.innerHTML = options.map((o) => `<option value="${o}">${o}</option>`).join("");
}

function loadUltimoUso() {
  try { return JSON.parse(localStorage.getItem(LS_ULTIMO_USO)) || {}; } catch { return {}; }
}
function saveUltimoUso(o) {
  try { localStorage.setItem(LS_ULTIMO_USO, JSON.stringify(o)); } catch (e) { /* sem localStorage, segue */ }
}

function initForm() {
  const form = el("gasto-form");
  if (!form) return;
  fillSelect("f-categoria", CATEGORIAS);
  fillSelect("f-cartao", cartoesAtivos());
  el("f-data").value = todayISO();
  el("f-data").max = todayISO();
  // Botão do Telegram na página de lançar: abre a conversa com o bot.
  const btnTg = el("btn-tg-lancar");
  const bot = (typeof window !== "undefined" && window.SEIVA_CONFIG && window.SEIVA_CONFIG.TELEGRAM_BOT) || "";
  if (btnTg && bot) btnTg.href = `https://t.me/${bot}`;
  // "Quem gastou": no Pessoal, só a pessoa logada; no Casal, os membros do espaço.
  fillPessoaOptions();
  // Memória do último uso: pré-preenche quem gastou, pagamento, cartão e categoria.
  const ultimo = loadUltimoUso();
  if (ultimo.pessoa) { const sel = el("f-pessoa"); if (sel && [...sel.options].some((o) => o.value === ultimo.pessoa)) sel.value = ultimo.pessoa; }
  if (ultimo.pagamento && PAGAMENTOS.includes(ultimo.pagamento)) el("f-pagamento").value = ultimo.pagamento;
  if (ultimo.cartao && cartoesAtivos().includes(ultimo.cartao)) el("f-cartao").value = ultimo.cartao;
  if (ultimo.categoria && CATEGORIAS.includes(ultimo.categoria)) el("f-categoria").value = ultimo.categoria;

  // Modo edição (?edit=<id>): pré-preenche o formulário com o lançamento
  // e o submit atualiza em vez de criar um novo. Só vale para lançamentos
  // feitos no app — o histórico não tem botão de editar.
  const editId = new URLSearchParams(location.search).get("edit") || "";
  const editTx = editId ? novos.find((t) => t.id === editId && !t.historico) : null;
  if (editTx) {
    el("f-valor").value = String(editTx.valor).replace(".", ",");
    el("f-local").value = editTx.local;
    el("f-data").value = editTx.data;
    if ([...el("f-pessoa").options].some((o) => o.value === editTx.pessoa)) el("f-pessoa").value = editTx.pessoa;
    if (PAGAMENTOS.includes(editTx.pagamento)) el("f-pagamento").value = editTx.pagamento;
    if (cartoesAtivos().includes(editTx.cartao)) el("f-cartao").value = editTx.cartao;
    if (CATEGORIAS.includes(editTx.categoria)) el("f-categoria").value = editTx.categoria;
    const btnSubmit = form.querySelector('button[type="submit"]');
    if (btnSubmit) btnSubmit.textContent = "Salvar edição";
    setText("form-msg", `Editando: ${editTx.local} — ${brl(editTx.valor)} (${formatISODate(editTx.data)}).`);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    setText("form-msg", "");
    const valor = parseValor(el("f-valor").value);
    if (!Number.isFinite(valor) || valor <= 0) { setText("form-msg", "Informe um valor válido maior que zero."); return; }
    const local = el("f-local").value.trim();
    if (!local) { setText("form-msg", "Informe o local / descrição."); return; }
    const data = el("f-data").value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) { setText("form-msg", "Informe uma data válida."); return; }
    const pagamento = el("f-pagamento").value;
    const interna = el("f-interna").checked;

    // Regra do Seiva (movement-semantics): transferência interna não é despesa.
    const kind = classifyMovement({ rail: railOf(pagamento), direction: "out", verifiedInternal: interna });
    const tx = {
      data, hora: editTx ? (editTx.hora || "") : new Date().toTimeString().slice(0, 5),
      pessoa: el("f-pessoa").value, origem: "App",
      pagamento, local, valor: Math.round(valor * 100) / 100,
      cartao: pagamento === "Pix" || pagamento === "Dinheiro" ? "Não se aplica" : el("f-cartao").value,
      categoria: el("f-categoria").value, kind, base: false,
    };
    // Na edição, só os campos do formulário mudam: a hora original, a origem
    // (App/Telegram) e o id ficam como estavam.
    const patch = editTx
      ? { data: tx.data, hora: tx.hora, pessoa: tx.pessoa, pagamento: tx.pagamento, local: tx.local, valor: tx.valor, cartao: tx.cartao, categoria: tx.categoria, kind: tx.kind }
      : tx;
    const salvar = editTx ? (t) => storeUpdate(editId, t, novos) : (t) => storeAdd(t, novos);

    // Lembra as escolhas para o próximo lançamento rápido.
    saveUltimoUso({ pessoa: tx.pessoa, pagamento: tx.pagamento, cartao: tx.cartao, categoria: tx.categoria });

    if (kind === "internal_transfer") {
      setText("form-msg", "Transferência interna registrada, mas não entra no total de despesas. Ela fica guardada para conferência futura.");
      novos = await salvar(patch);
      if (editTx) { location.href = "lancamentos.html"; return; }
      render();
      form.reset();
      el("f-data").value = todayISO();
      return;
    }
    // Regra do Seiva (duplicate-candidate): avisar, nunca mesclar sozinho.
    const dup = allTx().find((t) => t.id !== editId && isPotentialDuplicate(tx, t));
    if (dup && !confirm(`Possível duplicata: já existe "${dup.local}" de ${brl(dup.valor)} em ${formatISODate(dup.data)} (${dup.pessoa}).\n\nLançar mesmo assim?`)) {
      setText("form-msg", `Não lancei de novo: já existe "${dup.local}" de ${brl(dup.valor)} em ${formatISODate(dup.data)}.`);
      return;
    }
    novos = await salvar(patch);
    if (editTx) { setText("form-msg", "Lançamento atualizado."); location.href = "lancamentos.html"; return; }
    render();
    setText("form-msg", `Gasto lançado: ${brl(tx.valor)} — ${tx.local} (${tx.pessoa}, ${formatISODate(tx.data)}).`);
    form.reset();
    el("f-data").value = todayISO();
    // Mantém quem gastou / pagamento / cartão / categoria do último uso.
    const u = loadUltimoUso();
    if (u.pessoa) el("f-pessoa").value = u.pessoa;
    if (u.pagamento) el("f-pagamento").value = u.pagamento;
    if (u.cartao) el("f-cartao").value = u.cartao;
    if (u.categoria) el("f-categoria").value = u.categoria;
  });
}

async function fillPessoaOptions() {
  const sel = el("f-pessoa");
  if (!sel) return;
  const eu = (typeof Auth !== "undefined" && Auth.isEnabled && Auth.isEnabled() && Auth.displayName) ? String(Auth.displayName() || "").trim() : "";
  if (spaceTipo === "pessoal") {
    if (eu) fillSelect("f-pessoa", [eu]);
    return;
  }
  try {
    const wsId = (typeof Store !== "undefined" && Store.space && Store.space.workspaceId) || null;
    const nomes = wsId ? await Auth.casalMemberNames(wsId) : [];
    if (nomes && nomes.length) fillSelect("f-pessoa", nomes);
  } catch { /* mantém Robson/Yanca do HTML */ }
}

// Repõe os dropdowns de cartão com os cartões do espaço atual (ao trocar
// de espaço), preservando a escolha se ela ainda existir na lista.
function atualizarSelectsCartao() {
  const lista = cartoesAtivos();
  const sel = el("f-cartao");
  if (sel) {
    const atual = sel.value;
    fillSelect("f-cartao", lista);
    if (lista.includes(atual)) sel.value = atual;
  }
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
  // Mesmo formato dos arquivos limpos: data;hora;pessoa;origem;pagamento;local;valor;cartao;categoria
  const q = (s) => String(s).includes(";") ? `"${String(s).replace(/"/g, '""')}"` : String(s);
  return [t.data, t.hora || "", t.pessoa, t.origem, t.pagamento, q(t.local), brNum(t.valor), q(t.cartao), q(t.categoria)].join(";");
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

/* ---------- Filtros (página Lançamentos) ---------- */
function initFilters() {
  if (!el("f-mes")) return;
  const months = [...new Set(allTx().map((t) => monthOfDate(t.data)))].sort();
  el("f-mes").innerHTML = `<option value="todos">Todos os meses</option>` + months.map((m) => `<option value="${m}">${monthName(m)}</option>`).join("");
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
  el("btn-export-novos").addEventListener("click", () => {
    const soApp = appTx(novos).filter((t) => t.kind === "expense");
    if (!soApp.length) { alert("Ainda não há lançamentos novos neste app para exportar."); return; }
    downloadCSV(soApp, "gastos_novos.csv");
  });
  el("btn-export-todos").addEventListener("click", () => {
    downloadCSV(expenseTx(allTx()), "gastos_completo.csv");
  });
  el("btn-limpar-novos").addEventListener("click", async () => {
    const soApp = appTx(novos);
    if (!soApp.length) return;
    if (confirm(`Apagar os ${soApp.length} lançamento(s) novo(s)? O histórico do casal não é afetado.`)) {
      novos = await storeClear();
      render();
    }
  });
}

/* ---------- Navegação ---------- */
/* ---------- Botões "i" de informação ---------- */
function initInfo() {
  let modal = el("info-modal");
  if (!modal) {
    modal = document.createElement("div");
    modal.className = "info-modal";
    modal.id = "info-modal";
    modal.hidden = true;
    modal.innerHTML = '<div class="info-modal-card"><p id="info-modal-text"></p><button class="btn" id="info-modal-fechar" type="button">Entendi</button></div>';
    document.body.appendChild(modal);
    modal.addEventListener("click", (e) => { if (e.target === modal || e.target.id === "info-modal-fechar") modal.hidden = true; });
  }
  document.querySelectorAll("[data-info]").forEach((b) => {
    if (!b.querySelector(".info-tip")) {
      const tip = document.createElement("span");
      tip.className = "info-tip";
      tip.textContent = b.dataset.info || "";
      b.appendChild(tip);
    }
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      setText("info-modal-text", b.dataset.info || "");
      modal.hidden = false;
    });
  });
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
      <a href="index.html" data-nav="dashboard"><span class="nav-ico">🏠</span><span>Dashboard</span></a>
      <a href="lancar.html" data-nav="lancar"><span class="nav-ico">➕</span><span>Lançar</span></a>
      <a href="lancamentos.html" data-nav="lancamentos"><span class="nav-ico">📋</span><span>Gastos</span></a>
      <a href="relatorio.html" data-nav="relatorio"><span class="nav-ico">📊</span><span>Relatório</span></a>
      <a href="https://t.me/sodotarpfinance_bot" data-nav="telegram" target="_blank" rel="noopener"><span class="nav-ico">🤖</span><span>Bot</span></a>`;
    nav.style.cssText = "display:flex;position:fixed;left:0;right:0;bottom:0;z-index:40;background:#fff;border-top:1px solid #ddd;box-shadow:0 -2px 12px rgba(0,0,0,.08);padding-bottom:env(safe-area-inset-bottom);";
    nav.querySelectorAll("a").forEach((a) => {
      a.style.cssText = "flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 2px 6px;color:#6b7c6b;text-decoration:none;font-size:.68rem;font-weight:700;";
    });
    nav.querySelectorAll(".nav-ico").forEach((s) => { s.style.fontSize = "1.3rem"; });
    document.body.appendChild(nav);
    document.body.style.paddingBottom = "76px";
  }
  const page = document.body.dataset.page || "dashboard";
  document.querySelectorAll("[data-nav]").forEach((a) => {
    if (a.dataset.nav === page) a.classList.add("active");
  });
}

/* ---------- Inicialização ---------- */
document.addEventListener("DOMContentLoaded", async () => {
  // 1. Guarda de login — só vale com Supabase configurado E Auth ligado.
  // Sem isso, o app segue exatamente como antes, sem login.
  try {
    if (HAS_AUTH && (await Auth.requireSession())) return; // redirecionou p/ login
  } catch (e) {
    console.warn("Guarda de login indisponível, seguindo sem login:", e);
  }

  // 2. Histórico e lançamentos vêm do Store (tabela `lancamentos` do
  // Supabase, quando configurado) — não há mais base embutida em data.js.
  // Se o Store falhar, o dashboard ainda renderiza (vazio), sem travar.

  // 3. Carrega lançamentos, metas, fixas e cartões do espaço atual. Qualquer
  // falha aqui NÃO pode impedir o dashboard de renderizar.
  if (HAS_STORE) {
    try {
      novos = await Store.init();
      spaceTipo = Store.space ? Store.space.tipo : "casal";
      metas = Store.metas || {};
      fixas = Store.fixas || [];
      cartoes = Store.cartoes || [];
      if (HAS_AUTH) safe(() => Auth.updateLogoutButton());
    } catch (e) {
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
  safe(initNav);
  safe(mostrarAvisoPagamentos);
  safe(initInfo);
  safe(initPeriodo);
  safe(initSpaceSwitch);
  safe(initFilters);
  safe(initForm);
  safe(initMetas);
  safe(initFixas);
  safe(initCartoes);
  safe(initReport);
  safe(initCasalSetup);
  safe(renderAdmin);
  safe(initConta);
  safe(initTour);
  try {
    render();
  } catch (e) {
    console.error("Falha ao renderizar o painel:", e);
    showError("Não foi possível mostrar o painel. Atualize a página — se continuar, limpe o cache do navegador.");
  }
});
