/* Bloco "Repetir" (demanda ou conteúdo recorrente), igual no Nova demanda e no Novo conteúdo.
   repeatHtml({ noun, from }) → HTML; wireRepeat(root) liga os eventos uma vez;
   readRepeat(form) → null (desligado) ou { dates, errors, label }.
   Toda semana: marca os dias (Seg…Dom), de quando até quando. Ou escolhe as datas uma a uma.
   Mostra a prévia ("8 demandas: sex 04/12, sex 11/12…") antes de salvar. */

import { esc } from "../../../js/lib/dom.js?v=a28b0037d9";
import { icon } from "../../../js/lib/icons.js?v=a28b0037d9";
import { WEEKDAYS, recurrenceDates, addDays, weekdayOf, MAX_OCCURRENCES } from "../domain/recurrence.js?v=a28b0037d9";

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const SHORT = Object.fromEntries(WEEKDAYS.map(([n, s]) => [n, s.toLowerCase()]));
const short = (iso) => `${SHORT[weekdayOf(iso)]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const dateRow = (value = "") => `<span class="repeat__date"><input class="field__input" type="date" name="repeat_date" value="${esc(value)}" aria-label="Data"><button class="icon-btn" type="button" data-repeat-remove aria-label="Tirar esta data" title="Tirar">${icon("close")}</button></span>`;

export function repeatHtml({ noun = ["demanda", "demandas"] } = {}) {
  return `
    <fieldset class="repeat" data-repeat data-noun="${esc(noun.join("|"))}">
      <legend class="visually-hidden">Repetir</legend>
      <label class="repeat__toggle"><input type="checkbox" name="repeat_on" data-repeat-toggle>
        <span><b>${icon("repeat")}Repetir</b><small>Cria ${noun[0] === "post" ? "um" : "uma"} ${esc(noun[0])} para cada data: toda semana ou nas datas que você escolher</small></span></label>
      <div class="repeat__body" data-repeat-body hidden>
        <div class="repeat__modes" role="radiogroup" aria-label="Como repetir">
          <label class="repeat__mode"><input type="radio" name="repeat_mode" value="semanal" checked><span>Toda semana</span></label>
          <label class="repeat__mode"><input type="radio" name="repeat_mode" value="datas"><span>Escolher as datas</span></label>
        </div>
        <div data-repeat-for="semanal">
          <div class="field"><span class="field__label">Dias da semana</span>
            <div class="repeat__days" role="group" aria-label="Dias da semana">${WEEKDAYS.map(([n, s, long]) => `<label class="repeat__day"><input type="checkbox" name="repeat_day" value="${n}" aria-label="${esc(long)}"><span>${esc(s)}</span></label>`).join("")}</div>
          </div>
          <div class="repeat__range">
            <label class="field"><span class="field__label">A partir de</span><input class="field__input" type="date" name="repeat_from"></label>
            <label class="field"><span class="field__label">Até</span><input class="field__input" type="date" name="repeat_until"></label>
          </div>
        </div>
        <div data-repeat-for="datas" hidden>
          <span class="field__label">Datas</span>
          <div class="repeat__dates" data-repeat-dates></div>
          <button class="link-btn" type="button" data-repeat-add>${icon("plus")}Adicionar data</button>
        </div>
        <p class="repeat__preview" data-repeat-preview aria-live="polite"></p>
      </div>
    </fieldset>`;
}

/** Liga o "Repetir" já com uma data de partida (a data/prazo do formulário) */
export function resetRepeat(root, { from = "" } = {}) {
  const box = root.querySelector("[data-repeat]");
  if (!box) return;
  box.querySelector("[data-repeat-toggle]").checked = false;
  box.querySelector("[data-repeat-body]").hidden = true;
  box.dataset.from = from;
}

function start(box) {
  const form = box.closest("form");
  const start = box.dataset.from || form?.elements.scheduled_date?.value || form?.elements.due_date?.value || today();
  const els = form.elements;
  if (!els.repeat_from.value) els.repeat_from.value = start;
  if (!els.repeat_until.value) els.repeat_until.value = addDays(start, 8 * 7 - 1);   // 8 semanas
  if (![...box.querySelectorAll("[name=repeat_day]:checked")].length) {
    const wd = weekdayOf(start);
    box.querySelectorAll("[name=repeat_day]").forEach((b) => { b.checked = Number(b.value) === wd; });
  }
  const list = box.querySelector("[data-repeat-dates]");
  if (!list.children.length) list.innerHTML = dateRow(start) + dateRow(addDays(start, 7));
}

export function readRepeat(form) {
  const box = form.querySelector("[data-repeat]");
  if (!box || !form.elements.repeat_on?.checked) return null;
  const mode = form.elements.repeat_mode.value;
  return recurrenceDates({
    mode,
    weekdays: [...box.querySelectorAll("[name=repeat_day]:checked")].map((b) => Number(b.value)),
    from: form.elements.repeat_from.value,
    until: form.elements.repeat_until.value,
    dates: [...box.querySelectorAll("[name=repeat_date]")].map((i) => i.value)
  });
}

function preview(box) {
  const form = box.closest("form");
  const out = box.querySelector("[data-repeat-preview]");
  const [one, many] = (box.dataset.noun || "demanda|demandas").split("|");
  const r = readRepeat(form);
  if (!r) { out.textContent = ""; return; }
  const error = Object.values(r.errors)[0];
  out.classList.toggle("is-error", Boolean(error));
  if (error) { out.textContent = error; return; }
  const list = r.dates.length > 6 ? `${r.dates.slice(0, 4).map(short).join(", ")} … até ${short(r.dates.at(-1))}` : r.dates.map(short).join(", ");
  out.textContent = `${r.dates.length} ${r.dates.length === 1 ? one : many}${r.label && !r.label.includes("datas") ? ` (${r.label})` : ""}: ${list}`;
}

export function wireRepeat(root) {
  root.addEventListener("change", (event) => {
    const box = event.target.closest?.("[data-repeat]");
    if (!box) return;
    if (event.target.matches("[data-repeat-toggle]")) {
      box.querySelector("[data-repeat-body]").hidden = !event.target.checked;
      if (event.target.checked) start(box);
    }
    if (event.target.name === "repeat_mode") {
      box.querySelectorAll("[data-repeat-for]").forEach((n) => { n.hidden = n.dataset.repeatFor !== event.target.value; });
    }
    preview(box);
  });
  root.addEventListener("input", (event) => { const box = event.target.closest?.("[data-repeat]"); if (box && event.target.type === "date") preview(box); });
  root.addEventListener("click", (event) => {
    const box = event.target.closest?.("[data-repeat]");
    if (!box) return;
    const add = event.target.closest("[data-repeat-add]");
    const remove = event.target.closest("[data-repeat-remove]");
    if (add) {
      const list = box.querySelector("[data-repeat-dates]");
      if (list.children.length >= MAX_OCCURRENCES) return;
      const last = [...list.querySelectorAll("input")].map((i) => i.value).filter(Boolean).sort().at(-1);
      list.insertAdjacentHTML("beforeend", dateRow(last ? addDays(last, 7) : ""));
      list.lastElementChild.querySelector("input").focus();
      preview(box);
    } else if (remove) {
      remove.closest(".repeat__date").remove();
      preview(box);
    }
  });
}
