/* Financeiro no Supabase de mentira (SÓ PARA TESTE): as mesmas regras da
   migração 20261121120000_financeiro_base.sql — quem vê (admin ou acesso
   "ver"), quem muda (só admin), nada se apaga, envio repetido (request_id)
   recusado com 23505, baixa parcial sem passar do valor, estorno uma vez só,
   cancelamento só sem baixa ativa, versão (edição simultânea), status e
   saldos calculados como nas visões, e a trilha de auditoria. */

import { randomUUID } from "node:crypto";
import { todayBR, monthRange } from "../../site/admin/js/domain/finance.js";

const ENTRY_COLS = ["direction", "description", "amount_cents", "category_id", "account_id", "client_id", "revenue_kind", "counterparty",
  "competence_date", "due_date", "confirmed", "invoice_number", "notes", "request_id", "contract_id", "method"];
const ENTRY_UPDATE = ["description", "amount_cents", "category_id", "account_id", "client_id", "revenue_kind", "counterparty",
  "competence_date", "due_date", "confirmed", "invoice_number", "notes", "cancelled_at", "cancel_reason", "version", "method"];
const METHODS = ["pix", "boleto", "transferencia", "cartao", "dinheiro", "outro"];
const pad2 = (n) => String(n).padStart(2, "0");
/** Como private.fin_month_due: mesmo dia da 1ª parcela, N meses depois (31 → último dia) */
export function monthDue(first, offset) {
  const [y, m, d] = first.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1 + offset, 1));
  const last = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate();
  return `${base.getUTCFullYear()}-${pad2(base.getUTCMonth() + 1)}-${pad2(Math.min(d, last))}`;
}

export function createFakeFinance({ h }) {
  const { isAdmin, active, memberName, json, raise, rlsDenied, eq } = h;
  const now = () => new Date().toISOString();
  const sees = (u) => active(u) && (isAdmin(u) || u.profile.finance_access === "ver");
  const manages = (u) => isAdmin(u);
  const conflict = () => ({ error: json(409, { code: "23505", message: "duplicate key value violates unique constraint" }) });
  const checkErr = () => ({ error: json(400, { code: "23514", message: "check constraint" }) });
  const denied = (table) => ({ error: json(403, { code: "42501", message: `permission denied for table ${table}` }) });

  const settings = { history_start: null, mei_annual_limit_cents: null, updated_at: now() };
  const accounts = [{ id: randomUUID(), name: "Conta Inter", kind: "conta", opening_balance_cents: null, opening_date: null, active: true, notes: null, created_at: now(), updated_at: now() }];
  const categories = [
    ...["Mensalidade de cliente", "Projeto avulso", "Comissão", "Reembolso recebido", "Outras receitas"].map((name, i) => ({ direction: "receita", name, position: i + 1 })),
    ...["Ferramentas e assinaturas", "Impostos (DAS)", "Freelancers e terceiros", "Equipamentos", "Marketing da agência", "Tarifas bancárias", "Outras despesas"].map((name, i) => ({ direction: "despesa", name, position: i + 1 }))
  ].map((c) => ({ id: randomUUID(), active: true, counts_as_revenue: c.name !== "Reembolso recebido", ...c }));
  const goals = [];
  const contracts = [];
  const groups = [];
  const entries = [];
  const settlements = [];
  const audit = [];
  let auditId = 0;

  const log = (table, rowId, action, user, before, after) => audit.push({ id: ++auditId, table_name: table, row_id: String(rowId), action, actor: user?.id || null, actor_name: user ? memberName(user) : "Sistema", at: now(), before, after });
  const settled = (entryId) => settlements.filter((s) => s.entry_id === entryId && !s.voided_at);
  const settledSum = (entryId) => settled(entryId).reduce((t, s) => t + s.amount_cents, 0);

  /** Como a visão fin_entries_view */
  function view(e) {
    const paid = settledSum(e.id);
    const today = todayBR();
    const last = settled(e.id).map((s) => s.paid_on).sort().at(-1) || null;
    const status = e.cancelled_at ? "cancelado" : paid >= e.amount_cents ? "quitado" : paid > 0 && e.due_date < today ? "vencido"
      : paid > 0 ? "parcial" : !e.confirmed ? "previsto" : e.due_date < today ? "vencido" : "aberto";
    return { ...e, settled_cents: paid, open_cents: e.amount_cents - paid, last_paid_on: last, status };
  }
  /** Como a visão fin_account_balances */
  function balance(a) {
    const mine = settlements.filter((s) => s.account_id === a.id && !s.voided_at && (!a.opening_date || s.paid_on >= a.opening_date));
    const dirOf = (s) => entries.find((e) => e.id === s.entry_id)?.direction;
    const inflow = mine.filter((s) => dirOf(s) === "receita").reduce((t, s) => t + s.amount_cents, 0);
    const outflow = mine.filter((s) => dirOf(s) === "despesa").reduce((t, s) => t + s.amount_cents, 0);
    return { id: a.id, name: a.name, kind: a.kind, active: a.active, opening_balance_cents: a.opening_balance_cents, opening_date: a.opening_date,
      inflow_cents: inflow, outflow_cents: outflow, balance_cents: (a.opening_balance_cents || 0) + inflow - outflow, opening_known: a.opening_balance_cents != null };
  }

  /** Filtros do PostgREST que o painel usa: eq, gte, lte, in, is.null */
  function matches(row, params) {
    for (const [key, raw] of params) {
      if (["select", "order", "limit", "offset"].includes(key)) continue;
      const v = decodeURIComponent(raw);
      const val = row[key];
      if (v.startsWith("eq.")) { if (String(val) !== v.slice(3)) return false; }
      else if (v.startsWith("gte.")) { if (!(val >= v.slice(4))) return false; }
      else if (v.startsWith("lte.")) { if (!(val <= v.slice(4))) return false; }
      else if (v.startsWith("in.(")) { if (!v.slice(4, -1).split(",").includes(String(val))) return false; }
      else if (v === "is.null") { if (val != null) return false; }
      else if (v === "not.is.null") { if (val == null) return false; }
    }
    return true;
  }
  const pick = (obj, cols) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => cols.includes(k)));
  const extra = (obj, cols) => Object.keys(obj || {}).some((k) => !cols.includes(k));
  const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && s >= "2000-01-01" && s <= "2100-12-31";

  /** Como o gatilho fin_entries_guard + checks da tabela */
  function guardEntry(next, prev, user) {
    if (!["receita", "despesa"].includes(next.direction)) return checkErr();
    if (!String(next.description || "").trim() || String(next.description).length > 200) return checkErr();
    if (!Number.isSafeInteger(next.amount_cents) || next.amount_cents < 1 || next.amount_cents > 100000000000) return checkErr();
    if (!validDate(next.due_date) || !validDate(next.competence_date)) return checkErr();
    if ((next.revenue_kind || next.client_id) && next.direction !== "receita") return checkErr();
    if ((next.cancelled_at == null) !== (next.cancel_reason == null)) return checkErr();
    if (next.method != null && !METHODS.includes(next.method)) return checkErr();
    if (prev) {
      if (prev.cancelled_at) return raise("lancamento_cancelado");
      if (next.version !== prev.version) return raise("versao_desatualizada");
    }
    if (prev && (next.contract_id || null) !== (prev.contract_id || null)) return raise("campo_imutavel");
    if (next.contract_id) {
      const k = contracts.find((c) => c.id === next.contract_id);
      if (!k) return raise("mensalidade_nao_encontrada");
      if (next.direction !== k.direction || (next.client_id || null) !== (k.client_id || null)) return raise("mensalidade_de_outro_cliente");
      if (!prev && entries.some((e) => e.contract_id === next.contract_id && e.competence_date === next.competence_date)) return conflict();
    }
    const cat = categories.find((c) => c.id === next.category_id);
    if (!cat) return raise("categoria_invalida");
    if (cat.direction !== next.direction) return raise("categoria_de_outro_tipo");
    if ((!prev || prev.category_id !== next.category_id) && !cat.active) return raise("categoria_inativa");
    if (next.account_id && (!prev || prev.account_id !== next.account_id) && !accounts.find((a) => a.id === next.account_id)?.active) return raise("conta_inativa");
    if (prev) {
      const paid = settledSum(prev.id);
      if (next.cancelled_at && paid > 0) return raise("tem_baixas_ativas");
      if (next.amount_cents < paid) return raise("valor_menor_que_baixas");
    }
    return null;
  }


  /** Como private.fin_goal_values */
  function goalValues(g, periodEnd) {
    if (g.kind === "clientes_ativos") { const n = h.activeClients(); return { actual: n, forecast: n }; }
    const from = g.period_start; const to = periodEnd;
    const cat = (id) => categories.find((c) => c.id === id);
    const rows = entries.map(view).filter((e) => e.status !== "cancelado"
      && (g.kind === "resultado" || e.direction === (g.kind === "faturamento" ? "receita" : "despesa"))
      && (g.kind !== "faturamento" || cat(e.category_id)?.counts_as_revenue !== false)
      && (!g.category_id || e.category_id === g.category_id));
    const sg = (e) => (g.kind === "resultado" && e.direction === "despesa" ? -1 : 1);
    const inRange = (d) => d >= from && d <= to;
    if (g.basis === "caixa") {
      const cash = settlements.filter((s) => !s.voided_at && inRange(s.paid_on)).reduce((t, s) => { const e = rows.find((x) => x.id === s.entry_id); return e ? t + sg(e) * s.amount_cents : t; }, 0);
      return { actual: cash, forecast: cash + rows.filter((e) => inRange(e.due_date)).reduce((t, e) => t + sg(e) * e.open_cents, 0) };
    }
    const sum = (list) => list.reduce((t, e) => t + sg(e) * e.amount_cents, 0);
    return { actual: sum(rows.filter((e) => e.confirmed && inRange(e.competence_date))), forecast: sum(rows.filter((e) => inRange(e.competence_date))) };
  }
  function goalView(g) {
    const end = g.period === "mes" ? monthRange(g.period_start.slice(0, 7)).to : `${g.period_start.slice(0, 4)}-12-31`;
    return { ...g, period_end: end, ...goalValues(g, end) };
  }
  function yearRevenue() {
    const rev = entries.filter((e) => e.direction === "receita" && !e.cancelled_at && categories.find((c) => c.id === e.category_id)?.counts_as_revenue !== false);
    const years = new Set([Number(todayBR().slice(0, 4)), ...rev.map((e) => Number(e.competence_date.slice(0, 4)))]);
    return [...years].map((year) => ({
      year,
      billed_cents: rev.filter((e) => e.confirmed && Number(e.competence_date.slice(0, 4)) === year).reduce((t, e) => t + e.amount_cents, 0),
      received_cents: settlements.filter((s) => !s.voided_at && Number(s.paid_on.slice(0, 4)) === year && rev.some((e) => e.id === s.entry_id)).reduce((t, s) => t + s.amount_cents, 0)
    }));
  }
  const GOAL_INSERT = ["kind", "period", "period_start", "target", "basis", "category_id", "notes"];
  const sameGoal = (a, b) => a.active && a.kind === b.kind && a.period === b.period && a.period_start === b.period_start && a.basis === b.basis && (a.category_id || null) === (b.category_id || null);
  function guardGoal(g, prev) {
    if (!["faturamento", "resultado", "despesas", "limite_categoria", "clientes_ativos"].includes(g.kind) || !["mes", "ano"].includes(g.period)) return checkErr();
    if (!/^\d{4}-\d{2}-01$/.test(g.period_start) || (g.period === "ano" && g.period_start.slice(5, 7) !== "01")) return checkErr();
    if (!Number.isSafeInteger(g.target) || g.target < 0) return checkErr();
    if ((g.kind === "limite_categoria") !== Boolean(g.category_id)) return checkErr();
    if (g.category_id && categories.find((c) => c.id === g.category_id)?.direction !== "despesa") return raise("categoria_de_outro_tipo");
    if (g.kind === "clientes_ativos") g.basis = "competencia";
    if (goals.some((x) => x.id !== g.id && sameGoal(x, g) && g.active)) return conflict();
    return null;
  }


  /* Mensalidades: como fin_contracts e public.fin_generate_monthly */
  const CONTRACT_COLS = ["client_id", "description", "amount_cents", "due_day", "start_month", "end_month", "category_id", "account_id", "method", "notes", "paused", "direction", "counterparty"];
  function guardContract(k) {
    if (!["receita", "despesa"].includes(k.direction) || (k.direction === "receita") !== Boolean(k.client_id)) return checkErr();
    if (!Number.isSafeInteger(k.amount_cents) || k.amount_cents < 1) return checkErr();
    if (!Number.isInteger(k.due_day) || k.due_day < 1 || k.due_day > 31) return checkErr();
    if (!/^\d{4}-\d{2}-01$/.test(k.start_month) || (k.end_month && (!/^\d{4}-\d{2}-01$/.test(k.end_month) || k.end_month < k.start_month))) return checkErr();
    if (categories.find((c) => c.id === k.category_id)?.direction !== k.direction) return raise("categoria_de_outro_tipo");
    return null;
  }
  function generateMonthly(body, user, only = () => true) {
    if (!manages(user)) return raise("sem_permissao");
    const month = String(body?.p_month || "").slice(0, 7);
    const range = monthRange(month);
    if (!range) return raise("mes_invalido");
    const last = Number(range.to.slice(8, 10));
    let n = 0;
    for (const k of contracts) {
      if (k.paused || k.start_month > range.from || (k.end_month && k.end_month < range.from) || !only(k, range.from)) continue;
      if (entries.some((e) => e.contract_id === k.id && e.competence_date === range.from)) continue;
      const e = { id: randomUUID(), direction: k.direction, description: k.description, amount_cents: k.amount_cents, category_id: k.category_id, account_id: k.account_id || null,
        client_id: k.client_id || null, revenue_kind: k.direction === "receita" ? "recorrente" : null, counterparty: k.counterparty || null, competence_date: range.from,
        due_date: `${month}-${String(Math.min(k.due_day, last)).padStart(2, "0")}`, method: k.method || null, installment_group_id: null, installment_number: null, installment_total: null,
        confirmed: true, invoice_number: null, notes: null, cancelled_at: null, cancelled_by: null, cancel_reason: null, request_id: randomUUID(), contract_id: k.id,
        version: 1, created_by: user.id, created_at: now(), updated_at: now() };
      entries.push(e); log("fin_entries", e.id, "criou", user, null, { ...e }); n += 1;
    }
    return n;
  }

  /** Como public.fin_generate_until: do mês atual até o fim de cada recorrência (sem fim: 12 meses; teto 36) */
  function generateUntil(body, user) {
    if (!manages(user)) return raise("sem_permissao");
    const cur = `${todayBR().slice(0, 7)}-01`;
    const cap = monthDue(cur, 36).slice(0, 7) + "-01";
    const until = /^\d{4}-\d{2}/.test(String(body?.p_until || "")) ? `${String(body.p_until).slice(0, 7)}-01` : cur;
    const eleven = monthDue(cur, 11).slice(0, 7) + "-01";
    let open = until > eleven ? until : eleven;
    if (open > cap) open = cap;
    const limit = (k) => { const l = k.end_month || open; return l < cap ? l : cap; };
    let n = 0;
    for (let month = cur; month <= cap; month = monthDue(month, 1).slice(0, 7) + "-01") {
      n += generateMonthly({ p_month: month }, user, (k, m) => m <= limit(k));
    }
    return n;
  }
  /** Como public.fin_delete_series: "este", "daqui" (recorrência) ou "todos" */
  function deleteSeries(body, user) {
    const e = entries.find((x) => x.id === body?.p_entry);
    if (!["este", "daqui", "todos"].includes(body?.p_scope)) return raise("escopo_invalido");
    if (!e) return raise("lancamento_nao_encontrado");
    const scope = body.p_scope;
    if (scope === "este" || (!e.installment_group_id && !e.contract_id)) return { deleted: deleteEntries([e.id], user) };
    if (e.installment_group_id) {
      if (scope !== "todos") return raise("escopo_invalido");
      const gid = e.installment_group_id;
      const n = deleteEntries(entries.filter((x) => x.installment_group_id === gid).map((x) => x.id), user);
      removeWhere(groups, (g) => g.id === gid);
      return { deleted: n };
    }
    const k = contracts.find((c) => c.id === e.contract_id);
    if (scope === "todos") {
      const n = deleteEntries(entries.filter((x) => x.contract_id === k.id).map((x) => x.id), user);
      removeWhere(contracts, (c) => c.id === k.id);
      return { deleted: n };
    }
    const paid = (x) => settlements.some((s) => s.entry_id === x.id && !s.voided_at);
    const n = deleteEntries(entries.filter((x) => x.contract_id === k.id && x.competence_date >= e.competence_date && !paid(x)).map((x) => x.id), user);
    const end = monthDue(e.competence_date, -1).slice(0, 7) + "-01";
    if (end < k.start_month) { for (const x of entries) if (x.contract_id === k.id) x.contract_id = null; removeWhere(contracts, (c) => c.id === k.id); }
    else { k.end_month = end; for (const x of entries) if (x.contract_id === k.id && x.competence_date > end) x.contract_id = null; }
    return { deleted: n };
  }
  const openUnpaid = (e) => !e.cancelled_at && settledSum(e.id) === 0;
  function touch(e, user, changes, action = "alterou") {
    const before = { ...e };
    Object.assign(e, changes, { version: e.version + 1, updated_at: now() });
    log("fin_entries", e.id, action, user, before, { ...e });
  }
  /** Como public.fin_contract_apply */
  function contractApply(body, user) {
    if (!manages(user)) return raise("sem_permissao");
    const k = contracts.find((c) => c.id === body?.p_contract);
    if (!k) return raise("mensalidade_nao_encontrada");
    const today = todayBR();
    const cur = `${today.slice(0, 7)}-01`;
    const out = (e) => k.paused || (k.end_month && e.competence_date > k.end_month) || e.competence_date < k.start_month;
    // meses futuros em aberto que saíram do período somem (reativar/esticar lança de novo)
    let n = deleteEntries(entries.filter((x) => x.contract_id === k.id && x.competence_date > cur && out(x) && !settlements.some((s) => s.entry_id === x.id && !s.voided_at)).map((x) => x.id), user);
    for (const e of entries.filter((x) => x.contract_id === k.id && openUnpaid(x) && x.due_date >= today)) {
      if (k.paused || (k.end_month && e.competence_date > k.end_month) || e.competence_date < k.start_month) {
        touch(e, user, { cancelled_at: now(), cancelled_by: user.id, cancel_reason: k.paused ? "Recorrência pausada" : "Recorrência encerrada" }, "cancelou"); n += 1;
      }
    }
    for (const e of entries.filter((x) => x.contract_id === k.id && openUnpaid(x) && x.due_date >= today)) {
      const last = Number(monthRange(e.competence_date.slice(0, 7)).to.slice(8, 10));
      touch(e, user, { amount_cents: k.amount_cents, description: k.description, category_id: k.category_id, account_id: k.account_id || null, method: k.method || null,
        counterparty: k.counterparty || null, due_date: `${e.competence_date.slice(0, 8)}${pad2(Math.min(k.due_day, last))}` }); n += 1;
    }
    return n;
  }
  /** Como public.fin_create_installments */
  function createInstallments(b, user) {
    if (!manages(user)) return raise("sem_permissao");
    const count = Number(b.p_count);
    if (!Number.isInteger(count) || count < 2 || count > 120) return raise("parcelas_invalidas");
    const amount = Number(b.p_amount_cents);
    if (!["total", "parcela"].includes(b.p_mode) || !Number.isSafeInteger(amount) || amount < 1 || (b.p_mode === "total" && amount < count)) return raise("valor_invalido");
    if (!b.p_request) return raise("pedido_sem_id");
    if (groups.some((g) => g.request_id === b.p_request)) return conflict();
    const total = b.p_mode === "total" ? amount : amount * count;
    const base = b.p_mode === "total" ? Math.floor(amount / count) : amount;
    const last = b.p_mode === "total" ? amount - base * (count - 1) : amount;
    if (total > 100000000000) return raise("valor_invalido");
    const cat = categories.find((c) => c.id === b.p_category);
    if (!cat || cat.direction !== b.p_direction) return raise("categoria_de_outro_tipo");
    if (b.p_client && b.p_direction !== "receita") return checkErr();
    if (!validDate(b.p_first_due)) return checkErr();
    const g = { id: randomUUID(), direction: b.p_direction, description: String(b.p_description || "").trim(), total_cents: total, installments_count: count, first_due_date: b.p_first_due,
      category_id: b.p_category, client_id: b.p_client || null, counterparty: (b.p_counterparty || "").trim() || null, request_id: b.p_request, created_by: user.id, created_at: now() };
    if (!g.description) return checkErr();
    const rows = [];
    for (let i = 1; i <= count; i += 1) {
      const due = monthDue(b.p_first_due, i - 1);
      const e = { id: randomUUID(), direction: g.direction, description: g.description, amount_cents: i === count ? last : base, category_id: g.category_id, account_id: b.p_account || null,
        client_id: g.client_id, revenue_kind: g.direction === "receita" ? "avulsa" : null, counterparty: g.counterparty, competence_date: `${due.slice(0, 7)}-01`, due_date: due,
        confirmed: true, invoice_number: null, notes: (b.p_notes || "").trim() || null, cancelled_at: null, cancelled_by: null, cancel_reason: null, request_id: randomUUID(),
        contract_id: null, method: b.p_method || null, installment_group_id: g.id, installment_number: i, installment_total: count, version: 1, created_by: user.id, created_at: now(), updated_at: now() };
      const problem = guardEntry(e, null, user);
      if (problem) return problem;
      rows.push(e);
    }
    groups.push(g); log("fin_installment_groups", g.id, "criou", user, null, { ...g });
    for (const e of rows) { entries.push(e); log("fin_entries", e.id, "criou", user, null, { ...e }); }
    return g.id;
  }
  function installmentsEdit(b, user) {
    if (!manages(user)) return raise("sem_permissao");
    if (b.p_amount_cents != null && (!Number.isSafeInteger(b.p_amount_cents) || b.p_amount_cents < 1)) return raise("valor_invalido");
    if (b.p_due_day != null && (b.p_due_day < 1 || b.p_due_day > 31)) return raise("dia_invalido");
    if (b.p_category && categories.find((c) => c.id === b.p_category)?.direction !== groups.find((g) => g.id === b.p_group)?.direction) return raise("categoria_de_outro_tipo");
    let n = 0;
    for (const e of entries.filter((x) => x.installment_group_id === b.p_group && x.installment_number >= Number(b.p_from) && openUnpaid(x))) {
      const last = Number(monthRange(e.due_date.slice(0, 7)).to.slice(8, 10));
      touch(e, user, { amount_cents: b.p_amount_cents ?? e.amount_cents, description: (b.p_description || "").trim() || e.description, category_id: b.p_category || e.category_id,
        due_date: b.p_due_day ? `${e.due_date.slice(0, 8)}${pad2(Math.min(b.p_due_day, last))}` : e.due_date }); n += 1;
    }
    return n;
  }
  function installmentsSettle(b, user) {
    if (!manages(user)) return raise("sem_permissao");
    if (!accounts.find((a) => a.id === b.p_account)?.active) return raise("conta_inativa");
    if (!validDate(b.p_paid_on)) return checkErr();
    let n = 0;
    for (const e of entries.filter((x) => x.installment_group_id === b.p_group && !x.cancelled_at).sort((x, y) => x.installment_number - y.installment_number)) {
      const open = e.amount_cents - settledSum(e.id);
      if (open <= 0) continue;
      const st = { id: randomUUID(), entry_id: e.id, account_id: b.p_account, amount_cents: open, paid_on: b.p_paid_on, method: b.p_method || null, notes: "Quitação antecipada",
        voided_at: null, voided_by: null, void_reason: null, request_id: randomUUID(), created_by: user.id, created_at: now() };
      settlements.push(st); log("fin_settlements", st.id, "criou", user, null, { ...st }); n += 1;
    }
    return n;
  }
  function installmentsCancel(b, user) {
    if (!manages(user)) return raise("sem_permissao");
    const reason = String(b.p_reason || "").trim();
    if (!reason || reason.length > 500) return raise("motivo_obrigatorio");
    let n = 0;
    for (const e of entries.filter((x) => x.installment_group_id === b.p_group && openUnpaid(x))) {
      touch(e, user, { cancelled_at: now(), cancelled_by: user.id, cancel_reason: reason }, "cancelou"); n += 1;
    }
    return n;
  }
  /** Como a visão fin_installment_summary */
  function summary(g) {
    const rows = entries.filter((e) => e.installment_group_id === g.id).map(view);
    const pending = rows.filter((v) => !["quitado", "cancelado"].includes(v.status)).map((v) => v.due_date).sort();
    return { id: g.id, direction: g.direction, description: g.description, total_cents: g.total_cents, installments_count: g.installments_count, first_due_date: g.first_due_date,
      category_id: g.category_id, client_id: g.client_id, counterparty: g.counterparty, created_at: g.created_at,
      paid_count: rows.filter((v) => v.status === "quitado").length, cancelled_count: rows.filter((v) => v.status === "cancelado").length,
      settled_cents: rows.reduce((t, v) => t + v.settled_cents, 0), remaining_cents: rows.filter((v) => v.status !== "cancelado").reduce((t, v) => t + v.open_cents, 0),
      next_due_date: pending[0] || null, overdue_count: rows.filter((v) => v.status === "vencido").length };
  }
  // Parcelas com datas e valores escolhidos
  function createInstallmentsCustom(b, user) {
    if (!manages(user)) return raise("sem_permissao");
    if (!b.p_request) return raise("pedido_sem_id");
    const items = Array.isArray(b.p_items) ? b.p_items : null;
    if (!items || items.length < 2 || items.length > 120) return raise("parcelas_invalidas");
    for (const it of items) {
      if (!validDate(it.due_date)) return raise("data_invalida");
      if (!Number.isSafeInteger(Number(it.amount_cents)) || Number(it.amount_cents) < 1) return raise("valor_invalido");
    }
    if (groups.some((g) => g.request_id === b.p_request)) return conflict();
    const sorted = [...items].sort((x, y) => (x.due_date < y.due_date ? -1 : x.due_date > y.due_date ? 1 : 0));
    const total = sorted.reduce((t, it) => t + Number(it.amount_cents), 0);
    if (total > 100000000000) return raise("valor_invalido");
    const cat = categories.find((c) => c.id === b.p_category);
    if (!cat || cat.direction !== b.p_direction) return raise("categoria_de_outro_tipo");
    if (b.p_client && b.p_direction !== "receita") return checkErr();
    const count = sorted.length;
    const g = { id: randomUUID(), direction: b.p_direction, description: String(b.p_description || "").trim(), total_cents: total, installments_count: count, first_due_date: sorted[0].due_date,
      category_id: b.p_category, client_id: b.p_client || null, counterparty: (b.p_counterparty || "").trim() || null, request_id: b.p_request, created_by: user.id, created_at: now() };
    if (!g.description) return checkErr();
    const rows = sorted.map((it, i) => ({ id: randomUUID(), direction: g.direction, description: g.description, amount_cents: Number(it.amount_cents), category_id: g.category_id, account_id: b.p_account || null,
      client_id: g.client_id, revenue_kind: g.direction === "receita" ? "avulsa" : null, counterparty: g.counterparty, competence_date: `${it.due_date.slice(0, 7)}-01`, due_date: it.due_date,
      confirmed: true, invoice_number: null, notes: (b.p_notes || "").trim() || null, cancelled_at: null, cancelled_by: null, cancel_reason: null, request_id: randomUUID(),
      contract_id: null, method: b.p_method || null, installment_group_id: g.id, installment_number: i + 1, installment_total: count, version: 1, created_by: user.id, created_at: now(), updated_at: now() }));
    for (const e of rows) { const problem = guardEntry(e, null, user); if (problem) return problem; }
    groups.push(g); log("fin_installment_groups", g.id, "criou", user, null, { ...g });
    for (const e of rows) { entries.push(e); log("fin_entries", e.id, "criou", user, null, { ...e }); }
    return g.id;
  }

  // Exclusão definitiva (admin_delete): devolve quantos registros principais sumiram
  const removeWhere = (arr, test) => { let n = 0; for (let i = arr.length - 1; i >= 0; i -= 1) if (test(arr[i])) { arr.splice(i, 1); n += 1; } return n; };
  function deleteEntries(ids, user) {
    const set = new Set(ids);
    for (const s of settlements.filter((x) => set.has(x.entry_id))) log("fin_settlements", s.id, "excluiu", user, { ...s }, null);
    removeWhere(settlements, (x) => set.has(x.entry_id));
    const touched = new Set(entries.filter((e) => set.has(e.id) && e.installment_group_id).map((e) => e.installment_group_id));
    for (const e of entries.filter((x) => set.has(x.id))) log("fin_entries", e.id, "excluiu", user, { ...e }, null);
    const n = removeWhere(entries, (e) => set.has(e.id));
    removeWhere(groups, (g) => touched.has(g.id) && !entries.some((e) => e.installment_group_id === g.id));
    return n;
  }
  function hardDelete(kind, ids, user) {
    const set = new Set(ids);
    if (kind === "lancamento") return deleteEntries(ids, user);
    if (kind === "parcelamento") {
      deleteEntries(entries.filter((e) => set.has(e.installment_group_id)).map((e) => e.id), user);
      return removeWhere(groups, (g) => set.has(g.id));
    }
    if (kind === "recorrencia") {
      deleteEntries(entries.filter((e) => set.has(e.contract_id) && !settlements.some((s) => s.entry_id === e.id && !s.voided_at)).map((e) => e.id), user);
      for (const e of entries) if (set.has(e.contract_id)) e.contract_id = null;
      return removeWhere(contracts, (k) => set.has(k.id));
    }
    if (kind === "cliente") {
      const ks = new Set(contracts.filter((k) => set.has(k.client_id)).map((k) => k.id));
      const gs = new Set(groups.filter((g) => set.has(g.client_id)).map((g) => g.id));
      deleteEntries(entries.filter((e) => set.has(e.client_id) || ks.has(e.contract_id) || gs.has(e.installment_group_id)).map((e) => e.id), user);
      removeWhere(contracts, (k) => ks.has(k.id));
      removeWhere(groups, (g) => gs.has(g.id));
      return 0;
    }
    return 0;
  }

  const rpcs = { fin_delete_series: (body, user) => (isAdmin(user) ? deleteSeries(body, user) : raise("sem_permissao")), fin_create_installments_custom: createInstallmentsCustom, fin_generate_until: generateUntil, fin_contract_apply: contractApply, fin_create_installments: createInstallments,
    fin_installments_edit: installmentsEdit, fin_installments_settle: installmentsSettle, fin_installments_cancel: installmentsCancel };

  function route(method, table, params, body, user) {
    const canSee = sees(user);
    const list = (rows) => (canSee ? rows.filter((r) => matches(r, params)) : []);

    if (table === "fin_settings") {
      if (method === "GET") return canSee ? [{ ...settings }] : [];
      if (method === "PATCH") {
        if (extra(body, ["history_start", "mei_annual_limit_cents"])) return denied(table);
        if (!manages(user)) return [];
        const before = { ...settings };
        Object.assign(settings, body, { updated_at: now() });
        log(table, "config", "alterou", user, before, { ...settings });
        return [{ ...settings }];
      }
    }
    if (table === "fin_account_balances" && method === "GET") return list(accounts.map(balance)).sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
    if (table === "fin_accounts") {
      const cols = ["name", "kind", "opening_balance_cents", "opening_date", "active", "notes"];
      if (method === "GET") return list(accounts);
      if (extra(body, cols)) return denied(table);
      if (method === "POST") {
        if (!manages(user)) return rlsDenied();
        if (accounts.some((a) => a.name.trim().toLowerCase() === String(body.name).trim().toLowerCase())) return conflict();
        if ((body.opening_balance_cents == null) !== (body.opening_date == null)) return checkErr();
        const a = { id: randomUUID(), kind: "conta", opening_balance_cents: null, opening_date: null, active: true, notes: null, ...body, created_at: now(), updated_at: now() };
        accounts.push(a); log(table, a.id, "criou", user, null, { ...a });
        return [{ ...a }];
      }
      if (method === "PATCH") {
        if (!manages(user)) return [];
        const a = accounts.find((x) => matches(x, params));
        if (!a) return [];
        const next = { ...a, ...body };
        if (body.name && accounts.some((x) => x.id !== a.id && x.name.trim().toLowerCase() === body.name.trim().toLowerCase())) return conflict();
        if ((next.opening_balance_cents == null) !== (next.opening_date == null)) return checkErr();
        const before = { ...a }; Object.assign(a, body, { updated_at: now() }); log(table, a.id, "alterou", user, before, { ...a });
        return [{ ...a }];
      }
      if (method === "DELETE") return denied(table);
    }
    if (table === "fin_categories") {
      if (method === "GET") return list(categories).sort((a, b) => a.direction.localeCompare(b.direction) || a.position - b.position);
      if (method === "POST") {
        if (extra(body, ["direction", "name", "active", "position", "counts_as_revenue"])) return denied(table);
        if (!manages(user)) return rlsDenied();
        if (categories.some((c) => c.direction === body.direction && c.name.trim().toLowerCase() === String(body.name).trim().toLowerCase())) return conflict();
        const c = { id: randomUUID(), active: true, position: 0, counts_as_revenue: true, ...body }; categories.push(c); log(table, c.id, "criou", user, null, { ...c });
        return [{ ...c }];
      }
      if (method === "PATCH") {
        if (extra(body, ["name", "active", "position", "counts_as_revenue"])) return denied(table);
        if (!manages(user)) return [];
        const c = categories.find((x) => matches(x, params));
        if (!c) return [];
        if (body.name && categories.some((x) => x.id !== c.id && x.direction === c.direction && x.name.trim().toLowerCase() === body.name.trim().toLowerCase())) return conflict();
        const before = { ...c }; Object.assign(c, body); log(table, c.id, "alterou", user, before, { ...c });
        return [{ ...c }];
      }
      if (method === "DELETE") return denied(table);
    }
    if (table === "fin_entries_view" && method === "GET") return list(entries.map(view)).sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0));
    if (table === "fin_entries") {
      if (method === "GET") return list(entries);
      if (method === "DELETE") return denied(table);
      if (method === "POST") {
        if (extra(body, ENTRY_COLS)) return denied(table);
        if (!manages(user)) return rlsDenied();
        if (!body.request_id) return checkErr();
        if (entries.some((e) => e.request_id === body.request_id)) return conflict();
        const e = { id: randomUUID(), contract_id: null, method: null, installment_group_id: null, installment_number: null, installment_total: null, account_id: null, client_id: null, revenue_kind: null, counterparty: null, confirmed: true, invoice_number: null, notes: null, ...body,
          cancelled_at: null, cancelled_by: null, cancel_reason: null, version: 1, created_by: user.id, created_at: now(), updated_at: now() };
        const problem = guardEntry(e, null, user);
        if (problem) return problem;
        entries.push(e); log(table, e.id, "criou", user, null, { ...e });
        return [{ ...e }];
      }
      if (method === "PATCH") {
        if (extra(body, ENTRY_UPDATE)) return denied(table);
        if (!manages(user)) return [];
        const e = entries.find((x) => matches(x, params));
        if (!e) return [];
        const next = { ...e, ...body };
        const problem = guardEntry(next, e, user);
        if (problem) return problem;
        const cancelling = !e.cancelled_at && next.cancelled_at;
        if (cancelling) { next.cancelled_at = now(); next.cancelled_by = user.id; }
        const before = { ...e };
        Object.assign(e, next, { version: e.version + 1, updated_at: now() });
        log(table, e.id, cancelling ? "cancelou" : "alterou", user, before, { ...e });
        return [{ ...e }];
      }
    }
    if (table === "fin_settlements") {
      if (method === "GET") return list(settlements).sort((a, b) => (a.paid_on < b.paid_on ? -1 : a.paid_on > b.paid_on ? 1 : 0));
      if (method === "DELETE") return denied(table);
      if (method === "POST") {
        if (extra(body, ["entry_id", "account_id", "amount_cents", "paid_on", "method", "notes", "request_id"])) return denied(table);
        if (!manages(user)) return rlsDenied();
        if (!body.request_id) return checkErr();
        if (settlements.some((s) => s.request_id === body.request_id)) return conflict();
        if (!Number.isSafeInteger(body.amount_cents) || body.amount_cents < 1) return checkErr();
        if (!validDate(body.paid_on)) return checkErr();
        const e = entries.find((x) => x.id === body.entry_id);
        if (!e) return raise("lancamento_nao_encontrado");
        if (e.cancelled_at) return raise("lancamento_cancelado");
        if (!accounts.find((a) => a.id === body.account_id)?.active) return raise("conta_inativa");
        if (settledSum(e.id) + body.amount_cents > e.amount_cents) return raise("baixa_maior_que_saldo");
        const s = { id: randomUUID(), method: null, notes: null, ...body, voided_at: null, voided_by: null, void_reason: null, created_by: user.id, created_at: now() };
        settlements.push(s); log(table, s.id, "criou", user, null, { ...s });
        return [{ ...s }];
      }
      if (method === "PATCH") {
        if (extra(body, ["voided_at", "void_reason"])) return denied(table);
        if (!manages(user)) return [];
        const s = settlements.find((x) => matches(x, params));
        if (!s) return [];
        if (s.voided_at) return raise("baixa_ja_estornada");
        if (!body.voided_at || !String(body.void_reason || "").trim()) return raise("baixa_imutavel");
        const before = { ...s };
        Object.assign(s, { voided_at: now(), voided_by: user.id, void_reason: body.void_reason });
        log(table, s.id, "estornou", user, before, { ...s });
        return [{ ...s }];
      }
    }
    if (table === "fin_goal_progress" && method === "GET") return list(goals.map(goalView)).sort((a, b) => (a.period_start < b.period_start ? -1 : a.period_start > b.period_start ? 1 : a.kind.localeCompare(b.kind)));
    if (table === "fin_year_revenue" && method === "GET") return list(yearRevenue());
    if (table === "fin_goals") {
      if (method === "GET") return list(goals);
      if (method === "DELETE") return denied(table);
      if (method === "POST") {
        if (extra(body, GOAL_INSERT)) return denied(table);
        if (!manages(user)) return rlsDenied();
        const g = { id: randomUUID(), basis: "competencia", category_id: null, notes: null, ...body, active: true, created_by: user.id, created_at: now(), updated_at: now() };
        const problem = guardGoal(g, null);
        if (problem) return problem;
        goals.push(g); log(table, g.id, "criou", user, null, { ...g });
        return [{ ...g }];
      }
      if (method === "PATCH") {
        if (extra(body, ["target", "basis", "category_id", "notes", "active"])) return denied(table);
        if (!manages(user)) return [];
        const g = goals.find((x) => matches(x, params));
        if (!g) return [];
        const next = { ...g, ...body };
        const problem = guardGoal(next, g);
        if (problem) return problem;
        const before = { ...g }; Object.assign(g, next, { updated_at: now() }); log(table, g.id, "alterou", user, before, { ...g });
        return [{ ...g }];
      }
    }
    if (table === "fin_contracts") {
      if (method === "GET") return list(contracts);
      if (method === "DELETE") return denied(table);
      if (method === "POST") {
        if (extra(body, CONTRACT_COLS)) return denied(table);
        if (!manages(user)) return rlsDenied();
        const k = { id: randomUUID(), direction: "receita", client_id: null, counterparty: null, description: "Mensalidade", end_month: null, account_id: null, method: null, notes: null, paused: false, ...body, created_by: user.id, created_at: now(), updated_at: now() };
        const problem = guardContract(k);
        if (problem) return problem;
        contracts.push(k); log(table, k.id, "criou", user, null, { ...k });
        return [{ ...k }];
      }
      if (method === "PATCH") {
        if (extra(body, CONTRACT_COLS.filter((c) => c !== "client_id" && c !== "direction"))) return denied(table);
        if (!manages(user)) return [];
        const k = contracts.find((x) => matches(x, params));
        if (!k) return [];
        const next = { ...k, ...body };
        const problem = guardContract(next);
        if (problem) return problem;
        const before = { ...k }; Object.assign(k, next, { updated_at: now() }); log(table, k.id, "alterou", user, before, { ...k });
        return [{ ...k }];
      }
    }
    if (table === "fin_installment_groups") {
      if (method === "GET") return list(groups);
      return denied(table);
    }
    if (table === "fin_installment_summary" && method === "GET") return list(groups.map(summary)).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    if (table === "fin_audit") {
      if (method === "GET") return list(audit).sort((a, b) => b.id - a.id);
      return denied(table);
    }
    return json(405, { message: "Method not allowed" });
  }

  return { hardDelete, route, tables: ["fin_settings", "fin_accounts", "fin_account_balances", "fin_categories", "fin_entries", "fin_entries_view", "fin_settlements", "fin_audit", "fin_goals", "fin_goal_progress", "fin_year_revenue", "fin_contracts",
    "fin_installment_groups", "fin_installment_summary"],
    generateMonthly, rpcs, groups, entries, settlements, accounts, categories, audit, settings, goals, contracts };
}
