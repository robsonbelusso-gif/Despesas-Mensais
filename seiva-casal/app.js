/* Seiva Casal — Robson & Yanca (versão com páginas separadas + sincronização)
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
 *   index.html       → Dashboard (indicadores + visuais)
 *   lancamentos.html → Lista detalhada com filtros + exportação CSV
 *   lancar.html      → Formulário rápido de lançamento
 *
 * Persistência: os lançamentos novos passam pela camada Store (store.js).
 * Sem Supabase configurado (config.js vazio), ficam no localStorage
 * deste navegador. Com Supabase configurado, ficam na tabela
 * `lancamentos` do projeto e sincronizam entre os dois celulares.
 * A base histórica (lançamentos históricos) é imutável e vem de data.js.
 */

const CATEGORIAS = ["Casa","Mercado","Farmácia","Lazer","Animais","Saúde/Bem-estar","Combustível","Manutenção","Manutenção Veicular","Restaurante/Delivery","Padaria","Pessoal","Presente","Vestuário","Outros"];
const CARTOES = ["Pix/Dinheiro","Sicoob Conjunta","Sicoob Robson","Sicoob Mastercard Gold Plus","Sicoobcard Mastercard Classico","Merc. Pago Robson","Sicredi Yanca","Sicredi Mastercard Gold","Cartão C6 Standard Mastercard","Não identificado","Não se aplica"];
const PAGAMENTOS = ["Pix","Débito","Crédito","Cartão","Dinheiro"];
const LS_ULTIMO_USO = "seiva-casal-ultimo-uso-v1";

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

/* ---------- Dados ---------- */
const BASE = BASE_TRANSACTIONS.map((t) => ({
  data: t.data, hora: t.hora || "", pessoa: t.pessoa, origem: t.origem || "Manual",
  pagamento: t.pagamento, local: t.local, valor: Number(t.valor),
  cartao: t.cartao || "Não identificado", categoria: t.categoria || "Sem categoria",
  kind: "expense", base: true,
}));

let novos = [];
function allTx() { return [...BASE, ...novos]; }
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

/* ---------- Render (só toca nos elementos que existem na página) ---------- */
function el(id) { return document.getElementById(id); }
function setText(id, txt) { const n = el(id); if (n) n.textContent = txt; }

function renderSyncBadge() {
  const badge = el("sync-badge");
  if (!badge) return;
  const labels = {
    local: "Só neste aparelho",
    sync: "Sincronizado ✓",
    offline: "Sem conexão — salvo só aqui",
  };
  badge.textContent = labels[Store.status] || Store.status;
  badge.classList.toggle("offline", Store.status === "offline");
  badge.classList.toggle("local", Store.status === "local");
}

function renderKpis() {
  if (!el("kpi-total")) return;
  const all = expenseTx(allTx());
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
  setText("kpi-ticket", brl(all.length ? total / all.length : 0));
  setText("kpi-ticket-sub", "ticket médio por lançamento");
  setText("kpi-novos", String(novos.length));
  setText("kpi-novos-sub", novos.length ? `${brl(novos.reduce((s, t) => s + t.valor, 0))} lançados neste app` : "nenhum lançamento novo ainda");
  setText("base-note", `Base histórica: lançamentos históricos · [total privado] (período histórico)${novos.length ? ` + ${novos.length} novo(s) neste app` : ""}.`);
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
    </div>`).join("");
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

function renderList() {
  const body = el("tx-body");
  if (!body) return;
  const list = filteredTx().slice().sort((a, b) => (b.data + (b.hora || "")).localeCompare(a.data + (a.hora || "")));
  setText("list-count", `${list.length} lançamentos · ${brl(list.reduce((s, t) => s + t.valor, 0))}`);
  body.innerHTML = list.map((t) => `
    <tr>
      <td>${formatISODate(t.data)}${t.hora ? `<br><span class="muted">${t.hora}</span>` : ""}</td>
      <td>${t.local}${t.base ? "" : ' <span class="badge">novo</span>'}</td>
      <td>${t.pessoa}</td>
      <td>${t.categoria}</td>
      <td>${t.pagamento}</td>
      <td>${t.cartao}</td>
      <td class="num">${brl(t.valor)}</td>
      <td>${t.base ? "" : `<button class="btn-link" data-del="${t.id}" title="Excluir este lançamento novo">excluir</button>`}</td>
    </tr>`).join("") || `<tr><td colspan="8" class="muted">Nenhum lançamento com esses filtros.</td></tr>`;
  document.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (confirm("Excluir este lançamento novo? A base histórica não pode ser alterada.")) {
        novos = await Store.remove(btn.dataset.del, novos);
        render();
      }
    });
  });
}

function renderRecentNovos() {
  const host = el("recent-list");
  if (!host) return;
  const recent = [...novos].slice().sort((a, b) => (b.data + (b.hora || "")).localeCompare(a.data + (a.hora || ""))).slice(0, 5);
  host.innerHTML = recent.length ? recent.map((t) => `
    <div class="recent-row">
      <span>${formatISODate(t.data)} · ${t.local} · ${t.pessoa} · ${brl(t.valor)}</span>
      <button class="btn-link" data-del="${t.id}">excluir</button>
    </div>`).join("") : '<p class="muted">Nenhum lançamento novo ainda.</p>';
  host.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (confirm("Excluir este lançamento novo?")) {
        novos = await Store.remove(btn.dataset.del, novos);
        render();
      }
    });
  });
}

function render() {
  const all = expenseTx(allTx());
  renderKpis();
  renderMonthly(all);
  renderBars("cat-chart", sumBy(all, (t) => t.categoria), all.reduce((s, t) => s + t.valor, 0));
  renderBars("pay-chart", sumBy(all, (t) => t.pagamento), all.reduce((s, t) => s + t.valor, 0));
  renderBars("card-chart", sumBy(all, (t) => t.cartao), all.reduce((s, t) => s + t.valor, 0));
  renderDaily(all);
  renderList();
  renderRecentNovos();
  renderSyncBadge();
}

/* ---------- Formulário rápido ---------- */
function fillSelect(id, options) {
  el(id).innerHTML = options.map((o) => `<option value="${o}">${o}</option>`).join("");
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
  fillSelect("f-cartao", CARTOES);
  el("f-data").value = todayISO();
  el("f-data").max = todayISO();

  // Memória do último uso: pré-preenche quem gastou, pagamento, cartão e categoria.
  const ultimo = loadUltimoUso();
  if (ultimo.pessoa && ["Robson", "Yanca"].includes(ultimo.pessoa)) el("f-pessoa").value = ultimo.pessoa;
  if (ultimo.pagamento && PAGAMENTOS.includes(ultimo.pagamento)) el("f-pagamento").value = ultimo.pagamento;
  if (ultimo.cartao && CARTOES.includes(ultimo.cartao)) el("f-cartao").value = ultimo.cartao;
  if (ultimo.categoria && CATEGORIAS.includes(ultimo.categoria)) el("f-categoria").value = ultimo.categoria;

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
      data, hora: new Date().toTimeString().slice(0, 5),
      pessoa: el("f-pessoa").value, origem: "App",
      pagamento, local, valor: Math.round(valor * 100) / 100,
      cartao: pagamento === "Pix" || pagamento === "Dinheiro" ? "Não se aplica" : el("f-cartao").value,
      categoria: el("f-categoria").value, kind, base: false,
    };

    // Lembra as escolhas para o próximo lançamento rápido.
    saveUltimoUso({ pessoa: tx.pessoa, pagamento: tx.pagamento, cartao: tx.cartao, categoria: tx.categoria });

    if (kind === "internal_transfer") {
      setText("form-msg", "Transferência interna registrada, mas não entra no total de despesas (regra do Seiva). Ela fica guardada para conferência futura.");
      novos = await Store.add(tx, novos);
      render();
      form.reset();
      el("f-data").value = todayISO();
      return;
    }
    // Regra do Seiva (duplicate-candidate): avisar, nunca mesclar sozinho.
    const dup = allTx().find((t) => isPotentialDuplicate(tx, t));
    if (dup && !confirm(`Possível duplicata: já existe "${dup.local}" de ${brl(dup.valor)} em ${formatISODate(dup.data)} (${dup.pessoa}).\n\nLançar mesmo assim?`)) return;
    novos = await Store.add(tx, novos);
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
  const months = [...new Set(BASE.map((t) => monthOfDate(t.data)))].sort();
  el("f-mes").innerHTML = `<option value="todos">Todos os meses</option>` + months.map((m) => `<option value="${m}">${monthName(m)}</option>`).join("");
  fillSelect("f-categoria-f", ["todos", ...CATEGORIAS]);
  el("f-categoria-f").querySelector("option").textContent = "Todas as categorias";
  fillSelect("f-pagamento-f", ["todos", ...PAGAMENTOS]);
  el("f-pagamento-f").querySelector("option").textContent = "Todos os pagamentos";
  fillSelect("f-cartao-f", ["todos", ...CARTOES]);
  el("f-cartao-f").querySelector("option").textContent = "Todos os cartões";
  const bind = (id, key) => el(id).addEventListener("change", () => { state[key] = el(id).value; render(); });
  bind("f-mes", "mes"); bind("f-pessoa", "pessoa"); bind("f-categoria-f", "categoria");
  bind("f-pagamento-f", "pagamento"); bind("f-cartao-f", "cartao");
  el("f-busca").addEventListener("input", () => { state.busca = el("f-busca").value; render(); });
  el("btn-export-novos").addEventListener("click", () => {
    if (!novos.length) { alert("Ainda não há lançamentos novos neste app para exportar."); return; }
    downloadCSV(novos.filter((t) => t.kind === "expense"), "gastos_novos_seiva_casal.csv");
  });
  el("btn-export-todos").addEventListener("click", () => {
    downloadCSV(expenseTx(allTx()), "gastos_completo_seiva_casal.csv");
  });
  el("btn-limpar-novos").addEventListener("click", async () => {
    if (!novos.length) return;
    if (confirm(`Apagar os ${novos.length} lançamento(s) novo(s)? A base histórica de 259 não é afetada.`)) {
      novos = await Store.clear(novos);
      render();
    }
  });
}

/* ---------- Navegação ---------- */
function initNav() {
  const page = document.body.dataset.page || "dashboard";
  document.querySelectorAll("[data-nav]").forEach((a) => {
    if (a.dataset.nav === page) a.classList.add("active");
  });
}

/* ---------- Inicialização ---------- */
document.addEventListener("DOMContentLoaded", async () => {
  try {
    novos = await Store.init();
  } catch (e) {
    console.warn("Falha ao carregar lançamentos novos, usando cache local:", e);
    novos = Store.loadLocal();
  }
  Store.onStatusChange(() => renderSyncBadge());
  initNav();
  initFilters();
  initForm();
  render();
});
