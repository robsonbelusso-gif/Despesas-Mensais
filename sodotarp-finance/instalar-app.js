(() => {
  'use strict';
  const standalone = window.matchMedia('(display-mode: standalone)');
  const agent = navigator.userAgent || '';
  const iphone = /iPad|iPhone|iPod/i.test(agent) ||
    (/Mac/i.test(navigator.platform || '') && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(agent);
  let pending = null;
  let installed = false;

  function text(action, panel) {
    panel.replaceChildren();
    const line = document.createElement('p');
    line.textContent = iphone
      ? 'Abra este app no Safari. Toque em Compartilhar → Adicionar à Tela de Início. Se aparecer Abrir como App da Web, ative a opção e toque em Adicionar.'
      : android
        ? 'Abra o menu do navegador e procure Instalar app ou Adicionar à tela inicial. Se não aparecer, tente no Chrome ou Edge.'
        : 'No celular, abra finance.sodotarp.com.br e toque em Instalar aplicativo. Neste computador, você também pode usar Instalar app no menu do navegador, se essa opção aparecer.';
    panel.append(line);
    panel.hidden = false;
    action.setAttribute('aria-expanded', 'true');
  }

  function refresh() {
    for (const slot of document.querySelectorAll('[data-install-app]')) {
      const show = !installed && navigator.standalone !== true && !standalone.matches;
      if (slot.hidden === show) slot.hidden = !show;
      if (!show || slot.querySelector('button')) continue;
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'btn-ghost install-app-button';
      action.style.minHeight = '44px';
      action.textContent = 'Instalar aplicativo';
      action.setAttribute('aria-expanded', 'false');
      const panel = document.createElement('div');
      panel.hidden = true;
      panel.className = 'install-app-instructions';
      panel.setAttribute('aria-live', 'polite');
      panel.id = slot.dataset.installApp;
      action.setAttribute('aria-controls', panel.id);
      action.addEventListener('click', async () => {
        if (!pending) {
          if (panel.hidden) text(action, panel);
          else { panel.hidden = true; action.setAttribute('aria-expanded', 'false'); }
          return;
        }
        const prompt = pending;
        pending = null;
        action.disabled = true;
        try {
          const result = await prompt.prompt();
          const answer = result || await prompt.userChoice;
          if (answer?.outcome === 'accepted') { panel.hidden = true; action.setAttribute('aria-expanded', 'false'); refresh(); }
          else text(action, panel);
        } catch {
          text(action, panel);
        } finally { action.disabled = false; }
      });
      slot.append(action, panel);
    }
  }

  window.addEventListener('beforeinstallprompt', event => {
    if (installed || navigator.standalone === true || standalone.matches || typeof event.prompt !== 'function') return;
    event.preventDefault();
    pending = event;
    refresh();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    pending = null;
    refresh();
  });
  standalone.addEventListener?.('change', refresh);
  refresh();
  new MutationObserver(records => {
    if (records.some(record => [...record.addedNodes].some(el => el.querySelector && (el.matches('[data-install-app]') || el.querySelector('[data-install-app]'))))) refresh();
  }).observe(document.documentElement, { childList:true, subtree:true });
})();
