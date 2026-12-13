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

