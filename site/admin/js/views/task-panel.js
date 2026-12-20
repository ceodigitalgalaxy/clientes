/* Painel lateral da demanda (Gestão de demandas).
   - Nova demanda: só o essencial (título, cliente, responsáveis, entrega,
     descrição, etiquetas). O resto se completa depois.
   - Demanda aberta: tudo editável ali mesmo; cada mudança salva sozinha
     ("Salvo ✓"). Se outra pessoa salvou antes, avisa e recarrega (version).
   O banco confere quem pode ver, criar, editar, delegar e arquivar. */

import { $, esc, on } from "../../../js/lib/dom.js?v=edce170582";
import { icon } from "../../../js/lib/icons.js?v=edce170582";
import { stampLabel } from "../../../js/lib/dates.js?v=edce170582";
import { TASK_STATUS, BOARD_STAGES, boardStage, stageName, TASK_PRIORITIES, dueParts, dueState, VIDEO_FORMATS, VIDEO_FORMAT_SHORT, EDIT_CHECKLIST, TASK_TEMPLATES, linkHost } from "../domain/tasks.js?v=edce170582";
import { closeDialog, wireDialog, showFieldErrors, setBusy } from "../ui/dialogs.js?v=edce170582";
import { kebab } from "../ui/menu.js?v=edce170582";
import { attachMentions, mentionHtml } from "../ui/mentions.js?v=edce170582";
import { seesClient, personName, personAvatar, clientDotClass } from "./contents.js?v=edce170582";
import { repeatHtml, readRepeat, wireRepeat } from "../ui/recurrence.js?v=edce170582";
import { taskFileProblem } from "../api.js?v=edce170582";

const ACCEPT = "image/png,image/jpeg,image/webp,image/gif,application/pdf,video/mp4,video/quicktime,video/webm,.doc,.docx,.xls,.xlsx,.pptx,.txt";

const options = (entries, selected = "") => entries.map(([v, l]) => `<option value="${esc(v)}"${v === (selected ?? "") ? " selected" : ""}>${esc(l)}</option>`).join("");

const LAST_EDITOR = "dg-painel-ultimo-editor";
const rememberEditor = (id) => { try { localStorage.setItem(LAST_EDITOR, id); } catch { /* só não lembra */ } };
const lastEditor = () => { try { return localStorage.getItem(LAST_EDITOR) || ""; } catch { return ""; } };

/**
 * board: { tasks(), columns(), labels(), projects(), upsert(task), remove(id), reload() }
 * openContent(id): abre o conteúdo do calendário
 */
export function setupTaskPanel({ api, state, toast, confirm, del, board, openContent }) {
  const drawer = $("#task-drawer");
  const body = $("#task-body");
  wireRepeat(body);
  const tools = $("#task-tools");
  const badges = $("#task-badges");
  let current = null;        // tarefa aberta
  let saving = false;
  let lastFlash = null;      // "Salvo ✓" continua à vista quando o painel se redesenha
  wireDialog(drawer, { canClose: () => !saving });

  const clientName = (id) => (id ? state.clients.find((c) => c.id === id)?.name || "Cliente removido" : "Interno da agência");
  const canTake = (m, clientId) => m.active !== false && (!clientId || seesClient(m, clientId));
  const people = (clientId) => state.team.filter((m) => canTake(m, clientId));
  const visibleClients = () => state.clients.filter((c) => c.active);

  function peoplePicker(clientId, chosen) {
    const list = people(clientId);
    if (!list.length) return '<p class="field__hint">Ninguém da equipe enxerga este cliente.</p>';
    return `<div class="pick-people">${list.map((m) => `
      <label class="pick-person"><input type="checkbox" name="assignee" value="${esc(m.user_id)}" ${chosen.includes(m.user_id) ? "checked" : ""}>
        ${personAvatar(state.team, m.user_id)}<span>${esc(m.name || m.username)}${m.user_id === state.me?.user_id ? " (você)" : ""}</span></label>`).join("")}</div>`;
  }
  /** Etiquetas como no Trello: cor cheia à vista, marcar com um toque, lápis para renomear
      (só administrador; a cor é fixa) e "Criar nova etiqueta" no fim da lista */
  const LABEL_COLORS = { roxo: "Roxo", azul: "Azul", verde: "Verde", amarelo: "Amarelo", laranja: "Laranja", vermelho: "Vermelho", rosa: "Rosa", cinza: "Cinza" };
  function labelRows(chosen) {
    const list = board.labels().filter((l) => !l.archived_at).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    if (!list.length) return '<p class="field__hint">Nenhuma etiqueta ainda.</p>';
    return list.map((l) => `
      <div class="lrow" data-lrow="${esc(l.id)}">
        <label class="pick-label"><input type="checkbox" name="label" value="${esc(l.id)}" ${chosen.includes(l.id) ? "checked" : ""}>
          <span class="lrow__box" aria-hidden="true">${icon("check")}</span><span class="label-bar label-chip--${esc(l.color)}">${esc(l.name)}</span></label>
        ${state.can.admin ? `<button class="icon-btn lrow__edit" type="button" data-label-rename="${esc(l.id)}" aria-label="Renomear ${esc(l.name)}">${icon("edit")}</button>` : ""}
      </div>`).join("");
  }
  function labelPicker(chosen) {
    return `<div class="pick-labels" data-label-picker>
      <div class="pick-labels__list" data-label-rows>${labelRows(chosen)}</div>
      <button class="label-add" type="button" data-label-new>${icon("plus")}Criar nova etiqueta</button>
      <div class="label-new" data-label-new-box hidden>
        <input class="field__input field__input--sm" data-label-new-name maxlength="30" placeholder="Nome da etiqueta" aria-label="Nome da nova etiqueta" autocomplete="off">
        <div class="label-swatches" role="radiogroup" aria-label="Cor da etiqueta">${Object.entries(LABEL_COLORS).map(([k, v], i) => `
          <label class="swatch label-chip--${k}"><input type="radio" name="label-new-color" value="${k}" ${i === 0 ? "checked" : ""}><span class="visually-hidden">${v}</span></label>`).join("")}</div>
        <div class="label-new__actions"><button class="btn btn--primary btn--sm" type="button" data-label-new-save>Criar</button><button class="btn btn--ghost btn--sm" type="button" data-label-new-cancel>Cancelar</button></div>
      </div>
    </div>`;
  }
  const pickedLabels = (picker) => [...picker.querySelectorAll("[name=label]:checked")].map((b) => b.value);
  function refreshLabelRows(picker, chosen = pickedLabels(picker)) {
    picker.querySelector("[data-label-rows]").innerHTML = labelRows(chosen);
  }

  /* ---------------- Prioridade no topo do painel (criar e editar) ----------------
     Botão com seta que abre Baixa, Média, Alta e Urgente. Ao criar, guarda num campo do
     formulário (form="tnew"); ao editar, salva na hora. Cor + ícone + texto (nunca só cor). */
  const PRIO_ORDER = ["baixa", "media", "alta", "urgente"];
  function prioMenu(value, form = "") {
    const v = TASK_PRIORITIES[value] ? value : "media";
    return `<div class="prio-menu" data-prio-menu>
      <button class="prio-menu__btn prio--${v}" type="button" data-prio-toggle aria-haspopup="listbox" aria-expanded="false" aria-label="Prioridade: ${esc(TASK_PRIORITIES[v].label)}. Mudar prioridade">
        <span class="prio-menu__icon">${icon(v === "urgente" ? "alert" : "flag")}</span><span class="prio-menu__text"><small>Prioridade</small><span data-prio-label>${esc(TASK_PRIORITIES[v].label)}</span></span><span class="prio-menu__chev">${icon("chevronDown")}</span></button>
      <ul class="prio-menu__list" role="listbox" aria-label="Prioridade" hidden>${PRIO_ORDER.map((k) => `
        <li role="option" aria-selected="${k === v}" class="prio-menu__opt prio--${k}" data-prio-pick="${k}" tabindex="-1">
          <span class="prio-menu__icon">${icon(k === "urgente" ? "alert" : "flag")}</span><span>${esc(TASK_PRIORITIES[k].label)}${k === "urgente" ? "<small>fica fixada no topo</small>" : ""}</span><span class="prio-menu__check">${icon("check")}</span></li>`).join("")}</ul>
      ${form ? `<input type="hidden" name="priority" form="${form}" value="${v}">` : ""}
    </div>`;
  }
  function closePrio(menu, focus = false) {
    const btn = menu.querySelector("[data-prio-toggle]");
    menu.querySelector(".prio-menu__list").hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (focus) btn.focus();
  }
  function setPrio(menu, k) {
    const btn = menu.querySelector("[data-prio-toggle]");
    btn.className = `prio-menu__btn prio--${k}`;
    btn.setAttribute("aria-label", `Prioridade: ${TASK_PRIORITIES[k].label}. Mudar prioridade`);
    btn.querySelector(".prio-menu__icon").innerHTML = icon(k === "urgente" ? "alert" : "flag");
    btn.querySelector("[data-prio-label]").textContent = TASK_PRIORITIES[k].label;
    menu.querySelectorAll("[data-prio-pick]").forEach((o) => o.setAttribute("aria-selected", String(o.dataset.prioPick === k)));
    const input = menu.querySelector("input[name=priority]");
    if (input) input.value = k;
    const hint = body.querySelector("[data-prio-hint]");
    if (hint) hint.hidden = k !== "urgente";
  }
  async function pickPrio(menu, k) {
    closePrio(menu, true);
    if (menu.querySelector("input[name=priority]")) { setPrio(menu, k); return; }   // criando: só guarda
    if (!current || current.priority === k) return;
    setPrio(menu, k);
    await save({ priority: k });
  }
  on(badges, "click", "[data-prio-toggle]", (event, btn) => {
    const menu = btn.closest("[data-prio-menu]");
    const list = menu.querySelector(".prio-menu__list");
    const opening = list.hidden;
    list.hidden = !opening;
    btn.setAttribute("aria-expanded", String(opening));
    if (opening) (list.querySelector('[aria-selected="true"]') || list.firstElementChild).focus();
  });
  on(badges, "click", "[data-prio-pick]", (event, opt) => pickPrio(opt.closest("[data-prio-menu]"), opt.dataset.prioPick));
  badges.addEventListener("keydown", (event) => {
    const opt = event.target.closest?.("[data-prio-pick]");
    if (!opt) return;
    const menu = opt.closest("[data-prio-menu]");
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closePrio(menu, true); return; }
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); pickPrio(menu, opt.dataset.prioPick); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const sib = event.key === "ArrowDown" ? opt.nextElementSibling : opt.previousElementSibling;
      (sib || opt).focus();
    }
  });
  document.addEventListener("click", (event) => {
    badges.querySelectorAll("[data-prio-menu]").forEach((menu) => { if (!menu.contains(event.target) && !menu.querySelector(".prio-menu__list").hidden) closePrio(menu); });
  });

  /* ---------------- Nova demanda (criação rápida) ---------------- */
  const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  /** Atalhos de prazo: hoje, amanhã e a próxima sexta (quando não é hoje nem amanhã) */
  function quickDays() {
    const d = new Date();
    const out = [["Hoje", isoOf(d)]];
    d.setDate(d.getDate() + 1); out.push(["Amanhã", isoOf(d)]);
    const friday = new Date(); friday.setDate(friday.getDate() + ((5 - friday.getDay() + 7) % 7 || 7));
    if (!out.some(([, iso]) => iso === isoOf(friday))) out.push(["Sexta", isoOf(friday)]);
    const week = new Date(); week.setDate(week.getDate() + 7); out.push(["Em 1 semana", isoOf(week)]);
    return out;
  }
  /** Nova demanda: abre direto no painel lateral, na mesma estrutura do painel de edição.
      Ordem: título e prioridade no topo, Referência e detalhes, Cliente, Prazo, Repetir, Pra quem. */
  /* Rascunho da Nova demanda: se a pessoa sair sem criar, guarda o que preencheu
     (neste navegador) e pergunta se quer restaurar na próxima vez. Anexos não ficam guardados. */
  const DRAFT_FIELDS = ["title", "description", "client_id", "due_date", "due_time", "priority", "assignee", "label"];
  const DRAFT_DAYS = 14;
  const draftKey = () => `dg-nova-demanda:${state.me?.user_id || "anon"}`;
  function readDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(draftKey()) || "null");
      return d && d.fields && Date.now() - d.at < DRAFT_DAYS * 864e5 ? d : null;
    } catch { return null; }
  }
  function clearDraft() { try { localStorage.removeItem(draftKey()); } catch { /* sem armazenamento */ } }
  function saveDraft(form) {
    if (!form?.isConnected || form.elements.parent_id?.value || form.elements.content_id?.value) return;
    const fields = {};
    for (const name of DRAFT_FIELDS) {
      const els = [...form.elements].filter((el) => el.name === name);
      if (!els.length) continue;
      fields[name] = els[0].type === "checkbox" ? els.filter((el) => el.checked).map((el) => el.value) : els[0].value;
    }
    if (!String(fields.title || "").trim() && !String(fields.description || "").trim()) { clearDraft(); return; }
    try { localStorage.setItem(draftKey(), JSON.stringify({ at: Date.now(), fields })); } catch { /* sem armazenamento */ }
  }
  function restoreDraft(form, fields) {
    const set = (name) => {
      const els = [...form.elements].filter((el) => el.name === name);
      if (!els.length || !(name in fields)) return;
      if (els[0].type === "checkbox") els.forEach((el) => { el.checked = fields[name].includes(el.value); });
      else els[0].value = fields[name];
    };
    set("client_id");
    form.elements.client_id?.dispatchEvent(new Event("change", { bubbles: true }));   // refaz a lista de pessoas do cliente
    DRAFT_FIELDS.filter((n) => n !== "client_id").forEach(set);
    const menu = form.ownerDocument.querySelector("#task-drawer [data-prio-menu]");
    if (menu && TASK_PRIORITIES[fields.priority]) setPrio(menu, fields.priority);
    form.elements.due_date?.dispatchEvent(new Event("change", { bubbles: true }));
    autosize(form.elements.title);
  }

  function openNew(preset = {}) {
    if (preset.kind === "edicao") { openEditRequest(preset); return; }
    current = null;
    newFiles = [];
    drawer.classList.remove("is-card");
    drawer.classList.add("is-new");
    const prio = preset.priority || "media";
    // Só oferece o rascunho numa Nova demanda "em branco" (não num atalho que já traz título, subtarefa ou post)
    const draftOffer = !preset.title && !preset.parent_id && !preset.content_id && !preset.description ? readDraft() : null;
    badges.innerHTML = `<h2 class="tp-head__title">Nova demanda</h2>${prioMenu(prio, "tnew")}`;
    tools.innerHTML = "";
    const clientId = preset.client_id ?? "";
    body.innerHTML = `
      <form class="tp task-new" id="tnew" data-task-new novalidate>
        ${draftOffer ? `<div class="draft-bar" data-draft-bar role="status">
          <span class="draft-bar__icon">${icon("fileText")}</span>
          <span class="draft-bar__text"><b>Continuar de onde parou?</b><span>${esc(String(draftOffer.fields.title || draftOffer.fields.description || "").slice(0, 80))}</span></span>
          <span class="draft-bar__actions"><button class="btn btn--ghost btn--sm" type="button" data-draft-discard>Começar do zero</button><button class="btn btn--primary btn--sm" type="button" data-draft-restore>Restaurar</button></span>
        </div>` : ""}
        <p class="field__hint tp__urgent" data-prio-hint${prio === "urgente" ? "" : " hidden"}>${icon("alert")}Urgente fica fixada no topo do quadro, da lista e de Minhas demandas.</p>
        <label class="field tp__title-field"><span class="visually-hidden">Título</span>
          <textarea class="task-title task-new__title" name="title" rows="1" maxlength="200" placeholder="O que precisa ser feito?" autocomplete="off" required>${esc(preset.title || "")}</textarea></label>
        ${preset.parent_id ? "" : `<div class="kind-pick" role="group" aria-label="Tipo de demanda">
          <button class="kind-chip is-on" type="button" aria-pressed="true">${icon("check")}Tarefa</button>
          <button class="kind-chip" type="button" data-new-kind="edicao" aria-pressed="false">${icon("play")}Edição de vídeo</button>
          ${state.can.edit ? `<button class="kind-chip" type="button" data-new-kind="conteudo" aria-pressed="false">${icon("calendar")}Post do calendário</button>` : ""}
        </div>`}
        <section class="tp-sec">
          <label class="tp-sec__title" for="tnew-desc">${icon("fileText")}Referência e detalhes</label>
          <textarea class="field__input tp__desc" id="tnew-desc" name="description" rows="5" maxlength="10000" placeholder="Detalhes e links de referência">${esc(preset.description || "")}</textarea>
        </section>
        <section class="tp-sec task-attach" data-new-attach aria-labelledby="tnew-attach-title">
          <div class="tp-sec__head"><h3 class="tp-sec__title" id="tnew-attach-title">${icon("paperclip")}Anexos <span class="detail__count" data-new-attach-count></span></h3>
            <label class="btn btn--ghost btn--sm task-attach__add">${icon("paperclip")}<span>Anexar</span><input class="visually-hidden" type="file" multiple data-new-attach-input
              accept="${ACCEPT}"></label></div>
          <ul class="attach-grid" data-new-files></ul>
        </section>
        <div class="tp-boxes">
          <label class="tp-box"><span class="tp-box__label">${icon("users")}Cliente</span>
            <select class="field__input" name="client_id"><option value="">Interno da agência</option>${options(visibleClients().map((c) => [c.id, c.name]), clientId)}</select></label>
          <div class="tp-box"><span class="tp-box__label">${icon("clock")}Prazo</span>
            <div class="due-quick" role="group" aria-label="Atalhos de prazo">${quickDays().map(([label, iso]) => `<button class="kind-chip" type="button" data-due-quick="${esc(iso)}" aria-pressed="${preset.due_date === iso}">${esc(label)}</button>`).join("")}</div>
            <span class="input-row"><input class="field__input" type="date" name="due_date" value="${esc(preset.due_date || "")}" aria-label="Data"><input class="field__input task-time" type="time" name="due_time" value="${esc(preset.due_time || "")}" aria-label="Hora"></span></div>
        </div>
        ${preset.parent_id ? "" : repeatHtml({ noun: ["demanda", "demandas"] })}
        <fieldset class="tp-box tp-box--people"><legend class="tp-box__label">${icon("user")}Pra quem</legend><div data-new-people>${peoplePicker(clientId, preset.assignees || [state.me?.user_id].filter(Boolean))}</div></fieldset>
        <details class="form-fold" data-new-more>
          <summary class="form-fold__head"><span class="form-fold__icon">${icon("tag")}</span><span class="form-fold__title">Etiquetas</span><span class="form-fold__hint">opcional</span></summary>
          <div class="form-fold__body task-new__more">${labelPicker(preset.labels || [])}</div>
        </details>
        <p class="form-error" role="alert" hidden></p>
        <div class="task-new__actions">
          <button class="btn btn--ghost" type="submit" value="open" data-open-after>Criar e abrir</button>
          <button class="btn btn--primary" type="submit" value="close">${icon("check")}<span>Criar demanda</span></button>
        </div>
        <input type="hidden" name="column_id" value="${esc(preset.column_id || "")}">
        <input type="hidden" name="parent_id" value="${esc(preset.parent_id || "")}">
        <input type="hidden" name="content_id" value="${esc(preset.content_id || "")}">
      </form>`;
    if (!drawer.open) drawer.showModal();
    const title = body.querySelector("[name=title]");
    autosize(title);
    title.focus();
  }
  /* ---------------- Pedido de edição de vídeo ---------------- */
  /** Quem pode receber o pedido: quem enxerga o cliente; o último editor escolhido já vem marcado */
  function editorOptions(clientId, chosen) {
    const list = people(clientId);
    return `<option value="">Escolher depois</option>${options(list.map((m) => [m.user_id, `${m.name || m.username}${m.job_title ? ` · ${m.job_title}` : ""}${m.user_id === state.me?.user_id ? " (você)" : ""}`]), list.some((m) => m.user_id === chosen) ? chosen : "")}`;
  }
  function openEditRequest(preset = {}) {
    drawer.classList.remove("is-card", "is-new");
    current = null;
    badges.innerHTML = `<span class="appr-chip appr-chip--neutral">${icon("play")}Pedido de edição</span>`;
    tools.innerHTML = "";
    const clientId = preset.client_id ?? "";
    body.innerHTML = `
      <form class="task-new task-new--edit" data-edit-new novalidate>
        <label class="field"><span class="visually-hidden">Título</span>
          <input class="task-new__title" name="title" maxlength="200" placeholder="Qual vídeo? Ex.: Reels da fornada de domingo" autocomplete="off" value="${esc(preset.title || "")}" required></label>
        <div class="kind-pick" role="group" aria-label="Tipo de demanda">
          <button class="kind-chip" type="button" data-edit-kind="tarefa" aria-pressed="false">${icon("check")}Tarefa</button>
          <button class="kind-chip is-on" type="button" aria-pressed="true">${icon("play")}Edição de vídeo</button>
        </div>
        <div class="form-grid">
          <label class="field"><span class="field__label">Cliente</span>
            <select class="field__input" name="client_id"><option value="">Interno da agência</option>${options(visibleClients().map((c) => [c.id, c.name]), clientId)}</select></label>
          <label class="field"><span class="field__label">Editor</span>
            <select class="field__input" name="editor" data-edit-editor>${editorOptions(clientId, preset.editor || lastEditor())}</select></label>
        </div>
        <label class="field"><span class="field__label">Pasta do Drive com os brutos</span>
          <input class="field__input" name="drive_url" type="url" inputmode="url" maxlength="1000" placeholder="https://drive.google.com/drive/folders/…" autocomplete="off" value="${esc(preset.drive_url || "")}" required>
          </label>
        <label class="field"><span class="field__label">O que fazer</span>
          <textarea class="field__input" name="description" rows="3" maxlength="10000" placeholder="Ex.: abrir com a fornada saindo do forno, legenda nas falas, logo no final.">${esc(preset.description || "")}</textarea></label>
        <div class="form-grid">
          <label class="field"><span class="field__label">Formato</span>
            <select class="field__input" name="video_format"><option value="">Escolha</option>${options(Object.entries(VIDEO_FORMATS), preset.video_format || "")}</select></label>
          <div class="field"><span class="field__label">Prazo</span>
            <span class="input-row"><input class="field__input" type="date" name="due_date" value="${esc(preset.due_date || "")}" aria-label="Data"><input class="field__input task-time" type="time" name="due_time" value="${esc(preset.due_time || "18:00")}" aria-label="Hora"></span></div>
        </div>
        <details class="form-fold" data-new-more>
          <summary class="form-fold__head"><span class="form-fold__icon">${icon("list")}</span><span class="form-fold__title">Mais detalhes</span><span class="form-fold__hint">duração, referência e checklist</span></summary>
          <div class="form-fold__body task-new__more">
            <label class="field"><span class="field__label">Duração</span>
              <input class="field__input" name="video_duration" maxlength="40" placeholder="Ex.: até 30 s" value="${esc(preset.video_duration || "")}"></label>
            <label class="field"><span class="field__label">Vídeo de referência</span>
              <input class="field__input" name="reference_url" type="url" inputmode="url" maxlength="1000" placeholder="https://www.instagram.com/reel/…" autocomplete="off"></label>
            <fieldset class="field"><legend class="field__label">Checklist do editor <span class="field__optional">(desmarque o que não precisa)</span></legend>
              <div class="pick-checks">${EDIT_CHECKLIST.map((item) => `<label class="check"><input type="checkbox" name="check_item" value="${esc(item)}" checked><span>${esc(item)}</span></label>`).join("")}</div></fieldset>
          </div>
        </details>
        <p class="form-error" role="alert" hidden></p>
        <div class="task-new__actions">
          <button class="btn btn--primary" type="submit">${icon("send")}<span>Enviar para o editor</span></button>
        </div>
        <input type="hidden" name="content_id" value="${esc(preset.content_id || "")}">
      </form>`;
    if (!drawer.open) drawer.showModal();
    body.querySelector(preset.title ? "[name=drive_url]" : "[name=title]").focus();
  }
  on(body, "click", "[data-edit-new] [data-edit-kind]", (event, b) => {
    const form = b.closest("form");
    openNew({ title: form.elements.title.value.trim(), client_id: form.elements.client_id.value, due_date: form.elements.due_date.value, due_time: form.elements.due_time.value, content_id: form.elements.content_id.value || undefined, assignees: form.elements.editor.value ? [form.elements.editor.value] : undefined });
  });
  on(body, "change", "[data-edit-new] [name=client_id]", (event, select) => {
    const box = body.querySelector("[data-edit-editor]");
    box.innerHTML = editorOptions(select.value, box.value || lastEditor());
  });
  on(body, "submit", "[data-edit-new]", async (event, form) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const checklist = [...form.querySelectorAll("[name=check_item]:checked")].map((b) => b.value);
    const editLabel = board.labels().find((l) => !l.archived_at && /^edi[cç][aã]o$/i.test(l.name.trim()));
    const submit = form.querySelector("[type=submit]");
    saving = true;
    setBusy(submit, true);
    try {
      const created = await api.createTask({
        kind: "edicao", title: data.title, client_id: data.client_id, description: data.description,
        drive_url: data.drive_url, reference_url: data.reference_url, video_format: data.video_format, video_duration: data.video_duration,
        due_date: data.due_date, due_time: data.due_time, content_id: data.content_id || undefined
      }, { assignees: data.editor ? [data.editor] : [], labels: editLabel ? [editLabel.id] : [], checklist });
      if (data.editor) rememberEditor(data.editor);
      board.upsert(created);
      toast(data.editor ? `Pedido enviado para ${personName(state.team, data.editor)}` : "Pedido de edição criado (falta escolher o editor)");
      await open(created.id);
    } catch (error) {
      showFieldErrors(form, error.fields || {}, error.message);
    } finally { saving = false; setBusy(submit, false); }
  });

  on(body, "click", "[data-task-new] [data-due-quick]", (event, b) => {
    const form = b.closest("form");
    form.elements.due_date.value = b.dataset.dueQuick;
    if (!form.elements.due_time.value) form.elements.due_time.value = "18:00";
    form.querySelectorAll("[data-due-quick]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  });
  on(body, "input", "[data-task-new] [name=due_date]", (event, input) => {
    input.form.querySelectorAll("[data-due-quick]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.dueQuick === input.value)));
  });
  // Trocar o tipo: leva o que já foi escrito para o formulário certo
  on(body, "click", "[data-task-new] [data-new-kind]", (event, b) => {
    const form = b.closest("form");
    const carry = { title: form.elements.title.value.trim(), client_id: form.elements.client_id.value, due_date: form.elements.due_date.value, due_time: form.elements.due_time.value, content_id: form.elements.content_id.value || undefined };
    if (b.dataset.newKind === "edicao") { openEditRequest(carry); return; }
    closeDialog(drawer);
    document.dispatchEvent(new CustomEvent("new-content-request", { detail: { client_id: carry.client_id, title: carry.title, scheduled_date: carry.due_date } }));
  });
  // Título da nova demanda: cresce com o texto; Enter cria (como antes), Shift+Enter não quebra linha
  body.addEventListener("keydown", (event) => {
    const area = event.target.closest?.("[data-task-new] [name=title]");
    if (!area || event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    area.form.requestSubmit(area.form.querySelector("[type=submit]"));
  });
  on(body, "input", "[data-task-new] [name=title]", (event, area) => autosize(area));
  on(body, "change", "[data-task-new] [name=client_id]", (event, select) => {
    const chosen = [...body.querySelectorAll("[data-task-new] [name=assignee]:checked")].map((b) => b.value);
    body.querySelector("[data-new-people]").innerHTML = peoplePicker(select.value, chosen);
  });
  let draftTimer = 0;
  const queueDraft = (form) => { clearTimeout(draftTimer); draftTimer = setTimeout(() => saveDraft(form), 300); };
  // Começou a preencher sem escolher: vale o que está sendo escrito agora (o rascunho antigo sai)
  const onEdit = (event, form) => {
    if (event.target.closest?.("[data-draft-bar]") || form.dataset.created) return;
    form.querySelector("[data-draft-bar]")?.remove();
    queueDraft(form);
  };
  on(body, "input", "[data-task-new]", onEdit);
  on(body, "change", "[data-task-new]", onEdit);
  on(body, "click", "[data-draft-restore]", (event, b) => {
    const form = b.closest("form");
    const d = readDraft();
    b.closest("[data-draft-bar]").remove();
    if (d) restoreDraft(form, d.fields);
    toast("Rascunho restaurado");
  });
  on(body, "click", "[data-draft-discard]", (event, b) => {
    clearDraft();
    b.closest("[data-draft-bar]").remove();
    b.closest?.("form")?.elements.title?.focus();
  });
  // Fechou a Nova demanda: guarda na hora (sem esperar o intervalo)
  drawer.addEventListener("close", () => { const form = body.querySelector("[data-task-new]"); if (form && !form.dataset.created && !form.querySelector("[data-draft-bar]")) { clearTimeout(draftTimer); saveDraft(form); } });

  on(body, "submit", "[data-task-new]", async (event, form) => {
    event.preventDefault();
    const openAfter = event.submitter?.value === "open";
    const data = Object.fromEntries(new FormData(form));
    const assignees = [...form.querySelectorAll("[name=assignee]:checked")].map((b) => b.value);
    const labels = [...form.querySelectorAll("[name=label]:checked")].map((b) => b.value);
    const submit = event.submitter || form.querySelector("[type=submit]");
    const repeat = readRepeat(form);
    if (repeat && Object.keys(repeat.errors).length) { showFieldErrors(form, {}, Object.values(repeat.errors)[0]); return; }
    saving = true;
    setBusy(submit, true);
    try {
      // Repetir: uma demanda por data, todas com o mesmo series_id (para excluir a série depois)
      if (repeat) {
        const series = crypto.randomUUID();
        const made = [];
        for (const date of repeat.dates) {
          const t = await api.createTask({
            title: data.title, client_id: data.client_id, description: data.description, due_date: date, due_time: data.due_time || "18:00",
            column_id: data.column_id || undefined, content_id: data.content_id || undefined, series_id: series, priority: data.priority || "media"
          }, { assignees, labels });
          board.upsert(t);
          made.push(t);
        }
        if (newFiles.length) await uploadNewFiles(made.map((t) => t.id));
        form.dataset.created = "1"; clearTimeout(draftTimer); clearDraft();
        toast(`${made.length} demandas criadas${repeat.label && !repeat.label.includes("datas") ? ` (${repeat.label})` : ""}`);
        if (openAfter) await open(made[0].id); else closeDialog(drawer);
        return;
      }
      const created = await api.createTask({
        title: data.title, client_id: data.client_id, description: data.description, due_date: data.due_date, due_time: data.due_time,
        column_id: data.column_id || undefined, parent_id: data.parent_id || undefined, content_id: data.content_id || undefined, priority: data.priority || "media"
      }, { assignees, labels });
      board.upsert(created);
      if (newFiles.length) await uploadNewFiles([created.id]);
      form.dataset.created = "1"; clearTimeout(draftTimer); clearDraft();
      toast("Demanda criada");
      if (openAfter) await open(created.id); else closeDialog(drawer);
    } catch (error) {
      showFieldErrors(form, error.fields || {}, error.message);
    } finally { saving = false; setBusy(submit, false); }
  });

  /* ---------------- Demanda aberta ---------------- */
  const assigneesOf = (t) => (t.task_assignees || []).map((a) => a.user_id);
  const labelsOf = (t) => (t.task_labels || []).map((l) => l.label_id);

  /* ---------------- Subtarefas, checklist e comentários ---------------- */
  let activity = { taskId: null, comments: null, checklist: null, rounds: null };   // o que já veio do banco para a demanda aberta
  let labelsOpen = false;    // a lista completa de etiquetas só abre em "Alterar"
  const labelsNow = (t) => {
    const chosen = labelsOf(t).map((id) => board.labels().find((l) => l.id === id)).filter(Boolean);
    return chosen.length ? chosen.map((l) => `<span class="label-chip label-chip--${esc(l.color)}">${esc(l.name)}</span>`).join("") : '<span class="field__optional">Nenhuma</span>';
  };
  let draft = "";            // comentário sendo escrito (sobrevive ao redesenho do painel)
  let composer = null;       // @menção do campo de comentário
  const me = () => state.me?.user_id;
  /** Quem pode ser mencionado: quem enxerga a demanda (o banco confere de novo) */
  function mentionable(t) {
    if (!t) return [];
    const involved = new Set([t.created_by, ...assigneesOf(t)]);
    board.tasks().filter((x) => x.parent_id === t.id || x.id === t.parent_id).forEach((x) => assigneesOf(x).forEach((id) => involved.add(id)));
    return state.team.filter((m) => m.active !== false && m.user_id !== me()
      && (t.client_id ? seesClient(m, t.client_id) : (m.role === "admin" || involved.has(m.user_id))));
  }
  const avatarsOf = (ids) => ids.map((id) => personAvatar(state.team, id, "avatar--xs")).join("");

  function subtasksHtml(t, subtasks) {
    const done = subtasks.filter((x) => x.status === "concluido").length;
    const team = people(t.client_id);
    return `
      <section class="tp-sec detail"><div class="tp-sec__head"><h3 class="tp-sec__title detail__title">${icon("layers")}Subtarefas ${subtasks.length ? `<span class="detail__count">${done}/${subtasks.length}</span>` : ""}</h3></div>
        ${subtasks.length ? `<ul class="subtasks">${subtasks.map((x) => {
          const due = dueState(x.due_at, x.status);
          const ids = assigneesOf(x);
          return `<li class="subtask${x.status === "concluido" ? " is-done" : ""}">
            <label class="subtask__check"><input type="checkbox" data-subtask-done="${esc(x.id)}" ${x.status === "concluido" ? "checked" : ""}><span class="visually-hidden">Concluir ${esc(x.title)}</span></label>
            <button class="subtask__title" type="button" data-task-open="${esc(x.id)}">${esc(x.title)}</button>
            <span class="subtask__meta">${due ? `<span class="due-pill due-pill--${esc(due.tone)}">${esc(due.label)}</span>` : ""}${ids.length ? avatarsOf(ids) : '<span class="field__optional">sem responsável</span>'}</span>
          </li>`;
        }).join("")}</ul>` : ''}
        <form class="subtask-add" data-subtask-add novalidate>
          <input class="field__input field__input--sm" name="title" maxlength="200" placeholder="+ Nova subtarefa" aria-label="Título da subtarefa" autocomplete="off">
          <select class="field__input field__input--sm" name="assignee" aria-label="Responsável da subtarefa"><option value="">Responsável…</option>${options(team.map((m) => [m.user_id, `${m.name || m.username}${m.user_id === me() ? " (você)" : ""}`]))}</select>
          <input class="field__input field__input--sm" type="date" name="due_date" aria-label="Entrega da subtarefa">
          <button class="btn btn--ghost btn--sm" type="submit">Adicionar</button>
        </form>
      </section>`;
  }

  function checklistHtml() {
    const items = activity.taskId === current?.id ? activity.checklist : null;
    if (!items) return '<p class="field__hint">Carregando…</p>';
    if (!items.length) return "";
    return `<ul class="checklist">${items.map((i) => `
      <li class="check-item${i.done ? " is-done" : ""}">
        <label class="check"><input type="checkbox" data-check-done="${esc(i.id)}" ${i.done ? "checked" : ""}><span>${esc(i.body)}</span></label>
        <button class="icon-btn icon-btn--sm" type="button" data-check-delete="${esc(i.id)}" aria-label="Apagar item ${esc(i.body)}">${icon("close")}</button>
      </li>`).join("")}</ul>`;
  }

  function commentHtml(c, replies = []) {
    const mine = c.author_id === me();
    const gone = Boolean(c.deleted_at);
    const actions = gone ? "" : [
      `<button class="link-btn" type="button" data-comment-reply="${esc(c.parent_id || c.id)}">Responder</button>`,
      mine ? `<button class="link-btn" type="button" data-comment-edit="${esc(c.id)}">Editar</button>` : "",
      mine || state.can.admin ? `<button class="link-btn link-btn--danger" type="button" data-comment-delete="${esc(c.id)}">Apagar</button>` : ""
    ].join("");
    return `
      <li class="tcomment${mine ? " tcomment--mine" : ""}${gone ? " is-deleted" : ""}" data-comment="${esc(c.id)}">
        ${personAvatar(state.team, c.author_id, "", c.author_name || "?")}
        <div class="tcomment__main">
          <p class="tcomment__meta"><b>${esc(c.author_name || "Alguém")}</b> · ${esc(stampLabel(c.created_at))}${c.edited_at && !gone ? ` · <button class="link-btn tcomment__edited" type="button" data-comment-versions="${esc(c.id)}" title="Ver o texto anterior">editado</button>` : ""}</p>
          ${gone ? '<p class="tcomment__body tcomment__body--gone">Comentário apagado</p>' : `<p class="tcomment__body">${mentionHtml(c.body, c.mentions, (id) => personName(state.team, id))}</p>`}
          <div class="tcomment__versions" data-versions-of="${esc(c.id)}" hidden></div>
          ${actions ? `<p class="tcomment__actions">${actions}</p>` : ""}
          ${replies.length ? `<ul class="tcomments tcomments--replies">${replies.map((r) => commentHtml(r)).join("")}</ul>` : ""}
        </div>
      </li>`;
  }
  function commentsHtml() {
    const list = activity.taskId === current?.id ? activity.comments : null;
    if (!list) return '<p class="field__hint">Carregando…</p>';
    const top = list.filter((c) => !c.parent_id);
    if (!top.length) return '';
    return `<ul class="tcomments">${top.map((c) => commentHtml(c, list.filter((r) => r.parent_id === c.id))).join("")}</ul>`;
  }
  function paintCounts() {
    const comments = (activity.taskId === current?.id && activity.comments) || null;
    const items = (activity.taskId === current?.id && activity.checklist) || null;
    const cc = body.querySelector("[data-comment-count]");
    if (cc) cc.textContent = comments ? `(${comments.filter((c) => !c.deleted_at).length})` : "";
    const ck = body.querySelector("[data-check-count]");
    if (ck) ck.textContent = items && items.length ? `${items.filter((i) => i.done).length}/${items.length}` : "";
  }
  function paintActivity() {
    const rb = body.querySelector("[data-rounds]");
    if (rb && current) rb.innerHTML = roundsHtml(current);
    const cl = body.querySelector("[data-checklist]");
    if (cl) cl.innerHTML = checklistHtml();
    const cm = body.querySelector("[data-task-comments]");
    if (cm) cm.innerHTML = commentsHtml();
    paintCounts();
  }
  /** Card do quadro acompanha a contagem (comentários e checklist) sem recarregar tudo */
  function syncCardCounts() {
    if (!current || activity.taskId !== current.id) return;
    current = { ...current, task_comments: [{ count: (activity.comments || []).filter((c) => !c.deleted_at).length }], task_checklist: (activity.checklist || []).map((i) => ({ done: i.done })) };
    board.upsert(current);
  }
  /* ---------------- Anexos (abaixo da descrição, com miniatura) ---------------- */
  let attach = { taskId: null, items: null, sending: [] };
  /* Arquivos escolhidos no "Nova demanda": ficam aqui e sobem assim que a demanda é criada */
  let newFiles = [];
  function paintNewFiles() {
    const list = body.querySelector("[data-new-files]");
    if (!list) return;
    list.innerHTML = newFiles.map((f, i) => `<li class="attach"><span class="attach__link">
        <span class="attach__thumb"><span class="attach__ext">${f.type.startsWith("video/") ? icon("play") : f.type.startsWith("image/") ? icon("image") : icon("fileText")}<b>${esc(extOf(f.name))}</b></span></span>
        <span class="attach__meta"><span class="attach__name">${esc(f.name)}</span><span class="attach__size">${esc(sizeLabel(f.size))} · sobe ao criar</span></span></span>
        <button class="attach__del" type="button" data-new-file-del="${i}" aria-label="Tirar ${esc(f.name)}">${icon("close")}</button></li>`).join("");
    const count = body.querySelector("[data-new-attach-count]");
    if (count) count.textContent = newFiles.length ? `(${newFiles.length})` : "";
  }
  function addNewFiles(files) {
    for (const file of files) {
      const problem = taskFileProblem(file);
      if (problem) { toast(problem, "error"); continue; }
      newFiles.push(file);
    }
    paintNewFiles();
  }
  on(body, "change", "[data-new-attach-input]", (event, input) => { const files = [...input.files]; input.value = ""; addNewFiles(files); });
  on(body, "click", "[data-new-file-del]", (event, b) => { newFiles.splice(Number(b.dataset.newFileDel), 1); paintNewFiles(); });
  async function uploadNewFiles(taskIds) {
    const files = newFiles; newFiles = [];
    let failed = 0;
    for (const id of taskIds) for (const file of files) {
      try { await api.uploadTaskAttachment(id, file); } catch { failed += 1; }
    }
    if (failed) toast(`${failed} anexo${failed > 1 ? "s" : ""} não ${failed > 1 ? "foram enviados" : "foi enviado"}. Abra a demanda e anexe de novo.`, "error");
  }
  const sizeLabel = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const extOf = (name) => (String(name).split(".").pop() || "").slice(0, 4).toUpperCase();
  function attachHtml() {
    if (attach.taskId !== current?.id || !attach.items) return '<li class="attach-grid__empty">Carregando…</li>';
    const sending = attach.sending.map((f) => `<li class="attach is-sending"><span class="attach__thumb">${icon("upload")}</span>
      <span class="attach__meta"><span class="attach__name">${esc(f.name)}</span><span class="attach__size">Enviando ${f.pct}%</span></span></li>`).join("");
    if (!attach.items.length && !sending) return '<li class="attach-grid__empty">Nenhum anexo ainda.</li>';
    return attach.items.map((a) => {
      const img = a.mime.startsWith("image/") && a.url;
      const thumb = img ? `<img src="${esc(a.url)}" alt="" loading="lazy">` : `<span class="attach__ext">${a.mime.startsWith("video/") ? icon("play") : icon("fileText")}<b>${esc(extOf(a.name))}</b></span>`;
      const canDel = a.uploaded_by === state.me?.user_id || state.can.admin;
      return `<li class="attach" data-attach="${esc(a.id)}">
        <a class="attach__link" href="${esc(a.url || "#")}" target="_blank" rel="noopener noreferrer" title="Abrir ${esc(a.name)}">
          <span class="attach__thumb">${thumb}</span>
          <span class="attach__meta"><span class="attach__name">${esc(a.name)}</span>
          <span class="attach__size">${esc(sizeLabel(a.size_bytes))} · ${esc(personName(state.team, a.uploaded_by).split(" ")[0])}</span></span></a>
        ${canDel ? `<button class="attach__del" type="button" data-attach-del="${esc(a.id)}" aria-label="Apagar ${esc(a.name)}">${icon("trash")}</button>` : ""}
      </li>`;
    }).join("") + sending;
  }
  function paintAttach() {
    const list = body.querySelector("[data-attach-list]");
    if (!list || !current) return;
    list.innerHTML = attachHtml();
    const n = attach.taskId === current.id ? (attach.items || []).length : 0;
    const count = body.querySelector("[data-attach-count]");
    if (count) count.textContent = n ? `(${n})` : "";
  }
  async function loadAttachments(id) {
    if (attach.taskId !== id) attach = { taskId: id, items: null, sending: [] };
    const items = await api.taskAttachments(id).catch(() => []);
    if (current?.id !== id) return;
    attach.items = items;
    paintAttach();
  }
  async function sendFiles(files) {
    if (!current || !files.length) return;
    const id = current.id;
    for (const file of files) {
      const job = { name: file.name, pct: 0 };
      attach.sending.push(job);
      paintAttach();
      try {
        const row = await api.uploadTaskAttachment(id, file, { onProgress: (p) => { job.pct = Math.round(p * 100); const el = body.querySelector(".attach.is-sending .attach__size"); if (el && attach.sending[0] === job) el.textContent = `Enviando ${job.pct}%`; } });
        if (attach.taskId === id) attach.items = [...(attach.items || []), row];
      } catch (error) { toast(error.message, "error"); }
      finally { attach.sending = attach.sending.filter((x) => x !== job); if (current?.id === id) paintAttach(); }
    }
  }
  on(body, "change", "[data-attach-input]", (event, input) => { const files = [...input.files]; input.value = ""; sendFiles(files); });
  body.addEventListener("dragover", (event) => {
    const box = event.target.closest?.("[data-attach-box]");
    if (!box || !event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    box.classList.add("is-drop");
  });
  body.addEventListener("dragleave", (event) => { const box = event.target.closest?.("[data-attach-box]"); if (box && !box.contains(event.relatedTarget)) box.classList.remove("is-drop"); });
  body.addEventListener("drop", (event) => {
    const box = event.target.closest?.("[data-attach-box]");
    if (!box) return;
    event.preventDefault();
    box.classList.remove("is-drop");
    sendFiles([...(event.dataTransfer?.files || [])]);
  });
  on(body, "click", "[data-attach-del]", async (event, b) => {
    const a = (attach.items || []).find((x) => x.id === b.dataset.attachDel);
    if (!a) return;
    const ok = await confirm({ title: `Apagar "${a.name}"?`, text: "O arquivo sai desta demanda para todo mundo. Não dá para desfazer.", confirmLabel: "Apagar anexo" });
    if (!ok) return;
    try {
      await api.deleteTaskAttachment(a.id);
      attach.items = attach.items.filter((x) => x.id !== a.id);
      paintAttach();
      toast("Anexo apagado");
    } catch (error) { toast(error.message, "error"); }
  });

  async function loadActivity(id) {
    if (activity.taskId !== id) activity = { taskId: id, comments: null, checklist: null, rounds: null };
    const isEdit = current?.kind === "edicao";
    const [comments, checklist, rounds] = await Promise.all([api.listTaskComments(id).catch(() => []), api.listChecklist(id).catch(() => []), isEdit ? api.listRounds(id).catch(() => []) : Promise.resolve(null)]);
    if (current?.id !== id) return;
    activity = { taskId: id, comments, checklist, rounds };
    paintActivity();
  }

  /* ---------------- Bloco do pedido de edição (pasta, rodadas, entregar, aprovar/ajustar) ---------------- */
  const me2 = () => state.me?.user_id;
  // Entrega quem é o editor (responsável); sem editor escolhido, quem pediu ou o administrador
  const canDeliver = (t) => assigneesOf(t).includes(me2()) || (!assigneesOf(t).length && (state.can.admin || t.created_by === me2()));
  const canReview = (t) => state.can.admin || t.created_by === me2() || (state.can.edit && Boolean(t.client_id) && seesClient(state.me, t.client_id));
  const multiline = (text) => esc(text || "").replace(/\n/g, "<br>");
  const extLink = (url, label, cls = "btn btn--ghost btn--sm") => `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  function roundsHtml(t) {
    const rounds = activity.taskId === t.id ? activity.rounds : null;
    if (!rounds) return '<p class="field__hint">Carregando as rodadas…</p>';
    if (!rounds.length) return "";
    const last = rounds[rounds.length - 1];
    const items = rounds.map((r) => {
      const isLast = r === last;
      const status = r.decision === "aprovado" ? '<span class="round-chip round-chip--ok">Aprovado</span>'
        : r.decision === "ajustes" ? '<span class="round-chip round-chip--adj">Ajustes pedidos</span>'
        : r.delivered_at ? '<span class="round-chip round-chip--wait">Em revisão</span>' : '<span class="round-chip">Com o editor</span>';
      return `
        <li class="round${isLast ? " is-current" : ""}">
          <p class="round__head"><b>Rodada ${r.round}</b>${status}</p>
          <p class="round__line">${r.round === 1 ? `Pedido de ${esc(r.requested_name || "alguém")}` : `Ajuste pedido por ${esc(r.requested_name || "alguém")}`} · ${esc(stampLabel(r.requested_at))}</p>
          ${r.requested_notes ? `<p class="round__notes">${multiline(r.requested_notes)}</p>` : ""}
          ${r.delivered_at ? `<p class="round__line round__delivery">${icon("check")}Entregue por ${esc(r.delivered_name || "editor")} · ${esc(stampLabel(r.delivered_at))} ${extLink(r.delivery_url, `${icon("play")}Ver vídeo${linkHost(r.delivery_url) ? ` (${esc(linkHost(r.delivery_url))})` : ""}`, "link-btn round__video")}</p>
            ${r.delivery_note ? `<p class="round__notes round__notes--editor">${multiline(r.delivery_note)}</p>` : ""}` : ""}
        </li>`;
    }).join("");
    let action = "";
    if (t.archived_at) action = "";
    else if (!last.delivered_at && canDeliver(t)) action = `
      <form class="edit-action" data-edit-deliver novalidate>
        <p class="edit-action__title">${icon("send")}Entregar a rodada ${last.round}</p>
        <label class="field"><span class="visually-hidden">Link do vídeo pronto</span><input class="field__input" name="url" type="url" inputmode="url" maxlength="1000" placeholder="Link do vídeo pronto (Drive, YouTube não listado…)" autocomplete="off" required></label>
        <label class="field"><span class="visually-hidden">Observação</span><textarea class="field__input" name="note" rows="2" maxlength="2000" placeholder="Observação para quem pediu (opcional)"></textarea></label>
        <p class="form-error" role="alert" hidden></p>
        <button class="btn btn--primary" type="submit">${icon("send")}<span>Entregar para revisão</span></button>
      </form>`;
    else if (!last.delivered_at) action = `<p class="edit-action__wait">${icon("clock")}Com o editor${assigneesOf(t).length ? ` (${esc(assigneesOf(t).map((id) => personName(state.team, id)).join(", "))})` : ""}. Você recebe um aviso quando ele entregar.</p>`;
    else if (!last.decision && canReview(t)) action = `
      <div class="edit-action" data-edit-review>
        <p class="edit-action__title">${icon("eye")}Revisar a rodada ${last.round}</p>
        <div class="edit-action__buttons">
          <button class="btn btn--primary" type="button" data-edit-approve>${icon("check")}<span>Aprovar</span></button>
          <button class="btn btn--ghost" type="button" data-edit-adjust-open aria-expanded="false">${icon("refresh")}<span>Pedir ajuste</span></button>
        </div>
        <form class="edit-adjust" data-edit-adjust hidden novalidate>
          <label class="field"><span class="field__label">O que mudar (um ponto por linha, com o tempo do vídeo)</span>
            <textarea class="field__input" name="notes" rows="4" maxlength="5000" placeholder="0:12 trocar a música&#10;0:30 cortar a pausa&#10;Final: aumentar o logo"></textarea></label>
          <p class="form-error" role="alert" hidden></p>
          <button class="btn btn--primary" type="submit">${icon("send")}<span>Enviar ajustes para o editor</span></button>
        </form>
      </div>`;
    else if (!last.decision) action = '<p class="edit-action__wait">Entregue. Aguardando a revisão de quem pediu.</p>';
    else if (last.decision === "aprovado") action = `<p class="edit-action__done">${icon("check")}Edição aprovada na rodada ${last.round}.</p>`;
    return `<ol class="rounds">${items}</ol>${action}`;
  }
  function editBoxHtml(t) {
    const host = linkHost(t.drive_url);
    return `
      <section class="edit-box" aria-label="Pedido de edição">
        <div class="edit-box__links">
          ${t.drive_url ? extLink(t.drive_url, `${icon("download")}Abrir pasta${host ? ` no ${esc(host)}` : ""}`, "btn btn--primary edit-box__drive") : '<span class="field__hint">Sem pasta ainda: cole o link em "Pasta do Drive" abaixo.</span>'}
          ${t.reference_url ? extLink(t.reference_url, `${icon("eye")}Referência`) : ""}
        </div>
        <p class="edit-box__specs">${t.video_format ? `<span class="spec-chip">${icon("image")}${esc(VIDEO_FORMAT_SHORT[t.video_format] || "")}</span>` : ""}${t.video_duration ? `<span class="spec-chip">${icon("clock")}${esc(t.video_duration)}</span>` : ""}</p>
        <div data-rounds>${roundsHtml(t)}</div>
      </section>`;
  }

  function render() {
    const t = current;
    // Só as três etapas do quadro (com o nome que a coluna tiver); etapa antiga aparece como "Em andamento"
    const cols = board.columns().filter((c) => !c.hidden && BOARD_STAGES.includes(c.status)).sort((a, b) => a.position - b.position);
    const col = cols.find((c) => c.id === t.column_id) || cols.find((c) => c.status === boardStage(t.status)) || cols[0];
    const parent = t.parent_id ? board.tasks().find((x) => x.id === t.parent_id) : null;
    const subtasks = board.tasks().filter((x) => x.parent_id === t.id);
    const { date, time } = dueParts(t.due_at);
    const due = dueState(t.due_at, t.status);
    const projects = board.projects().filter((p) => p.client_id === t.client_id && !p.archived_at);
    const assigned = assigneesOf(t);
    badges.innerHTML = `<h2 class="tp-head__title">Demanda</h2>${prioMenu(t.priority)}${t.archived_at ? `<span class="appr-chip appr-chip--neutral">${icon("box")}Arquivada</span>` : ""}${t.series_id ? `<span class="appr-chip appr-chip--neutral" title="Criada pela opção Repetir">${icon("repeat")}Recorrente</span>` : ""}<span class="save-state${lastFlash ? ` save-state--${lastFlash.tone}` : ""}" data-save-state aria-live="polite">${lastFlash ? esc(lastFlash.text) : ""}</span>`;
    tools.innerHTML = kebab([
      { label: "Duplicar", icon: "copy", attrs: 'data-task-act="duplicate"' },
      t.archived_at ? { label: "Restaurar", icon: "refresh", attrs: 'data-task-act="restore"' } : { label: "Arquivar", icon: "box", attrs: 'data-task-act="archive"' },
      (state.can.admin || t.created_by === me() || assigned.includes(me())) && { label: "Excluir", icon: "trash", attrs: 'data-task-act="delete"', danger: true }
    ], "Mais ações da demanda");
    drawer.classList.remove("is-new");
    drawer.classList.add("is-card");
    // Mesma estrutura do Nova demanda: título e prioridade no topo; Etapa, Responsável e Entrega em
    // caixas com contorno; anexos logo abaixo (só o botão Anexar); detalhes; checklist; comentários por último.
    body.innerHTML = `
      <div class="tp tcard-layout">
      <p class="task-crumbs">${parent ? `<button class="link-btn" type="button" data-task-open="${esc(parent.id)}">${icon("chevronLeft")}${esc(parent.title)}</button><span>·</span>` : ""}<span class="cli-dot ${clientDotClass(state.clients, t.client_id)}" aria-hidden="true"></span>${esc(clientName(t.client_id))}</p>
      <label class="field tp__title-field"><span class="visually-hidden">Título</span>
        <textarea class="task-title" data-task-field="title" rows="1" maxlength="200">${esc(t.title)}</textarea></label>
      ${t.kind === "edicao" ? editBoxHtml(t) : ""}
      <div class="tp-boxes tp-boxes--3">
        <label class="tp-box tp-box--stage"><span class="tp-box__label">${icon("layers")}Etapa</span>
          <select class="field__input" data-task-field="column_id">${options(cols.map((c) => [c.id, c.name]), col?.id)}</select></label>
        <div class="tp-box"><span class="tp-box__label">${icon("user")}Responsável</span>
          <div class="task-people">${assigned.length ? assigned.map((id) => `<span class="person-chip">${personAvatar(state.team, id)}${esc(personName(state.team, id).split(" ")[0])}</span>`).join("") : '<span class="field__optional">Ninguém ainda</span>'}
          <button class="link-btn" type="button" data-task-people-edit aria-expanded="false" aria-label="Alterar responsáveis">${icon("edit")}<span>Alterar</span></button></div></div>
        <div class="tp-box"><span class="tp-box__label">${icon("clock")}Entrega${due ? `<span class="due-pill due-pill--${esc(due.tone)}">${esc(due.label)}</span>` : ""}</span>
          <span class="input-row"><input class="field__input" type="date" data-task-due="date" value="${esc(date)}" aria-label="Data de entrega"><input class="field__input task-time" type="time" data-task-due="time" value="${esc(time)}" aria-label="Hora de entrega"></span></div>
      </div>
      <div class="task-people-edit tp-box" data-task-people-box hidden><span class="tp-box__label">${icon("user")}Quem faz</span>${peoplePicker(t.client_id, assigned)}<button class="btn btn--primary btn--sm" type="button" data-task-people-save>Salvar responsáveis</button></div>
      <section class="tp-sec task-attach" data-attach-box aria-labelledby="task-attach-title">
        <div class="tp-sec__head"><h3 class="tp-sec__title" id="task-attach-title">${icon("paperclip")}Anexos <span class="detail__count" data-attach-count></span></h3>
          <label class="btn btn--ghost btn--sm task-attach__add">${icon("paperclip")}<span>Anexar</span><input class="visually-hidden" type="file" multiple data-attach-input
            accept="${ACCEPT}"></label></div>
        <ul class="attach-grid" data-attach-list>${attachHtml()}</ul>
      </section>
      <section class="tp-sec">
        <label class="tp-sec__title" for="task-desc-${esc(t.id)}">${icon("fileText")}Referência e detalhes</label>
        <textarea class="field__input tp__desc task-desc" id="task-desc-${esc(t.id)}" data-task-field="description" rows="4" maxlength="10000" placeholder="Detalhes e links de referência">${esc(t.description || "")}</textarea></section>
      <dl class="task-props task-props--quiet">
        <div class="task-prop"><dt>${icon("tag")}Etiquetas</dt><dd>
          <div class="task-people"><span data-labels-now>${labelsNow(t)}</span>
          <button class="link-btn" type="button" data-task-labels-edit aria-expanded="${labelsOpen}">${icon("edit")}<span>${labelsOpen ? "Fechar" : "Alterar"}</span></button></div>
          <div class="task-labels-edit" data-task-labels-box ${labelsOpen ? "" : "hidden"}>${labelPicker(labelsOf(t))}</div>
        </dd></div>
        ${t.parent_id ? "" : `<div class="task-prop"><dt>${icon("users")}Cliente</dt><dd><select class="field__input field__input--sm" data-task-field="client_id"><option value="">Interno da agência</option>${options(visibleClients().concat(state.clients.filter((c) => !c.active && c.id === t.client_id)).map((c) => [c.id, c.name]), t.client_id || "")}</select></dd></div>`}
        ${t.client_id ? `<div class="task-prop"><dt>${icon("box")}Projeto</dt><dd><span class="input-row"><select class="field__input field__input--sm" data-task-field="project_id"><option value="">Sem projeto</option>${options(projects.map((p) => [p.id, p.name]), t.project_id || "")}</select>${state.can.edit ? `<button class="btn btn--ghost btn--sm" type="button" data-task-new-project>${icon("sparkle")}<span>Novo</span></button>` : ""}</span></dd></div>` : ""}
        ${t.kind === "edicao" ? `
        <div class="task-prop"><dt>${icon("download")}Pasta do Drive</dt><dd><input class="field__input field__input--sm" type="url" inputmode="url" maxlength="1000" data-task-field="drive_url" value="${esc(t.drive_url || "")}" placeholder="https://drive.google.com/…"></dd></div>
        <div class="task-prop"><dt>${icon("image")}Formato</dt><dd><span class="input-row"><select class="field__input field__input--sm" data-task-field="video_format"><option value="">Escolha</option>${options(Object.entries(VIDEO_FORMATS), t.video_format || "")}</select><input class="field__input field__input--sm task-dur" maxlength="40" data-task-field="video_duration" value="${esc(t.video_duration || "")}" placeholder="Duração" aria-label="Duração"></span></dd></div>
        <div class="task-prop"><dt>${icon("eye")}Referência</dt><dd><input class="field__input field__input--sm" type="url" inputmode="url" maxlength="1000" data-task-field="reference_url" value="${esc(t.reference_url || "")}" placeholder="https://… (opcional)"></dd></div>` : ""}
        ${t.content_id ? `<div class="task-prop"><dt>${icon("calendar")}Post</dt><dd><span class="task-post">${state.can.send ? `<button class="btn btn--ghost btn--sm" type="button" data-quick-approval="${esc(t.content_id)}">${icon("link")}<span>Link de aprovação</span></button>` : ""}<button class="btn btn--ghost btn--sm" type="button" data-task-content="${esc(t.content_id)}">${icon("eye")}<span>Ver post</span></button></span></dd></div>` : ""}
      </dl>
      <section class="tp-sec"><div class="tp-sec__head"><h3 class="tp-sec__title">${icon("check")}Checklist <span class="detail__count" data-check-count></span></h3>
        ${t.kind === "edicao" ? "" : `<label class="tpl-pick"><span class="visually-hidden">Usar um modelo</span><select class="field__input field__input--sm" data-task-template>
          <option value="">Usar modelo…</option>${options(TASK_TEMPLATES.map((m) => [m.key, `${m.name} · ${m.checklist.length} itens`]))}</select></label>`}</div>
        <div data-checklist>${checklistHtml()}</div>
        <form class="inline-add" data-check-add novalidate><input class="field__input field__input--sm" name="body" maxlength="300" placeholder="+ Adicionar item" aria-label="Novo item do checklist" autocomplete="off"></form></section>
      ${t.parent_id ? "" : subtasksHtml(t, subtasks)}
      <section class="tp-sec tp-sec--comments task-activity" aria-labelledby="task-comments-title">
        <h3 class="tp-sec__title" id="task-comments-title">${icon("message")}Comentários <span class="detail__count" data-comment-count></span></h3>
        <form class="comment-form" data-task-comment-form novalidate>
          <textarea class="field__input" name="body" rows="2" maxlength="5000" placeholder="Escreva um comentário… (@ menciona)" aria-label="Novo comentário"></textarea>
          <p class="form-error" role="alert" hidden></p>
          <div class="comment-form__actions"><button class="btn btn--primary btn--sm" type="submit">${icon("send")}<span>Comentar</span></button></div>
        </form>
        <div data-task-comments>${commentsHtml()}</div>
      </section>
      </div>`;
    autosize(body.querySelector(".task-title"));
    const area = body.querySelector("[data-task-comment-form] textarea");
    area.value = draft;
    area.addEventListener("input", () => { draft = area.value; });
    composer = attachMentions(area, () => mentionable(current));
    paintCounts();
    paintAttach();
  }
  function autosize(area) { if (!area) return; area.style.height = "auto"; area.style.height = `${area.scrollHeight}px`; }


  async function open(id) {
    if (current?.id !== id) { lastFlash = null; draft = ""; activity = { taskId: id, comments: null, checklist: null }; }
    try {
      const task = await api.getTask(id);
      current = task;
      board.upsert(task);
      render();
      loadActivity(id);
      loadAttachments(id);
      document.dispatchEvent(new CustomEvent("task-opened", { detail: id }));
      if (!drawer.open) drawer.showModal();
      autosize(body.querySelector(".task-title"));   // com o painel aberto a altura é a de verdade
    } catch (error) { toast(error.message, "error"); }
  }

  /** Salva um pedaço da demanda; outra pessoa salvou antes → recarrega e avisa */
  function flash(text, tone = "ok") {
    lastFlash = { text, tone };
    const el = badges.querySelector("[data-save-state]");
    if (!el) return;
    el.className = `save-state save-state--${tone}`;
    el.textContent = text;
    void el.offsetWidth;   // reinicia a entrada a cada mudança ("Salvando…" → "Salvo ✓")
    el.classList.add("is-flash");
  }
  async function save(patch) {
    if (!current) return;
    const id = current.id;
    flash("Salvando…", "busy");
    try {
      const saved = await api.updateTask(id, current.version, patch);
      current = { ...current, ...saved };
      board.upsert(current);
      flash("Salvo ✓");
      return true;
    } catch (error) {
      if (error.status === 409) {
        toast(error.message, "info");
        await open(id);
      } else {
        flash("Não salvou", "error");
        toast(Object.values(error.fields || {})[0] || error.message, "error");
        render();
      }
      return false;
    }
  }

  on(body, "change", "[data-task-field]", async (event, el) => {
    const field = el.dataset.taskField;
    const value = el.value;
    if (field === "title" && !value.trim()) { el.value = current.title; return; }
    if ((current[field] ?? "") === value) return;
    const ok = await save({ [field]: value });
    if (ok && ["column_id", "client_id", "priority", "drive_url", "reference_url", "video_format", "video_duration"].includes(field)) render();
    if (!ok && el.dataset.taskField.endsWith("_url")) el.value = current[field] || "";
  });
  on(body, "input", ".task-title", (event, el) => autosize(el));
  on(body, "keydown", ".task-title", (event, el) => { if (event.key === "Enter") { event.preventDefault(); el.blur(); } });
  on(body, "change", "[data-task-due]", async () => {
    const date = body.querySelector('[data-task-due="date"]').value;
    const time = body.querySelector('[data-task-due="time"]').value;
    if (await save({ due_date: date, due_time: time })) render();
  });
  on(body, "click", "[data-task-labels-edit]", (event, b) => {
    labelsOpen = !labelsOpen;
    body.querySelector("[data-task-labels-box]").hidden = !labelsOpen;
    b.setAttribute("aria-expanded", String(labelsOpen));
    b.querySelector("span").textContent = labelsOpen ? "Fechar" : "Alterar";
  });
  on(body, "change", "[name=label]", async () => {
    if (!current) return;
    const next = [...body.querySelectorAll("[name=label]:checked")].map((b) => b.value);
    flash("Salvando…", "busy");
    try {
      await api.setTaskLabels(current.id, next, labelsOf(current));
      current = { ...current, task_labels: next.map((label_id) => ({ label_id })) };
      board.upsert(current);
      const now = body.querySelector("[data-labels-now]");
      if (now) now.innerHTML = labelsNow(current);
      flash("Salvo ✓");
    } catch (error) { flash("Não salvou", "error"); toast(error.message, "error"); render(); }
  });
  on(body, "click", "[data-task-people-edit]", (event, b) => {
    const box = body.querySelector("[data-task-people-box]");
    box.hidden = !box.hidden;
    b.setAttribute("aria-expanded", String(!box.hidden));
  });
  on(body, "click", "[data-task-people-save]", async (event, b) => {
    const next = [...body.querySelectorAll("[data-task-people-box] [name=assignee]:checked")].map((x) => x.value);
    setBusy(b, true);
    try {
      await api.setTaskAssignees(current.id, next, assigneesOf(current));
      current = { ...current, task_assignees: next.map((user_id) => ({ user_id })) };
      board.upsert(current);
      toast(next.length ? "Responsáveis atualizados" : "Demanda sem responsável");
      render();
    } catch (error) { toast(error.message, "error"); setBusy(b, false); }
  });
  on(body, "click", "[data-task-new-project]", async () => {
    const name = window.prompt("Nome do novo projeto deste cliente:");
    if (!name) return;
    try {
      const project = await api.createProject(current.client_id, name);
      board.addProject(project);
      if (await save({ project_id: project.id })) render();
    } catch (error) { toast(error.message, "error"); }
  });
  on(body, "click", "[data-task-open]", (event, b) => open(b.dataset.taskOpen));
  on(body, "click", "[data-task-content]", (event, b) => { closeDialog(drawer); openContent(b.dataset.taskContent); });

  on(tools, "click", "[data-task-act]", async (event, b) => {
    const act = b.dataset.taskAct;
    const t = current;
    if (!t) return;
    if (act === "duplicate") {
      try {
        const copy = await api.createTask({ title: `${t.title} (cópia)`, client_id: t.client_id || "", description: t.description || "", priority: t.priority, project_id: t.project_id || undefined, due_at: t.due_at, parent_id: t.parent_id || undefined, column_id: t.column_id || undefined }, { assignees: assigneesOf(t), labels: labelsOf(t) });
        board.upsert(copy);
        toast("Demanda duplicada");
        await open(copy.id);
      } catch (error) { toast(error.message, "error"); }
    }
    if (act === "archive" || act === "restore") {
      if (await save({ archived_at: act === "archive" ? new Date().toISOString() : null })) {
        toast(act === "archive" ? "Demanda arquivada. Fica em Demandas › Arquivadas" : "Demanda restaurada");
        if (act === "archive") { board.remove(t.id); closeDialog(drawer); } else render();
      }
    }
    if (act === "delete") {
      // Demanda recorrente: só esta, esta e as próximas, ou a série inteira
      if (t.series_id) {
        let items = [];
        try { items = await api.seriesItems("tasks", t.series_id); } catch { items = []; }
        if (items.length > 1) {
          const later = items.filter((x) => x.date >= String(t.due_at || ""));
          const scope = await del.chooseScope({
            title: `Excluir "${t.title}"`,
            text: `Esta demanda se repete (${items.length} na série). O que você quer excluir?`,
            options: [
              { value: "este", label: "Só esta demanda", hint: "As outras da série continuam." },
              { value: "daqui", label: `Esta e as próximas (${later.length})`, hint: "As anteriores continuam." },
              { value: "todos", label: `Todas da série (${items.length})`, hint: "Inclusive as já concluídas, com subtarefas e histórico." }
            ]
          });
          if (!scope) return;
          const ids = scope === "este" ? [t.id] : (scope === "daqui" ? later : items).map((x) => x.id);
          try {
            await api.trashTasks(ids);
            ids.forEach((id) => board.remove(id));
            board.tasks().filter((x) => ids.includes(x.parent_id)).forEach((x) => board.remove(x.id));
            closeDialog(drawer);
            toast(ids.length === 1 ? "Demanda na Lixeira (dá para restaurar por 30 dias)" : `${ids.length} demandas na Lixeira (dá para restaurar por 30 dias)`);
          } catch (error) { toast(error.message, "error"); }
          return;
        }
      }
      const subs = board.tasks().filter((x) => x.parent_id === t.id);
      const ok = await confirm({ title: `Excluir "${t.title}"?`, text: `Vai para a Lixeira${subs.length ? ` com ${subs.length} ${subs.length === 1 ? "subtarefa" : "subtarefas"}` : ""}. Dá para restaurar por 30 dias; depois some de vez. (Arquivar é para o que já terminou.)`, confirmLabel: "Mover para a Lixeira" });
      if (!ok) return;
      try {
        await api.trashTasks([t.id]);
        [t, ...subs].forEach((x) => board.remove(x.id));
        closeDialog(drawer);
        toast("Demanda na Lixeira (dá para restaurar por 30 dias)");
      } catch (error) { toast(error.message, "error"); }
    }
  });
  /* ---------- Subtarefas ---------- */
  on(body, "change", "[data-subtask-done]", async (event, box) => {
    const sub = board.tasks().find((x) => x.id === box.dataset.subtaskDone);
    if (!sub) return;
    box.disabled = true;
    try {
      const saved = await api.updateTask(sub.id, sub.version, { status: box.checked ? "concluido" : "a_fazer" });
      board.upsert({ ...sub, ...saved });
      toast(box.checked ? `Subtarefa concluída: "${sub.title}"` : "Subtarefa reaberta");
      render();
    } catch (error) {
      box.checked = !box.checked;
      box.disabled = false;
      toast(error.message, error.status === 409 ? "info" : "error");
      if (error.status === 409) open(current.id);
    }
  });
  on(body, "submit", "[data-subtask-add]", async (event, form) => {
    event.preventDefault();
    const title = form.elements.title.value.trim();
    if (!title) { form.elements.title.focus(); return; }
    const button = form.querySelector("[type=submit]");
    setBusy(button, true);
    try {
      const who = form.elements.assignee.value;
      const created = await api.createTask({ title, parent_id: current.id, due_date: form.elements.due_date.value, due_time: form.elements.due_date.value ? "18:00" : "" }, { assignees: who ? [who] : [] });
      board.upsert(created);
      toast(who && who !== me() ? `Subtarefa criada e entregue para ${personName(state.team, who)}` : "Subtarefa criada");
      render();
      body.querySelector("[data-subtask-add] [name=title]")?.focus();
    } catch (error) { toast(error.message, "error"); setBusy(button, false); }
  });

  /* ---------- Modelo (Post, Reels…): escolhido dentro do cartão (proposta de melhorias, ponto 6) ----------
     Soma os itens de checklist que ainda não existem, põe a etiqueta do modelo (se existir) e,
     se a demanda ainda não tem prazo, sugere um. Não apaga nada do que já está no cartão. */
  on(body, "change", "[data-task-template]", async (event, select) => {
    const m = TASK_TEMPLATES.find((x) => x.key === select.value);
    if (!m || !current) return;
    select.disabled = true;
    const id = current.id;
    flash("Aplicando o modelo…", "busy");
    try {
      const have = new Set((activity.taskId === id ? activity.checklist || [] : []).map((i) => i.body.trim().toLowerCase()));
      const added = [];
      for (const text of m.checklist) if (!have.has(text.toLowerCase())) added.push(await api.addChecklist(id, text));
      if (current?.id !== id) return;
      activity.checklist = [...(activity.checklist || []), ...added];
      const label = m.label ? board.labels().find((l) => l.name.toLowerCase() === m.label.toLowerCase() && !l.archived_at) : null;
      if (label && !labelsOf(current).includes(label.id)) {
        const next = [...labelsOf(current), label.id];
        await api.setTaskLabels(id, next, labelsOf(current));
        current = { ...current, task_labels: next.map((label_id) => ({ label_id })) };
        board.upsert(current);
      }
      if (!current.due_at) {
        const d = new Date(); d.setDate(d.getDate() + m.days);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        await save({ due_date: iso, due_time: "" });
      }
      flash("Salvo ✓");
      toast(`Modelo ${m.name}: ${added.length} ${added.length === 1 ? "item" : "itens"} no checklist`, "success");
      render();
      syncCardCounts();
    } catch (error) { flash("Não salvou", "error"); toast(error.message, "error"); }
    finally { const el = body.querySelector("[data-task-template]"); if (el) { el.disabled = false; el.value = ""; } }
  });

  /* ---------- Checklist ---------- */
  on(body, "submit", "[data-check-add]", async (event, form) => {
    event.preventDefault();
    const input = form.elements.body;
    const text = input.value.trim();
    if (!text || !current) return;
    input.disabled = true;
    try {
      const item = await api.addChecklist(current.id, text);
      activity.checklist = [...(activity.checklist || []), item];
      input.value = "";
      paintActivity();
      syncCardCounts();
    } catch (error) { toast(error.message, "error"); }
    finally { input.disabled = false; input.focus(); }
  });
  on(body, "change", "[data-check-done]", async (event, box) => {
    const id = box.dataset.checkDone;
    try {
      const saved = await api.updateChecklist(id, { done: box.checked });
      activity.checklist = activity.checklist.map((i) => (i.id === id ? saved : i));
      paintActivity();
      syncCardCounts();
    } catch (error) { box.checked = !box.checked; toast(error.message, "error"); }
  });
  on(body, "click", "[data-check-delete]", async (event, b) => {
    const id = b.dataset.checkDelete;
    try {
      await api.deleteChecklist(id);
      activity.checklist = activity.checklist.filter((i) => i.id !== id);
      paintActivity();
      syncCardCounts();
    } catch (error) { toast(error.message, "error"); }
  });

  /* ---------- Comentários ---------- */
  const sentLabel = (n) => (n ? ` · ${n === 1 ? "1 pessoa avisada" : `${n} pessoas avisadas`}` : "");
  on(body, "submit", "[data-task-comment-form]", async (event, form) => {
    event.preventDefault();
    const area = form.elements.body;
    const errorBox = form.querySelector(".form-error");
    errorBox.hidden = true;
    const text = area.value.trim();
    if (!text) { errorBox.textContent = "Escreva o comentário."; errorBox.hidden = false; area.focus(); return; }
    const mentions = composer.mentions(text);
    const button = form.querySelector("[type=submit]");
    setBusy(button, true);
    try {
      const saved = await api.addTaskComment(current.id, text, { mentions });
      activity.comments = [...(activity.comments || []), saved];
      area.value = ""; draft = "";
      composer.clear();
      paintActivity();
      syncCardCounts();
      toast(`Comentário enviado${sentLabel(saved.mentions?.length)}`);
    } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; }
    finally { setBusy(button, false); }
  });
  /** Formulário pequeno dentro do comentário (responder ou editar) */
  function inlineForm(host, { value = "", label, mentions = [], onSubmit }) {
    host.querySelector("[data-inline-comment]")?.remove();
    host.insertAdjacentHTML("beforeend", `
      <form class="comment-form comment-form--inline" data-inline-comment novalidate>
        <textarea class="field__input" name="body" rows="2" maxlength="5000" aria-label="${esc(label)}">${esc(value)}</textarea>
        <p class="form-error" role="alert" hidden></p>
        <div class="comment-form__actions"><button class="btn btn--ghost btn--sm" type="button" data-inline-cancel>Cancelar</button><button class="btn btn--primary btn--sm" type="submit">${esc(label)}</button></div>
      </form>`);
    const form = host.querySelector("[data-inline-comment]");
    const area = form.elements.body;
    const helper = attachMentions(area, () => mentionable(current));
    helper.preset(mentions.map((id) => [personName(state.team, id), id]));
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = area.value.trim();
      const errorBox = form.querySelector(".form-error");
      if (!text) { errorBox.textContent = "Escreva o comentário."; errorBox.hidden = false; return; }
      const button = form.querySelector("[type=submit]");
      setBusy(button, true);
      try { await onSubmit(text, helper.mentions(text)); } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; setBusy(button, false); }
    });
    form.querySelector("[data-inline-cancel]").addEventListener("click", () => form.remove());
  }
  on(body, "click", "[data-comment-reply]", (event, b) => {
    const thread = body.querySelector(`[data-comment="${b.dataset.commentReply}"] > .tcomment__main`);
    if (!thread) return;
    inlineForm(thread, { label: "Responder", onSubmit: async (text, mentions) => {
      const saved = await api.addTaskComment(current.id, text, { mentions, parentId: b.dataset.commentReply });
      activity.comments = [...activity.comments, saved];
      paintActivity();
      syncCardCounts();
      toast(`Resposta enviada${sentLabel(saved.mentions?.length)}`);
    } });
  });
  on(body, "click", "[data-comment-edit]", (event, b) => {
    const c = activity.comments.find((x) => x.id === b.dataset.commentEdit);
    const main = body.querySelector(`[data-comment="${c?.id}"] > .tcomment__main`);
    if (!c || !main) return;
    inlineForm(main, { value: c.body, label: "Salvar", mentions: c.mentions || [], onSubmit: async (text, mentions) => {
      const saved = await api.editTaskComment(c.id, text, mentions);
      activity.comments = activity.comments.map((x) => (x.id === c.id ? saved : x));
      paintActivity();
      toast("Comentário editado (o texto anterior fica guardado)");
    } });
  });
  on(body, "click", "[data-comment-delete]", async (event, b) => {
    const c = activity.comments.find((x) => x.id === b.dataset.commentDelete);
    if (!c) return;
    const ok = await confirm({ title: "Apagar este comentário?", text: c.author_id === me() ? "O texto some para a equipe; fica só o registro de que houve um comentário apagado." : `Você vai apagar o comentário de ${c.author_name || "outra pessoa"}. O texto some para a equipe; fica o registro.`, confirmLabel: "Apagar comentário" });
    if (!ok) return;
    try {
      const saved = await api.deleteTaskComment(c.id);
      activity.comments = activity.comments.map((x) => (x.id === c.id ? saved : x));
      paintActivity();
      syncCardCounts();
      toast("Comentário apagado");
    } catch (error) { toast(error.message, "error"); }
  });
  on(body, "click", "[data-comment-versions]", async (event, b) => {
    const box = body.querySelector(`[data-versions-of="${b.dataset.commentVersions}"]`);
    if (!box) return;
    if (!box.hidden) { box.hidden = true; return; }
    try {
      const edits = await api.commentEdits(b.dataset.commentVersions);
      box.innerHTML = edits.length ? `<p class="field__hint">Antes:</p><ul>${edits.map((e) => `<li><span class="tcomment__old">${esc(e.body)}</span> <span class="field__optional">· trocado em ${esc(stampLabel(e.edited_at))}</span></li>`).join("")}</ul>` : '<p class="field__hint">Sem versões anteriores.</p>';
      box.hidden = false;
    } catch (error) { toast(error.message, "error"); }
  });

  /* ---------- Etiqueta nova (qualquer pessoa da equipe) ---------- */
  /* Criar nova etiqueta (qualquer pessoa da equipe) */
  on(body, "click", "[data-label-new]", (event, b) => {
    const picker = b.closest("[data-label-picker]");
    b.hidden = true;
    picker.querySelector("[data-label-new-box]").hidden = false;
    picker.querySelector("[data-label-new-name]").focus();
  });
  const closeNewLabel = (picker) => {
    const box = picker.querySelector("[data-label-new-box]");
    box.hidden = true; box.querySelector("[data-label-new-name]").value = "";
    picker.querySelector("[data-label-new]").hidden = false;
  };
  on(body, "click", "[data-label-new-cancel]", (event, b) => closeNewLabel(b.closest("[data-label-picker]")));
  async function saveNewLabel(picker) {
    const input = picker.querySelector("[data-label-new-name]");
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    const color = picker.querySelector("[name=label-new-color]:checked")?.value || "roxo";
    const button = picker.querySelector("[data-label-new-save]");
    setBusy(button, true);
    try {
      const label = await api.createLabel({ name, color });
      board.addLabel(label);
      const next = [...pickedLabels(picker), label.id];
      if (current && picker.closest("[data-task-labels-box]")) {
        await api.setTaskLabels(current.id, next, labelsOf(current));
        current = { ...current, task_labels: next.map((label_id) => ({ label_id })) };
        board.upsert(current);
        const now = body.querySelector("[data-labels-now]");
        if (now) now.innerHTML = labelsNow(current);
      }
      refreshLabelRows(picker, next);
      closeNewLabel(picker);
      toast(`Etiqueta "${label.name}" criada`);
    } catch (error) { toast(error.status === 409 ? "Já existe uma etiqueta com esse nome." : error.message, "error"); }
    finally { setBusy(button, false); }
  }
  on(body, "click", "[data-label-new-save]", (event, b) => saveNewLabel(b.closest("[data-label-picker]")));
  on(body, "keydown", "[data-label-new-name]", (event, el) => {
    if (event.key === "Enter") { event.preventDefault(); saveNewLabel(el.closest("[data-label-picker]")); }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeNewLabel(el.closest("[data-label-picker]")); }
  });

  /* Lápis: renomear a etiqueta ali mesmo (administrador). A cor continua a mesma. */
  on(body, "click", "[data-label-rename]", (event, b) => {
    const row = b.closest("[data-lrow]");
    const label = board.labels().find((l) => l.id === row.dataset.lrow);
    if (!label || row.querySelector("[data-label-rename-input]")) return;
    const input = document.createElement("input");
    input.className = `field__input field__input--sm lrow__input`;
    input.maxLength = 30; input.value = label.name;
    input.dataset.labelRenameInput = label.id;
    input.setAttribute("aria-label", `Novo nome para ${label.name}`);
    row.classList.add("is-editing");
    row.querySelector(".pick-label").after(input);
    input.focus(); input.select();
  });
  async function finishRename(input, save) {
    if (input.dataset.done) return;
    input.dataset.done = "1";
    const picker = input.closest("[data-label-picker]");
    const id = input.dataset.labelRenameInput;
    const label = board.labels().find((l) => l.id === id);
    const name = input.value.trim();
    if (save && label && name && name !== label.name) {
      try {
        const saved = await api.updateLabel(id, { name });
        board.replaceLabel(saved);
        toast(`Etiqueta renomeada para "${saved.name}"`);
        const now = body.querySelector("[data-labels-now]");
        if (now && current) now.innerHTML = labelsNow(current);
      } catch (error) { toast(error.status === 409 ? "Já existe uma etiqueta com esse nome." : error.message, "error"); }
    }
    if (picker) refreshLabelRows(picker);
  }
  on(body, "keydown", "[data-label-rename-input]", (event, el) => {
    if (event.key === "Enter") { event.preventDefault(); finishRename(el, true); }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finishRename(el, false); }
  });
  body.addEventListener("focusout", (event) => { if (event.target.matches?.("[data-label-rename-input]")) finishRename(event.target, true); });

  /* ---------- Pedido de edição: entregar, aprovar, pedir ajuste ---------- */
  on(body, "submit", "[data-edit-deliver]", async (event, form) => {
    event.preventDefault();
    const errorBox = form.querySelector(".form-error");
    const button = form.querySelector("[type=submit]");
    errorBox.hidden = true;
    setBusy(button, true);
    try {
      const t = current;
      await api.editDeliver(t.id, form.elements.url.value, form.elements.note.value);
      toast("Entregue! Quem pediu foi avisado");
      await open(t.id);
    } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; setBusy(button, false); }
  });
  on(body, "click", "[data-edit-approve]", async (event, b) => {
    const t = current;
    const ok = await confirm({ title: "Aprovar esta edição?", text: "O pedido vai para Concluído e o editor é avisado.", confirmLabel: "Aprovar" });
    if (!ok) return;
    setBusy(b, true);
    try { await api.editReview(t.id, "aprovado"); toast("Edição aprovada"); await open(t.id); }
    catch (error) { toast(error.message, "error"); setBusy(b, false); }
  });
  on(body, "click", "[data-edit-adjust-open]", (event, b) => {
    const formEl = body.querySelector("[data-edit-adjust]");
    formEl.hidden = !formEl.hidden;
    b.setAttribute("aria-expanded", String(!formEl.hidden));
    if (!formEl.hidden) formEl.elements.notes.focus();
  });
  on(body, "submit", "[data-edit-adjust]", async (event, form) => {
    event.preventDefault();
    const errorBox = form.querySelector(".form-error");
    const button = form.querySelector("[type=submit]");
    errorBox.hidden = true;
    setBusy(button, true);
    try {
      const t = current;
      const result = await api.editReview(t.id, "ajustes", form.elements.notes.value);
      toast(`Ajustes enviados: rodada ${result?.round || ""} com o editor`);
      await open(t.id);
    } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; setBusy(button, false); }
  });

  drawer.addEventListener("close", () => { current = null; });

  /** Nova demanda aberta antes do quadro carregar: põe as etiquetas quando elas chegarem */
  function refreshNewLabels() {
    const picker = body.querySelector("[data-task-new] [data-label-picker]");
    if (picker) refreshLabelRows(picker);
  }
  return { openNew, open, openEditRequest, refreshNewLabels, current: () => current };
}
