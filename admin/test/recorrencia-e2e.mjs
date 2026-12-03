/* Teste de ponta a ponta: despesas recorrentes e parceladas no financeiro (dez/2026).
   - Recorrente "até dezembro do ano que vem": todos os meses aparecem (antes só os 2 primeiros)
   - Lançamento novo em outro mês: a lista vai para o mês onde ele caiu
   - Excluir lançamento de recorrência: só este mês / deste mês em diante / todos os meses
   - Excluir parcela de parcelamento quitado: só esta / o parcelamento inteiro
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs node admin/test/recorrencia-e2e.mjs */

import assert from "node:assert/strict";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";
import { todayBR, shiftMonth, monthTitle } from "../../site/admin/js/domain/finance.js";

const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5751;
const ORIGIN = `http://localhost:${PORT}`;
const store = createMemoryStore();
const fake = createFakeSupabase({ store, publishableKey: SUPABASE_PUBLISHABLE_KEY });
const F = fake.finance;
fake.addUser("admdg-teste", "Senha-de-teste-123", { name: "Bruna Admin" });
const month = todayBR().slice(0, 7);
const decNext = `${Number(month.slice(0, 4)) + 1}-12`;
const monthsBetween = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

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
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "pt-BR" });
await context.route(`${SUPABASE_URL}/**`, async (route) => {
  const req = route.request();
  const a = await fake.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData(), bodyBuffer: req.postDataBuffer() });
  return a === "abort" ? route.abort("failed") : route.fulfill(a);
});
const admin = await context.newPage();
admin.setDefaultTimeout(8000);
admin.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) consoleErrors.push(m.text()); });
admin.on("pageerror", (e) => consoleErrors.push(e.message));
await admin.goto(`${ORIGIN}/admin/`);
await admin.fill('#login-form [name="username"]', "admdg-teste");
await admin.fill('#login-form [name="password"]', "Senha-de-teste-123");
await admin.click("#login-form [type=submit]");
await admin.waitForSelector("#app:not([hidden])");

const go = async (hash) => {
  await admin.evaluate((h) => { location.hash = h; }, hash);
  const ym = new URLSearchParams(hash.split("?")[1] || "").get("mes");
  if (ym) await admin.waitForFunction((t) => document.querySelector("#view-financeiro [data-fin-month-label]")?.textContent === t, monthTitle(ym));
  await admin.waitForTimeout(200);
  await admin.waitForSelector('#fin-list[aria-busy="false"]');
};
const listText = async () => (await admin.textContent("#fin-list")).replace(/\s+/g, " ");
const cat = () => F.categories.find((c) => c.name === "Ferramentas e assinaturas").id;
async function newRecurring(description, amount, start, end) {
  await admin.click('[data-fin-new="despesa"]');
  await admin.waitForSelector("#fin-modal[open]");
  await admin.click('.fin-kind__opt:has(input[value="recorrente"])');
  await admin.fill('#fin-modal [name="description"]', description);
  await admin.fill('#fin-modal [name="amount"]', amount);
  await admin.fill('#fin-modal [name="due_day"]', "10");
  await admin.selectOption('#fin-modal [name="category_id"]', { label: "Ferramentas e assinaturas" });
  await admin.fill('#fin-modal [name="start_month"]', start);
  if (end) await admin.fill('#fin-modal [name="end_month"]', end);
  await admin.click("#fin-modal [type=submit]");
  await admin.waitForFunction(() => !document.querySelector("#fin-modal").open);
  await admin.waitForSelector('#fin-list[aria-busy="false"]');
}
async function openRow(description, ym) {
  await go(`#/despesas?mes=${ym}`);
  await admin.click(`#fin-list .fin-row:has-text("${description}")`);
  await admin.waitForSelector("#fin-drawer[open] [data-fin-delete]");
}
async function deleteWithScope(scope) {
  await admin.click("#fin-drawer [data-fin-delete]");
  await admin.waitForSelector("#delete-scope-modal[open]");
  await admin.click(`#delete-scope-modal .scope-opt:has(input[value="${scope}"])`);
  await admin.click("#delete-scope-modal [data-scope-ok]");
  await admin.waitForSelector("#bulk-delete-modal[open]");
  await admin.fill('#bulk-delete-modal [name="word"]', "EXCLUIR");
  await admin.click("#bulk-delete-modal [data-bulk-delete-ok]");
  await admin.waitForSelector("#fin-drawer:not([open])", { state: "attached" });
  await admin.waitForSelector('#fin-list[aria-busy="false"]');
}
const months = (description) => F.entries.filter((e) => e.description === description).map((e) => e.competence_date.slice(0, 7)).sort();

await step("Recorrente até dezembro do ano que vem: todos os meses aparecem nos filtros", async () => {
  await go("#/despesas");
  await newRecurring("Software de edição", "99,90", month, decNext);
  const got = months("Software de edição");
  assert.equal(got.length, monthsBetween(month, decNext) + 1, `um por mês até ${decNext}`);
  assert.equal(got.at(-1), decNext);
  for (const ym of [shiftMonth(month, 1), shiftMonth(month, 6), decNext]) {
    await go(`#/despesas?mes=${ym}`);
    assert.match(await listText(), /Software de edição/, `aparece em ${ym}`);
  }
  await go(`#/despesas?mes=${shiftMonth(decNext, 1)}`);
  assert.doesNotMatch(await listText(), /Software de edição/, "depois do fim não aparece");
});

await step("Sem data para acabar: 12 meses à frente", async () => {
  await go("#/despesas");
  await newRecurring("Hospedagem do site", "50,00", month, "");
  assert.equal(months("Hospedagem do site").length, 12);
  await go(`#/despesas?mes=${shiftMonth(month, 11)}`);
  assert.match(await listText(), /Hospedagem do site/);
});

await step("Recorrente que começa no futuro: a lista vai para o mês onde ela caiu", async () => {
  await go("#/despesas");
  const start = shiftMonth(month, 2);
  await newRecurring("Contador", "300,00", start, shiftMonth(month, 4));
  await admin.waitForFunction((ym) => new URLSearchParams(location.hash.split("?")[1]).get("mes") === ym, start);
  assert.match(await listText(), /Contador/, "já mostra o mês de início");
  assert.deepEqual(months("Contador"), [start, shiftMonth(month, 3), shiftMonth(month, 4)]);
});

await step("Excluir recorrente: escolher só este mês, daqui em diante ou todos", async () => {
  await openRow("Hospedagem do site", shiftMonth(month, 2));
  await admin.click("#fin-drawer [data-fin-delete]");
  await admin.waitForSelector("#delete-scope-modal[open]");
  const labels = await admin.$$eval("#delete-scope-modal .scope-opt b", (n) => n.map((x) => x.textContent));
  assert.equal(labels.length, 3);
  assert.match(labels[0], /^Só /); assert.match(labels[1], /em diante$/); assert.equal(labels[2], "Todos os meses");
  await admin.click("#delete-scope-modal [data-scope-cancel]");
  await admin.waitForSelector("#delete-scope-modal:not([open])", { state: "attached" });
  assert.equal(months("Hospedagem do site").length, 12, "cancelar não apaga nada");
  await admin.keyboard.press("Escape");
  await openRow("Hospedagem do site", shiftMonth(month, 2));
  await deleteWithScope("este");
  assert.equal(months("Hospedagem do site").length, 11, "só este mês");
  assert.ok(!months("Hospedagem do site").includes(shiftMonth(month, 2)));
});

await step("Deste mês em diante: encerra a recorrência e mantém os anteriores", async () => {
  await openRow("Software de edição", shiftMonth(month, 3));
  await deleteWithScope("daqui");
  assert.deepEqual(months("Software de edição"), [month, shiftMonth(month, 1), shiftMonth(month, 2)]);
  const k = F.contracts.find((c) => c.description === "Software de edição");
  assert.equal(k.end_month.slice(0, 7), shiftMonth(month, 2), "a recorrência termina no mês anterior");
});

await step("Todos os meses: some a recorrência inteira, inclusive o mês já pago", async () => {
  const e = F.entries.find((x) => x.description === "Software de edição" && x.competence_date.startsWith(month));
  F.settlements.push({ id: crypto.randomUUID(), entry_id: e.id, account_id: F.accounts[0].id, amount_cents: e.amount_cents, paid_on: todayBR(), method: "pix", notes: null, voided_at: null, voided_by: null, void_reason: null, request_id: crypto.randomUUID(), created_by: null, created_at: new Date().toISOString() });
  await openRow("Software de edição", shiftMonth(month, 1));
  await deleteWithScope("todos");
  assert.equal(months("Software de edição").length, 0);
  assert.ok(!F.contracts.some((c) => c.description === "Software de edição"));
  await admin.evaluate(() => { location.hash = "#/contratos"; });
  await admin.waitForSelector("#fin-recurring .fin-mrow, #fin-recurring .fin-goals__empty");
  assert.doesNotMatch(await admin.textContent("#fin-recurring"), /Software de edição/);
});

await step("Parcelamento quitado: excluir o parcelamento inteiro a partir de uma parcela", async () => {
  const r = await admin.evaluate(async ({ url, key, body }) => {
    let token = null;
    for (const k of Object.keys(localStorage)) { try { const v = JSON.parse(localStorage.getItem(k)); if (v?.access_token) token = v.access_token; } catch { /* outra */ } }
    const res = await fetch(`${url}/rest/v1/rpc/fin_create_installments`, { method: "POST", body: JSON.stringify(body), headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
    return res.status;
  }, { url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY, body: { p_direction: "despesa", p_description: "Câmera nova", p_category: cat(), p_mode: "total", p_amount_cents: 300000, p_count: 3, p_first_due: `${month}-15`, p_method: "pix", p_request: crypto.randomUUID() } });
  assert.ok(r < 300, `criou o parcelamento (${r})`);
  for (const e of F.entries.filter((x) => x.description === "Câmera nova")) F.settlements.push({ id: crypto.randomUUID(), entry_id: e.id, account_id: F.accounts[0].id, amount_cents: e.amount_cents, paid_on: todayBR(), method: "pix", notes: null, voided_at: null, voided_by: null, void_reason: null, request_id: crypto.randomUUID(), created_by: null, created_at: new Date().toISOString() });
  await openRow("Câmera nova", shiftMonth(month, 1));
  await admin.click("#fin-drawer [data-fin-delete]");
  await admin.waitForSelector("#delete-scope-modal[open]");
  const labels = await admin.$$eval("#delete-scope-modal .scope-opt b", (n) => n.map((x) => x.textContent));
  assert.deepEqual(labels, ["Só a parcela 2/3", "O parcelamento inteiro"], JSON.stringify(labels));
  await admin.click("#delete-scope-modal [data-scope-cancel]");
  await admin.waitForSelector("#delete-scope-modal:not([open])", { state: "attached" });
  await deleteWithScope("todos");
  assert.equal(F.entries.filter((x) => x.description === "Câmera nova").length, 0, "todas as parcelas, mesmo pagas");
  assert.ok(!F.groups.some((g) => g.description === "Câmera nova"), "o parcelamento some");
});

await step("Lançamento avulso continua com a exclusão simples (duas confirmações)", async () => {
  const before = F.entries.length;
  await admin.keyboard.press("Escape");
  await go(`#/despesas?mes=${month}`);
  await admin.click('[data-fin-new="despesa"]');
  await admin.waitForSelector("#fin-modal[open]");
  await admin.fill('#fin-modal [name="description"]', "Almoço com cliente");
  await admin.fill('#fin-modal [name="amount"]', "80,00");
  await admin.selectOption('#fin-modal [name="category_id"]', { label: "Ferramentas e assinaturas" });
  await admin.fill('#fin-modal [name="due_date"]', `${shiftMonth(month, 1)}-05`);
  await admin.click("#fin-modal [type=submit]");
  await admin.waitForFunction(() => !document.querySelector("#fin-modal").open);
  await admin.waitForFunction((ym) => new URLSearchParams(location.hash.split("?")[1]).get("mes") === ym, shiftMonth(month, 1));
  await admin.waitForSelector('#fin-list .fin-row:has-text("Almoço com cliente")');
  assert.equal(F.entries.length, before + 1);
  await admin.click('#fin-list .fin-row:has-text("Almoço com cliente")');
  await admin.waitForSelector("#fin-drawer[open] [data-fin-delete]");
  await admin.click("#fin-drawer [data-fin-delete]");
  await admin.waitForSelector("#confirm-modal[open]");
  await admin.click('#confirm-modal [data-confirm="ok"]');
  await admin.waitForSelector("#bulk-delete-modal[open]");
  await admin.fill('#bulk-delete-modal [name="word"]', "EXCLUIR");
  await admin.click("#bulk-delete-modal [data-bulk-delete-ok]");
  await admin.waitForFunction(() => !document.querySelector("#fin-drawer").open);
  assert.equal(F.entries.length, before);
});


await step("Caixinha marcada num recorrente + Excluir da barra: pergunta e apaga de todos os meses", async () => {
  await admin.keyboard.press("Escape");
  await go(`#/despesas?mes=${month}`);
  await newRecurring("Claude Pro", "110,00", month, "");
  await go(`#/despesas?mes=${shiftMonth(month, 1)}`);
  const id = F.entries.find((e) => e.description === "Claude Pro" && e.competence_date.startsWith(shiftMonth(month, 1))).id;
  await admin.check(`[data-pick-fin="${id}"]`);
  await admin.click('[data-bulk-scope="fin"] [data-bulk-del]');
  await admin.waitForSelector("#delete-scope-modal[open]");
  assert.equal(await admin.locator("#delete-scope-modal .scope-opt").count(), 3, "só este / daqui em diante / todos");
  await admin.click('#delete-scope-modal .scope-opt:has(input[value="todos"])');
  await admin.click("#delete-scope-modal [data-scope-ok]");
  await admin.waitForSelector("#bulk-delete-modal[open]");
  await admin.fill('#bulk-delete-modal [name="word"]', "EXCLUIR");
  await admin.click("#bulk-delete-modal [data-bulk-delete-ok]");
  await admin.waitForFunction(() => !document.querySelector("#bulk-delete-modal").open);
  await admin.waitForSelector('#fin-list[aria-busy="false"]');
  assert.equal(months("Claude Pro").length, 0, "sumiu de todos os meses");
  assert.ok(!F.contracts.some((c) => c.description === "Claude Pro"));
  for (const ym of [month, shiftMonth(month, 5)]) { await go(`#/despesas?mes=${ym}`); assert.doesNotMatch(await listText(), /Claude Pro/); }
});

await step("Vários marcados (recorrente + avulso): escolher só os marcados ou as séries inteiras", async () => {
  await go(`#/despesas?mes=${month}`);
  await newRecurring("Canva", "35,00", month, "");
  await go(`#/despesas?mes=${month}`);
  const canva = F.entries.find((e) => e.description === "Canva" && e.competence_date.startsWith(month)).id;
  const hosp = F.entries.find((e) => e.description === "Hospedagem do site" && e.competence_date.startsWith(month)).id;
  await admin.check(`[data-pick-fin="${canva}"]`);
  await admin.check(`[data-pick-fin="${hosp}"]`);
  await admin.click('[data-bulk-scope="fin"] [data-bulk-del]');
  await admin.waitForSelector("#delete-scope-modal[open]");
  assert.equal(await admin.locator("#delete-scope-modal .scope-opt").count(), 2);
  await admin.click('#delete-scope-modal .scope-opt:has(input[value="todos"])');
  await admin.click("#delete-scope-modal [data-scope-ok]");
  await admin.waitForSelector("#bulk-delete-modal[open]");
  await admin.fill('#bulk-delete-modal [name="word"]', "EXCLUIR");
  await admin.click("#bulk-delete-modal [data-bulk-delete-ok]");
  await admin.waitForFunction(() => !document.querySelector("#bulk-delete-modal").open);
  await admin.waitForSelector('#fin-list[aria-busy="false"]');
  assert.equal(months("Canva").length, 0);
  assert.equal(months("Hospedagem do site").length, 0);
});

await step("Sem erros no console", async () => { assert.deepEqual(consoleErrors, []); });

await browser.close(); server.close();
console.log(`\n${results.filter((r) => r.startsWith("✔")).length}/${results.length} passos ok`);
