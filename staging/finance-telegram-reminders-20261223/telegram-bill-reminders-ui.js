// Deliberately fail closed. This literal stays false until backend, webhook,
// opt-in, and isolated scheduler homologation are approved together.
(function () {
  const TELEGRAM_BILL_REMINDERS_FRONTEND_READY = false;
  const panel = document.getElementById("telegram-bill-reminder-optin");
  if (panel) panel.hidden = !TELEGRAM_BILL_REMINDERS_FRONTEND_READY;
})();
