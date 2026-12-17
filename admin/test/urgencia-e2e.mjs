/* Teste de ponta a ponta: o mais urgente sempre em cima (dez/2026).
   - Quadro, lista e Minhas demandas: urgentes fixadas no topo; depois a mais atrasada;
     depois a que vence antes; sem prazo por último
   - Nova demanda: escolher a prioridade (Urgente avisa que fica fixada)
   - Mudar a prioridade na demanda aberta reordena na hora
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs node admin/test/urgencia-e2e.mjs */

import assert from "node:assert/strict";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5753;
const ORIGIN = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;
const store = createMemoryStore();
const fake = createFakeSupabase({ store, publishableKey: SUPABASE_PUBLISHABLE_KEY });
const padaria = await store.createClient({ name: "Padaria Central", slug: "padaria-central", active: true });
const estudio = await store.createClient({ name: "Estúdio Luz", slug: "estudio-luz", active: true });
fake.addUser("admdg-teste", "Senha-de-teste-123", { name: "Bruna Admin" });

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
async function login(options = { viewport: { width: 1440, height: 900 } }) {
  const context = await browser.newContext({ locale: "pt-BR", ...options });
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
const call = (p, path, body) => p.evaluate(async ({ url, key, path, body }) => {
  let token = null; let me = null;
  for (const k of Object.keys(localStorage)) { try { const v = JSON.parse(localStorage.getItem(k)); if (v?.access_token) { token = v.access_token; me = v.user?.id; } } catch { /* outra */ } }
  const r = await fetch(`${url}/rest/v1/${path}`, { method: "POST", body: JSON.stringify(typeof body === "function" ? null : body), headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" } });
  return { rows: await r.json(), me };
}, { url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY, path, body });
const at = (days, hour = 18) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.toISOString(); };
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); };
const go = async (p, hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(500); };

const page = await login();
// Demandas comigo, criadas fora de ordem
const seed = [
  ["Sem prazo nenhum", null, "media", padaria],
  ["Vence em 5 dias", at(5), "media", estudio],
  ["Atrasada 1 dia", at(-1), "media", padaria],
  ["Atrasada 10 dias", at(-10), "baixa", estudio],
  ["Vence amanhã", at(1), "alta", padaria],
  ["Urgente daqui a 9 dias", at(9), "urgente", estudio]
];
let me = null;
for (const [title, due_at, priority, client] of seed) {
  const r = await call(page, "tasks", { title, due_at, priority, client_id: client.id, status: "a_fazer" });
  me = r.me;
  await call(page, "task_assignees", { task_id: r.rows[0].id, user_id: me });
}
const EXPECTED = ["Urgente daqui a 9 dias", "Atrasada 10 dias", "Atrasada 1 dia", "Vence amanhã", "Vence em 5 dias", "Sem prazo nenhum"];

await step("Quadro: na coluna, urgente fixada no topo, depois a mais atrasada, depois a que vence antes", async () => {
  await page.reload(); await page.waitForSelector("#app:not([hidden])");
  await go(page, "#/gestao?modo=quadro");
  await page.waitForSelector(".tcard");
  const titles = await page.$$eval('[data-tcol] .tcard .tcard__title', (n) => n.map((x) => x.textContent));
  assert.deepEqual(titles, EXPECTED);
  assert.equal(await page.locator(".tcard.is-pinned").count(), 1);
  assert.match(await page.textContent(".tcard.is-pinned"), /Urgente · fixada no topo/);
  await shot(page, "urgencia-quadro");
});

await step("Lista: mesma ordem; agrupada por cliente, o grupo com a mais urgente vem primeiro", async () => {
  await go(page, "#/gestao?modo=lista");
  await page.waitForSelector(".trow");
  const groups = await page.$$eval(".tgroup__head", (n) => n.map((x) => x.textContent.replace(/\d+$/, "").trim()));
  assert.deepEqual(groups, ["Estúdio Luz", "Padaria Central"], "Estúdio tem a urgente");
  const first = await page.$$eval(".tgroup", (gs) => gs.map((g) => [...g.querySelectorAll(".trow__title")].map((x) => x.textContent)));
  assert.deepEqual(first, [["Urgente daqui a 9 dias", "Atrasada 10 dias", "Vence em 5 dias"], ["Atrasada 1 dia", "Vence amanhã", "Sem prazo nenhum"]]);
  await page.selectOption("[data-group-by]", "etapa");
  await page.waitForTimeout(300);
  assert.deepEqual(await page.$$eval(".trow__title", (n) => n.map((x) => x.textContent)), EXPECTED);
  assert.equal(await page.locator(".trow.is-pinned").count(), 1);
  await shot(page, "urgencia-lista");
});

await step("Minhas demandas: grupo Urgentes fixado no topo, depois Atrasadas (a mais atrasada primeiro)", async () => {
  await go(page, "#/demandas");
  await page.waitForSelector(".task-group");
  const groups = await page.$$eval(".task-group__title", (n) => n.map((x) => x.firstChild.textContent.trim()));
  assert.equal(groups[0], "Urgentes · fixadas no topo");
  assert.equal(groups[1], "Atrasadas");
  const names = await page.$$eval(".task-group", (gs) => gs.map((g) => [...g.querySelectorAll(".task-card__name")].map((x) => x.textContent)));
  assert.deepEqual(names[0], ["Urgente daqui a 9 dias"]);
  assert.deepEqual(names[1], ["Atrasada 10 dias", "Atrasada 1 dia"]);
  await shot(page, "urgencia-minhas");
});

await step("Nova demanda com prioridade Urgente: avisa que fica fixada e entra no topo", async () => {
  await go(page, "#/gestao?modo=quadro");
  await page.locator('[data-action="new-task"]:visible').first().click();
  await page.waitForSelector("#task-drawer[open] [data-task-new]");
  await page.fill("[data-task-new] [name=title]", "Arte urgente do Natal");
  assert.equal(await page.inputValue('#task-drawer input[name=priority][form="tnew"]'), "media", "padrão: média");
  assert.equal(await page.isVisible("[data-task-new] [data-prio-hint]"), false);
  await page.click("#task-drawer [data-prio-toggle]");
  await page.click('#task-drawer [data-prio-pick="urgente"]');
  assert.equal(await page.inputValue('#task-drawer input[name=priority][form="tnew"]'), "urgente");
  assert.equal(await page.isVisible("[data-task-new] [data-prio-hint]"), true);
  await shot(page, "urgencia-nova");
  await page.click("[data-task-new] .btn--primary[type=submit]");
  await page.waitForSelector("#task-drawer:not([open])", { state: "attached" });
  const t = fake.tasks.all().find((x) => x.title === "Arte urgente do Natal");
  assert.equal(t.priority, "urgente");
  await page.waitForFunction(() => document.querySelectorAll(".tcard.is-pinned").length === 2);
  const top2 = await page.$$eval('[data-tcol] .tcard .tcard__title', (n) => n.slice(0, 2).map((x) => x.textContent));
  assert.ok(top2.includes("Arte urgente do Natal"), top2.join(" | "));
});

await step("Mudar a prioridade na demanda aberta reordena na hora", async () => {
  const id = fake.tasks.all().find((x) => x.title === "Sem prazo nenhum").id;
  await page.click(`[data-task-open-card="${id}"]`);
  await page.waitForSelector("#task-drawer[open] [data-prio-toggle]");
  await page.click("#task-drawer [data-prio-toggle]");
  await page.click('#task-drawer [data-prio-pick="urgente"]');
  await page.waitForFunction(() => document.querySelectorAll(".tcard.is-pinned").length === 3);
  await page.keyboard.press("Escape");
  const titles = await page.$$eval('[data-tcol] .tcard .tcard__title', (n) => n.map((x) => x.textContent));
  assert.ok(titles.indexOf("Sem prazo nenhum") < titles.indexOf("Atrasada 10 dias"), "subiu para o grupo fixado");
});

await step("Celular: escolher prioridade cabe na tela e a urgente aparece primeiro em Minhas demandas", async () => {
  const phone = await login({ ...devices["iPhone 13"] });
  await go(phone, "#/demandas");
  await phone.waitForSelector(".task-group");
  assert.match(await phone.textContent(".task-group:first-child .task-group__title"), /Urgentes/);
  await shot(phone, "urgencia-celular");
  await go(phone, "#/gestao");
  await phone.locator('[data-action="new-task"]:visible').first().click();
  await phone.waitForSelector("#task-drawer[open] [data-prio-toggle]");
  await phone.waitForTimeout(700);   // a gaveta termina de deslizar
  await phone.click("#task-drawer [data-prio-toggle]");
  await phone.waitForSelector("#task-drawer .prio-menu__list:not([hidden])");
  await shot(phone, "urgencia-nova-celular");
  const over = await phone.evaluate(() => [...document.querySelectorAll(".prio-menu, .prio-menu *")].filter((el) => { const r = el.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1); }).length);
  assert.equal(over, 0);
  await phone.context().close();
});

await step("Sem erros no console", async () => { assert.deepEqual(consoleErrors, []); });

await browser.close(); server.close();
console.log(`\n${results.filter((r) => r.startsWith("✔")).length}/${results.length} passos ok`);
