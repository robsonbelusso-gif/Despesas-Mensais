/* View-only calendar. Rows come from renderContas after applying the selected
   workspace, month, payment filter and monthly bill rules. Never modifies them. */
(function () {
  "use strict";
  const byId = id => document.getElementById(id);
  const node = (tag, text, className) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  };
  const dates = month => {
    const [year, number] = month.split("-").map(Number);
    const count = new Date(year, number, 0).getDate();
    return { offset: new Date(year, number - 1, 1).getDay(),
      values: Array.from({length: count}, (_, i) => month + "-" + String(i + 1).padStart(2, "0")) };
  };
  const countLabel = n => n + (n === 1 ? " conta" : " contas");
  let scope = "", selected = "", currentGrid;
  function render({month, space, workspace, today, entries, money, dateLabel}) {
    const panel = byId("bills-agenda"), grid = byId("bills-agenda-grid"), details = byId("bills-agenda-day");
    if (!panel || !grid || !details) return;
    const days = dates(month), newScope = JSON.stringify([workspace, space, month]);
    const scopeChanged = scope !== newScope;
    scope = newScope;
    // Keep date selection within this scope; never carry state to another workspace.
    if (scopeChanged || !days.values.includes(selected)) {
      selected = days.values.includes(today) ? today : days.values[0];
    }
    const grouped = new Map();
    for (const entry of entries) {
      if (!days.values.includes(entry.date)) continue;
      const list = grouped.get(entry.date) || [];
      list.push(entry); grouped.set(entry.date, list);
    }
    for (const list of grouped.values()) list.sort((a,b) => a.name.localeCompare(b.name,"pt-BR"));
    const pending = Array.from(grouped.values()).flat();
    const overdue = pending.filter(e=>e.overdue).length;
    const unknown = pending.filter(e=>e.value==null).length;
    const summary = byId("bills-agenda-summary");
    summary.textContent = pending.length ? overdue + (overdue===1?" vencida · ":" vencidas · ") + (pending.length-overdue) + " a vencer" + (unknown?" · "+unknown+" a confirmar":"") : "Sem contas pendentes no filtro";
    const buttons = new Map();
    function show(day) {
      selected = day;
      for (const [key, button] of buttons) button.setAttribute("aria-pressed", String(key === day));
      const list = grouped.get(day) || [];
      details.replaceChildren(node("h3", dateLabel(day)));
      if (!list.length) {
        details.append(node("p", "Nenhuma conta sem baixa nesta data, com o filtro atual.", "muted"));
        return;
      }
      const amount = list.reduce((sum,row) => sum + (row.value==null?0:Math.round(Number(row.value)*100)),0)/100;
      const missing = list.filter(e=>e.value==null).length;
      details.append(node("p", countLabel(list.length) + " · " + (missing===list.length?"Sem valor confirmado":money(amount)+" com valor informado") + (missing?" · "+missing+" a confirmar":""), "muted"));
      const ul = node("ul", "", "bills-agenda-list");
      for (const entry of list) {
        const li=node("li"), description=node("div");
        description.append(node("strong", entry.name), node("small", (entry.overdue?"Vencida":entry.date===today?"Vence hoje":"A vencer") + " · " + entry.method, entry.overdue?"agenda-status-overdue":"muted"));
        if (entry.value==null) description.append(node("small", "Valor a confirmar","muted"));
        else description.append(node("small", money(entry.value),"muted"));
        const go = node("button", "Ver conta", "btn-ghost");
        go.type="button";
        go.setAttribute("aria-label", "Ver conta " + entry.name);
        go.addEventListener("click", ()=>{
          // A rerender could invalidate a retained node; protect the current view.
          if (currentGrid !== buttons || scope !== newScope) return;
          const bill = Array.from(document.querySelectorAll(".bills-line[data-bill-id]")).find(row=>row.dataset.billId===String(entry.id));
          if (!bill) return;
          bill.scrollIntoView({block:"center",behavior:"auto"});
          const control = bill.querySelector("[data-dar-baixa], [data-monthly-bill] input, summary");
          control?.focus({preventScroll:true});
        });
        li.append(description,go); ul.append(li);
      }
      details.append(ul);
    }
    // Keep focus if app rerenders without user navigation; avoids losing keyboard location.
    const focused = grid.contains(document.activeElement) ? document.activeElement.dataset.day : null;
    grid.replaceChildren();
    for (const label of ["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"]) grid.append(node("span",label,"bills-agenda-weekday"));
    for (let i=0;i<days.offset;i++) { const blank=node("span"); blank.setAttribute("aria-hidden","true"); grid.append(blank); }
    for (const day of days.values) {
      const list=grouped.get(day)||[], past=list.filter(e=>e.overdue).length;
      const button=node("button","","bills-agenda-date");
      button.type="button";
      button.dataset.day=day;
      button.classList.toggle("has-overdue",past>0);
      button.classList.toggle("has-upcoming",list.length>past);
      button.setAttribute("aria-label", dateLabel(day)+(day===today?", hoje":"")+", "+countLabel(list.length)+" sem baixa"+(past?", "+past+" vencida(s)":"") );
      if(day===today)button.setAttribute("aria-current","date");
      button.append(node("span", String(Number(day.slice(-2)))));
      if (list.length) button.append(node("small", (past?"! ":"") + String(list.length), "bills-agenda-count"));
      button.addEventListener("click", ()=>show(day));
      buttons.set(day,button); grid.append(button);
    }
    currentGrid=buttons;
    show(selected);
    if (focused && !scopeChanged) buttons.get(focused)?.focus({preventScroll:true});
    summary.title = unknown ? unknown+" conta(s) com valor a confirmar" : "";
    panel.hidden=false;
    const reminder=byId("bills-agenda-reminders");
    if(reminder) reminder.onclick=()=>{
      const target=byId("bills-reminders"); if(!target)return;
      target.open=true;target.scrollIntoView({block:"start",behavior:"auto"});target.querySelector("input")?.focus({preventScroll:true});
    };
  }
  window.FinanceBillsAgenda=Object.freeze({render});
})();
