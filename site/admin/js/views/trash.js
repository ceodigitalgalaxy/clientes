/* Lixeira (só administrador): demandas excluídas ficam aqui por 30 dias.
   Buscar, Restaurar (volta com as subtarefas) ou Excluir de vez (duas confirmações).
   Depois de 30 dias o banco apaga sozinho (task_trash_purge, todo dia). */

import { $, esc, on } from "../../../js/lib/dom.js?v=c75fe1aa83";
import { icon } from "../../../js/lib/icons.js?v=c75fe1aa83";
import { stateBlock, loadingRows } from "../ui/states.js?v=c75fe1aa83";

const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const dateLabel = (iso) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const daysLeft = (iso) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000));

export function setupTrash({ api, state, toast, del, onRestore = () => {} }) {
  const root = $("#trash-list");
  const search = $("#trash-search");
  let items = [];
  let busy = false;

  const clientName = (id) => (id ? state.clients.find((c) => c.id === id)?.name || "Cliente" : "Interno da agência");

  function render() {
    root.setAttribute("aria-busy", "false");
    const q = fold(search.value);
    const shown = items.filter((t) => !q || fold(`${t.title} ${clientName(t.client_id)}`).includes(q));
    const count = document.querySelector("[data-trash-count]");
    if (count) count.textContent = items.length ? `${items.length} ${items.length === 1 ? "demanda" : "demandas"} · cada uma some de vez 30 dias depois de excluída` : "";
    if (!items.length) {
      root.innerHTML = stateBlock({ iconName: "trash", title: "A Lixeira está vazia", text: "Demandas excluídas ficam aqui por 30 dias e dá para restaurar." });
      return;
    }
    if (!shown.length) { root.innerHTML = stateBlock({ iconName: "search", title: "Nada com esse nome na Lixeira" }); return; }
    root.innerHTML = `<ul class="trash-list">${shown.map((t) => {
      const left = daysLeft(t.purge_at);
      return `<li class="trash-item">
        <div class="trash-item__main">
          <p class="trash-item__title">${esc(t.title)}</p>
          <p class="trash-item__meta">${esc(clientName(t.client_id))}${t.subtasks ? ` · ${t.subtasks} ${t.subtasks === 1 ? "subtarefa" : "subtarefas"}` : ""}${t.parent_id ? " · subtarefa" : ""}</p>
          <p class="trash-item__meta">Excluída ${esc(dateLabel(t.deleted_at))}${t.deleted_by_name ? ` por ${esc(t.deleted_by_name)}` : ""} · <b class="${left <= 3 ? "is-soon" : ""}">${left === 0 ? "some hoje" : `some em ${left} ${left === 1 ? "dia" : "dias"}`}</b></p>
        </div>
        <div class="trash-item__actions">
          <button class="btn btn--primary btn--sm" type="button" data-trash-restore="${esc(t.id)}">${icon("refresh")}<span>Restaurar</span></button>
          <button class="btn btn--ghost btn--sm btn--danger-text" type="button" data-trash-purge="${esc(t.id)}">${icon("trash")}<span>Excluir de vez</span></button>
        </div>
      </li>`;
    }).join("")}</ul>`;
  }

  async function load() {
    search.value = "";
    root.setAttribute("aria-busy", "true");
    if (!items.length) root.innerHTML = loadingRows(3);
    try { items = await api.trashList(); render(); }
    catch (error) { root.setAttribute("aria-busy", "false"); root.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível abrir a Lixeira", text: error.message }); }
  }

  search.addEventListener("input", render);
  on(root, "click", "[data-trash-restore]", async (event, b) => {
    if (busy) return;
    const t = items.find((x) => x.id === b.dataset.trashRestore);
    busy = true; b.disabled = true;
    try {
      await api.restoreTasks([t.id]);
      items = items.filter((x) => x.id !== t.id);
      render();
      toast(`"${t.title}" voltou para Demandas`, "success");
      onRestore();
    } catch (error) { toast(error.message, "error"); b.disabled = false; }
    finally { busy = false; }
  });
  on(root, "click", "[data-trash-purge]", async (event, b) => {
    if (busy) return;
    const t = items.find((x) => x.id === b.dataset.trashPurge);
    const ok = await del.confirmDelete({ one: "demanda", many: "demandas", names: [t.title], extra: "Sai da Lixeira com subtarefas, comentários, checklist e histórico." });
    if (!ok) return;
    busy = true;
    try {
      await api.adminDelete("demanda", [t.id]);
      items = items.filter((x) => x.id !== t.id);
      render();
      toast("Excluída de vez", "success");
    } catch (error) { toast(error.message, "error"); }
    finally { busy = false; }
  });

  return { load };
}
