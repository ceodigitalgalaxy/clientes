/* Teste de ponta a ponta: Lixeira de demandas (proposta de melhorias, ponto 12).
   - Excluir pelo ⋯ da demanda: vai para a Lixeira (com subtarefas), some do quadro
   - Lixeira: lista, busca, "some em 30 dias", Restaurar (volta para o quadro)
   - Excluir de vez na Lixeira (duas confirmações)
   - Colaboradora não vê a Lixeira; exclui só a demanda que criou ou que está com ela
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs node admin/test/lixeira-e2e.mjs */

import assert from "node:assert/strict";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5755;
const ORIGIN = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;
const store = createMemoryStore();
const fake = createFakeSupabase({ store, publishableKey: SUPABASE_PUBLISHABLE_KEY });
const padaria = await store.createClient({ name: "Padaria Central", slug: "padaria-central", active: true });
fake.addUser("admdg-teste", "Senha-de-teste-123", { name: "Bruna Admin" });
fake.addUser("ana.teste", "Senha-da-Ana-123", { name: "Ana Designer", profile: { role: "colaborador", all_clients: true, client_ids: [], edit_scope: "todos", can_send_approval: false, finance_access: "nenhum" } });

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
  await p.fill('#login-form [name="username"]', user);
  await p.fill('#login-form [name="password"]', pass);
  await p.click("#login-form [type=submit]");
  await p.waitForSelector("#app:not([hidden])");
  return p;
}
const go = async (p, hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(400); };
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const call = (p, path, body) => p.evaluate(async ({ url, key, path, body }) => {
  let token = null;
  for (const k of Object.keys(localStorage)) { try { const v = JSON.parse(localStorage.getItem(k)); if (v?.access_token) token = v.access_token; } catch { /* outra */ } }
  const r = await fetch(`${url}/rest/v1/${path}`, { method: "POST", body: JSON.stringify(body), headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" } });
  return r.json();
}, { url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY, path, body });
const byTitle = (title) => fake.tasks.all().find((t) => t.title === title);

const admin = await login("admdg-teste", "Senha-de-teste-123");
const [engano] = await call(admin, "tasks", { title: "Arte criada por engano", client_id: padaria.id });
await call(admin, "tasks", { title: "Subtarefa do engano", parent_id: engano.id });
await call(admin, "tasks", { title: "Post repetido", client_id: padaria.id });
await call(admin, "tasks", { title: "Demanda que fica", client_id: padaria.id });

await step("Excluir pelo ⋯ da demanda: confirma uma vez e vai para a Lixeira (com a subtarefa)", async () => {
  await go(admin, "#/gestao?modo=quadro");
  await admin.click(`[data-task-open-card="${engano.id}"]`);
  await admin.waitForSelector("#task-drawer[open] #task-tools [data-menu-toggle]");
  await admin.click("#task-tools [data-menu-toggle]");
  const items = await admin.$$eval("#task-tools [data-task-act]", (n) => n.map((x) => x.textContent.trim()));
  assert.deepEqual(items, ["Duplicar", "Arquivar", "Excluir"]);
  await admin.click('[data-task-act="delete"]');
  await admin.waitForSelector("#confirm-modal[open]");
  assert.match(await admin.textContent("#confirm-text"), /Lixeira com 1 subtarefa.*restaurar por 30 dias/s);
  await shot(admin, "lixeira-1-confirmar");
  await admin.click('#confirm-modal [data-confirm="ok"]');
  await admin.waitForSelector("#task-drawer:not([open])", { state: "attached" });
  await admin.waitForFunction(() => !document.querySelector(".tcard__title") || ![...document.querySelectorAll(".tcard__title")].some((n) => n.textContent === "Arte criada por engano"));
  assert.ok(byTitle("Arte criada por engano").deleted_at && byTitle("Subtarefa do engano").deleted_at, "demanda e subtarefa na Lixeira");
  await admin.reload(); await admin.waitForSelector("#app:not([hidden])");
  await go(admin, "#/gestao?modo=quadro");
  await admin.waitForSelector(".tcard");
  assert.doesNotMatch(await admin.textContent("#view-gestao"), /Arte criada por engano/, "não volta ao recarregar");
});

await step("Lixeira no menu: lista, quando some e busca", async () => {
  assert.equal(await admin.isVisible('.admin-nav [data-route="lixeira"]'), true);
  await admin.click('.admin-nav [data-route="lixeira"]');
  await admin.waitForSelector(".trash-item");
  assert.equal(await admin.locator(".trash-item").count(), 1, "a subtarefa vem junto, não solta");
  const text = await admin.textContent(".trash-item");
  assert.match(text, /Arte criada por engano/); assert.match(text, /1 subtarefa/); assert.match(text, /Bruna Admin/); assert.match(text, /some em 30 dias/);
  await shot(admin, "lixeira-2-lista");
  await admin.fill("#trash-search", "inexistente");
  assert.match(await admin.textContent("#trash-list"), /Nada com esse nome/);
  await admin.fill("#trash-search", "ENGANO");
  assert.equal(await admin.locator(".trash-item").count(), 1, "busca sem diferenciar maiúsculas");
});

await step("Restaurar: volta para Demandas com a subtarefa", async () => {
  await admin.click(".trash-item [data-trash-restore]");
  await admin.waitForFunction(() => /A Lixeira está vazia/.test(document.querySelector("#trash-list").textContent));
  assert.ok(!byTitle("Arte criada por engano").deleted_at && !byTitle("Subtarefa do engano").deleted_at);
  await go(admin, "#/gestao?modo=quadro");
  await admin.waitForFunction(() => [...document.querySelectorAll(".tcard__title")].some((n) => n.textContent === "Arte criada por engano"));
});

await step("Excluir vários pela lista e depois excluir de vez um deles (duas confirmações)", async () => {
  await go(admin, "#/gestao?modo=lista");
  await admin.waitForSelector(".trow");
  const rep = byTitle("Post repetido");
  await admin.check(`[data-pick-task="${rep.id}"]`);
  await admin.click('[data-bulk-scope="task"] [data-bulk-del]');
  await admin.waitForSelector("#confirm-modal[open]");
  await admin.click('#confirm-modal [data-confirm="ok"]');
  await admin.waitForFunction(() => ![...document.querySelectorAll(".trow__title")].some((n) => n.textContent === "Post repetido"));
  assert.ok(byTitle("Post repetido").deleted_at, "lista mandou para a Lixeira");
  await go(admin, "#/lixeira");
  await admin.waitForSelector('.trash-item:has-text("Post repetido")');
  await admin.click('.trash-item:has-text("Post repetido") [data-trash-purge]');
  await admin.waitForSelector("#confirm-modal[open]");
  await admin.click('#confirm-modal [data-confirm="ok"]');
  await admin.waitForSelector("#bulk-delete-modal[open]");
  await admin.fill('#bulk-delete-modal [name="word"]', "EXCLUIR");
  await admin.click("#bulk-delete-modal [data-bulk-delete-ok]");
  await admin.waitForFunction(() => /A Lixeira está vazia/.test(document.querySelector("#trash-list").textContent));
  assert.equal(byTitle("Post repetido"), undefined, "apagada de vez");
  assert.ok(byTitle("Demanda que fica") && !byTitle("Demanda que fica").deleted_at, "a outra continua");
});

await step("Colaboradora: sem Lixeira no menu; não exclui a de outra pessoa, exclui a que criou", async () => {
  const ana = await login("ana.teste", "Senha-da-Ana-123");
  assert.equal(await ana.locator('.admin-nav [data-route="lixeira"]:visible').count(), 0);
  const fica = byTitle("Demanda que fica");
  await go(ana, "#/gestao?modo=quadro");
  await ana.click(`[data-task-open-card="${fica.id}"]`);
  await ana.waitForSelector("#task-drawer[open] #task-tools [data-menu-toggle]");
  await ana.click("#task-tools [data-menu-toggle]");
  assert.equal(await ana.locator('[data-task-act="delete"]').count(), 0);
  const denied = await call(ana, "rpc/task_trash", { p_ids: [fica.id] });
  assert.match(JSON.stringify(denied), /sem_permissao/);
  assert.ok(!byTitle("Demanda que fica").deleted_at);
  await ana.keyboard.press("Escape");
  // A demanda que ela mesma criou: o Excluir aparece e manda para a Lixeira
  await call(ana, "tasks", { title: "Rascunho da Ana" });
  await ana.reload(); await ana.waitForSelector("#app:not([hidden])");
  await go(ana, "#/gestao?modo=quadro");
  const mine = byTitle("Rascunho da Ana");
  await ana.click(`[data-task-open-card="${mine.id}"]`);
  await ana.waitForSelector("#task-drawer[open] #task-tools [data-menu-toggle]");
  await ana.click("#task-tools [data-menu-toggle]");
  await ana.click('[data-task-act="delete"]');
  await ana.waitForSelector("#confirm-modal[open]");
  await ana.click('#confirm-modal [data-confirm="ok"]');
  await ana.waitForFunction(() => ![...document.querySelectorAll(".tcard__title")].some((n) => n.textContent === "Rascunho da Ana"));
  assert.ok(byTitle("Rascunho da Ana").deleted_at, "foi para a Lixeira");
  await ana.context().close();
});

await step("Celular: a Lixeira cabe na tela", async () => {
  await call(admin, "rpc/task_trash", { p_ids: [byTitle("Demanda que fica").id] });
  const phone = await login("admdg-teste", "Senha-de-teste-123", { ...devices["iPhone 13"] });
  await go(phone, "#/lixeira");
  await phone.waitForSelector(".trash-item");
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, "sem rolagem lateral");
  await shot(phone, "lixeira-3-celular");
  await phone.context().close();
});

await step("Sem erros no console", async () => { assert.deepEqual(consoleErrors, []); });
await browser.close(); server.close();
console.log(`\n${results.filter((r) => r.startsWith("✔")).length}/${results.length} passos ok`);
