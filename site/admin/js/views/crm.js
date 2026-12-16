/* Clientes (CRM): tabela ou Kanban por etapa do funil, filtros e a ficha de cada
   cliente (Resumo, Financeiro, Histórico, Arquivos).
   - Os dados do cliente vêm de clients; valores (mensalidade, cobranças) vêm do
     financeiro e só aparecem para quem tem acesso a ele (o banco também recusa).
   - Arrastar um cartão no Kanban muda a etapa (encerrado = inativo, no banco). */

import { $, esc, on } from "../../../js/lib/dom.js?v=a209d09b75";
import { icon } from "../../../js/lib/icons.js?v=a209d09b75";
import { stateBlock, loadingRows } from "../ui/states.js?v=a209d09b75";
import { setBusy } from "../ui/dialogs.js?v=a209d09b75";
import { createBulk } from "../ui/bulk.js?v=a209d09b75";
import { STAGES, STAGE_LABEL, SERVICES, NOTE_KINDS, FILE_KINDS, formatPhone, formatDocument } from "../domain/crm.js?v=a209d09b75";
import { formatMoney, shortDate, todayBR, paymentBadge, isOpenEntry, whatsappLink, chargeMessage, METHODS, installmentLabel, monthDue, STATUS, statusLabel } from "../domain/finance.js?v=a209d09b75";
import { portalBlock } from "./access.js?v=a209d09b75";

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const initials = (name) => String(name || "").split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
const MODE_KEY = "dg-painel-clientes-modo";
const daysAgo = (n) => { const d = new Date(`${todayBR()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

export function setupCrm({ api, state, toast, confirm, navigate, del, reloadClients, clientsForm, finance }) {
  const root = $("#clients-list");
  const count = $("#clients-count");
  const filtersForm = $("#crm-filters");
  const page = $("#client-page");
  const st = { mode: "lista", filters: {}, contracts: [], open: [], money: false, loaded: false, seq: 0, page: null, tab: "resumo" };
  try { st.mode = localStorage.getItem(MODE_KEY) === "kanban" ? "kanban" : "lista"; } catch { /* padrão */ }

  const sees = () => state.can.finance;
  const contractOf = (id) => st.contracts.find((c) => c.client_id === id && c.direction !== "despesa" && (!c.end_month || c.end_month.slice(0, 7) >= todayBR().slice(0, 7))) || null;
  const entriesOf = (id) => st.open.filter((e) => e.client_id === id);
  const badgeOf = (id) => paymentBadge(entriesOf(id));
  const avatar = (c, cls = "") => (c.logo_path
    ? `<img class="avatar avatar--client avatar--photo ${cls}" src="${esc(api.logoUrl(c.logo_path))}" alt="" loading="lazy">`
    : `<span class="avatar avatar--client ${cls}" aria-hidden="true">${esc(initials(c.name))}</span>`);
  const stageChip = (k) => `<span class="stage-chip stage-chip--${esc(k)}">${esc(STAGE_LABEL[k] || k)}</span>`;
  const payChip = (b) => (b ? `<span class="pay-chip pay-chip--${b.tone}" title="${esc(`${b.entry.description} · ${formatMoney(b.entry.open_cents)} · ${shortDate(b.entry.due_date)}`)}">${esc(b.label)}</span>` : '<span class="field__optional">—</span>');

  /* ---------- Carregar (valores do financeiro, se a pessoa vê) ---------- */
  async function loadMoney() {
    if (!sees()) { st.contracts = []; st.open = []; st.money = false; return; }
    try {
      const [contracts, open] = await Promise.all([api.finContracts(), api.finRange({ from: daysAgo(730), to: monthDue(`${todayBR().slice(0, 7)}-01`, 13), status: "pendente" })]);
      st.contracts = contracts; st.open = open.filter((e) => e.direction === "receita" && e.client_id); st.money = true;
    } catch { st.money = false; }
  }
  async function load(query = {}) {
    readFilters(query);
    fillFilterOptions();
    syncMode();
    if (!state.clientsLoaded) { render("loading"); return; }
    await loadMoney();
    st.loaded = true;
    render();
  }

  /* ---------- Filtros ---------- */
  function readFilters(q) {
    st.filters = {
      q: String(q.q || "").slice(0, 80), stage: STAGE_LABEL[q.etapa] ? q.etapa : "", service: q.servico || "",
      due_day: /^\d{1,2}$/.test(q.dia || "") ? q.dia : "", pay: ["atrasado", "logo", "em_dia", "sem"].includes(q.pagamento) ? q.pagamento : ""
    };
  }
  function writeFilters() {
    const p = new URLSearchParams();
    const f = st.filters;
    if (f.q) p.set("q", f.q); if (f.stage) p.set("etapa", f.stage); if (f.service) p.set("servico", f.service);
    if (f.due_day) p.set("dia", f.due_day); if (f.pay) p.set("pagamento", f.pay);
    history.replaceState(null, "", `#/clientes${p.toString() ? `?${p}` : ""}`);
  }
  function fillFilterOptions() {
    const els = filtersForm.elements;
    els.stage.innerHTML = `<option value="">Todas</option>${STAGES.map((s) => `<option value="${s.key}">${esc(s.label)}</option>`).join("")}`;
    const services = [...new Set([...SERVICES, ...state.clients.flatMap((c) => c.services || [])])];
    els.service.innerHTML = `<option value="">Todos</option>${services.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("")}`;
    els.due_day.innerHTML = `<option value="">Todos</option>${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">Dia ${i + 1}</option>`).join("")}`;
    els.q.value = st.filters.q; els.stage.value = st.filters.stage; els.service.value = st.filters.service; els.due_day.value = st.filters.due_day; els.pay.value = st.filters.pay;
  }
  let typing = null;
  filtersForm.addEventListener("input", (event) => {
    if (event.target.name !== "q") return;
    clearTimeout(typing);
    typing = setTimeout(() => { st.filters.q = event.target.value.trim(); writeFilters(); render(); }, 150);
  });
  filtersForm.addEventListener("change", (event) => {
    if (event.target.name === "q") return;
    const els = filtersForm.elements;
    Object.assign(st.filters, { stage: els.stage.value, service: els.service.value, due_day: els.due_day.value, pay: els.pay.value });
    writeFilters(); render();
  });
  filtersForm.addEventListener("reset", () => setTimeout(() => { st.filters = { q: "", stage: "", service: "", due_day: "", pay: "" }; writeFilters(); render(); }));
  filtersForm.addEventListener("submit", (e) => e.preventDefault());

  function visible() {
    const f = st.filters;
    const words = norm(f.q).split(/\s+/).filter(Boolean);
    return state.clients.filter((c) => {
      if (words.length) {
        const t = norm(`${c.name} ${c.contact_name || ""} ${c.contact_email || ""} ${c.city || ""} ${c.segment || ""} ${(c.tags || []).join(" ")} ${(c.services || []).join(" ")} ${c.instagram || ""}`);
        if (!words.every((w) => t.includes(w))) return false;
      }
      if (f.stage && c.stage !== f.stage) return false;
      if (f.service && !(c.services || []).includes(f.service)) return false;
      if (sees() && f.due_day && String(contractOf(c.id)?.due_day || "") !== f.due_day) return false;
      if (sees() && f.pay) {
        const b = badgeOf(c.id);
        if (f.pay === "sem" ? b : (b?.tone || "") !== f.pay) return false;
      }
      return true;
    });
  }

  /* ---------- Lista e Kanban ---------- */
  function syncMode() {
    document.querySelectorAll("[data-crm-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.crmMode === st.mode)));
  }
  on(document, "click", "[data-crm-mode]", (event, b) => {
    st.mode = b.dataset.crmMode === "kanban" ? "kanban" : "lista";
    try { localStorage.setItem(MODE_KEY, st.mode); } catch { /* sem armazenamento */ }
    syncMode(); render();
  });

  // Seleção em massa (só administrador): excluir vários clientes de uma vez
  const bulk = createBulk({ host: root, scope: "crm", noun: ["cliente", "clientes"], canDelete: () => state.can.admin && st.mode !== "kanban",
    onDelete: (ids) => deleteClients(ids) });
  async function deleteClients(ids) {
    const chosen = state.clients.filter((c) => ids.includes(c.id));
    if (!chosen.length) return false;
    const ok = await del.confirmDelete({ one: "cliente", many: "clientes", names: chosen.map((c) => c.name),
      extra: "Vão junto: conteúdos, aprovações, anúncios, demandas, anotações, arquivos e todo o financeiro do cliente." });
    if (!ok) return false;
    try {
      const n = await api.adminDelete("cliente", chosen.map((c) => c.id));
      toast(n === 1 ? "Cliente excluído" : `${n} clientes excluídos`, "success");
      if (state.route === "cliente") navigate("clientes");
      await reloadClients();
      return true;
    } catch (error) { toast(error.message, "error"); return false; }
  }
  on(document, "click", "[data-delete-client]", (event, btn) => { event.stopImmediatePropagation?.(); deleteClients([btn.dataset.deleteClient]); });

  function render(kind = "ok", message = "") {
    if (kind === "loading") { root.setAttribute("aria-busy", "true"); root.innerHTML = loadingRows(5); return; }
    if (kind === "error") {
      root.setAttribute("aria-busy", "false");
      root.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível carregar os clientes", text: message, actions: `<button class="btn btn--ghost" type="button" data-action="reload-clients">${icon("refresh")}<span>Tentar de novo</span></button>` });
      return;
    }
    root.setAttribute("aria-busy", "false");
    const rows = visible();
    const total = state.clients.length;
    count.textContent = total ? (rows.length === total ? `${total} ${total === 1 ? "cliente" : "clientes"}` : `${rows.length} de ${total}`) : "";
    if (!total) {
      root.innerHTML = stateBlock({ iconName: "users", title: "Nenhum cliente cadastrado", text: "Cadastre o primeiro cliente: dados, etapa do funil e, se quiser, a mensalidade.",
        actions: `<button class="btn btn--primary" type="button" data-action="new-client">${icon("plus")}<span>Cadastrar cliente</span></button>` });
      return;
    }
    root.innerHTML = st.mode === "kanban" ? kanban(rows) : table(rows);
    if (st.mode === "kanban") { wireDrag(); bulk.clear(); } else bulk.sync(rows.map((c) => c.id));
  }

  function table(rows) {
    if (!rows.length) return stateBlock({ iconName: "search", title: "Nenhum cliente com esses filtros", text: "Limpe os filtros ou busque outro nome." });
    const money = sees();
    const pick = state.can.admin;
    const head = `<tr>${pick ? `<th scope="col" class="pick-col">${bulk.all()}</th>` : ""}<th scope="col">Cliente</th><th scope="col">Etapa</th><th scope="col" class="hide-sm">Responsável</th><th scope="col" class="hide-sm">Serviços</th>${money ? '<th scope="col" class="num">Mensal</th><th scope="col" class="hide-sm">Venc.</th><th scope="col">Próximo pagamento</th>' : ""}<th scope="col"><span class="visually-hidden">Ações</span></th></tr>`;
    const body = rows.map((c) => {
      const k = money ? contractOf(c.id) : null;
      const b = money ? badgeOf(c.id) : null;
      const services = c.services || [];
      const wa = c.whatsapp ? whatsappLink(c.whatsapp, `Olá ${c.contact_name || c.name}, tudo bem?`) : "";
      return `<tr data-client-row="${esc(c.id)}" data-pick-row>
        ${pick ? `<td class="pick-col">${bulk.box(c.id, c.name)}</td>` : ""}<td><a class="crm-name" href="#/cliente?id=${esc(c.id)}">${avatar(c, "avatar--sm")}<span><b>${esc(c.name)}</b>${c.segment || c.city ? `<small>${esc([c.segment, c.city].filter(Boolean).join(" · "))}</small>` : ""}</span></a></td>
        <td>${stageChip(c.stage)}</td>
        <td class="hide-sm">${esc(c.contact_name || "")}${c.whatsapp ? `<small>${esc(formatPhone(c.whatsapp))}</small>` : ""}</td>
        <td class="hide-sm crm-services-cell"><span class="crm-tags">${services.slice(0, 2).map((x) => `<span class="tag-chip">${esc(x)}</span>`).join("")}${services.length > 2 ? `<span class="tag-chip tag-chip--more">+${services.length - 2}</span>` : ""}</span></td>
        ${money ? `<td class="num">${k ? esc(formatMoney(k.amount_cents)) : '<span class="field__optional">—</span>'}</td><td class="hide-sm">${k ? `dia ${k.due_day}` : ""}</td>
        <td>${payChip(b)}${b ? `<small>${esc(shortDate(b.entry.due_date))} · ${esc(formatMoney(b.entry.open_cents))}</small>` : ""}</td>` : ""}
        <td class="crm-actions">${wa ? `<a class="icon-btn" href="${esc(wa)}" target="_blank" rel="noopener" aria-label="WhatsApp de ${esc(c.name)}" title="WhatsApp">${icon("phone")}</a>` : ""}<a class="icon-btn" href="#/cliente?id=${esc(c.id)}" aria-label="Abrir ${esc(c.name)}" title="Abrir ficha">${icon("chevronRight")}</a></td>
      </tr>`;
    }).join("");
    return `<div class="table-wrap"><table class="crm-table"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  }

  function kanban(rows) {
    const money = sees();
    const cols = STAGES.map((s) => {
      const items = rows.filter((c) => c.stage === s.key);
      const sum = money ? items.reduce((t, c) => t + (contractOf(c.id)?.amount_cents || 0), 0) : 0;
      return `<section class="kcol" data-stage="${s.key}" aria-label="${esc(s.label)}">
        <header class="kcol__head">${stageChip(s.key)}<span class="kcol__n">${items.length}</span>${money && sum ? `<span class="kcol__sum">${esc(formatMoney(sum))}/mês</span>` : ""}</header>
        <ul class="kcol__list" data-drop="${s.key}">${items.map((c) => {
          const k = money ? contractOf(c.id) : null;
          const b = money ? badgeOf(c.id) : null;
          return `<li class="kcard2" draggable="true" data-drag="${esc(c.id)}">
            <a class="kcard2__main" href="#/cliente?id=${esc(c.id)}">${avatar(c, "avatar--sm")}<span><b>${esc(c.name)}</b><small>${esc(c.contact_name || c.segment || "")}</small></span></a>
            <div class="kcard2__meta">${k ? `<span>${esc(formatMoney(k.amount_cents))}/mês</span>` : ""}${b ? payChip(b) : ""}</div>
            <label class="kcard2__move"><span class="visually-hidden">Mover ${esc(c.name)} para</span><select data-move="${esc(c.id)}">${STAGES.map((x) => `<option value="${x.key}"${x.key === c.stage ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select></label>
          </li>`;
        }).join("")}</ul>
        <button class="kcol__add" type="button" data-action="new-client" data-stage="${s.key}">${icon("plus")}<span>Adicionar</span></button>
      </section>`;
    }).join("");
    return `<div class="crm-kanban">${cols}</div>`;
  }

  async function moveTo(id, stage) {
    const c = state.clients.find((x) => x.id === id);
    if (!c || c.stage === stage || !STAGE_LABEL[stage]) return;
    const before = c.stage;
    c.stage = stage; c.active = stage !== "encerrado";
    render();
    try {
      const saved = await api.updateClient(id, { ...c, stage });
      Object.assign(c, saved);
      toast(`${c.name}: ${STAGE_LABEL[stage]}`);
    } catch (error) {
      c.stage = before; c.active = before !== "encerrado";
      render();
      toast(error.message, "error");
    }
  }
  function wireDrag() {
    root.querySelectorAll("[data-drag]").forEach((card) => {
      card.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", card.dataset.drag); e.dataTransfer.effectAllowed = "move"; card.classList.add("is-dragging"); });
      card.addEventListener("dragend", () => card.classList.remove("is-dragging"));
    });
    root.querySelectorAll("[data-drop]").forEach((zone) => {
      zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("is-over"); });
      zone.addEventListener("dragleave", () => zone.classList.remove("is-over"));
      zone.addEventListener("drop", (e) => { e.preventDefault(); zone.classList.remove("is-over"); moveTo(e.dataTransfer.getData("text/plain"), zone.dataset.drop); });
    });
  }
  // Teclado e toque: "Mover para" em cada cartão
  root.addEventListener("change", (event) => { const sel = event.target.closest("[data-move]"); if (sel) moveTo(sel.dataset.move, sel.value); });

  /* ---------- Ficha do cliente ---------- */
  const TABS = [["resumo", "Resumo"], ["financeiro", "Financeiro"], ["historico", "Histórico"], ["arquivos", "Arquivos e contrato"]];
  async function openPage(id, tab) {
    st.tab = TABS.some(([k]) => k === tab) && (tab !== "financeiro" || sees()) ? tab : "resumo";
    const c = state.clients.find((x) => x.id === id);
    if (!c) {
      page.setAttribute("aria-busy", "false");
      page.innerHTML = stateBlock({ iconName: "users", title: "Cliente não encontrado", text: "Ele pode ter sido excluído ou você não tem acesso.", actions: `<a class="btn btn--ghost" href="#/clientes">Voltar para Clientes</a>` });
      return;
    }
    st.page = { client: c, entries: null, notes: null, files: null };
    if (!st.loaded) await loadMoney();
    renderPage();
    await loadTab();
  }
  function header(c) {
    const k = sees() ? contractOf(c.id) : null;
    const wa = c.whatsapp ? whatsappLink(c.whatsapp, `Olá ${c.contact_name || c.name}, tudo bem?`) : "";
    return `<header class="crm-head">
      ${avatar(c, "avatar--lg")}
      <div class="crm-head__text"><h1 class="view__title" id="cliente-title">${esc(c.name)}</h1>
        <p class="crm-head__meta">${stageChip(c.stage)}${c.segment ? `<span>${esc(c.segment)}</span>` : ""}${c.city ? `<span>${esc(c.city)}</span>` : ""}${k ? `<span>${esc(formatMoney(k.amount_cents))}/mês · dia ${k.due_day}</span>` : ""}</p></div>
      <div class="crm-head__actions">
        ${wa ? `<a class="btn btn--ghost" href="${esc(wa)}" target="_blank" rel="noopener">${icon("phone")}<span>WhatsApp</span></a>` : ""}
        <button class="btn btn--primary" type="button" data-crm-edit="${esc(c.id)}">${icon("edit")}<span>Editar</span></button>
      </div>
    </header>`;
  }
  function renderPage() {
    const c = st.page.client;
    page.setAttribute("aria-busy", "false");
    const tabs = TABS.filter(([k]) => k !== "financeiro" || sees());
    page.innerHTML = `${header(c)}
      <div class="seg crm-tabs" role="tablist" aria-label="Partes da ficha">${tabs.map(([k, l]) => `<button type="button" role="tab" data-crm-tab="${k}" aria-selected="${k === st.tab}">${esc(l)}</button>`).join("")}</div>
      <div class="crm-tab" data-crm-panel></div>`;
    renderTab();
  }
  async function loadTab() {
    const p = st.page; if (!p) return;
    const id = p.client.id;
    try {
      if (st.tab === "financeiro" || (st.tab === "resumo" && sees())) {
        if (!p.entries) p.entries = sees() ? await api.finRange({ from: "2000-01-01", to: "2100-12-31", client_id: id }) : [];
      }
      // Junta com o que a pessoa já registrou/enviou enquanto a lista carregava (não some nada)
      const merge = (mine, loaded) => (mine ? [...mine, ...loaded.filter((x) => !mine.some((m) => m.id === x.id))] : loaded);
      if (st.tab === "historico" && !p.notesLoaded) { const loaded = await api.clientNotes(id); p.notes = merge(p.notes, loaded).sort((a, b) => (a.happened_at < b.happened_at ? 1 : -1)); p.notesLoaded = true; }
      if (st.tab === "arquivos" && !p.filesLoaded) { const loaded = await api.clientFiles(id); p.files = merge(p.files, loaded); p.filesLoaded = true; }
    } catch (error) {
      if (st.page !== p) return;
      page.querySelector("[data-crm-panel]").innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível carregar", text: error.message });
      return;
    }
    if (st.page === p) renderTab();
  }
  on(page, "click", "[data-crm-tab]", async (event, b) => {
    st.tab = b.dataset.crmTab;
    history.replaceState(null, "", `#/cliente?id=${encodeURIComponent(st.page.client.id)}${st.tab === "resumo" ? "" : `&aba=${st.tab}`}`);
    page.querySelectorAll("[data-crm-tab]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    renderTab();
    await loadTab();
  });

  const prop = (label, value) => (value ? `<div class="props__row"><span class="props__label">${esc(label)}</span><span>${value}</span></div>` : "");
  function renderTab() {
    const box = page.querySelector("[data-crm-panel]");
    const p = st.page; const c = p.client;
    if (!["historico", "arquivos"].includes(st.tab)) delete box.dataset.tab;
    if (st.tab === "resumo") {
      const k = sees() ? contractOf(c.id) : null;
      const open = (p.entries || entriesOf(c.id)).filter(isOpenEntry);
      const b = sees() ? paymentBadge(open) : null;
      box.innerHTML = `<div class="crm-grid">
        ${sees() ? `<section class="pcard crm-next crm-next--${b?.tone || "none"}" aria-label="Próximo pagamento">
          <p class="pcard__label">Próximo pagamento</p>
          ${b ? `<p class="crm-next__value">${esc(formatMoney(b.entry.open_cents))}</p><p class="crm-next__meta">${payChip(b)} <span>${esc(b.entry.description)} · vence ${esc(shortDate(b.entry.due_date))}</span></p>
            <div class="crm-next__actions">${state.can.finmanage ? `<button class="btn btn--primary btn--sm" type="button" data-crm-pay="${esc(b.entry.id)}">${icon("check")}<span>Marcar como pago</span></button>` : ""}
            ${b.tone === "atrasado" && c.whatsapp ? `<a class="btn btn--ghost btn--sm" target="_blank" rel="noopener" href="${esc(whatsappLink(c.whatsapp, chargeMessage({ name: c.contact_name || c.name, cents: b.entry.open_cents, due: b.entry.due_date })))}">${icon("phone")}<span>Cobrar no WhatsApp</span></a>` : ""}</div>`
            : `<p class="crm-next__empty">${p.entries ? "Nenhuma cobrança em aberto." : "Carregando…"}</p>`}
          ${k ? `<p class="crm-next__plan">${icon("repeat")}<span>Mensalidade de ${esc(formatMoney(k.amount_cents))}, todo dia ${k.due_day}${k.method ? ` · ${esc(METHODS[k.method])}` : ""}${k.paused ? " · pausada" : ""}</span></p>`
            : state.can.finmanage ? `<p class="crm-next__plan"><button class="link-btn" type="button" data-crm-edit="${esc(c.id)}">${icon("plus")}<span>Cadastrar mensalidade</span></button></p>` : ""}
        </section>` : ""}
        <section class="pcard" aria-label="Dados do cliente"><p class="pcard__label">Dados</p><div class="props">
          ${prop("Responsável", esc(c.contact_name || ""))}
          ${prop("WhatsApp", c.whatsapp ? `<a class="link-btn" href="${esc(whatsappLink(c.whatsapp, ""))}" target="_blank" rel="noopener">${esc(formatPhone(c.whatsapp))}</a>` : "")}
          ${prop("E-mail", c.contact_email ? `<a class="link-btn" href="mailto:${esc(c.contact_email)}">${esc(c.contact_email)}</a>` : "")}
          ${prop("Instagram", c.instagram ? `<a class="link-btn" href="https://instagram.com/${esc(c.instagram)}" target="_blank" rel="noopener">@${esc(c.instagram)}</a>` : "")}
          ${prop(c.document?.length === 14 ? "CNPJ" : "CPF", c.document ? esc(formatDocument(c.document)) : "")}
          ${prop("Cidade", esc(c.city || ""))}
          ${prop("Cliente desde", c.start_date ? esc(shortDate(c.start_date)) : "")}
          ${prop("Segmento", esc(c.segment || ""))}
        </div>
        ${(c.services || []).length ? `<p class="pcard__label">Serviços contratados</p><p class="crm-tags">${c.services.map((x) => `<span class="tag-chip">${esc(x)}</span>`).join("")}</p>` : ""}
        ${(c.tags || []).length ? `<p class="pcard__label">Etiquetas</p><p class="crm-tags">${c.tags.map((x) => `<span class="tag-chip tag-chip--soft">${esc(x)}</span>`).join("")}</p>` : ""}
        ${c.notes ? `<p class="pcard__label">Observações</p><p class="crm-notes">${esc(c.notes)}</p>` : ""}
        </section>
        <section class="pcard" aria-label="Portal e atalhos"><p class="pcard__label">Portal e atalhos</p>
          ${portalBlock(c)}
          <div class="crm-links">
            <button class="btn btn--ghost btn--sm" type="button" data-client-contents="${esc(c.id)}">${icon("calendar")}<span>Conteúdos</span></button>
            <button class="btn btn--ghost btn--sm" type="button" data-brand-client-id="${esc(c.id)}">${icon("sparkle")}<span>Identidade para artes</span></button>
            ${state.can.admin ? `<button class="btn btn--ghost btn--sm btn--danger-text" type="button" data-delete-client="${esc(c.id)}">${icon("trash")}<span>Excluir cliente</span></button>` : ""}
          </div>
        </section>
      </div>`;
      return;
    }
    if (st.tab === "financeiro") {
      if (!p.entries) { box.innerHTML = loadingRows(4); return; }
      const rows = [...p.entries].sort((a, b) => (a.due_date < b.due_date ? 1 : -1));
      const live = rows.filter((e) => e.status !== "cancelado" && e.direction === "receita");
      const paid = live.reduce((t, e) => t + Number(e.settled_cents), 0);
      const pending = live.filter((e) => ["aberto", "parcial", "previsto"].includes(e.status)).reduce((t, e) => t + Number(e.open_cents), 0);
      const late = live.filter((e) => e.status === "vencido").reduce((t, e) => t + Number(e.open_cents), 0);
      box.innerHTML = `<ul class="fin-sums" aria-label="Resumo do cliente">
          <li class="fin-sum fin-sum--in"><span class="fin-sum__label">Total já pago</span><span class="fin-sum__value">${esc(formatMoney(paid))}</span></li>
          <li class="fin-sum fin-sum--ok"><span class="fin-sum__label">Pendente</span><span class="fin-sum__value">${esc(formatMoney(pending))}</span></li>
          <li class="fin-sum fin-sum--${late ? "late" : "ok"}"><span class="fin-sum__label">Atrasado</span><span class="fin-sum__value">${esc(formatMoney(late))}</span></li>
        </ul>
        ${rows.length ? `<ul class="fin-rows">${rows.map((e) => `<li class="fin-row2">
          <button class="fin-row" type="button" data-crm-entry="${esc(e.id)}">
            <span class="fin-row__date">${esc(shortDate(e.due_date))}</span>
            <span class="fin-row__main"><span class="fin-row__title">${esc(e.description)}${installmentLabel(e) ? ` · ${esc(installmentLabel(e))}` : ""}</span></span>
            <span class="fin-chip fin-chip--${STATUS[e.status]?.tone || "neutral"}">${esc(statusLabel(e))}</span>
            <span class="fin-row__amount fin-row__amount--${e.direction}">${esc(formatMoney(e.amount_cents))}</span>
          </button>
          ${state.can.finmanage && isOpenEntry(e) ? `<button class="btn btn--ghost btn--sm fin-row2__pay" type="button" data-crm-pay="${esc(e.id)}">${icon("check")}<span>Pago</span></button>` : ""}
        </li>`).join("")}</ul>` : stateBlock({ iconName: "wallet", title: "Nenhuma cobrança deste cliente", text: state.can.finmanage ? "Cadastre a mensalidade (Editar) ou lance uma entrada." : "" })}`;
      return;
    }
    if (st.tab === "historico") {
      const notes = p.notesLoaded ? p.notes : null;
      const list = !notes ? loadingRows(3) : notes.length ? `<ol class="timeline">${notes.map((n) => `<li class="timeline__item timeline__item--${esc(n.kind)}">
          <span class="timeline__dot" aria-hidden="true"></span>
          <div class="timeline__body"><p class="timeline__meta"><b>${esc(NOTE_KINDS[n.kind] || n.kind)}</b> · ${esc(new Date(n.happened_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }))}${n.author_name ? ` · ${esc(n.author_name)}` : ""}</p>
          <p class="timeline__text">${esc(n.body)}</p></div>
          ${n.author_id === state.me?.user_id || state.can.admin ? `<button class="icon-btn icon-btn--danger" type="button" data-crm-note-del="${esc(n.id)}" aria-label="Apagar registro" title="Apagar">${icon("trash")}</button>` : ""}
        </li>`).join("")}</ol>` : `<p class="field__hint">Nada registrado ainda. Anote reuniões, ligações e combinados.</p>`;
      // Já na tela: troca só a lista (o que a pessoa está digitando no formulário não some)
      if (box.dataset.tab === "historico" && box.querySelector("[data-crm-list]")) { box.querySelector("[data-crm-list]").innerHTML = list; return; }
      box.dataset.tab = "historico";
      box.innerHTML = `<form class="pcard crm-note-form" data-crm-note novalidate>
          <div class="crm-note-form__row">
            <label class="field"><span class="field__label">Tipo</span><select class="field__input" name="kind">${Object.entries(NOTE_KINDS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label>
            <label class="field"><span class="field__label">Quando</span><input class="field__input" type="datetime-local" name="happened_at"></label>
          </div>
          <label class="field"><span class="field__label">O que aconteceu</span><textarea class="field__input" name="body" rows="3" maxlength="4000" placeholder="Ex.: Reunião de alinhamento: aprovou o calendário de dezembro."></textarea></label>
          <p class="form-error" role="alert" hidden></p>
          <div><button class="btn btn--primary btn--sm" type="submit">${icon("plus")}<span>Registrar</span></button></div>
        </form>
        <div data-crm-list>${list}</div>`;
      return;
    }
    if (st.tab === "arquivos") {
      const files = p.filesLoaded ? p.files : (p.files?.length ? p.files : null);
      const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
      const list = !files ? loadingRows(2) : files.length ? `<ul class="file-list">${files.map((f) => `<li class="file-item">
          <span class="file-item__icon">${icon(f.kind === "contrato" ? "fileText" : "paperclip")}</span>
          <span class="file-item__main"><b>${esc(f.name)}</b><small>${esc(FILE_KINDS[f.kind] || "")} · ${esc(size(f.size_bytes))} · ${esc(shortDate(f.created_at))}</small></span>
          <button class="btn btn--ghost btn--sm" type="button" data-crm-file-open="${esc(f.path)}">${icon("eye")}<span>Abrir</span></button>
          ${state.can.edit ? `<button class="icon-btn icon-btn--danger" type="button" data-crm-file-del="${esc(f.id)}" aria-label="Apagar ${esc(f.name)}" title="Apagar">${icon("trash")}</button>` : ""}
        </li>`).join("")}</ul>` : `<p class="field__hint">Nenhum arquivo. Guarde aqui o contrato assinado e as propostas.</p>`;
      if (box.dataset.tab === "arquivos" && box.querySelector("[data-crm-list]")) { box.querySelector("[data-crm-list]").innerHTML = list; return; }
      box.dataset.tab = "arquivos";
      box.innerHTML = `${state.can.edit ? `<form class="pcard crm-upload" data-crm-upload novalidate>
          <label class="field"><span class="field__label">Tipo</span><select class="field__input" name="kind">${Object.entries(FILE_KINDS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label>
          <label class="btn btn--ghost crm-upload__pick">${icon("upload")}<span>Escolher arquivo</span><input class="visually-hidden" type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.txt"></label>
          <span class="field__hint">PDF, imagem, Word, Excel ou texto · até 20 MB</span>
        </form>` : ""}
        <div data-crm-list>${list}</div>`;
    }
  }

  // Ações da ficha
  on(page, "click", "[data-crm-edit]", () => { const c = st.page?.client; if (c) clientsForm.open(c, { contract: sees() ? contractOf(c.id) : null }); });
  on(page, "click", "[data-crm-entry]", (event, b) => finance.openEntry(b.dataset.crmEntry));
  on(page, "click", "[data-crm-pay]", async (event, b) => {
    const e = (st.page?.entries || st.open).find((x) => x.id === b.dataset.crmPay);
    if (e && await finance.quickPay(e, b)) await refreshPage();
  });
  page.addEventListener("submit", async (event) => {
    const formEl = event.target.closest("[data-crm-note]");
    if (!formEl) return;
    event.preventDefault();
    const btn = formEl.querySelector("[type=submit]");
    const d = Object.fromEntries(new FormData(formEl));
    if (!String(d.body || "").trim()) { formEl.querySelector(".form-error").hidden = false; formEl.querySelector(".form-error").textContent = "Escreva o que aconteceu."; return; }
    setBusy(btn, true);
    try {
      const note = await api.addClientNote(st.page.client.id, d);
      st.page.notes = [note, ...(st.page.notes || [])].sort((a, b) => (a.happened_at < b.happened_at ? 1 : -1));
      toast("Registrado na linha do tempo");
      formEl.reset();
      renderTab();
    } catch (error) { formEl.querySelector(".form-error").hidden = false; formEl.querySelector(".form-error").textContent = error.message; }
    finally { setBusy(btn, false); }
  });
  on(page, "click", "[data-crm-note-del]", async (event, b) => {
    if (!await confirm({ title: "Apagar este registro?", text: "Ele sai da linha do tempo do cliente.", confirmLabel: "Apagar" })) return;
    try { await api.deleteClientNote(b.dataset.crmNoteDel); st.page.notes = st.page.notes.filter((n) => n.id !== b.dataset.crmNoteDel); renderTab(); toast("Registro apagado"); }
    catch (error) { toast(error.message, "error"); }
  });
  page.addEventListener("change", async (event) => {
    const input = event.target.closest("[data-crm-upload] input[type=file]");
    if (!input?.files?.[0]) return;
    const formEl = input.closest("form");
    const label = formEl.querySelector(".crm-upload__pick span");
    label.textContent = "Enviando…";
    try {
      const row = await api.uploadClientFile(st.page.client.id, input.files[0], formEl.elements.kind.value);
      st.page.files = [row, ...(st.page.files || [])];
      toast("Arquivo guardado");
      label.textContent = "Escolher arquivo";
      input.value = "";
      renderTab();
    } catch (error) { toast(error.message, "error"); label.textContent = "Escolher arquivo"; input.value = ""; }
  });
  on(page, "click", "[data-crm-file-open]", async (event, b) => {
    // Abre a janela já no clique (o navegador não bloqueia) e põe o link assinado depois
    const win = window.open("", "_blank");
    if (win) win.opener = null;
    try {
      const url = await api.clientFileUrl(b.dataset.crmFileOpen);
      if (!url) throw new Error("Arquivo não encontrado.");
      if (win) win.location = url; else location.assign(url);
    } catch (error) { win?.close(); toast(error.message, "error"); }
  });
  on(page, "click", "[data-crm-file-del]", async (event, b) => {
    if (!await confirm({ title: "Apagar este arquivo?", text: "Ele é removido do painel e do armazenamento. Esta ação não pode ser desfeita.", confirmLabel: "Apagar" })) return;
    try { await api.deleteClientFile(b.dataset.crmFileDel); st.page.files = st.page.files.filter((f) => f.id !== b.dataset.crmFileDel); renderTab(); toast("Arquivo apagado"); }
    catch (error) { toast(error.message, "error"); }
  });

  async function refreshPage() {
    await loadMoney();
    if (st.page) { st.page.entries = null; const id = st.page.client.id; st.page.client = state.clients.find((x) => x.id === id) || st.page.client; renderPage(); await loadTab(); }
  }

  return {
    load, openPage, render,
    /** Clientes mudaram (cadastro/edição): redesenha a lista ou a ficha aberta */
    async changed() { await loadMoney(); if (state.route === "cliente" && st.page) await refreshPage(); else render(); },
    reset() { st.contracts = []; st.open = []; st.page = null; st.loaded = false; root.innerHTML = ""; page.innerHTML = ""; }
  };
}
