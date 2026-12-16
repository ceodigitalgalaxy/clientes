/* Gestão de demandas: o quadro Kanban da agência.
   - Colunas personalizáveis (nome, cor, ordem, esconder), cada uma ligada a um
     status oficial; arrastar o card grava a coluna e o status.
   - Cards compactos: etiquetas, título, cliente, prazo, prioridade, subtarefas
     e responsáveis. Clicar abre o painel lateral.
   - Filtros: cliente (ou interno), pessoa, projeto, etiqueta e busca; ficam
     guardados neste navegador.
   - "+ Adicionar" no pé de cada coluna cria na hora, já naquela coluna.
   Mostra só as demandas principais; as subtarefas contam no card. */

import { $, esc, on } from "../../../js/lib/dom.js?v=416cc6641e";
import { icon } from "../../../js/lib/icons.js?v=416cc6641e";
import { TASK_STATUS, TASK_PRIORITIES, COLORS, dueState, dueText, urgencyCompare, isPinned } from "../domain/tasks.js?v=416cc6641e";
import { wireDialog } from "../ui/dialogs.js?v=416cc6641e";
import { stateBlock } from "../ui/states.js?v=416cc6641e";
import { avatars, clientDotClass } from "./contents.js?v=416cc6641e";
import { setupTaskPanel } from "./task-panel.js?v=416cc6641e";
import { createBulk } from "../ui/bulk.js?v=416cc6641e";

/* Modelos prontos: um clique preenche título, prazo, prioridade, etiqueta e checklist */
export const TASK_TEMPLATES = [
  { key: "post", name: "Post", title: "Post", days: 3, label: "Social media", checklist: ["Legenda", "Arte", "Revisão", "Enviar para aprovação"] },
  { key: "carrossel", name: "Carrossel", title: "Carrossel", days: 4, label: "Design", checklist: ["Roteiro das telas", "Arte das telas", "Legenda", "Revisão"] },
  { key: "reels", name: "Reels", title: "Reels", days: 5, label: "Reels", checklist: ["Roteiro", "Captação", "Edição", "Legenda", "Revisão"] },
  { key: "stories", name: "Stories", title: "Stories", days: 2, label: "Social media", checklist: ["Arte", "Revisão"] },
  { key: "arte", name: "Arte avulsa", title: "Arte", days: 2, label: "Design", checklist: ["Briefing", "Arte", "Revisão"] },
  { key: "video", name: "Edição de vídeo", title: "Edição de vídeo", days: 4, label: "Edição", checklist: ["Receber o material", "Edição", "Revisão", "Exportar"] },
  { key: "captacao", name: "Captação", title: "Captação", days: 3, label: "Captação", checklist: ["Roteiro", "Agendar com o cliente", "Gravar", "Subir o material"] },
  { key: "anuncio", name: "Anúncio", title: "Subir anúncio", days: 2, label: "", checklist: ["Criativo", "Copy", "Público", "Subir na plataforma"] },
  { key: "relatorio", name: "Relatório", title: "Relatório mensal", days: 5, label: "", checklist: ["Coletar os números", "Montar o relatório", "Enviar ao cliente"] }
];
const dayPlus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const QUICK = [["", "Todas"], ["minhas", "Minhas"], ["atrasadas", "Atrasadas"], ["semana", "Esta semana"], ["sem_resp", "Sem responsável"]];
const GROUPS = [["cliente", "Cliente"], ["pessoa", "Responsável"], ["etapa", "Etapa"]];

const FILTER_KEY = "dg-painel-quadro-filtros";
const options = (entries, selected = "") => entries.map(([v, l]) => `<option value="${esc(v)}"${v === selected ? " selected" : ""}>${esc(l)}</option>`).join("");
const fold = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function setupBoard({ api, state, toast, confirm, del, openContent }) {
  const view = $("#view-gestao");
  const root = $("#tboard");
  const bar = $("#board-bar");
  let tasks = [];
  let columns = [];
  let labels = [];
  let projects = [];
  let loaded = false;
  let filters = (() => { try { return JSON.parse(localStorage.getItem(FILTER_KEY) || "{}") || {}; } catch { return {}; } })();

  const board = {
    tasks: () => tasks, columns: () => columns, labels: () => labels, projects: () => projects,
    upsert(task) {
      document.dispatchEvent(new CustomEvent("task-saved", { detail: task }));
      const i = tasks.findIndex((t) => t.id === task.id);
      if (task.archived_at) { if (i >= 0) tasks.splice(i, 1); }
      else if (i >= 0) tasks[i] = { ...tasks[i], ...task };
      else tasks.push(task);
      if (state.route === "gestao") render();
    },
    remove(id) { tasks = tasks.filter((t) => t.id !== id && t.parent_id !== id); if (state.route === "gestao") render(); },
    removeMany(ids) { const set = new Set(ids); tasks = tasks.filter((t) => !set.has(t.id) && !set.has(t.parent_id)); if (state.route === "gestao") render(); },
    addProject(p) { projects.push(p); },
    addLabel(l) { labels.push(l); },
    replaceLabel(l) { labels = labels.map((x) => (x.id === l.id ? { ...x, ...l } : x)); if (state.route === "gestao") render(); }
  };
  const panel = setupTaskPanel({ api, state, toast, confirm, del, board, openContent });

  const clientDot = (id) => clientDotClass(state.clients, id);
  const clientName = (id) => (id ? state.clients.find((c) => c.id === id)?.name || "Cliente" : "Interno");
  const labelById = (id) => labels.find((l) => l.id === id);

  /* ---------------- Filtros ---------------- */
  function renderBar() {
    const people = state.team.filter((m) => m.active !== false);
    const active = ["client", "person", "project", "label"].filter((k) => filters[k]).length;
    bar.classList.toggle("is-open", barOpen);
    bar.innerHTML = `
      <label class="board-search">${icon("search")}<span class="visually-hidden">Buscar</span><input class="field__input" type="search" name="q" placeholder="Buscar demanda" value="${esc(filters.q || "")}"></label>
      <button class="btn btn--ghost btn--sm board-bar__toggle${active ? " is-on" : ""}" type="button" data-board-filters aria-expanded="${barOpen}">${icon("filter")}Filtros${active ? ` <b>${active}</b>` : ""}</button>
      <select class="field__input" name="client" aria-label="Cliente"><option value="">Toda a agência</option><option value="interno"${filters.client === "interno" ? " selected" : ""}>Interno da agência</option>${options(state.clients.filter((c) => c.active).map((c) => [c.id, c.name]), filters.client)}</select>
      <select class="field__input" name="person" aria-label="Pessoa"><option value="">Todas as pessoas</option><option value="me"${filters.person === "me" ? " selected" : ""}>Só as minhas</option>${options(people.map((m) => [m.user_id, m.name || m.username]), filters.person)}</select>
      <select class="field__input" name="project" aria-label="Projeto"><option value="">Todos os projetos</option>${options(projects.filter((p) => !p.archived_at && (!filters.client || filters.client === p.client_id)).map((p) => [p.id, `${p.name} · ${clientName(p.client_id)}`]), filters.project)}</select>
      <select class="field__input" name="label" aria-label="Etiqueta"><option value="">Todas as etiquetas</option>${options(labels.filter((l) => !l.archived_at).map((l) => [l.id, l.name]), filters.label)}</select>
      ${Object.values(filters).some(Boolean) ? '<button class="link-btn" type="button" data-board-clear>Limpar</button>' : ""}`;
  }
  function saveFilters() { try { localStorage.setItem(FILTER_KEY, JSON.stringify(filters)); } catch { /* só não lembra */ } }
  on(bar, "change", "select", (event, el) => { filters[el.name] = el.value; if (el.name === "client") filters.project = ""; saveFilters(); renderBar(); render(); });
  let typing = null;
  on(bar, "input", "[name=q]", (event, el) => { clearTimeout(typing); typing = setTimeout(() => { filters.q = el.value; saveFilters(); render(); }, 150); });
  let barOpen = false;   // no celular os filtros ficam recolhidos atrás do botão "Filtros"
  on(bar, "click", "[data-board-filters]", () => { barOpen = !barOpen; renderBar(); });
  on(bar, "click", "[data-board-clear]", () => { filters = {}; saveFilters(); renderBar(); render(); });

  function matches(t) {
    const me = state.me?.user_id;
    const who = filters.person === "me" ? me : filters.person;
    const subs = tasks.filter((s) => s.parent_id === t.id);
    const hasPerson = (x) => (x.task_assignees || []).some((a) => a.user_id === who);
    if (filters.client === "interno" ? t.client_id : filters.client && t.client_id !== filters.client) return false;
    if (filters.project && t.project_id !== filters.project) return false;
    if (filters.label && !(t.task_labels || []).some((l) => l.label_id === filters.label)) return false;
    if (who && !hasPerson(t) && !subs.some(hasPerson)) return false;
    if (filters.q && !fold(t.title).includes(fold(filters.q))) return false;
    return true;
  }

  /* ---------------- Quadro ---------------- */
  const columnOf = (t) => columns.find((c) => c.id === t.column_id && !c.hidden) || columns.find((c) => !c.hidden && c.status === t.status);
  function card(t) {
    const subs = tasks.filter((s) => s.parent_id === t.id);
    const done = subs.filter((s) => s.status === "concluido").length;
    const due = dueState(t.due_at, t.status);
    const tLabels = (t.task_labels || []).map((l) => labelById(l.label_id)).filter(Boolean);
    const ids = (t.task_assignees || []).map((a) => a.user_id);
    const checks = t.task_checklist || [];
    const checksDone = checks.filter((c) => c.done).length;
    const comments = t.task_comments?.[0]?.count || 0;
    const round = Math.max(1, ...(t.task_rounds || []).map((r) => r.round));
    return `
      <article class="tcard${t.status === "concluido" ? " is-done" : ""}${isPinned(t) ? " is-pinned" : ""}" draggable="true" data-tcard="${esc(t.id)}">
        ${isPinned(t) ? `<p class="pin-tag">${icon("alert")}Urgente · fixada no topo</p>` : ""}
        <button class="tcard__open" type="button" data-task-open-card="${esc(t.id)}" aria-label="Abrir ${esc(t.title)}"></button>
        ${tLabels.length ? `<p class="tcard__labels">${tLabels.map((l) => `<span class="label-chip label-chip--${esc(l.color)}">${esc(l.name)}</span>`).join("")}</p>` : ""}
        <p class="tcard__title">${esc(t.title)}</p>
        <p class="tcard__client"><span class="cli-dot ${clientDot(t.client_id)}" aria-hidden="true"></span>${esc(clientName(t.client_id))}${t.content_id ? ` <span class="tcard__flag" title="Ligada a um conteúdo do calendário">${icon("calendar")}</span>` : ""}</p>
        <div class="tcard__foot">
          <span class="tcard__meta">
            ${due ? `<span class="due-pill due-pill--${esc(due.tone)}">${icon("clock")}${esc(dueText(t.due_at, t.status))}</span>` : ""}
            ${t.priority === "alta" || t.priority === "urgente" ? `<span class="prio-flag prio-flag--${esc(t.priority)}" title="Prioridade ${esc(TASK_PRIORITIES[t.priority].label.toLowerCase())}">${icon("target")}${esc(TASK_PRIORITIES[t.priority].label)}</span>` : ""}
            ${subs.length ? `<span class="tcard__count${done === subs.length ? " is-done" : ""}" title="Subtarefas concluídas">${icon("layers")}${done}/${subs.length}</span>` : ""}
            ${checks.length ? `<span class="tcard__count${checksDone === checks.length ? " is-done" : ""}" title="Checklist">${icon("check")}${checksDone}/${checks.length}</span>` : ""}
            ${comments ? `<span class="tcard__count" title="Comentários">${icon("message")}${comments}</span>` : ""}
            ${t.kind === "edicao" ? `<span class="tcard__count tcard__edit" title="Pedido de edição · rodada ${round}">${icon("play")}R${round}</span>` : ""}
          </span>
          ${ids.length ? avatars(state.team, ids) : ""}
        </div>
      </article>`;
  }
  const mode = () => (new URLSearchParams(location.hash.split("?")[1] || "").get("modo") === "lista" ? "lista" : "quadro");
  let quick = "";          // atalho da lista: minhas, atrasadas, semana, sem_resp
  let groupBy = (() => { try { return localStorage.getItem("dg-painel-demandas-grupo") || "cliente"; } catch { return "cliente"; } })();
  const tbulk = createBulk({ host: root, scope: "task", noun: ["demanda", "demandas"], canDelete: () => state.can.admin && mode() === "lista", onDelete: (ids) => deleteTasks(ids) });
  async function deleteTasks(ids) {
    const chosen = tasks.filter((t) => ids.includes(t.id));
    if (!chosen.length) return false;
    const subs = tasks.filter((t) => ids.includes(t.parent_id)).length;
    const n = chosen.length;
    const ok = await confirm({ title: n === 1 ? `Excluir "${chosen[0].title}"?` : `Excluir ${n} demandas?`,
      text: `${n === 1 ? "Vai" : "Vão"} para a Lixeira${subs ? ` (com ${subs} ${subs === 1 ? "subtarefa" : "subtarefas"})` : ""}. Dá para restaurar por 30 dias; depois ${n === 1 ? "some" : "somem"} de vez.`,
      confirmLabel: "Mover para a Lixeira" });
    if (!ok) return false;
    try {
      await api.trashTasks(chosen.map((t) => t.id));
      board.removeMany([...chosen.map((t) => t.id), ...tasks.filter((t) => ids.includes(t.parent_id)).map((t) => t.id)]);
      toast(n === 1 ? "Demanda na Lixeira (dá para restaurar por 30 dias)" : `${n} demandas na Lixeira (dá para restaurar por 30 dias)`, "success");
      return true;
    } catch (error) { toast(error.message, "error"); return false; }
  }

  function passesQuick(t) {
    const me = state.me?.user_id;
    const due = t.due_at ? new Date(t.due_at) : null;
    if (quick === "minhas") return (t.task_assignees || []).some((a) => a.user_id === me);
    if (quick === "atrasadas") return due && due < new Date() && t.status !== "concluido";
    if (quick === "semana") { const end = new Date(); end.setDate(end.getDate() + (7 - end.getDay())); end.setHours(23, 59, 59); return due && due <= end && t.status !== "concluido"; }
    if (quick === "sem_resp") return !(t.task_assignees || []).length;
    return true;
  }

  function listRow(t) {
    const due = dueState(t.due_at, t.status);
    const ids = (t.task_assignees || []).map((a) => a.user_id);
    const st = TASK_STATUS[t.status] || TASK_STATUS.a_fazer;
    const subs = tasks.filter((s) => s.parent_id === t.id);
    const checks = t.task_checklist || [];
    return `<li class="trow${t.status === "concluido" ? " is-done" : ""}${isPinned(t) ? " is-pinned" : ""}" data-pick-row>
      ${tbulk.box(t.id, t.title)}
      <button class="trow__main" type="button" data-task-open-card="${esc(t.id)}">
        <span class="trow__title">${esc(t.title)}</span>
        <span class="trow__meta">${groupBy !== "cliente" ? `<span class="cli-dot ${clientDot(t.client_id)}" aria-hidden="true"></span>${esc(clientName(t.client_id))}` : ""}${subs.length ? ` · ${subs.filter((x) => x.status === "concluido").length}/${subs.length} subtarefas` : ""}${checks.length ? ` · checklist ${checks.filter((c) => c.done).length}/${checks.length}` : ""}</span>
      </button>
      <span class="trow__status status-dot status-dot--${esc(st.color)}">${esc(st.label)}</span>
      <span class="trow__due">${due ? `<span class="due-pill due-pill--${esc(due.tone)}">${icon("clock")}${esc(dueText(t.due_at, t.status))}</span>` : '<span class="field__optional">sem prazo</span>'}</span>
      <span class="trow__prio">${t.priority === "alta" || t.priority === "urgente" ? `<span class="prio-flag prio-flag--${esc(t.priority)}">${icon("target")}${esc(TASK_PRIORITIES[t.priority].label)}</span>` : ""}</span>
      <span class="trow__who">${ids.length ? avatars(state.team, ids) : '<span class="field__optional">ninguém</span>'}</span>
    </li>`;
  }

  function renderList(top) {
    const items = top.filter(passesQuick).sort(urgencyCompare);
    const keyOf = (t) => (groupBy === "pessoa" ? ((t.task_assignees || [])[0]?.user_id || "") : groupBy === "etapa" ? t.status : (t.client_id || ""));
    const nameOf = (k) => (groupBy === "pessoa" ? (k ? (state.team.find((m) => m.user_id === k)?.name || "Pessoa") : "Sem responsável") : groupBy === "etapa" ? (TASK_STATUS[k]?.label || k) : clientName(k || null));
    const groups = new Map();
    for (const t of items) { const k = keyOf(t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
    const order = groupBy === "etapa" ? Object.keys(TASK_STATUS) : null;
    // Por etapa: na ordem do fluxo. Por cliente/pessoa: o grupo com a demanda mais urgente vem primeiro
    // (os itens já chegam em ordem de urgência, então a ordem de entrada no Map é a certa)
    const entries = order ? [...groups.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])) : [...groups.entries()];
    const tools = `<div class="tlist__tools">
      <div class="chips" role="group" aria-label="Atalhos">${QUICK.map(([k, l]) => `<button class="chip-btn" type="button" data-quick="${k}" aria-pressed="${quick === k}">${esc(l)}${k ? ` <b>${top.filter((t) => { const q = quick; quick = k; const ok = passesQuick(t); quick = q; return ok; }).length}</b>` : ""}</button>`).join("")}</div>
      <label class="tlist__group"><span>Agrupar por</span><select class="field__input" data-group-by>${options(GROUPS, groupBy)}</select></label>
      ${state.can.admin && items.length ? `<label class="pick-all">${tbulk.all()}<span>Marcar todas</span></label>` : ""}
    </div>`;
    root.innerHTML = tools + (entries.length ? entries.map(([k, list]) => `<section class="tgroup" aria-label="${esc(nameOf(k))}">
        <h2 class="tgroup__head">${groupBy === "cliente" ? `<span class="cli-dot ${clientDot(k || null)}" aria-hidden="true"></span>` : ""}${esc(nameOf(k))}<span class="tgroup__n">${list.length}</span></h2>
        <ul class="trows">${list.map(listRow).join("")}</ul></section>`).join("")
      : stateBlock({ iconName: "check", title: quick ? "Nada por aqui" : "Nenhuma demanda", text: quick ? "Nenhuma demanda neste atalho." : "Crie a primeira na linha acima." }));
    tbulk.sync(items.map((t) => t.id));
  }

  function render() {
    root.setAttribute("aria-busy", "false");
    if (!loaded) return;
    root.classList.toggle("tboard--list", mode() === "lista");
    if (mode() === "lista") {
      const top = tasks.filter((t) => !t.parent_id && !t.archived_at && matches(t));
      const any = Object.values(filters).some(Boolean);
      view.querySelector("[data-board-count]").textContent = `${top.length} ${top.length === 1 ? "demanda" : "demandas"}${any ? " com esses filtros" : ""}`;
      renderList(top);
      return;
    }
    tbulk.clear();
    const visible = columns.filter((c) => !c.hidden);
    const top = tasks.filter((t) => !t.parent_id && !t.archived_at && matches(t));
    const any = Object.values(filters).some(Boolean);
    view.querySelector("[data-board-count]").textContent = `${top.length} ${top.length === 1 ? "demanda" : "demandas"}${any ? " com esses filtros" : ""}`;
    root.innerHTML = visible.map((c) => {
      const items = top.filter((t) => columnOf(t)?.id === c.id).sort(urgencyCompare);   // urgentes fixadas, depois a mais atrasada
      return `
        <section class="tcol tcol--${esc(c.color)}" data-tcol="${esc(c.id)}" aria-label="${esc(c.name)}">
          <header class="tcol__head"><span class="tcol__dot" aria-hidden="true"></span><h2 class="tcol__name">${esc(c.name)}</h2><span class="tcol__count">${items.length}</span></header>
          <div class="tcol__items" data-tcol-items="${esc(c.id)}">${items.map(card).join("")}</div>
          <form class="tcol__add" data-quick-add="${esc(c.id)}" novalidate>
            <input class="field__input" name="title" maxlength="200" placeholder="+ Adicionar demanda" aria-label="Nova demanda em ${esc(c.name)}" autocomplete="off">
          </form>
        </section>`;
    }).join("");
  }

  async function load() {
    renderBar();
    if (!qc.innerHTML) renderQuick();
    if (!loaded) { root.setAttribute("aria-busy", "true"); root.innerHTML = `<div class="tcol tcol--loading skeleton"></div>`.repeat(4); }
    try {
      [tasks, columns, labels, projects] = await Promise.all([api.listTasks(), api.listColumns(), api.listLabels(), api.listProjects()]);
      loaded = true;
      renderBar();
      renderQuick();
      render();
    } catch (error) {
      root.setAttribute("aria-busy", "false");
      root.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível carregar as demandas", text: error.message });
    }
  }

  /* ---------------- Criação rápida (uma linha) e modelos ---------------- */
  const qc = document.createElement("form");
  qc.className = "qcreate";
  qc.noValidate = true;
  qc.setAttribute("aria-label", "Criar demanda rápida");
  bar.before(qc);
  let tpl = null;   // modelo escolhido
  function renderQuick() {
    const people = state.team.filter((m) => m.active !== false);
    const preset = presetFromFilters();
    qc.innerHTML = `
      <div class="qcreate__row">
        <input class="field__input qcreate__title" name="title" maxlength="200" autocomplete="off" placeholder="O que precisa ser feito? (Enter cria)" aria-label="Título da demanda">
        <select class="field__input" name="client_id" aria-label="Cliente"><option value="">Interno</option>${options(state.clients.filter((c) => c.active).map((c) => [c.id, c.name]), preset.client_id)}</select>
        <select class="field__input" name="assignee" aria-label="Responsável"><option value="">Responsável</option>${options(people.map((m) => [m.user_id, m.name || m.username]), (preset.assignees || [state.me?.user_id])[0] || "")}</select>
        <input class="field__input" type="date" name="due_date" aria-label="Prazo">
        <select class="field__input" name="priority" aria-label="Prioridade">${options(Object.entries(TASK_PRIORITIES).map(([k, v]) => [k, v.label]), "media")}</select>
        <button class="btn btn--primary" type="submit">${icon("plus")}<span>Criar</span></button>
      </div>
      <div class="qcreate__tpls" role="group" aria-label="Modelos prontos"><span class="qcreate__tpl-label">Modelos:</span>${TASK_TEMPLATES.map((m) => `<button class="chip-btn" type="button" data-tpl="${m.key}" aria-pressed="${tpl?.key === m.key}">${esc(m.name)}</button>`).join("")}
        ${tpl ? `<span class="qcreate__tpl-hint">${icon("check")}${esc(tpl.checklist.length)} itens de checklist${tpl.label ? ` · etiqueta ${esc(tpl.label)}` : ""} · prazo em ${tpl.days} dias</span>` : ""}</div>`;
  }
  on(qc, "click", "[data-tpl]", (event, b) => {
    const m = TASK_TEMPLATES.find((x) => x.key === b.dataset.tpl);
    const keep = { title: qc.elements.title.value, client_id: qc.elements.client_id.value, assignee: qc.elements.assignee.value };
    tpl = tpl?.key === m.key ? null : m;
    renderQuick();
    qc.elements.client_id.value = keep.client_id; qc.elements.assignee.value = keep.assignee;
    const client = state.clients.find((c) => c.id === keep.client_id)?.name;
    qc.elements.title.value = tpl ? (keep.title && !TASK_TEMPLATES.some((x) => keep.title.startsWith(x.title)) ? keep.title : `${tpl.title}${client ? ` · ${client}` : ""}`) : keep.title;
    if (tpl) qc.elements.due_date.value = dayPlus(tpl.days);
    qc.elements.title.focus();
  });
  qc.addEventListener("submit", async (event) => {
    event.preventDefault();
    const title = qc.elements.title.value.trim();
    if (!title) { qc.elements.title.focus(); return; }
    const btn = qc.querySelector("[type=submit]");
    btn.disabled = true;
    const label = tpl?.label ? labels.find((l) => l.name.toLowerCase() === tpl.label.toLowerCase() && !l.archived_at) : null;
    try {
      const created = await api.createTask({ title, client_id: qc.elements.client_id.value, priority: qc.elements.priority.value, due_date: qc.elements.due_date.value, due_time: "" },
        { assignees: [qc.elements.assignee.value].filter(Boolean), labels: label ? [label.id] : [], checklist: tpl?.checklist || [] });
      if (tpl?.checklist?.length) created.task_checklist = tpl.checklist.map(() => ({ done: false }));
      board.upsert(created);
      toast("Demanda criada", "success");
      const keep = { client_id: qc.elements.client_id.value, assignee: qc.elements.assignee.value };
      tpl = null; renderQuick();
      qc.elements.client_id.value = keep.client_id; qc.elements.assignee.value = keep.assignee;
      qc.elements.title.focus();
    } catch (error) { toast(error.message, "error"); }
    finally { btn.disabled = false; }
  });
  on(root, "click", "[data-quick]", (event, b) => { quick = b.dataset.quick; render(); });
  on(root, "change", "[data-group-by]", (event, el) => { groupBy = el.value; try { localStorage.setItem("dg-painel-demandas-grupo", groupBy); } catch { /* só não lembra */ } render(); });

  /* ---------------- Criar ---------------- */
  // Herda o que estiver filtrado (cliente e pessoa): quem filtrou "Cliente X" já cria para o Cliente X
  const presetFromFilters = () => ({
    client_id: filters.client && filters.client !== "interno" ? filters.client : "",
    assignees: filters.person ? [filters.person === "me" ? state.me?.user_id : filters.person].filter(Boolean) : undefined
  });
  on(document, "click", '[data-action="new-task"]', () => panel.openNew(presetFromFilters()));
  on(document, "click", '[data-action="new-edit-request"]', () => panel.openNew({ kind: "edicao", client_id: presetFromFilters().client_id }));
  on(root, "submit", "[data-quick-add]", async (event, form) => {
    event.preventDefault();
    const input = form.elements.title;
    const title = input.value.trim();
    if (!title) return;
    input.disabled = true;
    const preset = presetFromFilters();
    try {
      const created = await api.createTask({ title, client_id: preset.client_id, column_id: form.dataset.quickAdd }, { assignees: preset.assignees || [state.me?.user_id].filter(Boolean) });
      board.upsert(created);
      toast("Demanda criada");
      root.querySelector(`[data-quick-add="${form.dataset.quickAdd}"] [name=title]`)?.focus();
    } catch (error) { toast(error.message, "error"); input.disabled = false; }
  });
  on(root, "click", "[data-task-open-card]", (event, b) => panel.open(b.dataset.taskOpenCard));

  /* ---------------- Arrastar entre colunas (e reordenar) ---------------- */
  let dragId = null;
  root.addEventListener("dragstart", (event) => {
    const el = event.target.closest?.("[data-tcard]");
    if (!el) return;
    dragId = el.dataset.tcard;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", dragId);
    requestAnimationFrame(() => el.classList.add("is-dragging"));
  });
  const marker = document.createElement("div");
  marker.className = "tcard-drop";
  const clear = () => { marker.remove(); root.querySelectorAll(".is-dragging, .is-drop").forEach((n) => n.classList.remove("is-dragging", "is-drop")); };
  root.addEventListener("dragend", () => { dragId = null; clear(); });
  /** Card antes do qual o arrastado vai entrar (pela altura do mouse) */
  function beforeCard(list, y) {
    return [...list.querySelectorAll("[data-tcard]:not(.is-dragging)")].find((c) => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; }) || null;
  }
  root.addEventListener("dragover", (event) => {
    const col = dragId && event.target.closest?.("[data-tcol]");
    if (!col) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    root.querySelectorAll(".is-drop").forEach((n) => n !== col && n.classList.remove("is-drop"));
    col.classList.add("is-drop");
    const list = col.querySelector("[data-tcol-items]");
    const before = beforeCard(list, event.clientY);
    if (before) list.insertBefore(marker, before); else list.appendChild(marker);
  });
  root.addEventListener("drop", async (event) => {
    const col = dragId && event.target.closest?.("[data-tcol]");
    const id = dragId;
    if (!col || !id) { clear(); return; }
    event.preventDefault();
    // Vizinhos do marcador (ignorando o próprio card): a posição nova fica entre eles
    const isCard = (n) => n?.dataset?.tcard && n.dataset.tcard !== id;
    let p = marker.previousElementSibling; while (p && !isCard(p)) p = p.previousElementSibling;
    let n = marker.nextElementSibling; while (n && !isCard(n)) n = n.nextElementSibling;
    const prev = p ? tasks.find((t) => t.id === p.dataset.tcard) : null;
    const next = n ? tasks.find((t) => t.id === n.dataset.tcard) : null;
    clear();
    dragId = null;
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    const position = prev && next ? (prev.position + next.position) / 2 : prev ? prev.position + 1 : next ? next.position - 1 : t.position;
    const target = columns.find((c) => c.id === col.dataset.tcol);
    if (t.column_id === target.id && position === t.position) return;
    await move(t, target, position);
  });
  /** Move com resposta imediata; se o banco recusar, volta como estava */
  async function move(t, target, position) {
    const before = { ...t };
    Object.assign(t, { column_id: target.id, status: target.status, position });
    render();
    try {
      const saved = await api.updateTask(t.id, before.version, { column_id: target.id, position });
      Object.assign(t, saved);
      render();
      if (before.column_id !== target.id) toast(`"${t.title}" → ${target.name}`);
    } catch (error) {
      Object.assign(t, before);
      render();
      toast(error.message, error.status === 409 ? "info" : "error");
      if (error.status === 409) load();
    }
  }

  /* ---------------- Colunas (só administrador) ---------------- */
  const colModal = $("#columns-modal");
  const colList = colModal.querySelector("[data-columns]");
  wireDialog(colModal);
  function renderColumns() {
    const sorted = [...columns].sort((a, b) => a.position - b.position);
    colList.innerHTML = sorted.map((c, i) => `
      <li class="colrow" data-colrow="${esc(c.id)}">
        <span class="tcol__dot tcol--${esc(c.color)}" aria-hidden="true"></span>
        <input class="field__input" data-col-field="name" value="${esc(c.name)}" maxlength="40" aria-label="Nome da coluna">
        <select class="field__input" data-col-field="status" aria-label="Etapa oficial" title="Etapa oficial (vale nos relatórios e nas regras)">${options(Object.entries(TASK_STATUS).map(([k, v]) => [k, v.label]), c.status)}</select>
        <select class="field__input" data-col-field="color" aria-label="Cor">${options(Object.entries(COLORS), c.color)}</select>
        <label class="check"><input type="checkbox" data-col-field="hidden" ${c.hidden ? "checked" : ""}><span>Esconder</span></label>
        <span class="colrow__move">
          <button class="icon-btn" type="button" data-col-move="-1" ${i === 0 ? "disabled" : ""} aria-label="Subir">${icon("chevronLeft")}</button>
          <button class="icon-btn" type="button" data-col-move="1" ${i === sorted.length - 1 ? "disabled" : ""} aria-label="Descer">${icon("chevronRight")}</button>
          <button class="icon-btn icon-btn--danger" type="button" data-col-delete aria-label="Apagar coluna">${icon("trash")}</button>
        </span>
      </li>`).join("");
  }
  on(document, "click", '[data-action="board-columns"]', () => { renderColumns(); colModal.showModal(); });
  on(colList, "change", "[data-col-field]", async (event, el) => {
    const id = el.closest("[data-colrow]").dataset.colrow;
    const field = el.dataset.colField;
    const value = field === "hidden" ? el.checked : el.value;
    if (field === "hidden" && value && columns.filter((c) => !c.hidden && c.id !== id).length === 0) { el.checked = false; toast("Deixe pelo menos uma coluna à vista.", "info"); return; }
    try {
      const saved = await api.saveColumn(id, { [field]: value });
      columns = columns.map((c) => (c.id === id ? saved : c));
      renderColumns();
      render();
      toast("Coluna salva");
    } catch (error) { toast(error.message, "error"); renderColumns(); }
  });
  on(colList, "click", "[data-col-move]", async (event, b) => {
    const sorted = [...columns].sort((a, c) => a.position - c.position);
    const i = sorted.findIndex((c) => c.id === b.closest("[data-colrow]").dataset.colrow);
    const j = i + Number(b.dataset.colMove);
    if (j < 0 || j >= sorted.length) return;
    [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
    try {
      const saved = await Promise.all(sorted.map((c, k) => (c.position === k + 1 ? c : api.saveColumn(c.id, { position: k + 1 }))));
      columns = saved;
      renderColumns();
      render();
    } catch (error) { toast(error.message, "error"); }
  });
  on(colList, "click", "[data-col-delete]", async (event, b) => {
    const id = b.closest("[data-colrow]").dataset.colrow;
    const col = columns.find((c) => c.id === id);
    const n = tasks.filter((t) => !t.parent_id && columnOf(t)?.id === id).length;
    const same = columns.filter((c) => c.status === col.status && c.id !== id);
    if (!same.length) { toast(`Precisa existir ao menos uma coluna com a etapa "${TASK_STATUS[col.status].label}". Mude a etapa de outra coluna antes.`, "info"); return; }
    const ok = await confirm({ title: `Apagar a coluna "${col.name}"?`, text: n ? `As ${n} demandas dela vão para "${same[0].name}" (mesma etapa). Nenhuma demanda é apagada.` : "Nenhuma demanda está nela.", confirmLabel: "Apagar coluna" });
    if (!ok) return;
    try {
      await api.deleteColumn(id);
      columns = columns.filter((c) => c.id !== id);
      tasks.forEach((t) => { if (t.column_id === id) t.column_id = null; });
      renderColumns();
      render();
      toast("Coluna apagada");
    } catch (error) { toast(error.message, "error"); }
  });
  colModal.querySelector("[data-col-add]").addEventListener("click", async () => {
    try {
      const saved = await api.saveColumn(null, { name: "Nova coluna", status: "em_andamento", color: "azul", position: columns.length + 1 });
      columns.push(saved);
      renderColumns();
      render();
      colList.querySelector(`[data-colrow="${saved.id}"] [data-col-field="name"]`)?.select();
    } catch (error) { toast(error.message, "error"); }
  });

  /* ---------------- Etiquetas (só administrador) ---------------- */
  const labelModal = $("#labels-modal");
  const labelList = labelModal.querySelector("[data-labels]");
  wireDialog(labelModal);
  function renderLabels() {
    const sorted = [...labels].sort((a, b) => Number(Boolean(a.archived_at)) - Number(Boolean(b.archived_at)) || a.name.localeCompare(b.name));
    labelList.innerHTML = sorted.map((l) => {
      const used = tasks.filter((t) => (t.task_labels || []).some((x) => x.label_id === l.id)).length;
      return `
      <li class="labelrow${l.archived_at ? " is-archived" : ""}" data-labelrow="${esc(l.id)}">
        <span class="label-chip label-chip--${esc(l.color)}">${esc(l.name)}</span>
        <input class="field__input" data-label-field="name" value="${esc(l.name)}" maxlength="30" aria-label="Nome da etiqueta">
        <select class="field__input" data-label-field="color" aria-label="Cor">${options(Object.entries(COLORS), l.color)}</select>
        <span class="labelrow__used">${used ? `${used} ${used === 1 ? "demanda" : "demandas"}` : "sem uso"}</span>
        <button class="btn btn--ghost btn--sm" type="button" data-label-archive>${l.archived_at ? "Restaurar" : "Arquivar"}</button>
      </li>`;
    }).join("");
  }
  on(document, "click", '[data-action="board-labels"]', () => { renderLabels(); labelModal.showModal(); });
  on(labelList, "change", "[data-label-field]", async (event, el) => {
    const id = el.closest("[data-labelrow]").dataset.labelrow;
    try {
      const saved = await api.updateLabel(id, { [el.dataset.labelField]: el.value });
      labels = labels.map((l) => (l.id === id ? saved : l));
      renderLabels(); renderBar(); render();
      toast("Etiqueta salva");
    } catch (error) { toast(error.status === 409 ? "Já existe uma etiqueta com esse nome." : error.message, "error"); renderLabels(); }
  });
  on(labelList, "click", "[data-label-archive]", async (event, b) => {
    const id = b.closest("[data-labelrow]").dataset.labelrow;
    const l = labels.find((x) => x.id === id);
    try {
      const saved = await api.updateLabel(id, { archived: !l.archived_at });
      labels = labels.map((x) => (x.id === id ? saved : x));
      renderLabels(); renderBar(); render();
      toast(saved.archived_at ? `"${l.name}" arquivada: some das escolhas, continua nas demandas que já têm` : `"${l.name}" de volta`);
    } catch (error) { toast(error.message, "error"); }
  });
  labelModal.querySelector("[data-label-add]").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      const saved = await api.createLabel({ name: form.elements.name.value, color: form.elements.color.value });
      labels.push(saved);
      form.reset();
      renderLabels(); renderBar();
      toast(`Etiqueta "${saved.name}" criada`);
    } catch (error) { toast(error.status === 409 ? "Já existe uma etiqueta com esse nome." : error.message, "error"); }
  });

  // Atalho: N cria demanda (fora de campos de texto)
  document.addEventListener("keydown", (event) => {
    if (state.route !== "gestao" || event.key.toLowerCase() !== "n" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest?.("input, textarea, select, [contenteditable], dialog")) return;
    event.preventDefault();
    panel.openNew(presetFromFilters());
  });

  return {
    load,
    async openTask(id) { if (!loaded) await load(); return panel.open(id); },
    openNew: (preset) => panel.openNew(preset),
    /** Pedido de edição (do quadro ou de um conteúdo do calendário) */
    async openEditRequest(preset = {}) { if (!loaded) await load(); panel.openNew({ ...preset, kind: "edicao" }); },
    reset() { tasks = []; loaded = false; }
  };
}
