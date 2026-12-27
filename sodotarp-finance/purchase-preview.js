/* Simulação manual: não lê conta, histórico, sessão, storage ou regra de lançamento. */
(function () {
  "use strict";
  const MAX_CENTS = 100000000; // R$ 1 milhão, somente para limitar entrada e exibição.
  function cents(value) {
    const text = String(value).trim();
    if (!text) return null;
    // Português brasileiro: 1234,56 / 1.234,56; decimal com ponto só com 1–2 casas.
    if (!/^(?:\d{1,9}(?:[,.]\d{1,2})?|[1-9]\d{0,2}(?:\.\d{3}){1,2}(?:,\d{1,2})?)$/.test(text)) return NaN;
    const canonical = text.includes(",") || /^[1-9]\d{0,2}(?:\.\d{3}){1,2}$/.test(text)
      ? text.replace(/\./g, "").replace(",", ".") : text;
    const [whole, fraction = ""] = canonical.split(".");
    const n = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    return Number.isSafeInteger(n) && n <= MAX_CENTS ? n : NaN;
  }
  function simulate(totalInput, countInput, cashInput, limitInput) {
    const total = cents(totalInput), cash = cents(cashInput), limit = cents(limitInput);
    const text = String(countInput).trim();
    const count = /^\d{1,2}$/.test(text) ? Number(text) : NaN;
    if (!(total > 0)) return { error: "Informe o valor total da compra parcelada, entre R$ 0,01 e R$ 1.000.000,00.", field: "total" };
    if (!Number.isInteger(count) || count < 1 || count > 60 || count > total)
      return { error: "Informe de 1 a 60 parcelas, ao menos um centavo por parcela.", field: "count" };
    if (cash !== null && !(cash > 0)) return { error: "Informe um preço à vista válido ou deixe o campo em branco.", field: "cash" };
    if (limit !== null && !Number.isFinite(limit)) return { error: "Informe um limite mensal válido (zero é permitido) ou deixe em branco.", field: "limit" };
    // Distribuir o resto de centavos pelas primeiras parcelas; não é o calendário real do cartão.
    const base = Math.floor(total / count), larger = total % count;
    const max = base + (larger ? 1 : 0);
    return { total, count, base, larger, max, cashDiff: cash === null ? null : total - cash,
      budgetDiff: limit === null ? null : limit - max };
  }
  if (typeof module === "object" && module.exports) module.exports = { cents, simulate };
  if (typeof document === "undefined") return;
  const host = document.getElementById("purchase-preview");
  if (!host || host.dataset.bound === "1") return;
  const fields = {};
  for (const key of ["total", "count", "cash", "limit"]) {
    fields[key] = document.getElementById("purchase-preview-" + key);
    if (!fields[key]) return;
  }
  const result = document.getElementById("purchase-preview-result");
  const status = document.getElementById("purchase-preview-status");
  const button = document.getElementById("purchase-preview-run");
  const reset = document.getElementById("purchase-preview-reset");
  if (!result || !status || !button || !reset) return;
  host.dataset.bound = "1";
  const brl = n => (n / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const line = (label, value) => {
    const row = document.createElement("div");
    const title = document.createElement("dt"), amount = document.createElement("dd");
    title.textContent = label; amount.textContent = value; row.append(title, amount);
    return row;
  };
  function clearResult() {
    result.replaceChildren();
    result.hidden = true;
    status.textContent = "";
    Object.values(fields).forEach(f => f.removeAttribute("aria-invalid"));
  }
  function clearAll() {
    Object.values(fields).forEach(f => { f.value = ""; });
    clearResult();
  }
  const closeAndClear = () => { clearAll(); host.open = false; };
  // O cliente já existente é usado apenas para escutar o nome do evento.
  // Não abre sessão, não consulta identidade e não lê o objeto da sessão.
  let watchedClient = null, authSubscription = null;
  function installAuthWatch() {
    try {
      if (typeof Auth === "undefined" || typeof Auth.isEnabled !== "function") return false;
      if (!Auth.isEnabled()) return watchedClient === null;
      const client = Auth._client;
      if (!client?.auth?.onAuthStateChange) return false;
      if (client === watchedClient) return true;
      const replaced = watchedClient !== null;
      const watch = client.auth.onAuthStateChange(event => {
        // Troca de sessão, saída, atualização ou renovação: nunca mantenha
        // valores digitados sob o contexto anterior, nem leia dados do evento.
        if (event !== "INITIAL_SESSION") closeAndClear();
      });
      const next = watch?.data?.subscription;
      if (!next || typeof next.unsubscribe !== "function") return false;
      const previous = authSubscription;
      watchedClient = client;
      authSubscription = next;
      try { previous?.unsubscribe?.(); } catch { /* Não afeta a saída. */ }
      return !replaced;
    } catch { return false; }
  }
  function allowInteraction() {
    if (!installAuthWatch()) { closeAndClear(); return false; }
    return true;
  }
  function run() {
    clearResult();
    if (!host.open || document.hidden || !allowInteraction()) return;
    const out = simulate(fields.total.value, fields.count.value, fields.cash.value, fields.limit.value);
    if (out.error) {
      status.textContent = out.error;
      fields[out.field].setAttribute("aria-invalid", "true");
      fields[out.field].focus();
      return;
    }
    result.append(line("Total da compra informado", brl(out.total)));
    if (!out.larger) result.append(line("Parcelas estimadas", out.count + " × " + brl(out.base)));
    else {
      result.append(line("Parcelas estimadas", out.larger + " × " + brl(out.base + 1) + " + " + (out.count - out.larger) + " × " + brl(out.base)));
    }
    if (out.cashDiff !== null) result.append(line("Comparação ao preço à vista",
      out.cashDiff === 0 ? "Mesmo valor total" : brl(Math.abs(out.cashDiff)) + (out.cashDiff > 0 ? " a mais no parcelado" : " a menos no parcelado")));
    if (out.budgetDiff !== null) result.append(line("Comparação ao limite manual (maior parcela)",
      out.budgetDiff === 0 ? "No limite informado (diferença " + brl(0) + ")" : out.budgetDiff > 0 ? brl(out.budgetDiff) + " abaixo do limite" : brl(-out.budgetDiff) + " acima do limite"));
    result.hidden = false;
    status.textContent = "Estimativa calculada. Nenhuma compra foi registrada.";
  }
  for (const input of Object.values(fields)) {
    input.addEventListener("input", () => { if (allowInteraction()) clearResult(); });
    input.addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); run(); }
    });
  }
  button.addEventListener("click", run);
  reset.addEventListener("click", () => { clearAll(); if (host.open) fields.total.focus(); });
  host.addEventListener("toggle", () => { if (!host.open) clearAll(); else allowInteraction(); });
  document.addEventListener("click", event => {
    const target = event.target;
    if (target?.closest?.("[data-espaco], #btn-sair, .finance-header-signout, #acesso-pausado-sair, #dashboard-values-toggle, #report-print")) closeAndClear();
    else if (target?.closest?.("#purchase-preview > summary")) {
      if (host.open) clearAll();
      else if (!allowInteraction()) event.preventDefault();
    }
  }, true);
  document.addEventListener("visibilitychange", () => { if (document.hidden) closeAndClear(); });
  window.addEventListener("pagehide", closeAndClear);
  window.addEventListener("beforeprint", closeAndClear);
  window.addEventListener("offline", closeAndClear);
  // Apenas a chave do evento, nunca os seus valores nem o armazenamento.
  window.addEventListener("storage", event => { if (event.key === null || event.key?.startsWith("sb-")) closeAndClear(); });
  window.addEventListener("pageshow", event => { if (event.persisted) closeAndClear(); });
  installAuthWatch();
  clearAll();
})();
