/* Teste de ponta a ponta: responsável com nome e foto (proposta de melhorias, ponto 8).
   - Conta sem nome: aviso no topo mostra o usuário e leva ao Meu perfil
   - Meu perfil: nome e foto; o topo, os cartões e o painel da demanda passam a mostrar
   - Cartões mostram foto (ou iniciais) e o primeiro nome de cada responsável
   - Tirar foto volta às iniciais; colaboradora também edita o próprio perfil
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs node admin/test/perfil-e2e.mjs */

import assert from "node:assert/strict";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5757;
const ORIGIN = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;
const store = createMemoryStore();
const fake = createFakeSupabase({ store, publishableKey: SUPABASE_PUBLISHABLE_KEY });
const padaria = await store.createClient({ name: "Padaria Central", slug: "padaria-central", active: true });
const adminUser = fake.addUser("admdg-teste", "Senha-de-teste-123", { name: "" });
const anaUser = fake.addUser("ana.teste", "Senha-da-Ana-123", { name: "Ana Designer", profile: { role: "colaborador", all_clients: true, client_ids: [], edit_scope: "todos", can_send_approval: false, finance_access: "nenhum" } });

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

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const admin = await login("admdg-teste", "Senha-de-teste-123");
const [card] = await call(admin, "tasks", { title: "Cartão de visitas", client_id: padaria.id });
await call(admin, "task_assignees", [{ task_id: card.id, user_id: adminUser.id }, { task_id: card.id, user_id: anaUser.id }]);

await step("Conta sem nome: aviso no topo mostra o usuário e leva ao Meu perfil", async () => {
  await admin.reload(); await admin.waitForSelector("#app:not([hidden])");
  await admin.waitForSelector("#profile-nudge:not([hidden])");
  assert.match(await admin.textContent("#profile-nudge"), /admdg-teste/);
  await shot(admin, "perfil-1-aviso");
  await admin.click("#profile-nudge a");
  await admin.waitForSelector("#meu-perfil [data-set-me]");
  assert.equal(await admin.evaluate(() => document.activeElement?.name), "name", "cursor já no nome");
});

await step("Meu perfil: salva nome e foto; topo mostra a foto e o aviso some", async () => {
  await admin.fill("#meu-perfil [name=name]", "Bruna Lima");
  await admin.setInputFiles("#meu-perfil [name=photo]", { name: "eu.png", mimeType: "image/png", buffer: PNG });
  await admin.waitForSelector("#meu-perfil [data-me-preview] img");
  await shot(admin, "perfil-2-form");
  await admin.click("#meu-perfil [type=submit]");
  await admin.waitForSelector("#profile-nudge[hidden]", { state: "attached" });
  assert.equal(adminUser.profile.name, "Bruna Lima");
  assert.ok(adminUser.profile.avatar_path?.startsWith(`${adminUser.id}/`), "foto na pasta da pessoa");
  assert.match(await admin.getAttribute(".me-btn img", "src"), /team-photos/);
  assert.match(await admin.textContent("#user-name"), /Bruna Lima/);
  await admin.waitForSelector("#meu-perfil [data-me-remove]");
});

await step("Cartão da demanda: foto (ou iniciais) e o primeiro nome de cada responsável", async () => {
  await go(admin, "#/gestao?modo=quadro");
  const c = admin.locator(`.tcard:has([data-task-open-card="${card.id}"])`);
  await c.waitFor();
  assert.equal((await c.locator(".avatars__names").textContent()).trim(), "Bruna, Ana");
  assert.equal(await c.locator("img.avatar").count(), 1, "Bruna com foto");
  assert.equal((await c.locator("span.avatar").first().textContent()).trim(), "AD", "Ana sem foto: iniciais");
  await shot(admin, "perfil-3-cartao");
  await go(admin, "#/gestao?modo=lista");
  await admin.waitForSelector(".trow .avatars__names");
  assert.match(await admin.textContent(".trow .avatars__names"), /Bruna, Ana/);
  await go(admin, "#/gestao?modo=quadro");
  await admin.click(`[data-task-open-card="${card.id}"]`);
  await admin.waitForSelector("#task-drawer[open] .person-chip");
  const chips = await admin.$$eval("#task-drawer .person-chip", (n) => n.map((x) => [x.textContent.trim(), Boolean(x.querySelector("img"))]));
  assert.deepEqual(chips, [["Bruna Lima", true], ["ADAna Designer", false]], JSON.stringify(chips));
  await admin.click('#task-drawer [data-action="close-drawer"]');
});

await step("Tirar foto: volta às iniciais", async () => {
  await go(admin, "#/configuracoes");
  await admin.click("#meu-perfil [data-me-remove]");
  await admin.click("#meu-perfil [type=submit]");
  await admin.waitForFunction(() => !document.querySelector(".me-btn img"));
  assert.equal(adminUser.profile.avatar_path, null);
  assert.equal((await admin.textContent("[data-me-initials]")).trim(), "BL");
});

await step("Colaboradora edita o próprio nome e foto", async () => {
  const ana = await login("ana.teste", "Senha-da-Ana-123");
  assert.equal(await ana.isVisible("#profile-nudge"), false, "com nome, sem aviso");
  await ana.click("[data-me-toggle]");
  await ana.click('#me-pop a[href="#/configuracoes?perfil=1"]');
  await ana.waitForSelector("#meu-perfil [data-set-me]");
  assert.equal(await ana.inputValue("#meu-perfil [name=name]"), "Ana Designer");
  await ana.fill("#meu-perfil [name=name]", "Ana Souza");
  await ana.setInputFiles("#meu-perfil [name=photo]", { name: "ana.png", mimeType: "image/png", buffer: PNG });
  await ana.click("#meu-perfil [type=submit]");
  await ana.waitForSelector(".me-btn img");
  assert.equal(anaUser.profile.name, "Ana Souza");
  assert.equal(anaUser.profile.role, "colaborador", "papel não muda");
  await ana.fill("#meu-perfil [name=name]", "   ");
  await ana.click("#meu-perfil [type=submit]");
  assert.match(await ana.textContent("#meu-perfil .form-error"), /Digite seu nome/);
  await ana.context().close();
});

await step("Celular: Meu perfil e cartão cabem na tela", async () => {
  const phone = await login("admdg-teste", "Senha-de-teste-123", { ...devices["iPhone 13"] });
  await go(phone, "#/configuracoes?perfil=1");
  await phone.waitForSelector("#meu-perfil");
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0);
  await shot(phone, "perfil-4-celular");
  await go(phone, "#/gestao?modo=quadro");
  await phone.waitForSelector(".tcard .avatars__names");
  const over = await phone.evaluate(() => [...document.querySelectorAll(".tcard")].some((c) => { const r = c.getBoundingClientRect(); return [...c.querySelectorAll("*")].some((n) => n.getBoundingClientRect().right > r.right + 1); }));
  assert.equal(over, false, "nada passa do cartão");
  await shot(phone, "perfil-5-cartao-celular");
  await phone.context().close();
});

await step("Sem erros no console", async () => { assert.deepEqual(consoleErrors.filter((e) => !/team-photos/.test(e)), []); });
await browser.close(); server.close();
console.log(`\n${results.filter((r) => r.startsWith("✔")).length}/${results.length} passos ok`);
