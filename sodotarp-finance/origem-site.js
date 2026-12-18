(() => {
  'use strict';
  const key = 'origem', value = 'sodotarp';
  function chegouPeloSite(loc, standalone = false) {
    return !standalone && new URL(loc).searchParams.getAll(key).join(',') === value;
  }
  function destinoComOrigem(href, loc, ativo) {
    // Só páginas do mesmo app. Não reescreve âncoras, downloads ou links externos.
    if (!ativo || typeof href !== 'string' || !href || href.startsWith('#')) return href;
    const atual = new URL(loc), destino = new URL(href, atual);
    if (destino.origin !== atual.origin || !/^\/(?:[a-z0-9_-]+(?:\.html)?\/?)?$/i.test(destino.pathname)) return href;
    destino.searchParams.set(key, value);
    return destino.pathname + destino.search + destino.hash;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { chegouPeloSite, destinoComOrigem };
    return;
  }
  const standalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  const ativo = chegouPeloSite(window.location.href, standalone);
  function destino(href) { return destinoComOrigem(href, window.location.href, ativo); }
  window.SodotarpOrigem = Object.freeze({ destino });
  if (!ativo) return;
  function atualizar(no) {
    if (!no.matches) return;
    const aplicar = el => {
      if (el.hasAttribute('data-sodotarp-return')) el.hidden = false;
      if (el.matches('a[href]:not([download])')) {
        const original = el.getAttribute('href'), proximo = destino(original);
        if (original !== proximo) el.setAttribute('href', proximo);
      }
    };
    aplicar(no);
    no.querySelectorAll('[data-sodotarp-return], a[href]:not([download])').forEach(aplicar);
  }
  atualizar(document.documentElement);
  new MutationObserver(records => {
    for (const rec of records) rec.addedNodes.forEach(atualizar);
  }).observe(document.documentElement, { childList:true, subtree:true });
})();
