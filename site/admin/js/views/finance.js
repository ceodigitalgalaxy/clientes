/* Financeiro (Fase A): lançamentos do mês, contas e categorias.
   - Só aparece para o administrador (gerencia) e para quem tem acesso "ver"
     (só consulta). O banco aplica as mesmas regras (RLS): esconder botão não
     é a proteção.
   - Valores sempre em centavos; status e saldos vêm calculados do banco.
   - Cada formulário ganha um código de envio (request_id) ao abrir: clicar
     duas vezes ou reenviar depois de cair a internet não duplica nada.
   - Nada é apagado: lançamento é cancelado e recebimento/pagamento é estornado,
     sempre com motivo, e tudo fica no histórico. */

import { $, esc, on } from "../../../js/lib/dom.js?v=c75fe1aa83";
import { icon } from "../../../js/lib/icons.js?v=c75fe1aa83";
import { closeDialog, wireDialog, showFieldErrors, setBusy } from "../ui/dialogs.js?v=c75fe1aa83";
import { stateBlock, loadingRows } from "../ui/states.js?v=c75fe1aa83";
import { createBulk } from "../ui/bulk.js?v=c75fe1aa83";
import {
  STATUS, statusLabel, METHODS, ACCOUNT_KINDS, REVENUE_KINDS, formatMoney, moneyInput, todayBR, monthRange, shiftMonth, monthLabel, monthTitle, shortDate,
  validateEntry, validateSettlement, validateAccount, validateCategory, validateReason, validateEntryFilters, entryTotals, newRequestId,
  GOAL_KINDS, GOAL_BASIS, validateGoal, goalReading, meiReading, percent,
  validateContract, monthlyRows, monthlyTotals, contractCovers,
  validateInstallments, installmentPreview, scheduleFrom, validateCustomInstallments, installmentLabel, isOpenEntry, projection, toCsv, centsForSheet, monthDue, daysBetween, whatsappLink, chargeMessage, parseMoney
} from "../domain/finance.js?v=c75fe1aa83";
import { STAGE_LABEL } from "../domain/crm.js?v=c75fe1aa83";

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const AUDIT_ACTIONS = { criou: "criou", alterou: "alterou", cancelou: "cancelou", estornou: "estornou" };
const AUDIT_TABLES = { fin_entries: "o lançamento", fin_settlements: "um recebimento/pagamento", fin_accounts: "a conta", fin_categories: "a categoria", fin_settings: "os ajustes" };

/* Cada parte do financeiro tem seu endereço; todas usam esta mesma seção */
const ROUTE_TAB = { financeiro: "visao", entradas: "lancamentos", despesas: "lancamentos", parcelamentos: "parcelas", pagamentos: "calendario", contratos: "mensalidades", relatorios: "relatorios" };
const ROUTE_TITLE = { financeiro: "Visão geral", entradas: "Entradas (a receber)", despesas: "Despesas (a pagar)", parcelamentos: "Parcelamentos", pagamentos: "Calendário de pagamentos", contratos: "Contratos e serviços", relatorios: "Relatórios" };

export function setupFinance({ api, state, toast, confirm, navigate, del }) {
  const view = $("#view-financeiro");
  const list = $("#fin-list");
  // Exclusão definitiva: marcar vários lançamentos e excluir de uma vez (só administrador)
  const fbulk = createBulk({ host: list, scope: "fin", noun: ["lançamento", "lançamentos"], canDelete: () => manages(), onDelete: (ids) => deleteSelected(ids) });
  /* Caixinhas marcadas: se tiver lançamento recorrente ou parcelado, pergunta se é só o mês marcado
     ou a série inteira (todos os meses / todas as parcelas) */
  async function deleteSelected(ids) {
    const chosen = ids.map((id) => st.rows.find((r) => r.id === id)).filter(Boolean);
    const series = chosen.filter((r) => r.contract_id || r.installment_group_id);
    if (!series.length) return deleteEntries(ids);
    if (ids.length === 1) return deleteFromDrawer(ids[0]);
    const scope = await del.chooseScope({
      title: `Excluir ${ids.length} lançamentos`,
      text: `${series.length === 1 ? "1 deles é recorrente ou parcelado" : `${series.length} deles são recorrentes ou parcelados`}. O que você quer excluir?`,
      options: [
        { value: "este", label: "Só os lançamentos marcados", hint: "Os outros meses e parcelas continuam." },
        { value: "todos", label: "Os marcados e todos os meses deles", hint: "Recorrentes somem de todos os meses e parcelados inteiros, inclusive o que já foi pago." }
      ]
    });
    if (!scope) return false;
    if (scope === "este") return deleteEntries(ids);
    if (!(await del.typed(`Você vai excluir ${ids.length} lançamentos e todos os meses/parcelas das séries deles, de vez. Pagamentos registrados saem do saldo das contas. Não dá para desfazer.`))) return false;
    try {
      const seen = new Set();
      let n = 0;
      for (const r of chosen) {
        const key = r.contract_id ? `c:${r.contract_id}` : r.installment_group_id ? `g:${r.installment_group_id}` : `e:${r.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        n += await api.finDeleteSeries(r.id, key.startsWith("e:") ? "este" : "todos");
      }
      toast(n === 1 ? "Lançamento excluído" : `${n} lançamentos excluídos`, "success");
      await afterChange();
      return true;
    } catch (error) { toast(error.message, "error"); await afterChange(); return false; }
  }
  async function deleteEntries(ids, after = null) {
    const pool = [...st.rows, ...(pc?.rows || []), ...(pi?.entries || []), ...(ms?.entries || [])];
    const chosen = ids.map((id) => pool.find((r) => r.id === id) || (st.open?.id === id ? st.open : null)).filter(Boolean);
    const names = chosen.length ? chosen.map((r) => `${r.description}${installmentLabel(r) ? ` ${installmentLabel(r)}` : ""} (${shortDate(r.due_date)})`) : ids.map(() => "lançamento");
    const paid = chosen.filter((r) => r.settled_cents > 0).length;
    const ok = await del.confirmDelete({ one: "lançamento", many: "lançamentos", names,
      extra: paid ? `${paid === 1 ? "1 deles tem" : `${paid} deles têm`} pagamento registrado: o pagamento é apagado junto e sai do saldo das contas.` : "" });
    if (!ok) return false;
    try {
      const n = await api.adminDelete("lancamento", ids);
      toast(n === 1 ? "Lançamento excluído" : `${n} lançamentos excluídos`, "success");
      if (drawer.open) closeDialog(drawer);
      if (after) await after(); else await afterChange();
      return true;
    } catch (error) { toast(error.message, "error"); return false; }
  }
  const sums = $("#fin-sums");
  const filtersForm = $("#fin-filters");
  const drawer = $("#fin-drawer");
  const modal = $("#fin-modal");
  const form = modal.querySelector("form");
  const submit = form.querySelector("[type=submit]");

  const st = {
    route: "financeiro", tab: "visao", month: todayBR().slice(0, 7), basis: "vencimento", filters: {},
    rows: [], accounts: [], categories: [], settings: null, ready: false, open: null, seq: 0
  };
  let mode = null;       // formulário aberto: { kind, ... }
  let saving = false;

  wireDialog(drawer);
  wireDialog(modal, { canClose: () => !saving });
  drawer.addEventListener("close", () => { st.open = null; });

  const manages = () => state.can.finmanage;
  const category = (id) => st.categories.find((c) => c.id === id);
  const account = (id) => st.accounts.find((a) => a.id === id);
  const clientName = (id) => state.clients.find((c) => c.id === id)?.name || "";
  const tone = (row) => STATUS[row.status]?.tone || "neutral";
  const chip = (row) => `<span class="fin-chip fin-chip--${tone(row)}">${esc(statusLabel(row))}</span>`;
  const signed = (row, cents) => `${row.direction === "despesa" ? "−" : "+"} ${formatMoney(cents)}`;

  /* ---------- Endereço: #/financeiro?mes=2026-11&base=competencia&... ---------- */
  const fixedDirection = () => (st.route === "entradas" ? "receita" : st.route === "despesas" ? "despesa" : null);
  function writeAddress() {
    const params = new URLSearchParams();
    if (st.route === "financeiro" && st.tab !== "visao") params.set("aba", st.tab);
    if (st.month !== todayBR().slice(0, 7)) params.set("mes", st.month);
    if (st.basis !== "vencimento") params.set("base", st.basis);
    for (const [k, v] of Object.entries(st.filters)) if (v && !(k === "direction" && fixedDirection())) params.set(k, v);
    const q = params.toString();
    history.replaceState(null, "", `#/${st.route}${q ? `?${q}` : ""}`);
  }
  function readAddress(query = {}, route = "financeiro") {
    st.route = ROUTE_TAB[route] ? route : "financeiro";
    // Endereço antigo (#/financeiro?aba=mensalidades) continua levando às mensalidades
    if (st.route === "financeiro" && query.aba === "mensalidades") st.route = "contratos";
    st.tab = ROUTE_TAB[st.route];
    if (st.route === "financeiro" && ["metas", "contas", "categorias"].includes(query.aba) && (query.aba !== "categorias" || manages())) st.tab = query.aba;
    st.month = monthRange(query.mes) ? query.mes : todayBR().slice(0, 7);
    st.basis = query.base === "competencia" ? "competencia" : "vencimento";
    const f = validateEntryFilters(query);
    delete f.month; delete f.basis;
    if (fixedDirection()) f.direction = fixedDirection();
    st.filters = f;
  }

  /* ---------- Carregar ---------- */
  async function loadRefs() {
    const [accounts, categories, settings] = await Promise.all([api.finAccounts(), api.finCategories(), api.finSettings()]);
    st.accounts = accounts; st.categories = categories; st.settings = settings;
    fillFilterOptions();
  }
  async function loadEntries() {
    const seq = ++st.seq;
    list.setAttribute("aria-busy", "true");
    if (!st.rows.length) list.innerHTML = loadingRows(4);
    try {
      const rows = await api.finEntries({ ...st.filters, q: undefined, month: st.month, basis: st.basis });
      if (seq !== st.seq) return;
      st.rows = rows;
      renderEntries();
    } catch (error) {
      if (seq !== st.seq) return;
      list.setAttribute("aria-busy", "false");
      sums.innerHTML = "";
      list.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível carregar os lançamentos", text: error.message });
    }
  }
  async function load(query = {}, route = "financeiro") {
    readAddress(query, route);
    view.querySelector("[data-fin-readonly]").hidden = manages();
    view.querySelector("[data-fin-title]").textContent = ROUTE_TITLE[st.route];
    syncTabs();
    try {
      await loadRefs();
      st.ready = true;
    } catch (error) {
      list.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível abrir o financeiro", text: error.message });
      return;
    }
    await loadTab();
    renderAccounts();
    renderCategories();
    // Atalhos "Nova entrada/despesa" do Dashboard: #/entradas?novo=1
    if (query.novo && manages()) { history.replaceState(null, "", `#/${st.route}`); entryForm(st.route === "despesas" ? "despesa" : "receita"); }
  }
  async function loadTab() {
    if (st.tab === "visao") await Promise.all([loadEntries(), loadOverview()]);
    else if (st.tab === "lancamentos") await loadEntries();
    else if (st.tab === "metas") await loadGoals();
    else if (st.tab === "mensalidades") await loadMonthly();
    else if (st.tab === "parcelas") await loadInstallments();
    else if (st.tab === "calendario") await loadCalendar();
    else if (st.tab === "relatorios") await loadReports();
  }

  /* ---------- Abas ---------- */
  let lastTab = null;
  function syncTabs() {
    const panelTab = st.tab === "visao" ? "lancamentos" : st.tab;
    view.querySelector("[data-fin-tabs]").hidden = st.route !== "financeiro";
    view.querySelectorAll("[data-fin-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.finTab === st.tab)));
    view.querySelectorAll("[data-fin-panel]").forEach((p) => { p.hidden = p.dataset.finPanel !== panelTab; });
    view.querySelector("[data-fin-overview]").hidden = st.tab !== "visao";
    // Troca de aba: o conteúdo entra suave (só opacidade, ver .view-enter em sistema.css)
    if (lastTab !== st.tab) {
      lastTab = st.tab;
      view.querySelectorAll("[data-fin-panel]:not([hidden]), [data-fin-overview]:not([hidden])").forEach((el) => { el.classList.remove("view-enter"); void el.offsetWidth; el.classList.add("view-enter"); });
    }
    view.querySelector("[data-fin-month-label]").textContent = monthTitle(st.month);
    view.querySelectorAll("[data-fin-basis]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.finBasis === st.basis)));
    // O mês vale para o resumo, lançamentos, mensalidades, metas, calendário e relatórios
    view.querySelector("[data-fin-monthbar]").hidden = !["visao", "lancamentos", "mensalidades", "metas", "calendario", "relatorios"].includes(st.tab);
    view.querySelector("[data-fin-basis-wrap]").hidden = !["visao", "lancamentos"].includes(st.tab);
    // Entradas/Despesas: o tipo já está escolhido pela seção
    const dirField = filtersForm.elements.direction.closest(".field");
    dirField.hidden = Boolean(fixedDirection());
    const showNew = ["visao", "lancamentos", "parcelas", "mensalidades", "calendario", "metas"].includes(st.tab);
    view.querySelectorAll("[data-fin-new]").forEach((b) => { b.hidden = !manages() || !showNew || Boolean(fixedDirection() && b.dataset.finNew !== fixedDirection()); });
    view.querySelector("[data-fin-export]").hidden = !["visao", "lancamentos", "relatorios"].includes(st.tab);
  }
  on(view, "click", "[data-fin-tab]", async (event, b) => {
    st.tab = b.dataset.finTab;
    syncTabs(); writeAddress();
    if (["contas", "categorias"].includes(st.tab)) { await loadRefs().catch(() => {}); renderAccounts(); renderCategories(); }
    else await loadTab();
  });
  on(view, "click", "[data-fin-month]", (event, b) => {
    st.month = shiftMonth(st.month, Number(b.dataset.finMonth));
    syncTabs(); writeAddress();
    loadTab();
  });
  on(view, "click", "[data-fin-basis]", (event, b) => { st.basis = b.dataset.finBasis; syncTabs(); writeAddress(); loadTab(); });

  /* ---------- Filtros ---------- */
  function fillFilterOptions() {
    const set = (name, options, all) => {
      const select = filtersForm.elements[name];
      select.innerHTML = `<option value="">${esc(all)}</option>${options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")}`;
      select.value = st.filters[name] || "";
    };
    set("category_id", st.categories.map((c) => [c.id, `${c.direction === "receita" ? "Receita" : "Despesa"} · ${c.name}${c.active ? "" : " (inativa)"}`]), "Todas");
    set("account_id", st.accounts.map((a) => [a.id, a.name]), "Todas");
    set("client_id", state.clients.map((c) => [c.id, c.name]), "Todos");
    for (const k of ["direction", "status", "q"]) filtersForm.elements[k].value = st.filters[k] || "";
    filtersForm.elements.direction.value = fixedDirection() || st.filters.direction || "";
  }
  filtersForm.addEventListener("change", (event) => {
    if (event.target.name === "q") return;
    st.filters = validateEntryFilters(Object.fromEntries(new FormData(filtersForm)));
    delete st.filters.month; delete st.filters.basis;
    if (fixedDirection()) st.filters.direction = fixedDirection();
    writeAddress(); loadTab();
  });
  let typing = null;
  filtersForm.elements.q.addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(() => { st.filters.q = filtersForm.elements.q.value.trim().slice(0, 80) || undefined; writeAddress(); renderEntries(); }, 150);
  });
  filtersForm.addEventListener("submit", (event) => event.preventDefault());

  /* ---------- Lista ---------- */
  const visibleRows = () => {
    const q = norm(st.filters.q).trim();
    if (!q) return st.rows;
    const words = q.split(/\s+/);
    return st.rows.filter((r) => { const t = norm(`${r.description} ${r.counterparty || ""} ${r.invoice_number || ""} ${r.notes || ""} ${clientName(r.client_id)} ${category(r.category_id)?.name || ""}`); return words.every((w) => t.includes(w)); });
  };

  function notice() {
    const box = view.querySelector("[data-fin-notice]");
    const start = st.settings?.history_start;
    const range = monthRange(st.month);
    const missingOpening = st.accounts.filter((a) => a.active && !a.opening_known);
    const lines = [];
    if (!start) lines.push(manages() ? "Defina a data de início do histórico (aba Contas). Até lá, os totais mostram só o que já foi lançado." : "O início do histórico ainda não foi definido: os totais mostram só o que já foi lançado.");
    else if (range.to < start) lines.push(`Este mês é anterior ao início do histórico (${shortDate(start)}): os números podem estar incompletos.`);
    if (missingOpening.length) lines.push(`Saldo inicial não informado: ${missingOpening.map((a) => a.name).join(", ")}. O saldo da conta mostra só o que foi registrado.`);
    box.hidden = !lines.length;
    box.innerHTML = lines.map((l) => `<p>${icon("lightbulb")}<span>${esc(l)}</span></p>`).join("");
  }

  function renderSums(rows) {
    const t = entryTotals(rows);
    const item = (cls, label, value, sub) => `<li class="fin-sum fin-sum--${cls}"><span class="fin-sum__label">${esc(label)}</span><span class="fin-sum__value">${esc(value)}</span>${sub ? `<span class="fin-sum__sub">${esc(sub)}</span>` : ""}</li>`;
    const result = t.revenue - t.expense;
    sums.innerHTML = [
      item("in", "Receitas", formatMoney(t.revenue), `recebido ${formatMoney(t.received)} · falta ${formatMoney(t.toReceive)}`),
      item("out", "Despesas", formatMoney(t.expense), `pago ${formatMoney(t.paid)} · falta ${formatMoney(t.toPay)}`),
      item(result < 0 ? "neg" : "res", "Resultado", formatMoney(result), "receitas − despesas"),
      item(t.overdue ? "late" : "ok", "Vencido", formatMoney(t.overdue), t.overdue ? "em aberto, já passou do vencimento" : "nada vencido")
    ].join("");
  }

  function rowHtml(r) {
    const cat = category(r.category_id);
    const meta = [installmentLabel(r), r.contract_id ? "Recorrente" : "", cat?.name, r.direction === "receita" ? clientName(r.client_id) : r.counterparty, METHODS[r.method], account(r.account_id)?.name].filter(Boolean).join(" · ");
    const date = st.basis === "competencia" ? `venc. ${shortDate(r.due_date).slice(0, 5)}` : shortDate(r.due_date).slice(0, 5);
    const partial = r.status !== "cancelado" && r.settled_cents > 0 && r.open_cents > 0;
    const canPay = manages() && isOpenEntry(r) && r.open_cents > 0;
    return `
      <li class="fin-row2" data-pick-row>${fbulk.box(r.id, r.description)}<button class="fin-row${r.status === "cancelado" ? " is-cancelled" : ""}" type="button" data-fin-open="${esc(r.id)}">
        <span class="fin-row__date">${esc(date)}</span>
        <span class="fin-row__main"><span class="fin-row__title">${esc(r.description)}</span>${meta ? `<span class="fin-row__meta">${esc(meta)}</span>` : ""}</span>
        ${chip(r)}
        <span class="fin-row__amount fin-row__amount--${r.direction}">${esc(signed(r, r.amount_cents))}${partial ? `<small>falta ${esc(formatMoney(r.open_cents))}</small>` : ""}</span>
      </button>${canPay ? `<button class="btn btn--ghost btn--sm fin-row2__pay" type="button" data-fin-quickpay="${esc(r.id)}" title="Registrar ${r.direction === "receita" ? "recebimento" : "pagamento"} do valor todo, hoje">${icon("check")}<span>${r.direction === "receita" ? "Recebido" : "Pago"}</span></button>` : ""}</li>`;
  }

  /* ---------- Marcar como pago (o valor que falta, hoje, na conta prevista) ---------- */
  async function quickPay(e, btn = null) {
    if (!manages() || !isOpenEntry(e) || !(e.open_cents > 0)) return false;
    if (!st.accounts.length) await loadRefs().catch(() => {});
    const acc = (e.account_id && account(e.account_id)?.active ? e.account_id : st.accounts.find((a) => a.active)?.id);
    if (!acc) { toast("Cadastre uma conta (Configurações → Contas) para registrar pagamentos.", "error"); return false; }
    if (btn) setBusy(btn, true);
    try {
      await api.finSettle({ entry_id: e.id, account_id: acc, amount: e.open_cents, paid_on: todayBR(), method: e.method || "" }, newRequestId(), { openCents: e.open_cents });
      toast(e.direction === "receita" ? `Recebido: ${e.description}` : `Pago: ${e.description}`);
      document.dispatchEvent(new CustomEvent("finance-changed"));
      return true;
    } catch (error) { toast(error.message, "error"); return false; }
    finally { if (btn?.isConnected) setBusy(btn, false); }
  }

  /* ---------- Exportar (CSV que abre no Excel) ---------- */
  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function exportEntries(rows, name) {
    download(name, toCsv(rows, [
      { label: "Tipo", value: (r) => (r.direction === "receita" ? "Entrada" : "Despesa") },
      { label: "Descrição", value: (r) => r.description },
      { label: "Parcela", value: (r) => installmentLabel(r) },
      { label: "Categoria", value: (r) => category(r.category_id)?.name || "" },
      { label: "Cliente", value: (r) => clientName(r.client_id) },
      { label: "Fornecedor / quem paga", value: (r) => r.counterparty || "" },
      { label: "Vencimento", value: (r) => shortDate(r.due_date) },
      { label: "Competência", value: (r) => r.competence_date.slice(0, 7).split("-").reverse().join("/") },
      { label: "Valor (R$)", value: (r) => centsForSheet(r.amount_cents) },
      { label: "Pago/recebido (R$)", value: (r) => centsForSheet(r.settled_cents) },
      { label: "Falta (R$)", value: (r) => centsForSheet(r.status === "cancelado" ? 0 : r.open_cents) },
      { label: "Último pagamento", value: (r) => shortDate(r.last_paid_on) },
      { label: "Situação", value: (r) => statusLabel(r) },
      { label: "Forma de pagamento", value: (r) => METHODS[r.method] || "" },
      { label: "Conta", value: (r) => account(r.account_id)?.name || "" },
      { label: "Observações", value: (r) => r.notes || "" }
    ]));
  }
  on(view, "click", "[data-fin-export]", () => {
    if (st.tab === "relatorios") { exportReport(); return; }
    const rows = visibleRows();
    if (!rows.length) { toast("Nada para exportar com esses filtros.", "info"); return; }
    exportEntries(rows, `${st.route === "entradas" ? "entradas" : st.route === "despesas" ? "despesas" : "lancamentos"}-${st.month}.csv`);
  });

  function renderEntries() {
    list.setAttribute("aria-busy", "false");
    notice();
    const rows = visibleRows();
    renderSums(rows);
    sums.hidden = st.tab === "visao";   // no resumo, os totais já estão em cima
    if (st.tab === "visao" && ov.future) renderOverview();
    if (!rows.length) {
      const filtered = Object.values(st.filters).some(Boolean);
      list.innerHTML = stateBlock({
        iconName: "wallet",
        title: filtered ? "Nada com esses filtros" : `Nenhum lançamento em ${monthLabel(st.month)}`,
        text: filtered ? "Limpe os filtros ou troque de mês." : manages() ? "Registre as receitas e despesas deste mês pelos botões acima." : "Quando o administrador lançar, aparece aqui."
      });
      return;
    }
    list.innerHTML = `${manages() ? `<label class="pick-all">${fbulk.all()}<span>Marcar todos (${rows.length})</span></label>` : ""}<ul class="fin-rows" aria-label="Lançamentos de ${esc(monthLabel(st.month))}">${rows.map(rowHtml).join("")}</ul>`;
    fbulk.sync(rows.map((r) => r.id));
  }

  /* ---------- Contas ---------- */
  function renderAccounts() {
    const root = $("#fin-accounts");
    const history = view.querySelector("[data-fin-history]");
    if (history) history.elements.history_start.value = st.settings?.history_start || "";
    if (!st.accounts.length) { root.innerHTML = stateBlock({ iconName: "wallet", title: "Nenhuma conta", text: "Cadastre onde o dinheiro da agência fica." }); return; }
    root.innerHTML = st.accounts.map((a) => `
      <article class="fin-account${a.active ? "" : " is-off"}">
        <div class="fin-account__head">
          <span class="fin-account__icon">${icon("wallet")}</span>
          <div><p class="fin-account__name">${esc(a.name)}</p><p class="fin-account__kind">${esc(ACCOUNT_KINDS[a.kind] || a.kind)}${a.active ? "" : " · desativada"}</p></div>
          ${manages() ? `<button class="icon-btn" type="button" data-fin-account-edit="${esc(a.id)}" aria-label="Editar ${esc(a.name)}" title="Editar">${icon("edit")}</button>` : ""}
        </div>
        <p class="fin-account__balance${a.balance_cents < 0 ? " is-neg" : ""}">${esc(formatMoney(a.balance_cents))}</p>
        <p class="fin-account__sub">${a.opening_known ? `Saldo inicial ${esc(formatMoney(a.opening_balance_cents))} em ${esc(shortDate(a.opening_date))}` : '<span class="fin-warn">Saldo inicial não informado</span> · mostra só a movimentação registrada'}</p>
        <p class="fin-account__sub">Entradas ${esc(formatMoney(a.inflow_cents))} · Saídas ${esc(formatMoney(a.outflow_cents))}</p>
      </article>`).join("");
  }

  /* ---------- Categorias ---------- */
  function renderCategories() {
    const root = $("#fin-categories");
    if (!manages()) { root.innerHTML = ""; return; }
    const col = (dir, title) => `
      <section class="fin-cats"><h2 class="detail__title">${esc(title)}</h2><ul>${st.categories.filter((c) => c.direction === dir).map((c) => `
        <li class="${c.active ? "" : "is-off"}"><span>${esc(c.name)}${c.active ? "" : ' <span class="field__optional">(desativada)</span>'}</span>
          <button class="icon-btn" type="button" data-fin-category-edit="${esc(c.id)}" aria-label="Editar ${esc(c.name)}" title="Editar">${icon("edit")}</button></li>`).join("")}</ul></section>`;
    root.innerHTML = col("receita", "Receitas") + col("despesa", "Despesas");
  }

  /* ---------- Mensalidades ----------
     Contrato de cada cliente + o lançamento de cada mês (uma receita comum). */
  const monthlyRoot = $("#fin-monthly");
  const ms = { month: null, contracts: [], entries: [], seq: 0 };
  async function loadMonthly() {
    const seq = ++ms.seq;
    monthlyRoot.setAttribute("aria-busy", "true");
    if (ms.month !== st.month) monthlyRoot.innerHTML = loadingRows(4);
    try {
      const { contracts, entries } = await api.finMonthly(st.month);
      if (seq !== ms.seq) return;
      Object.assign(ms, { month: st.month, contracts, entries });
      renderMonthly();
      renderRecurring();
    } catch (error) {
      if (seq !== ms.seq) return;
      monthlyRoot.setAttribute("aria-busy", "false");
      monthlyRoot.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível carregar as mensalidades", text: error.message });
    }
  }
  const MONTHLY_STATUS = { nao_lancada: ["Não lançada", "muted"], aberto: ["A receber", "neutral"], previsto: ["Prevista", "muted"], parcial: ["Recebida em parte", "info"], vencido: ["Vencida", "danger"], quitado: ["Recebida", "success"], cancelado: ["Cancelada", "muted"] };
  function monthlyRow(r) {
    const c = r.contract;
    const [label, tone] = MONTHLY_STATUS[r.status] || [r.status, "neutral"];
    const value = r.entry ? r.entry.amount_cents : c.amount_cents;
    const partial = r.entry && r.entry.settled_cents > 0 && r.entry.open_cents > 0 && r.status !== "cancelado";
    const canReceive = manages() && r.entry && r.entry.open_cents > 0 && r.status !== "cancelado";
    return `
      <li class="fin-mrow">
        <button class="fin-mrow__main" type="button" ${r.entry ? `data-fin-open="${esc(r.entry.id)}"` : `data-contract-edit="${esc(c.id)}"`}>
          <span class="fin-mrow__client">${esc(clientName(c.client_id) || "Cliente removido")}</span>
          <span class="fin-mrow__meta">${esc(c.description)} · vence ${esc(shortDate(r.due).slice(0, 5))}${c.paused ? " · pausada daqui em diante" : ""}</span>
        </button>
        <span class="fin-chip fin-chip--${tone}">${esc(r.status === "vencido" && partial ? "Vencida · em parte" : label)}</span>
        <span class="fin-mrow__amount">${esc(formatMoney(value))}${partial ? `<small>falta ${esc(formatMoney(r.entry.open_cents))}</small>` : ""}</span>
        <span class="fin-mrow__actions">
          ${canReceive ? `<button class="btn btn--ghost btn--sm" type="button" data-monthly-receive="${esc(r.entry.id)}">${icon("check")}<span>Recebeu</span></button>` : ""}
          ${manages() ? `<button class="icon-btn" type="button" data-contract-edit="${esc(c.id)}" aria-label="Editar mensalidade de ${esc(clientName(c.client_id))}" title="Editar mensalidade">${icon("edit")}</button>
          <button class="icon-btn icon-btn--danger" type="button" data-contract-delete="${esc(c.id)}" aria-label="Excluir mensalidade de ${esc(clientName(c.client_id))}" title="Excluir mensalidade">${icon("trash")}</button>` : ""}
        </span>
      </li>`;
  }
  function renderMonthly() {
    monthlyRoot.setAttribute("aria-busy", "false");
    const rows = monthlyRows(ms.contracts.filter((c) => c.direction !== "despesa"), ms.entries.filter((e) => e.direction === "receita"), st.month).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : clientName(a.contract.client_id).localeCompare(clientName(b.contract.client_id))));
    const t = monthlyTotals(ms.contracts.filter((c) => c.direction !== "despesa"), rows, st.month);
    const withContract = new Set(ms.contracts.filter((c) => c.direction !== "despesa" && (!c.end_month || c.end_month.slice(0, 7) >= st.month)).map((c) => c.client_id));
    const without = state.clients.filter((c) => c.active && !withContract.has(c.id));
    const paused = ms.contracts.filter((c) => c.direction !== "despesa" && c.paused && contractCovers({ ...c, paused: false }, st.month) && !ms.entries.some((e) => e.contract_id === c.id));
    const item = (cls, label, value, sub) => `<li class="fin-sum fin-sum--${cls}"><span class="fin-sum__label">${esc(label)}</span><span class="fin-sum__value">${esc(value)}</span>${sub ? `<span class="fin-sum__sub">${esc(sub)}</span>` : ""}</li>`;
    const live = rows.filter((r) => r.status !== "cancelado");
    monthlyRoot.innerHTML = `
      <ul class="fin-sums" aria-label="Resumo das mensalidades">
        ${item("res", "Recorrente no mês", formatMoney(t.recurring), `${live.length} ${live.length === 1 ? "mensalidade" : "mensalidades"}`)}
        ${item("in", "Recebido", formatMoney(t.received), "")}
        ${item("ok", "A receber", formatMoney(t.toReceive), "")}
        ${item(t.overdue ? "late" : "ok", "Vencido", formatMoney(t.overdue), t.overdue ? "já passou do vencimento" : "nada vencido")}
      </ul>
      ${t.missing && manages() ? `<div class="fin-generate"><p>${icon("calendar")}<span><b>${t.missing} ${t.missing === 1 ? "mensalidade ainda não lançada" : "mensalidades ainda não lançadas"}</b> em ${esc(monthLabel(st.month))}. Lançar cria a receita de cada uma, com o vencimento do mês.</span></p><button class="btn btn--primary btn--sm" type="button" data-monthly-generate>${icon("sparkle")}<span>Lançar agora</span></button></div>` : ""}
      <div class="fin-goals__head"><h2 class="detail__title">Mensalidades de ${esc(monthLabel(st.month))}</h2>${manages() ? `<button class="btn btn--ghost btn--sm" type="button" data-contract-new>${icon("sparkle")}<span>Nova mensalidade</span></button>` : ""}</div>
      ${rows.length ? `<ul class="fin-mrows">${rows.map(monthlyRow).join("")}</ul>`
        : stateBlock({ iconName: "wallet", title: ms.contracts.length ? "Nenhuma mensalidade neste mês" : "Nenhuma mensalidade cadastrada", text: manages() ? "Cadastre a mensalidade de cada cliente: valor, dia do vencimento e desde quando." : "Quando o administrador cadastrar, aparece aqui." })}
      ${paused.length ? `<p class="fin-goals__empty">Pausadas neste mês: ${esc(paused.map((c) => clientName(c.client_id)).join(", "))}.</p>` : ""}
      ${without.length ? `<section class="fin-without" aria-label="Clientes ativos sem mensalidade">
        <h2 class="detail__title">Clientes ativos sem mensalidade <span class="field__optional">(${without.length})</span></h2>
        <ul>${without.map((c) => `<li><span>${esc(c.name)}</span>${manages() ? `<button class="link-btn" type="button" data-contract-new="${esc(c.id)}">Cadastrar mensalidade</button>` : ""}</li>`).join("")}</ul>
      </section>` : ""}`;
  }

  function contractForm(k = null, clientId = "") {
    const cats = st.categories.filter((c) => c.direction === "receita" && (c.active || c.id === k?.category_id)).map((c) => [c.id, c.name]);
    const defaultCat = st.categories.find((c) => c.direction === "receita" && c.active && /mensalidade/i.test(c.name))?.id || "";
    const fields = [
      k ? `<p class="field form-grid__wide fin-goal-fixed"><span class="field__label">Cliente</span><span>${esc(clientName(k.client_id) || "Cliente removido")}</span></p>`
        : f("client_id", "Cliente", select("client_id", state.clients.filter((c) => c.active).map((c) => [c.id, c.name]), clientId, "Escolha…"), { wide: true }),
      f("amount", "Valor por mês", money("amount", k ? moneyInput(k.amount_cents) : "")),
      f("due_day", "Dia do vencimento", text("due_day", k?.due_day ?? "10", 'type="number" min="1" max="31" step="1" inputmode="numeric"'), { hint: "29, 30 ou 31 viram o último dia nos meses mais curtos." }),
      f("start_month", "Começa em", text("start_month", k ? k.start_month.slice(0, 7) : st.month, 'type="month"')),
      f("end_month", "Termina em", text("end_month", k?.end_month ? k.end_month.slice(0, 7) : "", 'type="month"'), { optional: true, hint: "Em branco: sem data para acabar." }),
      f("description", "Nome no lançamento", text("description", k?.description || "Mensalidade", 'maxlength="120" autocomplete="off"')),
      f("category_id", "Categoria", select("category_id", cats, k?.category_id || defaultCat, "Escolha…")),
      f("account_id", "Conta onde cai", select("account_id", activeAccounts(k?.account_id), k?.account_id || st.accounts.find((a) => a.active)?.id || "", "Não definir"), { optional: true }),
      f("method", "Forma de pagamento", select("method", Object.entries(METHODS), k?.method || "pix", "Não informar"), { optional: true }),
      f("notes", "Observações", area("notes", k?.notes, 1000), { wide: true, optional: true }),
      k ? `<label class="check form-grid__wide"><input type="checkbox" name="paused"${k.paused ? " checked" : ""}><span>Pausada · não lança nos próximos meses até reativar</span></label>` : ""
    ].join("");
    openModal({ kind: "contract", contract: k }, {
      title: k ? "Editar mensalidade" : "Nova mensalidade",
      text: k ? "Mudanças valem para os meses ainda não lançados; o que já foi lançado continua como está." : "Todo mês você lança com um clique e acompanha quem já pagou.",
      iconName: "calendar", fields, submitLabel: k ? "Salvar" : "Cadastrar"
    });
  }

  on(monthlyRoot, "click", "[data-fin-open]", (event, b) => openEntry(b.dataset.finOpen));
  on(monthlyRoot, "click", "[data-contract-new]", (event, b) => manages() && contractForm(null, b.dataset.contractNew || ""));
  on(monthlyRoot, "click", "[data-contract-edit]", (event, b) => { const k = ms.contracts.find((x) => x.id === b.dataset.contractEdit); if (k && manages()) contractForm(k); });
  on(monthlyRoot, "click", "[data-monthly-receive]", (event, b) => { const e = ms.entries.find((x) => x.id === b.dataset.monthlyReceive); if (e && manages()) settleForm(e); });
  on(monthlyRoot, "click", "[data-monthly-generate]", async (event, b) => {
    if (!manages()) return;
    setBusy(b, true);
    try {
      const n = await api.finGenerateMonthly(st.month);
      toast(n === 1 ? "1 mensalidade lançada" : n ? `${n} mensalidades lançadas` : "Nada para lançar: já estava tudo lançado");
      await loadMonthly();
    } catch (error) { toast(error.message, "error"); setBusy(b, false); }
  });

  /* ---------- Metas ----------
     Valores e metas só o administrador define; o realizado vem do banco. */
  const goalsRoot = $("#fin-goals");
  const gs = { year: null, goals: [], revenue: null, seq: 0 };
  async function loadGoals() {
    const year = st.month.slice(0, 4);
    const seq = ++gs.seq;
    goalsRoot.setAttribute("aria-busy", "true");
    if (gs.year !== year || !gs.goals.length) goalsRoot.innerHTML = loadingRows(3);
    try {
      const { goals, revenue } = await api.finGoals(year);
      if (seq !== gs.seq) return;
      Object.assign(gs, { year, goals, revenue });
      renderGoals();
    } catch (error) {
      if (seq !== gs.seq) return;
      goalsRoot.setAttribute("aria-busy", "false");
      goalsRoot.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível carregar as metas", text: error.message });
    }
  }
  const goalName = (g) => (g.kind === "limite_categoria" ? `Gasto com ${category(g.category_id)?.name || "categoria"}` : GOAL_KINDS[g.kind]?.short || g.kind);
  const goalValue = (g, v) => (GOAL_KINDS[g.kind]?.money ? formatMoney(v) : `${v} ${Number(v) === 1 ? "cliente" : "clientes"}`);
  const TONE_CHIP = { success: "success", warn: "info", danger: "danger", neutral: "muted" };

  function goalCard(g) {
    const k = GOAL_KINDS[g.kind];
    const r = goalReading(g);
    const lines = [];
    if (k.higher) lines.push(r.remaining > 0 ? `Falta ${goalValue(g, r.remaining)}` : g.actual > g.target ? `${goalValue(g, g.actual - g.target)} acima da meta` : "Meta atingida");
    else lines.push(r.remaining >= 0 ? `Ainda cabe ${goalValue(g, r.remaining)}` : `${goalValue(g, -r.remaining)} acima do teto`);
    if (r.pace != null) lines.push(`no ritmo atual, ${formatMoney(r.pace)} até o fim do ${g.period === "mes" ? "mês" : "ano"}`);
    const extra = k.money && r.phase !== "passado" && Number(g.forecast) !== Number(g.actual)
      ? `Contando o que está lançado e ainda não ${g.basis === "caixa" ? "foi recebido/pago" : "está confirmado"}: ${formatMoney(g.forecast)}` : "";
    const basis = g.kind === "clientes_ativos" ? "contagem de agora" : g.basis === "caixa" ? "pelo caixa" : "por competência";
    return `
      <article class="fin-goal fin-goal--${r.tone}" data-goal="${esc(g.id)}">
        <div class="fin-goal__head">
          <div class="fin-goal__title"><p class="fin-goal__name">${esc(goalName(g))}</p><span class="fin-chip fin-chip--${TONE_CHIP[r.tone]}">${esc(r.label)}</span></div>
          ${manages() ? `<span class="fin-goal__tools"><button class="icon-btn" type="button" data-goal-edit="${esc(g.id)}" aria-label="Editar meta ${esc(goalName(g))}" title="Editar">${icon("edit")}</button><button class="icon-btn" type="button" data-goal-archive="${esc(g.id)}" aria-label="Desativar meta ${esc(goalName(g))}" title="Desativar">${icon("close")}</button></span>` : ""}
        </div>
        <p class="fin-goal__nums"><b>${esc(goalValue(g, g.actual))}</b><span>${k.higher ? "de" : "de no máximo"} ${esc(goalValue(g, g.target))}</span><span class="fin-goal__pct">${esc(percent(r.pct))}</span></p>
        <div class="fin-goal__bar" role="progressbar" aria-label="${esc(goalName(g))}: ${esc(percent(r.pct))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round(r.pct * 100))}" data-pct="${Math.min(100, Math.round(r.pct * 100))}"${r.phase === "atual" ? ` data-elapsed="${Math.round(r.elapsed * 100)}"` : ""}><span class="fin-goal__fill"></span>${r.phase === "atual" && k.money ? '<span class="fin-goal__today" title="Onde o mês/ano está hoje"></span>' : ""}</div>
        <p class="fin-goal__meta">${esc(lines.join(" · "))}</p>
        ${extra ? `<p class="fin-goal__meta">${esc(extra)}</p>` : ""}
        <p class="fin-goal__basis">${esc(basis)}${g.notes ? ` · ${esc(g.notes)}` : ""}</p>
      </article>`;
  }

  function meiCard() {
    const limit = st.settings?.mei_annual_limit_cents;
    const year = gs.year;
    if (!limit) return manages() ? `<p class="fin-mei-empty"><button class="link-btn" type="button" data-mei-edit>${icon("target")}<span>Definir o limite anual do MEI</span></button> <span class="field__hint">para acompanhar quanto do teto já foi faturado.</span></p>` : "";
    const billed = Number(gs.revenue?.billed_cents) || 0;
    const r = meiReading(limit, billed);
    const width = Math.min(100, Math.round(r.pct * 100));
    return `
      <article class="fin-goal fin-goal--${r.tone} fin-mei">
        <div class="fin-goal__head"><div class="fin-goal__title"><p class="fin-goal__name">Limite do MEI em ${esc(year)}</p>
          <span class="fin-chip fin-chip--${TONE_CHIP[r.tone]}">${r.pct >= 1 ? "Passou do limite" : r.pct >= 0.8 ? "Perto do limite" : "Dentro do limite"}</span></div>
          ${manages() ? `<span class="fin-goal__tools"><button class="icon-btn" type="button" data-mei-edit aria-label="Editar o limite do MEI" title="Editar">${icon("edit")}</button></span>` : ""}</div>
        <p class="fin-goal__nums"><b>${esc(formatMoney(billed))}</b><span>de ${esc(formatMoney(limit))}</span><span class="fin-goal__pct">${esc(percent(r.pct))}</span></p>
        <div class="fin-goal__bar" role="progressbar" aria-label="Limite do MEI: ${esc(percent(r.pct))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${width}" data-pct="${width}"><span class="fin-goal__fill"></span></div>
        <p class="fin-goal__meta">${r.remaining >= 0 ? `Ainda cabe ${esc(formatMoney(r.remaining))}` : `${esc(formatMoney(-r.remaining))} acima do limite`} · recebido no ano: ${esc(formatMoney(gs.revenue?.received_cents || 0))}</p>
        <p class="fin-goal__basis">Faturamento lançado no ano (sem reembolsos). É uma estimativa: confirme sempre com o contador.</p>
      </article>`;
  }

  function historyTable(monthly) {
    const groups = new Map();
    for (const g of monthly) {
      const key = `${g.kind}|${g.basis}|${g.category_id || ""}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(g);
    }
    if (!groups.size) return "";
    const tables = [...groups.values()].map((rows) => {
      const first = rows[0];
      const body = rows.map((g) => { const r = goalReading(g); return `<tr><th scope="row">${esc(monthLabel(g.period_start.slice(0, 7)).replace(/ de \d+$/, ""))}</th><td>${esc(goalValue(g, g.target))}</td><td>${esc(goalValue(g, g.actual))}</td><td><span class="fin-chip fin-chip--${TONE_CHIP[r.tone]}">${esc(percent(r.pct))}</span></td></tr>`; }).join("");
      return `<div class="fin-hist"><p class="fin-hist__title">${esc(goalName(first))} <span class="field__optional">· ${first.kind === "clientes_ativos" ? "contagem de agora" : first.basis === "caixa" ? "caixa" : "competência"}</span></p>
        <table class="fin-hist__table"><thead><tr><th scope="col">Mês</th><th scope="col">Meta</th><th scope="col">Realizado</th><th scope="col">%</th></tr></thead><tbody>${body}</tbody></table></div>`;
    }).join("");
    return `<details class="detail history-toggle fin-hist-wrap"><summary class="history-toggle__summary">${icon("calendar")}<span>Mês a mês em ${esc(gs.year)}</span><span class="history-toggle__hint">meta × realizado</span></summary>${tables}</details>`;
  }

  function renderGoals() {
    goalsRoot.setAttribute("aria-busy", "false");
    const start = `${st.month}-01`;
    const monthly = gs.goals.filter((g) => g.period === "mes");
    const ofMonth = monthly.filter((g) => g.period_start === start);
    const ofYear = gs.goals.filter((g) => g.period === "ano");
    const prev = shiftMonth(st.month, -1);
    const prevGoals = prev.slice(0, 4) === gs.year ? monthly.filter((g) => g.period_start === `${prev}-01`) : [];
    const head = (title, extra = "") => `<div class="fin-goals__head"><h2 class="detail__title">${esc(title)}</h2>${extra}</div>`;
    const newBtn = manages() ? `<button class="btn btn--ghost btn--sm" type="button" data-goal-new="mes">${icon("sparkle")}<span>Nova meta</span></button>` : "";
    const copyBtn = manages() && !ofMonth.length && prevGoals.length ? `<button class="btn btn--ghost btn--sm" type="button" data-goal-copy>${icon("refresh")}<span>Repetir as metas de ${esc(monthLabel(prev).replace(/ de \d+$/, ""))}</span></button>` : "";
    const empty = (text) => `<p class="fin-goals__empty">${esc(text)}</p>`;
    goalsRoot.innerHTML = `
      ${meiCard()}
      <section class="fin-goals__section" aria-label="Metas do mês">
        ${head(`Metas de ${monthLabel(st.month)}`, `<span class="fin-goals__actions">${copyBtn}${newBtn}</span>`)}
        ${ofMonth.length ? `<div class="fin-goals__grid">${ofMonth.map(goalCard).join("")}</div>` : empty(manages() ? "Nenhuma meta para este mês. Crie em Nova meta: faturamento, resultado, teto de despesas, gasto por categoria ou clientes ativos." : "Nenhuma meta para este mês.")}
      </section>
      <section class="fin-goals__section" aria-label="Metas do ano">
        ${head(`Metas de ${gs.year}`, manages() ? `<button class="btn btn--ghost btn--sm" type="button" data-goal-new="ano">${icon("sparkle")}<span>Meta do ano</span></button>` : "")}
        ${ofYear.length ? `<div class="fin-goals__grid">${ofYear.map(goalCard).join("")}</div>` : empty("Nenhuma meta anual.")}
      </section>
      ${historyTable(monthly)}`;
    // Largura das barras pelo CSSOM (a política de segurança não aceita style="" no HTML)
    goalsRoot.querySelectorAll("[data-pct]").forEach((bar) => {
      bar.style.setProperty("--pct", `${bar.dataset.pct}%`);
      if (bar.dataset.elapsed) bar.style.setProperty("--elapsed", `${bar.dataset.elapsed}%`);
    });
  }

  function goalForm(period = "mes", g = null) {
    const kind = g?.kind || "faturamento";
    const cats = st.categories.filter((c) => c.direction === "despesa" && (c.active || c.id === g?.category_id)).map((c) => [c.id, c.name]);
    const targetValue = g ? (GOAL_KINDS[g.kind].money ? moneyInput(g.target) : String(g.target)) : "";
    const fields = [
      g ? `<p class="field form-grid__wide fin-goal-fixed"><span class="field__label">Meta</span><span>${esc(goalName(g))} · ${esc(g.period === "mes" ? monthLabel(g.period_start.slice(0, 7)) : `ano de ${g.period_start.slice(0, 4)}`)}</span></p>`
        : f("kind", "Tipo de meta", select("kind", Object.entries(GOAL_KINDS).map(([k, v]) => [k, v.label]), kind, null), { wide: true, hint: GOAL_KINDS[kind].hint }),
      g ? "" : `<fieldset class="field radio-row"><legend class="field__label">Período</legend>
        <label class="check"><input type="radio" name="period" value="mes"${period === "mes" ? " checked" : ""}><span>Mês</span></label>
        <label class="check"><input type="radio" name="period" value="ano"${period === "ano" ? " checked" : ""}><span>Ano inteiro</span></label></fieldset>`,
      g ? "" : `<div data-goal-period="mes">${f("month", "Mês", text("month", st.month, 'type="month"'))}</div><div data-goal-period="ano">${f("year", "Ano", text("year", st.month.slice(0, 4), 'type="number" min="2000" max="2100" step="1" inputmode="numeric"'))}</div>`,
      `<div data-goal-money>${f("target", "Valor da meta", money("target", GOAL_KINDS[kind].money ? targetValue : ""))}</div>`,
      `<div data-goal-count>${f("target_count", "Quantidade", text("target_count", GOAL_KINDS[kind].money ? "" : targetValue, 'type="number" min="0" max="999999" step="1" inputmode="numeric" placeholder="Ex.: 10"'))}</div>`,
      `<div data-goal-cat>${f("category_id", "Categoria de despesa", select("category_id", cats, g?.category_id || "", "Escolha…"))}</div>`,
      `<div data-goal-basis>${f("basis", "Contar por", select("basis", Object.entries(GOAL_BASIS), g?.basis || "competencia", null))}</div>`,
      f("notes", "Observação", area("notes", g?.notes, 500), { wide: true, optional: true })
    ].join("");
    openModal({ kind: "goal", goal: g }, {
      title: g ? "Editar meta" : period === "ano" ? "Nova meta do ano" : "Nova meta",
      text: "Você define o valor; o realizado é calculado pelos lançamentos.", iconName: "target", fields, submitLabel: "Salvar meta"
    });
    const sync = () => {
      const k = g?.kind || form.elements.kind.value;
      const per = g ? g.period : form.querySelector("[name=period]:checked")?.value;
      form.querySelectorAll("[data-goal-period]").forEach((el) => { el.hidden = el.dataset.goalPeriod !== per; });
      form.querySelector("[data-goal-money]").hidden = !GOAL_KINDS[k].money;
      form.querySelector("[data-goal-count]").hidden = GOAL_KINDS[k].money;
      form.querySelector("[data-goal-cat]").hidden = k !== "limite_categoria";
      form.querySelector("[data-goal-basis]").hidden = k === "clientes_ativos";
      const hint = form.elements.kind?.closest(".field")?.querySelector(".field__hint");
      if (hint) hint.textContent = GOAL_KINDS[k].hint;
    };
    form.elements.kind?.addEventListener("change", sync);
    form.querySelectorAll("[name=period]").forEach((r) => r.addEventListener("change", sync));
    sync();
  }

  function meiForm() {
    const limit = st.settings?.mei_annual_limit_cents;
    openModal({ kind: "mei" }, {
      title: "Limite anual do MEI", iconName: "target", submitLabel: "Salvar",
      text: "O teto de faturamento do MEI muda por lei: confira o valor do ano com o contador. Deixe em branco para não acompanhar.",
      fields: f("mei_limit", "Limite do ano", money("mei_limit", limit ? moneyInput(limit) : ""), { wide: true, optional: true })
    });
  }

  on(goalsRoot, "click", "[data-goal-new]", (event, b) => manages() && goalForm(b.dataset.goalNew));
  on(goalsRoot, "click", "[data-goal-edit]", (event, b) => { const g = gs.goals.find((x) => x.id === b.dataset.goalEdit); if (g && manages()) goalForm(g.period, g); });
  on(goalsRoot, "click", "[data-mei-edit]", () => manages() && meiForm());
  on(goalsRoot, "click", "[data-goal-archive]", async (event, b) => {
    const g = gs.goals.find((x) => x.id === b.dataset.goalArchive);
    if (!g || !manages()) return;
    const ok = await confirm({ title: `Desativar a meta "${goalName(g)}"?`, text: "Ela sai da tela. O registro continua no histórico do financeiro.", confirmLabel: "Desativar" });
    if (!ok) return;
    try { await api.finArchiveGoal(g.id); toast("Meta desativada"); await loadGoals(); } catch (error) { toast(error.message, "error"); }
  });
  on(goalsRoot, "click", "[data-goal-copy]", async (event, b) => {
    const prev = shiftMonth(st.month, -1);
    const list = gs.goals.filter((g) => g.period === "mes" && g.period_start === `${prev}-01`);
    setBusy(b, true);
    try { const n = await api.finCopyGoals(list, st.month); toast(n === 1 ? "1 meta repetida" : `${n} metas repetidas`); await loadGoals(); }
    catch (error) { toast(error.message, "error"); setBusy(b, false); }
  });

  /* ---------- Visão geral: saldo do mês, previsto × realizado, projeção ---------- */
  const overviewRoot = $("#fin-overview");
  const ov = { contracts: [], future: [], seq: 0 };
  async function loadOverview() {
    const seq = ++ov.seq;
    overviewRoot.innerHTML = loadingRows(2);
    try {
      const from = `${todayBR().slice(0, 7)}-01`;
      const [contracts, future] = await Promise.all([api.finContracts(), api.finRange({ from, to: monthRange(monthDue(from, 5).slice(0, 7)).to })]);
      if (seq !== ov.seq) return;
      Object.assign(ov, { contracts, future });
      renderOverview();
    } catch (error) {
      if (seq !== ov.seq) return;
      overviewRoot.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível carregar o resumo", text: error.message });
    }
  }
  function renderOverview() {
    const rows = st.rows.filter((r) => r.status !== "cancelado");
    const sum = (list, key) => list.reduce((t, r) => t + Number(r[key]), 0);
    const inc = rows.filter((r) => r.direction === "receita");
    const exp = rows.filter((r) => r.direction === "despesa");
    const received = sum(inc, "settled_cents");
    const paid = sum(exp, "settled_cents");
    const card = (cls, label, value, sub) => `<li class="fin-sum fin-sum--${cls}"><span class="fin-sum__label">${esc(label)}</span><span class="fin-sum__value">${esc(value)}</span>${sub ? `<span class="fin-sum__sub">${esc(sub)}</span>` : ""}</li>`;
    const bar = (label, real, planned, cls) => {
      const pct = planned ? Math.min(100, Math.round((real / planned) * 100)) : 0;
      return `<div class="pvr"><p class="pvr__label"><span>${esc(label)}</span><b>${esc(formatMoney(real))}</b><span class="field__hint">de ${esc(formatMoney(planned))} previsto · ${pct}%</span></p>
        <div class="pvr__bar pvr__bar--${cls}" role="progressbar" aria-label="${esc(label)}: ${pct}% realizado" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" data-pct="${pct}"><span></span></div></div>`;
    };
    const proj = projection(ov.future, ov.contracts, { from: todayBR().slice(0, 7), months: 6 });
    overviewRoot.innerHTML = `
      <ul class="fin-sums" aria-label="Saldo de ${esc(monthLabel(st.month))}">
        ${card(received - paid < 0 ? "neg" : "res", "Saldo do mês", formatMoney(received - paid), "recebido − pago")}
        ${card("in", "Recebido", formatMoney(received), `de ${formatMoney(sum(inc, "amount_cents"))} previsto`)}
        ${card("out", "Pago", formatMoney(paid), `de ${formatMoney(sum(exp, "amount_cents"))} previsto`)}
        ${card("res", "Resultado previsto", formatMoney(sum(inc, "amount_cents") - sum(exp, "amount_cents")), "entradas − despesas do mês")}
      </ul>
      <div class="fin-ov-grid">
        <section class="pcard" aria-labelledby="pvr-title"><div class="pcard__head"><h2 class="pcard__title" id="pvr-title">Previsto × realizado</h2><span class="field__hint">${esc(monthLabel(st.month))}</span></div>
          ${bar("Entradas recebidas", received, sum(inc, "amount_cents"), "in")}${bar("Despesas pagas", paid, sum(exp, "amount_cents"), "out")}</section>
        <section class="pcard" aria-labelledby="proj-title"><div class="pcard__head"><h2 class="pcard__title" id="proj-title">Projeção dos próximos 6 meses</h2><span class="field__hint">parcelas e recorrências já lançadas</span></div>
          <table class="proj"><thead><tr><th scope="col">Mês</th><th scope="col" class="num">Entradas</th><th scope="col" class="num">Despesas</th><th scope="col" class="num">Resultado</th></tr></thead><tbody>
          ${proj.map((p) => `<tr><th scope="row">${esc(monthLabel(p.month).replace(/ de (\d+)$/, "/$1"))}</th>
            <td class="num">${esc(formatMoney(p.income))}</td>
            <td class="num">${esc(formatMoney(p.expense))}</td>
            <td class="num ${p.result < 0 ? "is-neg" : ""}">${esc(formatMoney(p.result))}</td></tr>`).join("")}</tbody></table></section>
      </div>`;
    overviewRoot.querySelectorAll("[data-pct]").forEach((b) => b.style.setProperty("--pct", `${b.dataset.pct}%`));
    overviewRoot.querySelectorAll("[data-w]").forEach((b) => b.style.setProperty("--w", `${b.dataset.w}%`));
  }

  /* ---------- Parcelamentos ---------- */
  const instRoot = $("#fin-installments");
  const pi = { groups: [], seq: 0, open: null, entries: [] };
  async function loadInstallments() {
    const seq = ++pi.seq;
    instRoot.setAttribute("aria-busy", "true");
    if (!pi.groups.length) instRoot.innerHTML = loadingRows(3);
    try {
      const groups = await api.finInstallments();
      if (seq !== pi.seq) return;
      pi.groups = groups;
      renderInstallments();
    } catch (error) {
      if (seq !== pi.seq) return;
      instRoot.setAttribute("aria-busy", "false");
      instRoot.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível carregar os parcelamentos", text: error.message });
    }
  }
  function groupCard(g) {
    const live = g.installments_count - g.cancelled_count;
    const pct = live ? Math.round((g.paid_count / live) * 100) : 0;
    const done = g.remaining_cents === 0;
    const who = g.direction === "receita" ? clientName(g.client_id) || g.counterparty : g.counterparty;
    return `<li><button class="inst-card${done ? " is-done" : ""}${g.overdue_count ? " is-late" : ""}" type="button" data-inst-open="${esc(g.id)}">
      <span class="inst-card__dir inst-card__dir--${g.direction}">${icon(g.direction === "receita" ? "arrowDownLeft" : "arrowUpRight")}</span>
      <span class="inst-card__main"><b>${esc(g.description)}</b><small>${esc([g.direction === "receita" ? "Venda" : "Compra", who, category(g.category_id)?.name].filter(Boolean).join(" · "))}</small>
        <span class="inst-card__bar" role="progressbar" aria-label="${g.paid_count} de ${live} parcelas pagas" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" data-pct="${pct}"><span></span></span>
        <small>${g.paid_count}/${live} parcelas pagas${g.cancelled_count ? ` · ${g.cancelled_count} cancelada${g.cancelled_count > 1 ? "s" : ""}` : ""}${g.overdue_count ? ` · <span class="txt-late">${g.overdue_count} atrasada${g.overdue_count > 1 ? "s" : ""}</span>` : ""}</small></span>
      <span class="inst-card__nums"><span>Total <b>${esc(formatMoney(g.total_cents))}</b></span><span>Falta <b>${esc(formatMoney(g.remaining_cents))}</b></span>
        <span>${done ? "Quitado" : g.next_due_date ? `Próxima ${esc(shortDate(g.next_due_date))}` : ""}</span></span>
    </button></li>`;
  }
  function renderInstallments() {
    instRoot.setAttribute("aria-busy", "false");
    const sections = [["despesa", "Compras parceladas (a pagar)"], ["receita", "Vendas parceladas (a receber)"]];
    instRoot.innerHTML = pi.groups.length ? sections.map(([dir, title]) => {
      const list = pi.groups.filter((g) => g.direction === dir).sort((a, b) => (a.remaining_cents === 0) - (b.remaining_cents === 0) || String(a.next_due_date || "").localeCompare(String(b.next_due_date || "")));
      return list.length ? `<section class="inst-section" aria-label="${esc(title)}"><h2 class="detail__title">${esc(title)}</h2><ul class="inst-list">${list.map(groupCard).join("")}</ul></section>` : "";
    }).join("") : stateBlock({ iconName: "card", title: "Nenhum parcelamento", text: manages() ? "Em Nova entrada ou Nova despesa, escolha \"Parcelado\": o painel cria as parcelas mensais sozinho." : "Quando o administrador lançar, aparece aqui." });
    instRoot.querySelectorAll("[data-pct]").forEach((b) => b.style.setProperty("--pct", `${b.dataset.pct}%`));
  }
  async function openGroup(id) {
    pi.open = pi.groups.find((g) => g.id === id) || null;
    if (!pi.open) return;
    st.open = null;
    $("#fin-badges").innerHTML = `<span class="fin-chip fin-chip--${pi.open.direction === "receita" ? "in" : "out"}">${pi.open.direction === "receita" ? "Venda parcelada" : "Compra parcelada"}</span>`;
    $("#fin-body").innerHTML = '<p class="field__hint">Carregando…</p>';
    if (!drawer.open) drawer.showModal();
    try {
      pi.entries = (await api.finInstallmentEntries(id)).sort((a, b) => a.installment_number - b.installment_number);
      renderGroup();
    } catch (error) { $("#fin-body").innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível abrir", text: error.message }); }
  }
  function renderGroup() {
    const g = pi.open;
    const open = pi.entries.filter((e) => isOpenEntry(e));
    $("#fin-body").innerHTML = `
      <h2 class="drawer__title" id="fin-drawer-title">${esc(g.description)}</h2>
      <p class="drawer__sub">${esc([g.direction === "receita" ? clientName(g.client_id) : g.counterparty, category(g.category_id)?.name].filter(Boolean).join(" · "))}</p>
      <ul class="fin-money"><li><span>Total</span><b>${esc(formatMoney(g.total_cents))}</b></li><li><span>${g.direction === "receita" ? "Recebido" : "Pago"}</span><b>${esc(formatMoney(g.settled_cents))}</b></li><li class="${g.remaining_cents ? "is-open" : ""}"><span>Falta</span><b>${esc(formatMoney(g.remaining_cents))}</b></li></ul>
      ${manages() && open.length ? `<div class="drawer__actions drawer__actions--top">
        <button class="btn btn--ghost btn--sm" type="button" data-inst-edit-next>${icon("edit")}<span>Editar parcelas</span></button>
        <button class="btn btn--ghost btn--sm" type="button" data-inst-payoff>${icon("check")}<span>Quitar antecipadamente</span></button>
        </div>` : ""}
      ${manages() ? `<div class="drawer__actions"><button class="btn btn--ghost btn--sm btn--danger-text" type="button" data-inst-delete>${icon("trash")}<span>Excluir parcelamento</span></button></div>` : ""}
      <ol class="inst-rows">${pi.entries.map((e) => `<li class="inst-row inst-row--${esc(e.status)}">
        <button class="inst-row__main" type="button" data-fin-open-entry="${esc(e.id)}"><b>${e.installment_number}/${e.installment_total}</b><span>${esc(shortDate(e.due_date))}</span><span>${esc(formatMoney(e.amount_cents))}</span>${chip(e)}</button>
        ${manages() && isOpenEntry(e) ? `<button class="btn btn--ghost btn--sm" type="button" data-inst-pay="${esc(e.id)}">${icon("check")}<span>${g.direction === "receita" ? "Recebido" : "Pago"}</span></button>` : ""}
      </li>`).join("")}</ol>`;
  }
  async function refreshGroup() {
    await loadInstallments();
    const fresh = pi.groups.find((g) => g.id === pi.open?.id);
    if (fresh && drawer.open && !st.open) { pi.open = fresh; pi.entries = (await api.finInstallmentEntries(fresh.id)).sort((a, b) => a.installment_number - b.installment_number); renderGroup(); }
  }
  on(instRoot, "click", "[data-inst-open]", (event, b) => openGroup(b.dataset.instOpen));
  on(drawer, "click", "[data-fin-open-entry]", (event, b) => openEntry(b.dataset.finOpenEntry));
  on(drawer, "click", "[data-inst-pay]", async (event, b) => { const e = pi.entries.find((x) => x.id === b.dataset.instPay); if (e && await quickPay(e, b)) await refreshGroup(); });
  on(drawer, "click", "[data-inst-edit-next]", () => {
    const g = pi.open; if (!g) return;
    const open = pi.entries.filter((e) => isOpenEntry(e) && !(e.settled_cents > 0));
    if (!open.length) { toast("Todas as parcelas já têm pagamento.", "info"); return; }
    const cats = st.categories.filter((c) => c.direction === g.direction && c.active).map((c) => [c.id, c.name]);
    openModal({ kind: "inst-edit", group: g }, {
      title: "Editar parcelas", iconName: "edit", submitLabel: "Salvar",
      text: "Muda a parcela escolhida e as seguintes que ainda não foram pagas. As pagas e canceladas ficam como estão.",
      fields: [
        f("from", "A partir da parcela", select("from", open.map((e) => [String(e.installment_number), `${e.installment_number}/${e.installment_total} · ${shortDate(e.due_date)}`]), String(open[0].installment_number), null), { hint: "Escolha a última para mudar só uma." }),
        f("amount", "Novo valor de cada parcela", money("amount", ""), { optional: true }),
        f("due_day", "Novo dia de vencimento", text("due_day", "", 'type="number" min="1" max="31" step="1" inputmode="numeric"'), { optional: true }),
        f("description", "Nova descrição", text("description", "", 'maxlength="200" autocomplete="off"'), { optional: true }),
        f("category_id", "Nova categoria", select("category_id", cats, "", "Manter"), { optional: true })
      ].join("")
    });
  });
  on(drawer, "click", "[data-inst-payoff]", () => {
    const g = pi.open; if (!g) return;
    openModal({ kind: "inst-payoff", group: g }, {
      title: "Quitar antecipadamente", iconName: "check", submitLabel: "Quitar",
      text: `Registra ${g.direction === "receita" ? "o recebimento" : "o pagamento"} de ${formatMoney(g.remaining_cents)} (todas as parcelas em aberto) na data abaixo. Nenhuma transferência é feita.`,
      fields: [f("paid_on", "Data", text("paid_on", todayBR(), 'type="date"')),
        f("account_id", "Conta", select("account_id", activeAccounts(), st.accounts.find((a) => a.active)?.id || "", "Escolha…")),
        f("method", "Forma", select("method", Object.entries(METHODS), "pix", "Não informar"), { optional: true })].join("")
    });
  });
  on(drawer, "click", "[data-inst-delete]", async () => {
    const g = pi.open; if (!g) return;
    const ok = await del.confirmDelete({ one: "parcelamento", many: "parcelamentos", names: [`${g.description} (${g.installments_count}x, ${formatMoney(g.total_cents)})`],
      extra: `Todas as ${g.installments_count} parcelas somem${g.settled_cents ? `, inclusive ${formatMoney(g.settled_cents)} já registrados como pagos` : ""}.` });
    if (!ok) return;
    try {
      await api.adminDelete("parcelamento", [g.id]);
      toast("Parcelamento excluído", "success");
      closeDialog(drawer); pi.open = null;
      await afterChange();
      if (st.tab === "parcelas") await loadInstallments();
    } catch (error) { toast(error.message, "error"); }
  });
  on(drawer, "click", "[data-inst-cancel]", () => {
    const g = pi.open; if (!g) return;
    reasonForm("inst-cancel", { group: g }, "Excluir as parcelas em aberto", `${g.description}: as parcelas sem pagamento são canceladas e saem dos totais. As já pagas continuam no histórico.`, "Excluir parcelas");
  });

  /* ---------- Calendário de pagamentos ---------- */
  const calRoot = $("#fin-calendar");
  const pc = { rows: [], day: null, seq: 0 };
  async function loadCalendar() {
    const seq = ++pc.seq;
    calRoot.setAttribute("aria-busy", "true");
    const range = monthRange(st.month);
    try {
      const rows = await api.finRange({ from: range.from, to: range.to });
      if (seq !== pc.seq) return;
      pc.rows = rows.filter((r) => r.status !== "cancelado");
      if (!pc.day || pc.day.slice(0, 7) !== st.month) pc.day = todayBR().slice(0, 7) === st.month ? todayBR() : null;
      renderCalendar();
    } catch (error) {
      if (seq !== pc.seq) return;
      calRoot.setAttribute("aria-busy", "false");
      calRoot.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível carregar o calendário", text: error.message });
    }
  }
  function renderCalendar() {
    calRoot.setAttribute("aria-busy", "false");
    const [y, m] = st.month.split("-").map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const days = Number(monthRange(st.month).to.slice(8, 10));
    const today = todayBR();
    const byDay = (iso) => pc.rows.filter((r) => r.due_date === iso);
    const cells = [];
    for (let i = 0; i < first; i += 1) cells.push('<li class="paycal__cell is-blank" aria-hidden="true"></li>');
    for (let d = 1; d <= days; d += 1) {
      const iso = `${st.month}-${String(d).padStart(2, "0")}`;
      const rows = byDay(iso);
      const inc = rows.filter((r) => r.direction === "receita").reduce((t, r) => t + Number(r.amount_cents), 0);
      const exp = rows.filter((r) => r.direction === "despesa").reduce((t, r) => t + Number(r.amount_cents), 0);
      const late = rows.some((r) => r.status === "vencido");
      const label = `${d} de ${monthLabel(st.month)}${inc ? `, recebe ${formatMoney(inc)}` : ""}${exp ? `, paga ${formatMoney(exp)}` : ""}`;
      cells.push(`<li class="paycal__cell${iso === today ? " is-today" : ""}${iso === pc.day ? " is-picked" : ""}${late ? " is-late" : ""}">
        <button type="button" data-paycal-day="${iso}" aria-label="${esc(label)}" aria-pressed="${iso === pc.day}">
          <span class="paycal__num">${d}</span>
          ${inc ? `<span class="paycal__amt paycal__amt--in">+${esc(formatMoney(inc).replace("R$ ", ""))}</span>` : ""}
          ${exp ? `<span class="paycal__amt paycal__amt--out">−${esc(formatMoney(exp).replace("R$ ", ""))}</span>` : ""}
          ${rows.length ? `<span class="paycal__dots" aria-hidden="true">${inc ? '<i class="in"></i>' : ""}${exp ? '<i class="out"></i>' : ""}</span>` : ""}
        </button></li>`);
    }
    const totals = { in: pc.rows.filter((r) => r.direction === "receita").reduce((t, r) => t + Number(r.amount_cents), 0), out: pc.rows.filter((r) => r.direction === "despesa").reduce((t, r) => t + Number(r.amount_cents), 0) };
    const dayRows = pc.day ? byDay(pc.day) : [];
    calRoot.innerHTML = `<div class="paycal__wrap">
      <div class="paycal__main pcard">
        <p class="paycal__legend"><span><i class="in"></i>Recebo ${esc(formatMoney(totals.in))}</span><span><i class="out"></i>Pago ${esc(formatMoney(totals.out))}</span></p>
        <ol class="paycal__head" aria-hidden="true">${["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].map((d) => `<li>${d}</li>`).join("")}</ol>
        <ol class="paycal__grid">${cells.join("")}</ol>
      </div>
      <aside class="paycal__day pcard" aria-live="polite">
        ${pc.day ? `<h2 class="pcard__title">${esc(shortDate(pc.day))}</h2>${dayRows.length ? `<ul class="fin-rows">${dayRows.map(rowHtml).join("")}</ul>` : '<p class="field__hint">Nada vence neste dia.</p>'}`
          : '<p class="field__hint">Toque num dia para ver o que vence.</p>'}
      </aside></div>`;
  }
  on(calRoot, "click", "[data-paycal-day]", (event, b) => { pc.day = b.dataset.paycalDay; renderCalendar(); calRoot.querySelector(".paycal__day")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); });
  on(calRoot, "click", "[data-fin-open]", (event, b) => openEntry(b.dataset.finOpen));
  on(calRoot, "click", "[data-fin-quickpay]", async (event, b) => { const e = pc.rows.find((x) => x.id === b.dataset.finQuickpay); if (e && await quickPay(e, b)) await loadCalendar(); });

  /* ---------- Contratos e serviços: despesas recorrentes e serviços por cliente ---------- */
  const recRoot = $("#fin-recurring");
  function renderRecurring() {
    const out = ms.contracts.filter((c) => c.direction === "despesa");
    const month = st.month;
    const servicesRows = state.clients.filter((c) => c.stage === "ativo" || (c.services || []).length);
    recRoot.innerHTML = `
      <div class="fin-goals__head"><h2 class="detail__title">Despesas recorrentes</h2>${manages() ? `<button class="btn btn--ghost btn--sm" type="button" data-rec-new>${icon("plus")}<span>Nova despesa recorrente</span></button>` : ""}</div>
      ${out.length ? `<ul class="fin-mrows">${out.map((k) => `<li class="fin-mrow">
        <button class="fin-mrow__main" type="button" data-rec-edit="${esc(k.id)}"><span class="fin-mrow__client">${esc(k.description)}</span>
          <span class="fin-mrow__meta">${esc([k.counterparty, category(k.category_id)?.name, `todo dia ${k.due_day}`, METHODS[k.method], k.end_month ? `até ${monthLabel(k.end_month.slice(0, 7))}` : "sem data para acabar"].filter(Boolean).join(" · "))}</span></button>
        <span class="fin-chip fin-chip--${k.paused ? "muted" : contractCovers(k, month) ? "info" : "muted"}">${k.paused ? "Pausada" : contractCovers(k, month) ? "Ativa" : "Fora do período"}</span>
        <span class="fin-mrow__amount">${esc(formatMoney(k.amount_cents))}/mês</span>
        <span class="fin-mrow__actions">${manages() ? `<button class="icon-btn" type="button" data-rec-edit="${esc(k.id)}" aria-label="Editar ${esc(k.description)}" title="Editar">${icon("edit")}</button><button class="icon-btn icon-btn--danger" type="button" data-contract-delete="${esc(k.id)}" aria-label="Excluir ${esc(k.description)}" title="Excluir">${icon("trash")}</button>` : ""}</span></li>`).join("")}</ul>`
        : `<p class="fin-goals__empty">Nenhuma despesa recorrente. Cadastre assinaturas e custos fixos (ferramentas, contador, aluguel).</p>`}
      <section class="crm-services-table" aria-label="Serviços por cliente"><h2 class="detail__title">Serviços por cliente</h2>
        ${servicesRows.length ? `<div class="table-wrap"><table class="crm-table"><thead><tr><th scope="col">Cliente</th><th scope="col">Etapa</th><th scope="col">Serviços</th><th scope="col" class="num">Mensal</th></tr></thead><tbody>
        ${servicesRows.map((c) => { const k = ms.contracts.find((x) => x.client_id === c.id && !x.paused && (!x.end_month || x.end_month.slice(0, 7) >= month)); return `<tr><td><a class="link-btn" href="#/cliente?id=${esc(c.id)}">${esc(c.name)}</a></td><td>${esc(STAGE_LABEL[c.stage] || "")}</td>
          <td><span class="crm-tags">${(c.services || []).map((x) => `<span class="tag-chip">${esc(x)}</span>`).join("") || '<span class="field__optional">—</span>'}</span></td><td class="num">${k ? esc(formatMoney(k.amount_cents)) : "—"}</td></tr>`; }).join("")}</tbody></table></div>` : '<p class="fin-goals__empty">Nenhum cliente ativo.</p>'}
      </section>`;
  }
  function recurringForm(k = null) {
    const cats = st.categories.filter((c) => c.direction === "despesa" && (c.active || c.id === k?.category_id)).map((c) => [c.id, c.name]);
    openModal({ kind: "contract", contract: k, direction: "despesa" }, {
      title: k ? "Editar despesa recorrente" : "Nova despesa recorrente", iconName: "repeat", submitLabel: k ? "Salvar" : "Cadastrar",
      text: "Repete todo mês. Os meses entram sozinhos em Despesas até o mês que vem; a projeção conta os seguintes.",
      fields: [
        f("description", "Descrição", text("description", k?.description || "", 'maxlength="120" autocomplete="off" placeholder="Ex.: Canva Pro"'), { wide: true }),
        f("counterparty", "Fornecedor", text("counterparty", k?.counterparty || "", 'maxlength="120" autocomplete="off"'), { optional: true }),
        f("amount", "Valor por mês", money("amount", k ? moneyInput(k.amount_cents) : "")),
        f("due_day", "Dia do vencimento", text("due_day", k?.due_day ?? "10", 'type="number" min="1" max="31" step="1" inputmode="numeric"')),
        f("start_month", "Começa em", text("start_month", k ? k.start_month.slice(0, 7) : st.month, 'type="month"')),
        f("end_month", "Termina em", text("end_month", k?.end_month ? k.end_month.slice(0, 7) : "", 'type="month"'), { optional: true, hint: "Em branco: sem data para acabar." }),
        f("category_id", "Categoria", select("category_id", cats, k?.category_id || st.categories.find((c) => c.direction === "despesa" && c.active && /ferramenta|assinatura/i.test(c.name))?.id || "", "Escolha…")),
        f("account_id", "Conta", select("account_id", activeAccounts(k?.account_id), k?.account_id || "", "Não definir"), { optional: true }),
        f("method", "Forma de pagamento", select("method", Object.entries(METHODS), k?.method || "cartao", "Não informar"), { optional: true }),
        f("notes", "Observações", area("notes", k?.notes, 1000), { wide: true, optional: true }),
        k ? `<label class="check form-grid__wide"><input type="checkbox" name="paused"${k.paused ? " checked" : ""}><span>Pausada · os meses em aberto a partir de hoje são cancelados</span></label>` : ""
      ].join("")
    });
  }
  on(recRoot, "click", "[data-rec-new]", () => manages() && recurringForm());
  on(document, "click", "[data-contract-delete]", async (event, b) => {
    const k = ms.contracts.find((x) => x.id === b.dataset.contractDelete);
    if (!k || !manages()) return;
    const name = k.direction === "despesa" ? k.description : `Mensalidade de ${clientName(k.client_id)}`;
    const ok = await del.confirmDelete({ one: k.direction === "despesa" ? "recorrência" : "mensalidade", many: "recorrências", names: [`${name} (${formatMoney(k.amount_cents)}/mês)`],
      extra: "Os meses ainda sem pagamento somem; os já pagos continuam no histórico como lançamentos avulsos." });
    if (!ok) return;
    try {
      await api.adminDelete("recorrencia", [k.id]);
      toast(k.direction === "despesa" ? "Recorrência excluída" : "Mensalidade excluída", "success");
      await afterChange();
    } catch (error) { toast(error.message, "error"); }
  });
  on(recRoot, "click", "[data-rec-edit]", (event, b) => { const k = ms.contracts.find((x) => x.id === b.dataset.recEdit); if (k && manages()) recurringForm(k); });

  /* ---------- Relatórios ---------- */
  const repRoot = $("#fin-reports");
  const rp = { rows: [], year: [], seq: 0, scope: "mes" };
  async function loadReports() {
    const seq = ++rp.seq;
    repRoot.setAttribute("aria-busy", "true");
    repRoot.innerHTML = loadingRows(3);
    const year = st.month.slice(0, 4);
    try {
      const rows = await api.finRange({ from: `${year}-01-01`, to: `${year}-12-31` });
      if (seq !== rp.seq) return;
      rp.year = rows.filter((r) => r.status !== "cancelado");
      renderReports();
    } catch (error) {
      if (seq !== rp.seq) return;
      repRoot.setAttribute("aria-busy", "false");
      repRoot.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível montar os relatórios", text: error.message });
    }
  }
  function reportData() {
    const rows = rp.scope === "ano" ? rp.year : rp.year.filter((r) => r.competence_date.slice(0, 7) === st.month);
    const byCat = (dir) => {
      const map = new Map();
      for (const r of rows.filter((x) => x.direction === dir)) map.set(r.category_id, (map.get(r.category_id) || 0) + Number(r.amount_cents));
      return [...map.entries()].map(([id, cents]) => ({ name: category(id)?.name || "Sem categoria", cents })).sort((a, b) => b.cents - a.cents);
    };
    const clients = new Map();
    for (const r of rows.filter((x) => x.direction === "receita" && x.client_id)) {
      const c = clients.get(r.client_id) || { name: clientName(r.client_id) || "Cliente removido", billed: 0, received: 0, open: 0 };
      c.billed += Number(r.amount_cents); c.received += Number(r.settled_cents); c.open += Number(r.open_cents);
      clients.set(r.client_id, c);
    }
    const year = st.month.slice(0, 4);
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`).map((m) => {
      const list = rp.year.filter((r) => r.competence_date.slice(0, 7) === m);
      const s = (dir) => list.filter((r) => r.direction === dir).reduce((t, r) => t + Number(r.amount_cents), 0);
      return { m, inc: s("receita"), exp: s("despesa") };
    });
    return { inc: byCat("receita"), exp: byCat("despesa"), clients: [...clients.values()].sort((a, b) => b.billed - a.billed), months };
  }
  function renderReports() {
    repRoot.setAttribute("aria-busy", "false");
    const d = reportData();
    const period = rp.scope === "ano" ? `ano de ${st.month.slice(0, 4)}` : monthLabel(st.month);
    const catTable = (title, list) => {
      const total = list.reduce((t, x) => t + x.cents, 0);
      return `<section class="pcard" aria-label="${esc(title)}"><div class="pcard__head"><h2 class="pcard__title">${esc(title)}</h2><b>${esc(formatMoney(total))}</b></div>
        ${list.length ? `<ul class="rep-bars">${list.map((x) => { const pct = total ? Math.round((x.cents / total) * 100) : 0; return `<li><span class="rep-bars__name">${esc(x.name)}</span><span class="rep-bars__bar" data-w="${pct}"><span></span></span><span class="rep-bars__val">${esc(formatMoney(x.cents))} <small>${pct}%</small></span></li>`; }).join("")}</ul>` : '<p class="field__hint">Nada no período.</p>'}</section>`;
    };
    repRoot.innerHTML = `
      <div class="rep-bar"><div class="seg seg--sm" role="group" aria-label="Período do relatório">
        <button type="button" data-rep-scope="mes" aria-pressed="${rp.scope === "mes"}">Mês</button><button type="button" data-rep-scope="ano" aria-pressed="${rp.scope === "ano"}">Ano</button></div>
        <span class="field__hint">por competência · ${esc(period)}</span></div>
      <div class="rep-grid">${catTable("Entradas por categoria", d.inc)}${catTable("Despesas por categoria", d.exp)}</div>
      <section class="pcard" aria-label="Faturamento por cliente"><div class="pcard__head"><h2 class="pcard__title">Faturamento por cliente</h2></div>
        ${d.clients.length ? `<div class="table-wrap"><table class="crm-table"><thead><tr><th scope="col">Cliente</th><th scope="col" class="num">Faturado</th><th scope="col" class="num">Recebido</th><th scope="col" class="num">Em aberto</th></tr></thead><tbody>
        ${d.clients.map((c) => `<tr><th scope="row">${esc(c.name)}</th><td class="num">${esc(formatMoney(c.billed))}</td><td class="num">${esc(formatMoney(c.received))}</td><td class="num">${esc(formatMoney(c.open))}</td></tr>`).join("")}</tbody></table></div>` : '<p class="field__hint">Nenhuma entrada ligada a cliente no período.</p>'}</section>
      <section class="pcard" aria-label="Mês a mês"><div class="pcard__head"><h2 class="pcard__title">Mês a mês em ${esc(st.month.slice(0, 4))}</h2></div>
        <div class="table-wrap"><table class="crm-table"><thead><tr><th scope="col">Mês</th><th scope="col" class="num">Entradas</th><th scope="col" class="num">Despesas</th><th scope="col" class="num">Resultado</th></tr></thead><tbody>
        ${d.months.map((x) => `<tr><th scope="row">${esc(monthTitle(x.m))}</th><td class="num">${esc(formatMoney(x.inc))}</td><td class="num">${esc(formatMoney(x.exp))}</td><td class="num${x.inc - x.exp < 0 ? " is-neg" : ""}">${esc(formatMoney(x.inc - x.exp))}</td></tr>`).join("")}</tbody></table></div></section>`;
    repRoot.querySelectorAll("[data-w]").forEach((b) => b.style.setProperty("--w", `${b.dataset.w}%`));
  }
  function exportReport() {
    const d = reportData();
    const lines = [
      ...d.inc.map((x) => ({ part: "Entradas por categoria", name: x.name, v1: x.cents, v2: "", v3: "" })),
      ...d.exp.map((x) => ({ part: "Despesas por categoria", name: x.name, v1: x.cents, v2: "", v3: "" })),
      ...d.clients.map((c) => ({ part: "Faturamento por cliente", name: c.name, v1: c.billed, v2: c.received, v3: c.open })),
      ...d.months.map((x) => ({ part: "Mês a mês", name: monthTitle(x.m), v1: x.inc, v2: x.exp, v3: x.inc - x.exp }))
    ];
    download(`relatorio-${rp.scope === "ano" ? st.month.slice(0, 4) : st.month}.csv`, toCsv(lines, [
      { label: "Relatório", value: (r) => r.part }, { label: "Item", value: (r) => r.name },
      { label: "Valor / Entradas / Faturado (R$)", value: (r) => centsForSheet(r.v1) },
      { label: "Despesas / Recebido (R$)", value: (r) => (r.v2 === "" ? "" : centsForSheet(r.v2)) },
      { label: "Resultado / Em aberto (R$)", value: (r) => (r.v3 === "" ? "" : centsForSheet(r.v3)) }
    ]));
  }
  on(repRoot, "click", "[data-rep-scope]", (event, b) => { rp.scope = b.dataset.repScope; renderReports(); });

  /* ---------- Detalhe do lançamento ---------- */
  async function openEntry(id) {
    st.open = id;
    $("#fin-badges").innerHTML = "";
    $("#fin-body").innerHTML = '<p class="field__hint">Carregando…</p>';
    if (!drawer.open) drawer.showModal();
    try {
      const [entry, settlements] = await Promise.all([api.finEntry(id), api.finSettlements(id)]);
      if (st.open !== id) return;
      st.openEntry = entry;
      renderDrawer(entry, settlements);
    } catch (error) {
      $("#fin-body").innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível abrir", text: error.message });
    }
  }

  function renderDrawer(e, settlements) {
    const live = e.status !== "cancelado";
    const word = e.direction === "despesa" ? { act: "pagamento", done: "Pago", verb: "Registrar pagamento" } : { act: "recebimento", done: "Recebido", verb: "Registrar recebimento" };
    const cat = category(e.category_id);
    $("#fin-badges").innerHTML = `<span class="fin-chip fin-chip--${e.direction === "receita" ? "in" : "out"}">${e.direction === "receita" ? "Receita" : "Despesa"}</span>${chip(e)}`;
    const prop = (ic, label, value) => (value ? `<div class="props__row"><span class="props__label">${icon(ic)}${esc(label)}</span><span>${value}</span></div>` : "");
    const active = settlements.filter((s) => !s.voided_at);
    $("#fin-body").innerHTML = `
      <h2 class="drawer__title" id="fin-drawer-title">${esc(e.description)}</h2>
      <p class="drawer__sub">${esc([cat?.name, e.direction === "receita" ? clientName(e.client_id) : ""].filter(Boolean).join(" · "))}</p>
      <ul class="fin-money" aria-label="Valores">
        <li><span>Valor</span><b>${esc(formatMoney(e.amount_cents))}</b></li>
        <li><span>${esc(word.done)}</span><b>${esc(formatMoney(e.settled_cents))}</b></li>
        <li class="${live && e.open_cents > 0 ? "is-open" : ""}"><span>Falta</span><b>${esc(formatMoney(live ? e.open_cents : 0))}</b></li>
      </ul>
      ${manages() && live ? `<div class="drawer__actions drawer__actions--top">
        ${e.open_cents > 0 ? `<button class="btn btn--primary btn--sm" type="button" data-fin-settle="${esc(e.id)}">${icon("check")}<span>${esc(word.verb)}</span></button>` : ""}
        <button class="btn btn--ghost btn--sm" type="button" data-fin-edit="${esc(e.id)}">${icon("edit")}<span>Editar</span></button>
        <button class="btn btn--ghost btn--sm btn--danger-text" type="button" data-fin-delete="${esc(e.id)}">${icon("trash")}<span>Excluir</span></button>
      </div>` : ""}
      <section class="task-box props" aria-label="Detalhes">
        ${prop("calendar", "Vencimento", esc(shortDate(e.due_date)))}
        ${prop("clock", "Competência", esc(monthLabel(e.competence_date.slice(0, 7))))}
        ${prop("wallet", "Conta prevista", esc(account(e.account_id)?.name || ""))}
        ${prop("tag", "Tipo", e.revenue_kind ? esc(REVENUE_KINDS[e.revenue_kind]) : "")}
        ${prop("user", e.direction === "despesa" ? "Fornecedor" : "Quem paga", esc(e.counterparty || ""))}
        ${prop("list", "Nota fiscal", esc(e.invoice_number || ""))}
        ${e.confirmed ? "" : prop("eye", "Situação", "Só previsto (ainda não confirmado)")}
      </section>
      ${e.notes ? `<div class="internal"><p class="internal__label">${icon("lock")}Observações</p><p class="internal__text">${esc(e.notes)}</p></div>` : ""}
      ${e.status === "cancelado" ? `<div class="internal"><p class="internal__label">${icon("close")}Cancelado</p><p class="internal__text">${esc(e.cancel_reason || "")}</p></div>` : ""}
      <section class="detail" aria-labelledby="fin-settle-title">
        <h3 class="detail__title" id="fin-settle-title">${e.direction === "despesa" ? "Pagamentos" : "Recebimentos"}</h3>
        ${settlements.length ? `<ul class="fin-settlements">${settlements.map((s) => `
          <li class="${s.voided_at ? "is-void" : ""}">
            <div><b>${esc(formatMoney(s.amount_cents))}</b> em ${esc(shortDate(s.paid_on))}<span class="fin-settlements__meta">${esc([account(s.account_id)?.name, METHODS[s.method]].filter(Boolean).join(" · "))}</span>
              ${s.notes ? `<span class="fin-settlements__meta">${esc(s.notes)}</span>` : ""}
              ${s.voided_at ? `<span class="fin-settlements__meta">Estornado: ${esc(s.void_reason || "")}</span>` : ""}</div>
            ${manages() && !s.voided_at && live ? `<button class="btn btn--ghost btn--sm btn--danger-text" type="button" data-fin-void="${esc(s.id)}">Estornar</button>` : ""}
          </li>`).join("")}</ul>` : `<p class="field__hint">Nenhum ${esc(word.act)} registrado.</p>`}
      </section>
      <details class="detail history-toggle" data-fin-history-toggle>
        <summary class="history-toggle__summary">${icon("clock")}<span>Histórico</span><span class="history-toggle__hint">quem fez cada mudança</span></summary>
        <div data-fin-audit><p class="field__hint">Carregando…</p></div>
      </details>`;
    drawer.querySelector("[data-fin-history-toggle]").addEventListener("toggle", async (event) => {
      if (!event.target.open || event.target.dataset.loaded) return;
      event.target.dataset.loaded = "1";
      const box = drawer.querySelector("[data-fin-audit]");
      try {
        const rows = await api.finAudit([e.id, ...settlements.map((s) => s.id)]);
        box.innerHTML = rows.length ? `<ul class="history">${rows.map((a) => `<li class="history__item history__item--neutro"><div><p class="history__title"><b>${esc(a.actor_name || "Sistema")}</b> ${esc(AUDIT_ACTIONS[a.action] || a.action)} ${esc(AUDIT_TABLES[a.table_name] || "")} <span class="history__meta">· ${esc(new Date(a.at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }))}</span></p>${a.action === "estornou" || a.action === "cancelou" ? `<p class="history__text">${esc(a.after?.void_reason || a.after?.cancel_reason || "")}</p>` : ""}</div></li>`).join("")}</ul>` : '<p class="field__hint">Sem registros.</p>';
      } catch (error) { box.innerHTML = `<p class="field__hint">${esc(error.message)}</p>`; }
    });
    drawer._entry = e;
    drawer._settlements = settlements;
  }

  /* ---------- Formulários (uma janela só, campos conforme o caso) ---------- */
  const f = (name, label, input, { wide = false, optional = false, hint = "" } = {}) =>
    `<label class="field${wide ? " form-grid__wide" : ""}"><span class="field__label">${esc(label)}${optional ? ' <span class="field__optional">(opcional)</span>' : ""}</span>${input}${hint ? `<span class="field__hint">${esc(hint)}</span>` : ""}</label>`;
  const text = (name, value = "", attrs = "") => `<input class="field__input" name="${name}" value="${esc(value ?? "")}" ${attrs}>`;
  const money = (name, value = "") => `<span class="input-row"><span class="field__suffix">R$</span><input class="field__input" name="${name}" value="${esc(value)}" inputmode="decimal" autocomplete="off" placeholder="0,00"></span>`;
  const select = (name, options, value = "", empty = "") => `<select class="field__input" name="${name}">${empty !== null ? `<option value="">${esc(empty)}</option>` : ""}${options.map(([v, l]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  const area = (name, value = "", max = 2000) => `<textarea class="field__input" name="${name}" rows="2" maxlength="${max}">${esc(value ?? "")}</textarea>`;
  const activeAccounts = (keep) => st.accounts.filter((a) => a.active || a.id === keep).map((a) => [a.id, a.name]);

  function openModal(next, { title, text: sub, iconName, fields, submitLabel }) {
    mode = next;
    form.reset();
    modal.querySelector("#fin-modal-title").textContent = title;
    modal.querySelector("[data-fin-modal-text]").textContent = sub || "";
    modal.querySelector("[data-fin-modal-icon]").innerHTML = icon(iconName);
    modal.querySelector("[data-fin-fields]").innerHTML = fields;
    submit.querySelector("span").textContent = submitLabel;
    showFieldErrors(form, {});
    modal.showModal();
    form.querySelector("input:not([type=hidden]):not([type=checkbox]), select, textarea")?.focus();
  }

  function entryForm(direction, entry = null) {
    const dir = entry?.direction || direction;
    const isRev = dir === "receita";
    const cats = st.categories.filter((c) => c.direction === dir && (c.active || c.id === entry?.category_id)).map((c) => [c.id, c.name]);
    const today = todayBR();
    const due = entry?.due_date || (st.month === today.slice(0, 7) ? today : `${st.month}-01`);
    const kindPicker = entry ? "" : `<fieldset class="field form-grid__wide fin-kind"><legend class="field__label">Tipo de lançamento</legend><div class="seg seg--sm" role="radiogroup">
        <label class="fin-kind__opt"><input class="visually-hidden" type="radio" name="kind" value="avista" checked><span>À vista</span></label>
        <label class="fin-kind__opt"><input class="visually-hidden" type="radio" name="kind" value="parcelado"><span>Parcelado</span></label>
        <label class="fin-kind__opt"><input class="visually-hidden" type="radio" name="kind" value="recorrente"><span>Recorrente</span></label></div></fieldset>`;
    const fields = [
      kindPicker,
      f("description", "Descrição", text("description", entry?.description, `maxlength="200" autocomplete="off" placeholder="${isRev ? "Ex.: Site institucional" : "Ex.: Notebook"}"`), { wide: true }),
      `<div data-for="parcelado" hidden><fieldset class="field radio-row"><legend class="field__label">Informar</legend>
        <label class="check"><input type="radio" name="mode" value="total" checked><span>Valor total</span></label>
        <label class="check"><input type="radio" name="mode" value="parcela"><span>Valor da parcela</span></label></fieldset></div>`,
      `<div data-amount-wrap>${f("amount", "Valor", money("amount", entry ? moneyInput(entry.amount_cents) : ""))}</div>`,
      `<div data-for="parcelado" hidden>${f("count", "Quantidade de parcelas", text("count", "", 'type="number" min="2" max="120" step="1" inputmode="numeric" placeholder="Ex.: 10"'))}</div>`,
      f("category_id", "Categoria", select("category_id", cats, entry?.category_id || "", "Escolha…")),
      `<div data-not-for="recorrente">${f("due_date", "Vencimento", text("due_date", due, 'type="date"'))}</div>`,
      `<div data-for="recorrente" hidden>${f("due_day", "Dia do vencimento", text("due_day", "10", 'type="number" min="1" max="31" step="1" inputmode="numeric"'), { hint: "29, 30 ou 31 viram o último dia nos meses curtos." })}</div>`,
      `<div data-for="recorrente" hidden>${f("start_month", "Começa em", text("start_month", st.month, 'type="month"'))}</div>`,
      `<div data-for="recorrente" hidden>${f("end_month", "Termina em", text("end_month", "", 'type="month"'), { optional: true, hint: "Em branco: repete todo mês, sem data para acabar." })}</div>`,
      `<div data-for="avista">${f("competence_date", "Competência (mês a que pertence)", text("competence_date", (entry?.competence_date || due).slice(0, 7), 'type="month"'))}</div>`,
      f("method", "Forma de pagamento", select("method", Object.entries(METHODS), entry?.method || "", "Não informar"), { optional: true }),
      isRev ? f("client_id", "Cliente", select("client_id", state.clients.map((c) => [c.id, c.name]), entry?.client_id || "", "Nenhum"), { optional: true }) : "",
      isRev ? f("revenue_kind", "Tipo de receita", select("revenue_kind", Object.entries(REVENUE_KINDS), entry?.revenue_kind || "", "Não informar"), { optional: true }) : "",
      f("account_id", "Conta prevista", select("account_id", activeAccounts(entry?.account_id), entry?.account_id || "", "Não definir"), { optional: true }),
      f("counterparty", isRev ? "Quem paga" : "Fornecedor", text("counterparty", entry?.counterparty, 'maxlength="120" autocomplete="off"'), { optional: true }),
      f("invoice_number", "Nota fiscal", text("invoice_number", entry?.invoice_number, 'maxlength="60" autocomplete="off"'), { optional: true }),
      f("notes", "Observações", area("notes", entry?.notes), { wide: true, optional: true }),
      `<div class="form-grid__wide" data-preview hidden></div>`,
      `<label class="check form-grid__wide" data-for="avista"><input type="checkbox" name="forecast"${entry && !entry.confirmed ? " checked" : ""}><span>Só previsto · ainda não está confirmado</span></label>`,
      entry ? "" : `<fieldset class="field form-grid__wide fin-paid-now" data-for="avista">
        <label class="check"><input type="checkbox" name="paid_now" data-fin-paid-now><span>${isRev ? "Já recebi" : "Já paguei"} · registrar o valor todo agora</span></label>
        <div class="form-grid" data-fin-paid-fields hidden>
          ${f("paid_on", isRev ? "Recebido em" : "Pago em", text("paid_on", today, 'type="date"'))}
          ${f("paid_account_id", "Conta", select("paid_account_id", activeAccounts(), st.accounts.find((a) => a.active)?.id || "", "Escolha…"))}
        </div></fieldset>`
    ].join("");
    openModal({ kind: "entry", direction: dir, entry, requestId: newRequestId(), settleRequestId: newRequestId() }, {
      title: entry ? `Editar ${isRev ? "receita" : "despesa"}` : isRev ? "Nova receita" : "Nova despesa",
      text: entry ? "Quem já recebeu ou pagou não muda o histórico: os registros ficam salvos." : isRev ? "Dinheiro que entra (ou vai entrar) na agência." : "Dinheiro que sai (ou vai sair) da agência.",
      iconName: isRev ? "sparkle" : "arrowRight", fields, submitLabel: entry ? "Salvar" : "Lançar"
    });
    const toggle = form.querySelector("[data-fin-paid-now]");
    toggle?.addEventListener("change", () => { form.querySelector("[data-fin-paid-fields]").hidden = !toggle.checked; });
    if (entry) return;
    // Tipo de lançamento: mostra só os campos daquele tipo e a prévia das parcelas
    const sync = () => {
      const kind = form.querySelector("[name=kind]:checked")?.value || "avista";
      form.querySelectorAll("[data-for]").forEach((el) => { el.hidden = el.dataset.for !== kind; });
      form.querySelectorAll("[data-not-for]").forEach((el) => { el.hidden = el.dataset.notFor === kind; });
      const label = form.querySelector("[data-amount-wrap] .field__label");
      const perInstallment = form.querySelector("[name=mode]:checked")?.value === "parcela";
      label.textContent = kind === "parcelado" ? (perInstallment ? "Valor da parcela" : "Valor total") : kind === "recorrente" ? "Valor por mês" : "Valor";
      form.querySelector("[data-due-label]")?.remove();
      const dueLabel = form.elements.due_date.closest(".field").querySelector(".field__label");
      dueLabel.textContent = kind === "parcelado" ? "Data da 1ª parcela" : "Vencimento";
      mode.entryKind = kind;
      preview();
    };
    // Parcelas editáveis: o painel sugere as datas (todo mês) e os valores; você troca o que quiser
    const preview = () => {
      const box = form.querySelector("[data-preview]");
      if (mode.entryKind !== "parcelado") { box.hidden = true; return; }
      const d = Object.fromEntries(new FormData(form));
      mode.schedule = scheduleFrom({ ...d, first_due: d.due_date });
      drawSchedule(box);
    };
    form.querySelectorAll("[name=kind], [name=mode]").forEach((r) => r.addEventListener("change", sync));
    ["amount", "count", "due_date"].forEach((n) => form.elements[n]?.addEventListener("input", preview));
    sync();
  }

  /** Lista de parcelas com data e valor editáveis (lançamento parcelado) */
  function drawSchedule(box) {
    const rows = mode.schedule || [];
    box.hidden = !rows.length;
    if (!rows.length) { box.innerHTML = ""; return; }
    const total = rows.reduce((t, r) => t + (r.amount_cents || 0), 0);
    box.innerHTML = `<div class="fin-preview fin-sched"><p class="fin-preview__title">${rows.length} parcelas · total ${esc(formatMoney(total))} <span class="field__optional">· troque a data ou o valor de qualquer parcela</span></p>
      <ol class="sched">${rows.map((r, i) => `<li class="sched__row"><span class="sched__n">${i + 1}/${rows.length}</span>
        <input class="field__input" type="date" value="${esc(r.due_date)}" data-sched-date="${i}" aria-label="Data da parcela ${i + 1}">
        <span class="input-row"><span class="field__suffix">R$</span><input class="field__input" inputmode="decimal" value="${esc(moneyInput(r.amount_cents))}" data-sched-amount="${i}" aria-label="Valor da parcela ${i + 1}"></span></li>`).join("")}</ol>
      <p class="field__error" data-field-error="schedule" hidden></p></div>`;
  }
  form.addEventListener("change", (event) => {
    const t = event.target;
    if (!mode?.schedule) return;
    if (t.dataset.schedDate) mode.schedule[Number(t.dataset.schedDate)].due_date = t.value;
    else if (t.dataset.schedAmount) { mode.schedule[Number(t.dataset.schedAmount)].amount_cents = parseMoney(t.value); drawSchedule(form.querySelector("[data-preview]")); }
  });

  function settleForm(e) {
    const isRev = e.direction === "receita";
    const fields = [
      f("amount", "Valor", money("amount", moneyInput(e.open_cents)), { hint: `Falta ${formatMoney(e.open_cents)}. Pode registrar só uma parte.` }),
      f("paid_on", isRev ? "Recebido em" : "Pago em", text("paid_on", todayBR(), 'type="date"')),
      f("account_id", "Conta", select("account_id", activeAccounts(), e.account_id && account(e.account_id)?.active ? e.account_id : st.accounts.find((a) => a.active)?.id || "", "Escolha…")),
      f("method", "Forma", select("method", Object.entries(METHODS), "pix", "Não informar"), { optional: true }),
      f("notes", "Observação", area("notes", "", 1000), { wide: true, optional: true })
    ].join("");
    openModal({ kind: "settle", entry: e, requestId: newRequestId() }, {
      title: isRev ? "Registrar recebimento" : "Registrar pagamento",
      text: `${e.description} · só registra no painel; nenhuma transferência é feita.`, iconName: "check", fields, submitLabel: "Registrar"
    });
  }

  function reasonForm(kind, payload, title, sub, label) {
    openModal({ kind, ...payload }, { title, text: sub, iconName: "close", fields: f("reason", "Motivo", area("reason", "", 500), { wide: true }), submitLabel: label });
  }

  function accountForm(a = null) {
    const fields = [
      f("name", "Nome", text("name", a?.name, 'maxlength="80" autocomplete="off" placeholder="Ex.: Conta Inter"')),
      f("kind", "Tipo", select("kind", Object.entries(ACCOUNT_KINDS), a?.kind || "conta", null)),
      f("opening_balance", "Saldo inicial", money("opening_balance", a?.opening_balance_cents != null ? moneyInput(a.opening_balance_cents) : ""), { optional: true, hint: "O saldo da conta no dia abaixo. Deixe em branco se ainda não souber." }),
      f("opening_date", "Data desse saldo", text("opening_date", a?.opening_date || "", 'type="date"'), { optional: true }),
      f("notes", "Observações", area("notes", a?.notes, 1000), { wide: true, optional: true }),
      a ? `<label class="check form-grid__wide"><input type="checkbox" name="active"${a.active ? " checked" : ""}><span>Conta em uso (desmarque para tirar dos formulários)</span></label>` : ""
    ].join("");
    openModal({ kind: "account", account: a }, { title: a ? `Editar ${a.name}` : "Nova conta", text: "Não coloque número de conta, agência ou cartão: o nome basta.", iconName: "wallet", fields, submitLabel: "Salvar" });
  }

  function categoryForm(c = null) {
    const fields = [
      c ? "" : f("direction", "Tipo", select("direction", [["receita", "Receita"], ["despesa", "Despesa"]], "despesa", null)),
      f("name", "Nome", text("name", c?.name, 'maxlength="60" autocomplete="off"')),
      !c || c.direction === "receita" ? `<label class="check form-grid__wide" data-revenue-only><input type="checkbox" name="counts_as_revenue"${!c || c.counts_as_revenue !== false ? " checked" : ""}><span>Conta como faturamento (metas e limite do MEI). Desmarque em reembolsos e repasses.</span></label>` : "",
      c ? `<label class="check form-grid__wide"><input type="checkbox" name="active"${c.active ? " checked" : ""}><span>Em uso (desmarque para tirar dos formulários)</span></label>` : ""
    ].join("");
    openModal({ kind: "category", category: c }, { title: c ? `Editar ${c.name}` : "Nova categoria", text: "", iconName: "tag", fields, submitLabel: "Salvar" });
    const dir = form.elements.direction;
    const sync = () => { const box = form.querySelector("[data-revenue-only]"); if (box && dir) box.hidden = dir.value !== "receita"; };
    dir?.addEventListener("change", sync);
    sync();
  }

  /* ---------- Enviar ---------- */
  const data = () => Object.fromEntries(new FormData(form));
  async function afterChange(entryId) {
    document.dispatchEvent(new CustomEvent("finance-changed"));
    if (ROUTE_TAB[state.route]) await Promise.all([loadTab(), loadRefs().then(() => { renderAccounts(); renderCategories(); }).catch(() => {})]);
    if (entryId && drawer.open && st.open === entryId) await openEntry(entryId);
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!mode || saving) return;
    const d = data();
    let errors = {};
    let run;
    if (mode.kind === "entry" && mode.entryKind === "parcelado") {
      const input = { ...d, direction: mode.direction, first_due: d.due_date };
      errors = validateInstallments(input, { categories: st.categories }).errors;
      if (errors.first_due) { errors.due_date = errors.first_due; delete errors.first_due; }
      const custom = { ...d, direction: mode.direction, items: mode.schedule || [] };
      if (!Object.keys(errors).length) errors = validateCustomInstallments(custom, { categories: st.categories }).errors;
      run = async () => {
        await api.finCreateInstallmentsCustom(custom, mode.requestId, { categories: st.categories });
        toast(`Parcelamento lançado: ${custom.items.length} parcelas`);
        return null;
      };
    } else if (mode.kind === "entry" && mode.entryKind === "recorrente") {
      const input = { ...d, direction: mode.direction, paused: false };
      errors = validateContract(input, { categories: st.categories }).errors;
      run = async () => {
        await api.finSaveContract(null, input, { categories: st.categories });
        toast(mode.direction === "receita" ? "Recorrência cadastrada: as cobranças entram sozinhas" : "Despesa recorrente cadastrada");
        return null;
      };
    } else if (mode.kind === "entry") {
      const input = { ...d, direction: mode.direction, forecast: Boolean(d.forecast) };
      errors = validateEntry(input, { categories: st.categories }).errors;
      if (d.paid_now) {
        if (!d.paid_on) errors.paid_on = "Informe a data.";
        if (!d.paid_account_id) errors.paid_account_id = "Escolha a conta.";
      }
      run = async () => {
        if (mode.entry) {
          const saved = await api.finUpdateEntry(mode.entry.id, mode.entry.version, input, { categories: st.categories });
          toast("Lançamento atualizado");
          return saved.id;
        }
        const saved = await api.finCreateEntry(input, mode.requestId, { categories: st.categories });
        if (d.paid_now) {
          try { await api.finSettle({ entry_id: saved.id, account_id: d.paid_account_id, amount: saved.amount_cents, paid_on: d.paid_on, method: d.method || "" }, mode.settleRequestId, { openCents: saved.open_cents }); }
          catch (error) { toast(`Lançado, mas o ${mode.direction === "receita" ? "recebimento" : "pagamento"} não foi registrado: ${error.message}`, "error"); return saved.id; }
        }
        toast(saved.repeated ? "Este lançamento já estava salvo" : mode.direction === "receita" ? "Receita lançada" : "Despesa lançada");
        return saved.id;
      };
    } else if (mode.kind === "settle") {
      errors = validateSettlement({ ...d, entry_id: mode.entry.id }, { openCents: mode.entry.open_cents }).errors;
      run = async () => { await api.finSettle({ ...d, entry_id: mode.entry.id }, mode.requestId, { openCents: mode.entry.open_cents }); toast(mode.entry.direction === "receita" ? "Recebimento registrado" : "Pagamento registrado"); return mode.entry.id; };
    } else if (mode.kind === "cancel" || mode.kind === "void") {
      const r = validateReason(d.reason);
      if (r.error) errors.reason = r.error;
      run = async () => {
        if (mode.kind === "cancel") { await api.finCancelEntry(mode.entry.id, mode.entry.version, d.reason); toast("Lançamento cancelado"); return mode.entry.id; }
        await api.finVoidSettlement(mode.settlement, d.reason); toast("Estornado"); return mode.settlement.entry_id;
      };
    } else if (mode.kind === "account") {
      const input = { ...d, active: mode.account ? Boolean(d.active) : true };
      errors = validateAccount(input).errors;
      run = async () => { await api.finSaveAccount(mode.account?.id, input); toast("Conta salva"); return null; };
    } else if (mode.kind === "category") {
      const input = { ...d, direction: mode.category?.direction || d.direction, active: mode.category ? Boolean(d.active) : true, counts_as_revenue: Boolean(d.counts_as_revenue) };
      errors = validateCategory(input).errors;
      run = async () => { await api.finSaveCategory(mode.category?.id, input); toast("Categoria salva"); return null; };
    } else if (mode.kind === "goal") {
      const kindNow = mode.goal?.kind || d.kind;
      if (GOAL_KINDS[kindNow] && !GOAL_KINDS[kindNow].money) d.target = d.target_count;
      errors = validateGoal({ ...d, kind: kindNow, period: mode.goal?.period || d.period }, { editing: Boolean(mode.goal) }).errors;
      if (mode.goal) { delete errors.kind; delete errors.period; }
      run = async () => { await api.finSaveGoal(mode.goal?.id, { ...d, kind: mode.goal?.kind || d.kind }); toast("Meta salva"); return null; };
    } else if (mode.kind === "contract") {
      const dir = mode.contract?.direction || mode.direction || "receita";
      errors = validateContract({ ...d, direction: dir }, { editing: Boolean(mode.contract), categories: st.categories }).errors;
      run = async () => {
        await api.finSaveContract(mode.contract?.id, { ...d, direction: dir, paused: Boolean(d.paused) }, { categories: st.categories });
        toast(dir === "despesa" ? (mode.contract ? "Despesa recorrente atualizada" : "Despesa recorrente cadastrada") : mode.contract ? "Mensalidade atualizada" : "Mensalidade cadastrada");
        return null;
      };
    } else if (mode.kind === "inst-edit") {
      if (!d.amount && !d.due_day && !d.description && !d.category_id) errors.amount = "Mude pelo menos um campo.";
      else if (d.amount && !(parseMoney(d.amount) > 0)) errors.amount = "Valor inválido (ex.: 1.500,00).";
      run = async () => { const n = await api.finInstallmentsEdit({ group: mode.group.id, from: d.from, amount: d.amount, description: d.description, category_id: d.category_id, due_day: d.due_day }); toast(n === 1 ? "1 parcela alterada" : `${n} parcelas alteradas`); return null; };
    } else if (mode.kind === "inst-payoff") {
      if (!d.paid_on) errors.paid_on = "Informe a data.";
      if (!d.account_id) errors.account_id = "Escolha a conta.";
      run = async () => { const n = await api.finInstallmentsSettle({ group: mode.group.id, paid_on: d.paid_on, account_id: d.account_id, method: d.method }); toast(n ? `Quitado: ${n} parcela${n > 1 ? "s" : ""}` : "Nada em aberto"); return null; };
    } else if (mode.kind === "inst-cancel") {
      const r = validateReason(d.reason);
      if (r.error) errors.reason = r.error;
      run = async () => { const n = await api.finInstallmentsCancel(mode.group.id, d.reason); toast(n ? `${n} parcela${n > 1 ? "s" : ""} excluída${n > 1 ? "s" : ""}` : "Nenhuma parcela em aberto"); return null; };
    } else if (mode.kind === "mei") {
      run = async () => { st.settings = await api.finSaveMeiLimit(d.mei_limit); toast(d.mei_limit ? "Limite do MEI salvo" : "Limite do MEI removido"); return null; };
    }
    if (Object.keys(errors).length) { showFieldErrors(form, errors); return; }
    saving = true;
    setBusy(submit, true);
    try {
      const entryId = await run();
      saving = false;
      const jump = mode;
      closeDialog(modal);
      // Lançamento novo em outro mês: a lista vai para o mês onde ele caiu (senão parece que não apareceu)
      if (jump?.kind === "entry" && !jump.entry && st.tab === "lancamentos") {
        const first = jump.entryKind === "recorrente" ? d.start_month : jump.entryKind === "parcelado" ? (jump.schedule || [])[0]?.due_date : d.due_date;
        const target = String(first || "").slice(0, 7);
        if (/^\d{4}-\d{2}$/.test(target) && target !== st.month) { st.month = target; syncTabs(); writeAddress(); toast(`Mostrando ${monthTitle(target).toLowerCase()}, onde o lançamento caiu`); }
      }
      await afterChange(entryId);
      if (String(mode?.kind || "").startsWith("inst-")) await refreshGroup();
    } catch (error) {
      showFieldErrors(form, error.fields || {}, error.message);
      // Versão antiga ou lançamento mudou: atualiza o que está na tela
      if (error.status === 409 && mode.entry) afterChange(mode.entry.id).catch(() => {});
    } finally {
      saving = false;
      setBusy(submit, false);
    }
  });

  /* ---------- Ações ---------- */
  on(view, "click", "[data-fin-new]", (event, b) => { if (manages() && st.ready) entryForm(b.dataset.finNew); });
  on(list, "click", "[data-fin-open]", (event, b) => openEntry(b.dataset.finOpen));
  on(list, "click", "[data-fin-quickpay]", async (event, b) => { const e = st.rows.find((x) => x.id === b.dataset.finQuickpay); if (e && await quickPay(e, b)) await afterChange(null); });
  on(drawer, "click", "[data-fin-settle]", () => drawer._entry && settleForm(drawer._entry));
  on(drawer, "click", "[data-fin-edit]", () => drawer._entry && entryForm(drawer._entry.direction, drawer._entry));
  on(drawer, "click", "[data-fin-delete]", (event, b) => deleteFromDrawer(b.dataset.finDelete));
  /* Lançamento de parcelamento ou recorrência: escolher só este, daqui em diante ou todos */
  async function deleteFromDrawer(id) {
    const pool = [...st.rows, ...(pc?.rows || []), ...(pi?.entries || []), ...(ms?.entries || [])];
    const e = (st.openEntry?.id === id ? st.openEntry : null) || pool.find((r) => r.id === id);
    if (!e || (!e.installment_group_id && !e.contract_id)) return deleteEntries([id]);
    const month = monthLabel(e.competence_date.slice(0, 7));
    const despesa = e.direction === "despesa";
    const options = e.installment_group_id
      ? [{ value: "este", label: `Só a parcela ${e.installment_number}/${e.installment_total}`, hint: `${shortDate(e.due_date)} · ${formatMoney(e.amount_cents)}. As outras parcelas continuam.` },
         { value: "todos", label: "O parcelamento inteiro", hint: `Todas as ${e.installment_total} parcelas, inclusive as já ${despesa ? "pagas" : "recebidas"}. Use quando quitou ou desistiu.` }]
      : [{ value: "este", label: `Só ${month}`, hint: "Os outros meses continuam." },
         { value: "daqui", label: `De ${month} em diante`, hint: `Encerra a recorrência: este e os próximos meses somem; os anteriores ficam.` },
         { value: "todos", label: "Todos os meses", hint: `Apaga a recorrência e todos os meses, inclusive os já ${despesa ? "pagos" : "recebidos"}.` }];
    const scope = await del.chooseScope({ title: `Excluir "${e.description}"`, text: e.installment_group_id ? "É um parcelamento. O que você quer excluir?" : "É um lançamento recorrente. O que você quer excluir?", options });
    if (!scope) return false;
    const what = { este: e.installment_group_id ? "esta parcela" : `o lançamento de ${month}`, daqui: `${month} e os meses seguintes`, todos: e.installment_group_id ? "o parcelamento inteiro" : "todos os meses desta recorrência" }[scope];
    if (!(await del.typed(`Você vai excluir ${what} de vez. Pagamentos registrados saem do saldo das contas. Não dá para desfazer.`))) return false;
    try {
      const n = await api.finDeleteSeries(e.id, scope);
      toast(n === 1 ? "Lançamento excluído" : `${n} lançamentos excluídos`, "success");
      if (drawer.open) closeDialog(drawer);
      await afterChange();
      return true;
    } catch (error) { toast(error.message, "error"); return false; }
  }
  on(drawer, "click", "[data-fin-cancel]", () => {
    const e = drawer._entry;
    if (e) reasonForm("cancel", { entry: e }, "Cancelar lançamento", `${e.description} · ${formatMoney(e.amount_cents)}. Ele continua no histórico, marcado como cancelado.`, "Cancelar lançamento");
  });
  on(drawer, "click", "[data-fin-void]", (event, b) => {
    const s = drawer._settlements?.find((x) => x.id === b.dataset.finVoid);
    if (s) reasonForm("void", { settlement: s, entry: drawer._entry }, "Estornar registro", `${formatMoney(s.amount_cents)} em ${shortDate(s.paid_on)}. O registro fica no histórico como estornado e o valor volta a faltar.`, "Estornar");
  });
  on(view, "click", "[data-fin-account-new]", () => manages() && accountForm());
  on(view, "click", "[data-fin-account-edit]", (event, b) => { const a = st.accounts.find((x) => x.id === b.dataset.finAccountEdit); if (a && manages()) accountForm(a); });
  on(view, "click", "[data-fin-category-new]", () => manages() && categoryForm());
  on(view, "click", "[data-fin-category-edit]", (event, b) => { const c = category(b.dataset.finCategoryEdit); if (c && manages()) categoryForm(c); });
  view.querySelector("[data-fin-history]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formEl = event.currentTarget;
    const btn = formEl.querySelector("[type=submit]");
    setBusy(btn, true);
    try {
      st.settings = await api.finSaveHistoryStart(formEl.elements.history_start.value || null);
      showFieldErrors(formEl, {});
      toast("Início do histórico salvo");
    } catch (error) { showFieldErrors(formEl, error.fields || {}, error.message); }
    finally { setBusy(btn, false); }
  });

  return {
    load, quickPay,
    /** Abre o lançamento (de qualquer tela: Dashboard, ficha do cliente, avisos, busca) */
    async openEntry(id) { if (!st.accounts.length || !st.categories.length) await loadRefs().catch(() => {}); return openEntry(id); },
    reset() { pi.groups = []; pc.rows = []; rp.year = []; ov.future = []; instRoot.innerHTML = ""; calRoot.innerHTML = ""; repRoot.innerHTML = ""; overviewRoot.innerHTML = ""; recRoot.innerHTML = ""; ms.contracts = []; ms.entries = []; ms.month = null; monthlyRoot.innerHTML = ""; gs.goals = []; gs.year = null; goalsRoot.innerHTML = ""; st.rows = []; st.accounts = []; st.categories = []; st.settings = null; st.ready = false; list.innerHTML = ""; sums.innerHTML = ""; $("#fin-accounts").innerHTML = ""; $("#fin-categories").innerHTML = ""; }
  };
}
