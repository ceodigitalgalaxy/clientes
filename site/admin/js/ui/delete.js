/* Exclusão definitiva com dupla confirmação, igual em todo o painel:
   1ª: o que vai sumir (nomes e o que vai junto) → "Continuar"
   2ª: digitar EXCLUIR → "Excluir de vez"
   Depois chama api.adminDelete(kind, ids), que apaga no banco e os arquivos. */

import { $, esc } from "../../../js/lib/dom.js?v=ebbd339cc2";
import { closeDialog, wireDialog } from "./dialogs.js?v=ebbd339cc2";

/** Nomes curtos para a mensagem: "A", "B", "C" e mais 4 */
export function nameList(names, max = 4) {
  const list = names.filter(Boolean).slice(0, max).map((n) => `"${n}"`).join(", ");
  return names.length > max ? `${list} e mais ${names.length - max}` : list;
}

export function createDeleteFlow({ confirm }) {
  const modal = $("#bulk-delete-modal");
  const form = modal.querySelector("form");
  const ok = modal.querySelector("[data-bulk-delete-ok]");
  wireDialog(modal);
  form.elements.word.addEventListener("input", () => { ok.disabled = form.elements.word.value.trim().toUpperCase() !== "EXCLUIR"; });

  function typed(text) {
    return new Promise((resolve) => {
      modal.querySelector("#bulk-delete-text").textContent = text;
      form.reset();
      ok.disabled = true;
      let answered = false;
      const finish = (value) => { if (answered) return; answered = true; closeDialog(modal); resolve(value); };
      form.onsubmit = (event) => { event.preventDefault(); if (!ok.disabled) finish(true); };
      modal.querySelector("[data-bulk-delete-cancel]").onclick = () => finish(false);
      modal.addEventListener("close", () => finish(false), { once: true });
      modal.showModal();
      form.elements.word.focus();
    });
  }

  /**
   * one/many: "lançamento"/"lançamentos"; names: títulos; extra: o que vai junto.
   * Resolve true só se as duas confirmações passarem.
   */
  async function confirmDelete({ one, many, names = [], extra = "" }) {
    const n = names.length;
    const what = n === 1 ? one : `${n} ${many}`;
    const first = await confirm({
      title: `Excluir ${n === 1 ? `este ${one}` : what}?`,
      text: `${nameList(names)}.${extra ? ` ${extra}` : ""} Some de vez do painel.`,
      confirmLabel: "Continuar"
    });
    if (!first) return false;
    return typed(`Você vai excluir ${n === 1 ? `1 ${one}` : what} de vez. Não dá para desfazer.`);
  }

  /* Lançamento de uma série: escolher o alcance (só este / daqui em diante / todos).
     options: [{ value, label, hint }]. Resolve o value escolhido ou null. */
  const scopeModal = $("#delete-scope-modal");
  const scopeForm = scopeModal.querySelector("form");
  wireDialog(scopeModal);
  function chooseScope({ title, text, options }) {
    return new Promise((resolve) => {
      scopeModal.querySelector("#delete-scope-title").textContent = title;
      scopeModal.querySelector("#delete-scope-text").textContent = text || "";
      scopeModal.querySelector("[data-scope-options]").innerHTML = options.map((o, i) => `
        <label class="scope-opt"><input type="radio" name="scope" value="${esc(o.value)}"${i === 0 ? " checked" : ""}>
          <span><b>${esc(o.label)}</b>${o.hint ? `<small>${esc(o.hint)}</small>` : ""}</span></label>`).join("");
      let answered = false;
      const finish = (value) => { if (answered) return; answered = true; closeDialog(scopeModal); resolve(value); };
      scopeForm.onsubmit = (event) => { event.preventDefault(); finish(scopeForm.elements.scope.value || null); };
      scopeModal.querySelector("[data-scope-cancel]").onclick = () => finish(null);
      scopeModal.addEventListener("close", () => finish(null), { once: true });
      scopeModal.showModal();
      scopeModal.querySelector("[data-scope-ok]").focus();
    });
  }

  return { confirmDelete, typed, chooseScope };
}
