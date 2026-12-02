/* Tabelas no celular viram cartões (admin.css, "tabelas em cartão"): cada célula precisa
   saber o nome da coluna. Aqui copiamos o texto do cabeçalho para data-label de cada célula,
   em qualquer tabela que aparecer na tela (as telas redesenham o HTML a todo momento). */

function label(table) {
  const heads = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
  if (!heads.length) return;
  table.querySelectorAll("tbody tr").forEach((tr) => {
    [...tr.children].forEach((cell, i) => { if (heads[i] && !cell.hasAttribute("data-label")) cell.setAttribute("data-label", heads[i]); });
  });
  table.classList.add("is-labeled");
}

export function labelTables(root = document.body) {
  const run = () => root.querySelectorAll("table").forEach(label);
  run();
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; run(); });
  }).observe(root, { childList: true, subtree: true });
}
