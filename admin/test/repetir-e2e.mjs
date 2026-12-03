/* Teste de ponta a ponta: demandas e posts recorrentes ("carrossel toda sexta") — dez/2026.
   - Nova demanda → Repetir → toda sexta por 4 semanas: 4 demandas, mesma série, todas sexta
   - Repetir em datas escolhidas
   - Erros: sem dia da semana / período sem nenhuma sexta → nada é criado
   - Novo conteúdo → Repetir: um post por data no calendário (+ demanda de produção de cada um)
   - Excluir: "só esta", "esta e as próximas" ou "todas da série"
   - Celular: o bloco cabe na tela
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs node admin/test/repetir-e2e.mjs */

import assert from "node:assert/strict";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";
import { addDays, weekdayOf } from "../../site/admin/js/domain/recurrence.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5752;
const ORIGIN = `http://localhost:${PORT}`;
const store = createMemoryStore();
const fake = createFakeSupabase({ store, publishableKey: SUPABASE_PUBLISHABLE_KEY });
const padaria = await store.createClient({ name: "Padaria Central", slug: "padaria-central", active: true });
fake.addUser("admdg-teste", "Senha-de-teste-123", { name: "Bruna Admin" });
const SHOTS = process.env.SHOTS;

const d = new Date();
const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
let nextFriday = today; while (weekdayOf(nextFriday) !== 5) nextFriday = addDays(nextFriday, 1);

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
async function login(options) {
  const context = await browser.newContext({ locale: "pt-BR", ...options });
  await context.addInitScript(() => { try { localStorage.setItem("dg-painel-conteudos-modo", "lista"); } catch { /* sem armazenamento */ } });
  await context.route(`${SUPABASE_URL}/**`, async (route) => {
    const req = route.request();
    const a = await fake.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData(), bodyBuffer: req.postDataBuffer() });
    return a === "abort" ? route.abort("failed") : route.fulfill(a);
  });
  const p = await context.newPage();
  p.setDefaultTimeout(8000);
  p.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) consoleErrors.push(m.text()); });
  p.on("pageerror", (e) => consoleErrors.push(e.message));
  await p.goto(`${ORIGIN}/admin/`);
  await p.fill('#login-form [name="username"]', "admdg-teste");
  await p.fill('#login-form [name="password"]', "Senha-de-teste-123");
  await p.click("#login-form [type=submit]");
  await p.waitForSelector("#app:not([hidden])");
  return p;
}
const page = await login({ viewport: { width: 1440, height: 900 } });
const go = async (p, hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(400); };
const tasks = (title) => fake.tasks.all().filter((t) => t.title === title);
const dateOf = (t) => String(t.due_at || "").slice(0, 10);
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };

async function openNewTask(p, title) {
  await go(p, "#/gestao");
  await p.locator('[data-action="new-task"]:visible').first().click();
  await p.waitForSelector("#task-drawer[open] [data-task-new]");
  await p.fill("[data-task-new] [name=title]", title);
  await p.selectOption("[data-task-new] [name=client_id]", padaria.id);
}

await step("Nova demanda → Repetir toda sexta por 4 semanas: 4 demandas, todas sexta, mesma série", async () => {
  await openNewTask(page, "Carrossel semanal");
  await page.fill("[data-task-new] [name=due_date]", nextFriday);
  await page.check("[data-task-new] [data-repeat-toggle]");
  await page.waitForSelector("[data-task-new] [data-repeat-body]:not([hidden])");
  assert.equal(await page.inputValue("[data-task-new] [name=repeat_from]"), nextFriday, "começa na data do prazo");
  assert.equal(await page.isChecked('[data-task-new] [name=repeat_day][value="5"]'), true, "já marca o dia da semana do prazo (sexta)");
  await page.fill("[data-task-new] [name=repeat_until]", addDays(nextFriday, 21));
  await page.waitForFunction(() => /^4 demandas \(toda sexta\): /.test(document.querySelector("[data-task-new] [data-repeat-preview]").textContent));
  await shot(page, "repetir-demanda");
  await page.click("[data-task-new] .btn--primary[type=submit]");
  await page.waitForSelector("#task-drawer:not([open])", { state: "attached" });
  const made = tasks("Carrossel semanal");
  assert.equal(made.length, 4);
  assert.deepEqual(made.map(dateOf).sort(), [0, 7, 14, 21].map((n) => addDays(nextFriday, n)));
  assert.ok(made.every((t) => weekdayOf(dateOf(t)) === 5));
  assert.equal(new Set(made.map((t) => t.series_id)).size, 1, "mesma série");
  assert.ok(made[0].series_id);
  assert.ok(made.every((t) => t.client_id === padaria.id));
});

await step("Toda segunda e quinta: os dois dias marcados", async () => {
  await openNewTask(page, "Stories de bastidores");
  await page.check("[data-task-new] [data-repeat-toggle]");
  await page.fill("[data-task-new] [name=repeat_from]", "2027-01-04");
  await page.fill("[data-task-new] [name=repeat_until]", "2027-01-14");
  await page.locator("[data-task-new] .repeat__day").evaluateAll((labels) => labels.forEach((l) => { const i = l.querySelector("input"); if (i.checked) l.click(); }));
  await page.click('[data-task-new] .repeat__day:has(input[value="1"])');
  await page.click('[data-task-new] .repeat__day:has(input[value="4"])');
  await page.waitForFunction(() => /toda segunda e quinta/.test(document.querySelector("[data-task-new] [data-repeat-preview]").textContent));
  await page.click("[data-task-new] .btn--primary[type=submit]");
  await page.waitForSelector("#task-drawer:not([open])", { state: "attached" });
  assert.deepEqual(tasks("Stories de bastidores").map(dateOf).sort(), ["2027-01-04", "2027-01-07", "2027-01-11", "2027-01-14"]);
});

await step("Escolher as datas no calendário", async () => {
  await openNewTask(page, "Post de data comemorativa");
  await page.check("[data-task-new] [data-repeat-toggle]");
  await page.click('[data-task-new] .repeat__mode:has(input[value="datas"])');
  const inputs = page.locator("[data-task-new] [name=repeat_date]");
  await inputs.nth(0).fill("2027-02-14");
  await inputs.nth(1).fill("2027-03-08");
  await page.click("[data-task-new] [data-repeat-add]");
  await inputs.nth(2).fill("2027-05-09");
  await page.waitForFunction(() => /^3 demandas: /.test(document.querySelector("[data-task-new] [data-repeat-preview]").textContent));
  await page.click("[data-task-new] .btn--primary[type=submit]");
  await page.waitForSelector("#task-drawer:not([open])", { state: "attached" });
  assert.deepEqual(tasks("Post de data comemorativa").map(dateOf).sort(), ["2027-02-14", "2027-03-08", "2027-05-09"]);
});

await step("Erros: nenhum dia marcado ou período sem o dia → avisa e não cria nada", async () => {
  await openNewTask(page, "Nunca criada");
  await page.check("[data-task-new] [data-repeat-toggle]");
  await page.fill("[data-task-new] [name=repeat_from]", "2027-01-04");   // segunda
  await page.fill("[data-task-new] [name=repeat_until]", "2027-01-06");  // quarta
  await page.locator("[data-task-new] .repeat__day").evaluateAll((labels) => labels.forEach((l) => { if (l.querySelector("input").checked) l.click(); }));
  await page.click('[data-task-new] .repeat__day:has(input[value="5"])');
  await page.waitForFunction(() => /Nenhum desses dias/.test(document.querySelector("[data-task-new] [data-repeat-preview]").textContent));
  await page.click("[data-task-new] .btn--primary[type=submit]");
  await page.waitForSelector("[data-task-new] .form-error:not([hidden])");
  assert.match(await page.textContent("[data-task-new] .form-error"), /Nenhum desses dias/);
  await page.click('[data-task-new] .repeat__day:has(input[value="5"])');
  await page.click("[data-task-new] .btn--primary[type=submit]");
  await page.waitForSelector("[data-task-new] .form-error:not([hidden])");
  assert.match(await page.textContent("[data-task-new] .form-error"), /Marque pelo menos um dia/);
  assert.equal(tasks("Nunca criada").length, 0);
  await page.keyboard.press("Escape");
});

await step("Excluir demanda da série: esta e as próximas", async () => {
  const made = tasks("Carrossel semanal").sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
  await go(page, "#/gestao?modo=lista");
  await page.click(`[data-task-open-card="${made[2].id}"]`);
  await page.waitForSelector("#task-drawer[open] #task-tools [data-menu-toggle]");
  assert.match(await page.textContent("#task-badges, #task-drawer .drawer__badges"), /Recorrente/);
  await page.click("#task-tools [data-menu-toggle]");
  await page.click('[data-task-act="delete"]');
  await page.waitForSelector("#delete-scope-modal[open]");
  const labels = await page.$$eval("#delete-scope-modal .scope-opt b", (n) => n.map((x) => x.textContent));
  assert.deepEqual(labels, ["Só esta demanda", "Esta e as próximas (2)", "Todas da série (4)"], JSON.stringify(labels));
  await page.click('#delete-scope-modal .scope-opt:has(input[value="daqui"])');
  await page.click("#delete-scope-modal [data-scope-ok]");
  await page.waitForSelector("#bulk-delete-modal[open]");
  await page.fill('#bulk-delete-modal [name="word"]', "EXCLUIR");
  await page.click("#bulk-delete-modal [data-bulk-delete-ok]");
  await page.waitForSelector("#task-drawer:not([open])", { state: "attached" });
  assert.deepEqual(tasks("Carrossel semanal").map(dateOf).sort(), [nextFriday, addDays(nextFriday, 7)], "ficam as 2 primeiras");
});

await step("Novo conteúdo → Repetir: um post por sexta no calendário, com demanda de produção", async () => {
  await go(page, "#/conteudos");
  await page.locator('[data-action="new-content"]:visible').first().click();
  await page.waitForSelector("#content-modal[open]");
  await page.selectOption('#content-modal [name="client_id"]', padaria.id);
  await page.fill('#content-modal [name="title"]', "Carrossel de dicas");
  await page.fill('#content-modal [name="scheduled_date"]', nextFriday);
  await page.selectOption('#content-modal [name="network"]', "instagram");
  await page.selectOption('#content-modal [name="format"]', "carrossel");
  await page.check("#content-modal [data-repeat-toggle]");
  assert.equal(await page.inputValue("#content-modal [name=repeat_from]"), nextFriday, "começa na data de publicação");
  await page.fill("#content-modal [name=repeat_until]", addDays(nextFriday, 14));
  await page.waitForFunction(() => /^3 posts \(toda sexta\): /.test(document.querySelector("#content-modal [data-repeat-preview]").textContent));
  await shot(page, "repetir-conteudo");
  await page.click("#content-modal [type=submit]");
  await page.waitForSelector("#content-modal:not([open])", { state: "attached" });
  const posts = (await store.listContents({})).filter((c) => c.title === "Carrossel de dicas");
  assert.deepEqual(posts.map((c) => c.scheduled_date).sort(), [0, 7, 14].map((n) => addDays(nextFriday, n)));
  assert.equal(new Set(posts.map((c) => c.series_id)).size, 1);
  assert.ok(posts[0].series_id);
  assert.equal(tasks("Carrossel de dicas").length, 3, "uma demanda de produção para cada post");
});

await step("Excluir post da série: todos da série somem do calendário", async () => {
  await go(page, "#/conteudos");
  await page.waitForSelector('.row:has-text("Carrossel de dicas")');
  await page.locator('.row:has-text("Carrossel de dicas") [data-menu-toggle]').first().click();
  await page.locator('.row:has-text("Carrossel de dicas") .menu [data-delete-content]').first().click();
  await page.waitForSelector("#delete-scope-modal[open]");
  const labels = await page.$$eval("#delete-scope-modal .scope-opt b", (n) => n.map((x) => x.textContent));
  assert.equal(labels[2], "Todos da série (3)");
  await page.click('#delete-scope-modal .scope-opt:has(input[value="todos"])');
  await page.click("#delete-scope-modal [data-scope-ok]");
  await page.waitForSelector("#bulk-delete-modal[open]");
  await page.fill('#bulk-delete-modal [name="word"]', "EXCLUIR");
  await page.click("#bulk-delete-modal [data-bulk-delete-ok]");
  await page.waitForFunction(() => !document.querySelector("#bulk-delete-modal").open);
  await page.waitForTimeout(500);
  assert.equal((await store.listContents({})).filter((c) => c.title === "Carrossel de dicas").length, 0);
});

await step("Editar um post não mostra o Repetir (só ao cadastrar)", async () => {
  const one = await store.createContent({ client_id: padaria.id, title: "Post avulso", scheduled_date: nextFriday, network: "instagram", format: "post", status: "planejado" });
  await go(page, "#/conteudos");
  await page.reload();
  await page.waitForSelector("#app:not([hidden])");
  await page.waitForSelector('.row:has-text("Post avulso")');
  await page.locator('.row:has-text("Post avulso") [data-menu-toggle]').first().click();
  await page.locator('.row:has-text("Post avulso") .menu [data-edit-content]').first().click();
  await page.waitForSelector("#content-modal[open]");
  assert.equal(await page.locator("#content-modal [data-repeat]").count(), 0);
  assert.ok(one.id);
  await page.keyboard.press("Escape");
});

await step("Celular: o bloco Repetir cabe na tela", async () => {
  const phone = await login({ ...devices["iPhone 13"] });
  await openNewTask(phone, "Carrossel no celular");
  await phone.check("[data-task-new] [data-repeat-toggle]");
  await phone.waitForSelector("[data-task-new] [data-repeat-body]:not([hidden])");
  await phone.locator("[data-task-new] [data-repeat]").scrollIntoViewIfNeeded();
  const over = await phone.evaluate(() => [...document.querySelectorAll("[data-repeat] *")].filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.right > innerWidth + 1; }).length);
  assert.equal(over, 0, "nada passa da tela");
  await shot(phone, "repetir-celular");
  await phone.context().close();
});

await step("Sem erros no console", async () => { assert.deepEqual(consoleErrors, []); });

await browser.close(); server.close();
console.log(`\n${results.filter((r) => r.startsWith("✔")).length}/${results.length} passos ok`);
