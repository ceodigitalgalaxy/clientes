/* Teste de ponta a ponta: painel novo (menu lateral, CRM, parcelamentos,
   recorrências, Dashboard, calendário de pagamentos e avisos).
   - Cadastro de cliente com etapa e mensalidade gera as cobranças em Entradas
   - Kanban muda a etapa (encerrado = inativo)
   - Ficha: linha do tempo e arquivo do contrato
   - Parcelado: 3x de R$ 1.000,00 com os centavos na última; marcar como pago;
     editar as próximas; quitar; excluir (cancelar) as parcelas em aberto
   - Despesa recorrente; Dashboard e avisos com "Cobrar no WhatsApp"
   - Tema escuro e menu recolhido ficam salvos; celular com menu em gaveta
   - Sócio (acesso "ver") só consulta; colaboradora sem acesso não vê o financeiro
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs node admin/test/painel-e2e.mjs */

import assert from "node:assert/strict";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";
import { todayBR, monthDue } from "../../site/admin/js/domain/finance.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5743;
const ORIGIN = `http://localhost:${PORT}`;
const store = createMemoryStore();
const fake = createFakeSupabase({ store, publishableKey: SUPABASE_PUBLISHABLE_KEY });
const antigo = await store.createClient({ name: "Cliente Antigo", slug: "cliente-antigo", active: false });
fake.addUser("admdg-teste", "Senha-de-teste-123", { name: "Bruna Admin" });
fake.addUser("socio.teste", "Senha-do-Socio-123", { name: "Sócio Teste", profile: { role: "colaborador", all_clients: true, client_ids: [], edit_scope: "todos", can_send_approval: false, finance_access: "ver" } });
fake.addUser("ana.design", "Senha-da-Ana-123", { name: "Ana Designer", profile: { role: "colaborador", all_clients: true, client_ids: [], edit_scope: "atribuidos", can_send_approval: false } });

const server = createPreviewServer({ port: PORT });
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
const results = [];
const consoleErrors = [];
const step = async (label, fn) => {
  try { await fn(); results.push(`✔ ${label}`); }
  catch (error) { results.push(`✘ ${label}: ${error.message.split("\n").slice(0, 4).join(" | ")}`); process.exitCode = 1; }
  console.log(results.at(-1));
};
const browser = await chromium.launch();
async function login(user, pass, options = { viewport: { width: 1440, height: 900 } }) {
  const context = await browser.newContext(options);
  await context.route(`${SUPABASE_URL}/**`, async (route) => {
    const req = route.request();
    const a = await fake.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData(), bodyBuffer: req.postDataBuffer() });
    return a === "abort" ? route.abort("failed") : route.fulfill(a);
  });
  const p = await context.newPage();
  p.setDefaultTimeout(8000);
  p.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) consoleErrors.push(`${user}: ${m.text()}`); });
  p.on("pageerror", (e) => consoleErrors.push(`${user}: ${e.message}`));
  await p.goto(`${ORIGIN}/admin/`);
  await p.fill('#login-form [name="username"]', user);
  await p.fill('#login-form [name="password"]', pass);
  await p.click("#login-form [type=submit]");
  await p.waitForSelector("#app:not([hidden])");
  return p;
}
const go = async (p, hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(300); };
const today = todayBR();
const month = today.slice(0, 7);
const F = fake.finance;

const admin = await login("admdg-teste", "Senha-de-teste-123");

await step("Abre na Rotina; o Dashboard fica em Gestão, com o menu lateral e a busca no topo", async () => {
  await admin.waitForFunction(() => location.hash === "#/inicio");
  await admin.click('.admin-nav [data-route="dashboard"]');
  await admin.waitForSelector('.admin-nav [data-route="dashboard"][aria-current="page"]');
  assert.equal(await admin.isVisible(".sidebar .admin-nav"), true);
  assert.equal(await admin.isVisible(".topbar__search"), true);
  assert.match(await admin.textContent("#dashboard"), /Faturamento do mês/);
});

await step("Cliente antigo (inativo) virou etapa Encerrado no CRM", async () => {
  await go(admin, "#/clientes");
  await admin.waitForSelector(".crm-table");
  assert.match(await admin.textContent(`[data-client-row="${antigo.id}"]`), /Encerrado/);
});

let padaria;
await step("Cadastrar cliente com etapa, contatos, serviços e mensalidade gera as cobranças em Entradas", async () => {
  await admin.click('#view-clientes [data-action="new-client"]');
  const m = "#client-modal";
  await admin.fill(`${m} [name="name"]`, "Padaria Central");
  await admin.selectOption(`${m} [name="stage"]`, "ativo");
  await admin.fill(`${m} [name="contact_name"]`, "Ana Souza");
  await admin.fill(`${m} [name="whatsapp"]`, "(19) 98765-4321");
  await admin.fill(`${m} [name="instagram"]`, "@padariacentral");
  await admin.fill(`${m} [name="document"]`, "12.345.678/0001-99");
  await admin.fill(`${m} [name="city"]`, "Campinas");
  await admin.click(`${m} .check-chip:has(input[value="Tráfego pago"])`);
  await admin.fill(`${m} [name="monthly_value"]`, "1.500,00");
  await admin.fill(`${m} [name="due_day"]`, "31");
  await admin.selectOption(`${m} [name="payment_method"]`, "pix");
  await admin.click(`${m} [type=submit]`);
  await admin.waitForFunction(() => !document.querySelector("#client-modal").open);
  padaria = (await store.listClients()).find((c) => c.slug === "padaria-central");
  assert.equal(padaria.stage, "ativo");
  assert.equal(padaria.whatsapp, "19987654321");
  assert.equal(padaria.instagram, "padariacentral");
  assert.equal(padaria.document, "12345678000199");
  assert.deepEqual(padaria.services, ["Tráfego pago"]);
  const k = F.contracts.find((c) => c.client_id === padaria.id);
  assert.equal(k.amount_cents, 150000);
  assert.equal(k.due_day, 31);
  const gen = F.entries.filter((e) => e.contract_id === k.id).map((e) => e.due_date).sort();
  assert.equal(gen.length, 12, "sem fim: 12 meses à frente");
  assert.equal(gen[0], `${month}-${String(new Date(Date.UTC(...month.split("-").map(Number), 0)).getUTCDate()).padStart(2, "0")}`, "dia 31 vira o último dia do mês");
  await admin.waitForSelector(`[data-client-row="${padaria.id}"] .pay-chip`);
});

await step("Filtros: etapa e inadimplência", async () => {
  await admin.selectOption("#crm-filters [name=stage]", "encerrado");
  await admin.waitForFunction(() => document.querySelectorAll("[data-client-row]").length === 1);
  await admin.click("#crm-filters [type=reset]");
  await admin.waitForFunction(() => document.querySelectorAll("[data-client-row]").length === 2);
  await admin.selectOption("#crm-filters [name=pay]", "atrasado");
  await admin.waitForSelector("#clients-list .state, #clients-list [class*=state]");
  await admin.click("#crm-filters [type=reset]");
});

await step("Kanban: mover para Pausado e depois Encerrado (inativo)", async () => {
  await admin.click('[data-crm-mode="kanban"]');
  await admin.waitForSelector(".crm-kanban");
  await admin.selectOption(`[data-move="${padaria.id}"]`, "pausado");
  await admin.waitForFunction((id) => document.querySelector(`.kcol[data-stage="pausado"] [data-drag="${id}"]`), padaria.id);
  assert.equal((await store.getClient(padaria.id)).stage, "pausado");
  await admin.selectOption(`[data-move="${padaria.id}"]`, "encerrado");
  await admin.waitForFunction((id) => document.querySelector(`.kcol[data-stage="encerrado"] [data-drag="${id}"]`), padaria.id);
  assert.equal((await store.getClient(padaria.id)).active, false);
  await admin.selectOption(`[data-move="${padaria.id}"]`, "ativo");
  await admin.waitForFunction((id) => document.querySelector(`.kcol[data-stage="ativo"] [data-drag="${id}"]`), padaria.id);
  assert.equal((await store.getClient(padaria.id)).active, true);
  await admin.click('[data-crm-mode="lista"]');
});

await step("Ficha: resumo com próximo pagamento; histórico e arquivo do contrato", async () => {
  await go(admin, `#/cliente?id=${padaria.id}`);
  await admin.waitForSelector(".crm-next .pay-chip");
  assert.match(await admin.textContent(".crm-next"), /R\$\s1\.500,00/);
  await admin.click('[data-crm-tab="historico"]');
  await admin.selectOption("[data-crm-note] [name=kind]", "reuniao");
  await admin.fill("[data-crm-note] [name=body]", "Kickoff: combinamos 3 posts por semana.");
  await admin.click("[data-crm-note] [type=submit]");
  await admin.waitForSelector(".timeline__item--reuniao");
  assert.match(await admin.textContent(".timeline"), /Bruna Admin.*Kickoff/s);
  await admin.click('[data-crm-tab="arquivos"]');
  await admin.selectOption("[data-crm-upload] [name=kind]", "contrato");
  await admin.setInputFiles("[data-crm-upload] input[type=file]", { name: "contrato.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 teste") });
  await admin.waitForSelector(".file-item");
  assert.match(await admin.textContent(".file-list"), /contrato\.pdf.*Contrato/s);
  await admin.click('[data-crm-tab="financeiro"]');
  await admin.waitForSelector("[data-crm-panel] .fin-sums");
  assert.match(await admin.textContent("[data-crm-panel]"), /Total já pago/);
});

await step("Entrada parcelada: 3x de R$ 1.000,00 com os centavos na última e rótulo Parcela 2/3", async () => {
  await go(admin, "#/entradas");
  await admin.click('[data-fin-new="receita"]');
  await admin.click('.fin-kind__opt:has(input[value="parcelado"])');
  await admin.fill('#fin-modal [name="description"]', "Site institucional");
  await admin.fill('#fin-modal [name="amount"]', "1.000,00");
  await admin.fill('#fin-modal [name="count"]', "3");
  await admin.fill('#fin-modal [name="due_date"]', `${month}-31`.replace(/-31$/, "-28"));
  await admin.selectOption('#fin-modal [name="category_id"]', { label: "Projeto avulso" });
  await admin.selectOption('#fin-modal [name="client_id"]', padaria.id);
  await admin.waitForSelector("#fin-modal .fin-preview");
  assert.match(await admin.textContent("#fin-modal .fin-preview"), /3 parcelas · total R\$\s1\.000,00/);
  await admin.click("#fin-modal [type=submit]");
  await admin.waitForFunction(() => !document.querySelector("#fin-modal").open);
  const rows = F.entries.filter((e) => e.installment_group_id).sort((a, b) => a.installment_number - b.installment_number);
  assert.deepEqual(rows.map((e) => e.amount_cents), [33333, 33333, 33334]);
  assert.deepEqual(rows.map((e) => e.due_date.slice(0, 7)), [0, 1, 2].map((i) => monthDue(`${month}-01`, i).slice(0, 7)));
  await admin.waitForSelector("#fin-list .fin-row__meta >> text=/Parcela 1\\/3/");
});

await step("Marcar como pago na linha; editar as próximas; quitar o resto", async () => {
  const first = F.entries.find((e) => e.installment_group_id && e.installment_number === 1);
  await admin.click(`[data-fin-quickpay="${first.id}"]`);
  await admin.waitForFunction((id) => !document.querySelector(`[data-fin-quickpay="${id}"]`), first.id);
  assert.equal(F.settlements.filter((s) => s.entry_id === first.id && !s.voided_at).reduce((t, s) => t + s.amount_cents, 0), 33333);
  await go(admin, "#/parcelamentos");
  await admin.click("[data-inst-open]");
  await admin.waitForSelector(".inst-rows");
  await admin.click("[data-inst-edit-next]");
  await admin.selectOption('#fin-modal [name="from"]', "2");
  await admin.fill('#fin-modal [name="amount"]', "400,00");
  await admin.click("#fin-modal [type=submit]");
  await admin.waitForFunction(() => !document.querySelector("#fin-modal").open);
  const g = F.entries.filter((e) => e.installment_group_id).sort((a, b) => a.installment_number - b.installment_number);
  assert.deepEqual(g.map((e) => e.amount_cents), [33333, 40000, 40000], "só as não pagas mudam");
  await admin.waitForSelector("[data-inst-payoff]");
  await admin.click("[data-inst-payoff]");
  await admin.click("#fin-modal [type=submit]");
  await admin.waitForFunction(() => !document.querySelector("#fin-modal").open);
  assert.equal(F.settlements.filter((s) => !s.voided_at && g.some((e) => e.id === s.entry_id)).length, 3);
  await admin.keyboard.press("Escape");
});

await step("Despesa parcelada e \"Excluir parcelas\" cancela as em aberto (com motivo)", async () => {
  await go(admin, "#/despesas");
  await admin.click('[data-fin-new="despesa"]');
  await admin.click('.fin-kind__opt:has(input[value="parcelado"])');
  await admin.fill('#fin-modal [name="description"]', "Notebook");
  await admin.check('#fin-modal [name="mode"][value="parcela"]', { force: true });
  await admin.fill('#fin-modal [name="amount"]', "500,00");
  await admin.fill('#fin-modal [name="count"]', "12");
  await admin.selectOption('#fin-modal [name="category_id"]', { label: "Equipamentos" });
  await admin.click("#fin-modal [type=submit]");
  await admin.waitForFunction(() => !document.querySelector("#fin-modal").open);
  const group = F.groups.find((x) => x.description === "Notebook");
  assert.equal(group.total_cents, 600000);
  await go(admin, "#/parcelamentos");
  await admin.click(`[data-inst-open="${group.id}"]`);
  await admin.click("[data-inst-delete]");
  await admin.click('#confirm-modal [data-confirm="ok"]');
  await admin.fill("#bulk-delete-modal [name=word]", "EXCLUIR");
  await admin.click("[data-bulk-delete-ok]");
  await admin.waitForFunction(() => !document.querySelector("#fin-drawer").open);
  assert.equal(F.entries.filter((e) => e.installment_group_id === group.id).length, 0, "parcelas apagadas de vez");
  assert.equal(F.groups.some((g) => g.id === group.id), false);
});

await step("Despesa recorrente: lança 12 meses à frente; aparece em Contratos", async () => {
  await go(admin, "#/despesas");
  await admin.click('[data-fin-new="despesa"]');
  await admin.click('.fin-kind__opt:has(input[value="recorrente"])');
  await admin.fill('#fin-modal [name="description"]', "Canva Pro");
  await admin.fill('#fin-modal [name="amount"]', "34,90");
  await admin.fill('#fin-modal [name="due_day"]', "12");
  await admin.selectOption('#fin-modal [name="category_id"]', { label: "Ferramentas e assinaturas" });
  await admin.click("#fin-modal [type=submit]");
  await admin.waitForFunction(() => !document.querySelector("#fin-modal").open);
  const k = F.contracts.find((c) => c.direction === "despesa");
  assert.equal(F.entries.filter((e) => e.contract_id === k.id).length, 12, "sem fim: 12 meses à frente");
  await go(admin, "#/contratos");
  await admin.waitForSelector("#fin-recurring .fin-mrow");
  assert.match(await admin.textContent("#fin-recurring"), /Canva Pro/);
  assert.match(await admin.textContent("#fin-recurring"), /Padaria Central/);
});

await step("Atrasado: Dashboard e o sino mostram, com \"Cobrar no WhatsApp\" e a mensagem pronta", async () => {
  // Cobrança vencida (lançada direto, como se viesse do mês passado)
  const cat = F.categories.find((c) => c.name === "Outras receitas");
  F.entries.push({ id: crypto.randomUUID(), direction: "receita", description: "Ajuste de campanha", amount_cents: 25000, category_id: cat.id, account_id: null, client_id: padaria.id, revenue_kind: "avulsa",
    counterparty: null, competence_date: `${monthDue(`${month}-01`, -1).slice(0, 7)}-01`, due_date: `${monthDue(`${month}-01`, -1).slice(0, 7)}-05`, confirmed: true, invoice_number: null, notes: null,
    cancelled_at: null, cancelled_by: null, cancel_reason: null, request_id: crypto.randomUUID(), contract_id: null, method: "pix", installment_group_id: null, installment_number: null, installment_total: null,
    version: 1, created_by: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  await go(admin, "#/dashboard");
  await admin.waitForSelector(".dash-late.has-late");
  const wa = await admin.getAttribute(".dash-late a[href^='https://wa.me/']", "href");
  assert.match(wa, /^https:\/\/wa\.me\/5519987654321\?text=/);
  assert.match(decodeURIComponent(wa), /Olá Ana Souza, tudo bem\? Passando para lembrar do pagamento de R\$\s250,00 com vencimento em \d{2}\/\d{2}\/\d{4}\./);
  await admin.reload(); await admin.waitForSelector("#app:not([hidden])");
  await admin.click('[data-action="toggle-inbox"]');
  await admin.waitForSelector(".inbox__pay--late");
  assert.match(await admin.textContent("#inbox"), /Cobrança atrasada/);
  assert.equal(await admin.isVisible("#inbox .inbox__wa"), true);
  await admin.click('[data-action="toggle-inbox"]');
});

await step("Calendário de pagamentos: clicar no dia lista o que vence", async () => {
  await go(admin, "#/pagamentos");
  const due = F.entries.find((e) => e.contract_id && e.direction === "receita" && e.due_date.slice(0, 7) === month).due_date;
  await admin.click(`[data-paycal-day="${due}"]`);
  await admin.waitForSelector(".paycal__day .fin-row");
  assert.match(await admin.textContent(".paycal__day"), /Mensalidade/);
});

await step("Busca global acha lançamento e cliente", async () => {
  await admin.click('[data-action="quick-search"]');
  await admin.fill("[data-search-input]", "canva");
  await admin.waitForSelector(".qs__group-title >> text=Lançamentos");
  await admin.keyboard.press("Escape");
  if (await admin.evaluate(() => document.querySelector("#search-modal").open)) await admin.keyboard.press("Escape");
  await admin.waitForFunction(() => !document.querySelector("#search-modal").open);
});

await step("Tema escuro e menu recolhido ficam salvos ao recarregar", async () => {
  await admin.click("[data-theme-toggle]");
  assert.equal(await admin.getAttribute("html", "data-theme"), "dark");
  await admin.click("[data-sidebar-collapse]");
  assert.match(await admin.getAttribute("html", "class"), /sidebar-collapsed/);
  await admin.reload(); await admin.waitForSelector("#app:not([hidden])");
  assert.equal(await admin.getAttribute("html", "data-theme"), "dark");
  assert.match(await admin.getAttribute("html", "class") || "", /sidebar-collapsed/);
  const w = await admin.$eval(".sidebar", (s) => s.getBoundingClientRect().width);
  assert.ok(w < 100, `menu recolhido: ${w}px`);
});

await step("Sócio (só consulta) vê o financeiro mas não cria; colaboradora sem acesso não vê", async () => {
  const socio = await login("socio.teste", "Senha-do-Socio-123");
  await socio.waitForFunction(() => location.hash === "#/inicio");
  await go(socio, "#/entradas");
  assert.equal(await socio.isVisible('[data-fin-new="receita"]'), false);
  assert.equal(await socio.isVisible("[data-fin-quickpay]"), false);
  await socio.context().close();
  const ana = await login("ana.design", "Senha-da-Ana-123");
  await ana.waitForFunction(() => location.hash === "#/inicio");
  for (const r of ["dashboard", "financeiro", "pagamentos", "relatorios", "clientes"]) assert.equal(await ana.isVisible(`.admin-nav [data-route="${r}"]`), false, r);
  await go(ana, "#/entradas");
  await ana.waitForFunction(() => location.hash === "#/inicio");
  await ana.click('[data-action="toggle-inbox"]');
  assert.equal(await ana.isVisible(".inbox__pay"), false, "sem avisos de pagamento");
  await ana.context().close();
});

await step("Celular: menu em gaveta (☰), sem rolagem para o lado", async () => {
  const phone = await login("admdg-teste", "Senha-de-teste-123", { ...devices["iPhone 13"] });
  assert.equal(await phone.isVisible(".sidebar .admin-nav__link"), false);
  await phone.click("[data-sidebar-open]");
  await phone.waitForSelector("body.sidebar-open");
  await phone.click('.admin-nav [data-route="clientes"]');
  await phone.waitForFunction(() => location.hash.startsWith("#/clientes") && !document.body.classList.contains("sidebar-open"));
  for (const h of ["#/dashboard", "#/clientes", `#/cliente?id=${padaria.id}`, "#/financeiro", "#/parcelamentos", "#/pagamentos", "#/relatorios", "#/configuracoes"]) {
    await go(phone, h); await phone.waitForTimeout(400);
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, `rolagem lateral em ${h}`);
  }
  await phone.context().close();
});

await step("Sem erros no console", async () => { assert.deepEqual(consoleErrors, []); });

await browser.close();
server.close();
console.log(`\n${results.filter((r) => r.startsWith("✔")).length}/${results.length} passos ok`);
