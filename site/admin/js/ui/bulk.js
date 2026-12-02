/* Seleção em massa igual em todo o painel: caixinha em cada linha/card,
   "marcar todos" e uma barra fixa embaixo com "Excluir selecionados".
   Uso:
     const bulk = createBulk({ host, scope: "fin", noun: ["lançamento", "lançamentos"], onDelete: async (ids) => {...} });
     html: bulk.box(id, nome) em cada item, bulk.all(ids) no cabeçalho
     depois de redesenhar: bulk.sync(idsVisiveis) */

import { esc } from "../../../js/lib/dom.js?v=63a8957df7";
import { icon } from "../../../js/lib/icons.js?v=63a8957df7";

export function createBulk({ host, scope, noun = ["item", "itens"], onDelete, canDelete = () => true }) {
  const picked = new Set();
  let visible = [];
  let busy = false;
  const bar = document.createElement("div");
  bar.className = "bulk bulk--del";
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", `Ações nos ${noun[1]} marcados`);
  bar.hidden = true;
  bar.dataset.bulkScope = scope;
  bar.innerHTML = `<p class="bulk__count" aria-live="polite"><b data-n>0</b> <span data-w></span></p>
    <button class="btn btn--danger btn--sm" type="button" data-bulk-del>${icon("trash")}<span>Excluir<span class="bulk__more"> selecionados</span></span></button>
    <button class="btn btn--ghost btn--sm" type="button" data-bulk-clear>Cancelar</button>`;
  host.after(bar);

  const box = (id, name = "") => (canDelete() ? `<span class="pick" data-pick-wrap><input type="checkbox" data-pick-${scope}="${esc(id)}" aria-label="Selecionar ${esc(name)}"${picked.has(id) ? " checked" : ""}></span>` : "");
  const all = () => (canDelete() ? `<input type="checkbox" data-pickall-${scope} aria-label="Marcar todos">` : "");

  function sync(ids = visible) {
    visible = ids;
    [...picked].forEach((id) => { if (!ids.includes(id)) picked.delete(id); });
    host.querySelectorAll(`[data-pick-${scope}]`).forEach((b) => {
      b.checked = picked.has(b.getAttribute(`data-pick-${scope}`));
      b.closest("[data-pick-row]")?.classList.toggle("is-picked", b.checked);
    });
    const head = host.querySelector(`[data-pickall-${scope}]`);
    if (head) {
      head.checked = ids.length > 0 && ids.every((id) => picked.has(id));
      head.indeterminate = !head.checked && ids.some((id) => picked.has(id));
    }
    const n = picked.size;
    bar.hidden = n === 0;
    bar.querySelector("[data-n]").textContent = n;
    bar.querySelector("[data-w]").textContent = n === 1 ? `${noun[0]} selecionado` : `${noun[1]} selecionados`;
  }

  host.addEventListener("click", (event) => {
    if (event.target.closest("[data-pick-wrap]") || event.target.matches(`[data-pickall-${scope}]`)) event.stopPropagation();
  }, true);
  host.addEventListener("change", (event) => {
    const one = event.target.getAttribute?.(`data-pick-${scope}`);
    if (one) { if (event.target.checked) picked.add(one); else picked.delete(one); sync(); return; }
    if (event.target.matches?.(`[data-pickall-${scope}]`)) {
      if (event.target.checked) visible.forEach((id) => picked.add(id)); else visible.forEach((id) => picked.delete(id));
      sync();
    }
  });
  bar.querySelector("[data-bulk-clear]").addEventListener("click", () => { picked.clear(); sync(); });
  bar.querySelector("[data-bulk-del]").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (busy || !picked.size) return;
    busy = true; button.disabled = true;
    try { const done = await onDelete([...picked]); if (done) picked.clear(); }
    finally { busy = false; button.disabled = false; sync(); }
  });

  return { box, all, sync, picked, clear: () => { picked.clear(); sync(); }, hide: () => { bar.hidden = true; } };
}
