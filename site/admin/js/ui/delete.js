/* Exclusão definitiva com dupla confirmação, igual em todo o painel:
   1ª: o que vai sumir (nomes e o que vai junto) → "Continuar"
   2ª: digitar EXCLUIR → "Excluir de vez"
   Depois chama api.adminDelete(kind, ids), que apaga no banco e os arquivos. */

import { $ } from "../../../js/lib/dom.js?v=f38b7a1c2b";
import { closeDialog, wireDialog } from "./dialogs.js?v=f38b7a1c2b";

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

  return { confirmDelete, typed };
}
