(() => {
  const { hostname, pathname, search, hash } = window.location;
  const prefix = "/Despesas-Mensais/sodotarp-finance";
  const github = hostname === "robsonbelusso-gif.github.io" &&
    (pathname === prefix || pathname.startsWith(prefix + "/"));
  if (!github && hostname !== "sodotarp-finance-teste.pages.dev") return;

  const path = github ? pathname.slice(prefix.length) || "/" : pathname;
  window.location.replace("https://finance.sodotarp.com.br" + path + search + hash);
})();
