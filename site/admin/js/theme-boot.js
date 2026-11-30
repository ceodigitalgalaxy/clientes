/* Aplica o tema salvo (claro, escuro ou o do aparelho) e o menu recolhido antes de a página aparecer */
(function () {
  var theme = "auto", collapsed = false;
  try { theme = localStorage.getItem("dg-painel-tema") || "auto"; collapsed = localStorage.getItem("dg-painel-menu") === "recolhido"; } catch (e) { /* sem armazenamento: padrão */ }
  var dark = theme === "escuro" || (theme === "auto" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  if (collapsed) document.documentElement.classList.add("sidebar-collapsed");
})();
