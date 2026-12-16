/* Teste de ponta a ponta: etiquetas como no Trello (proposta de melhorias, ponto 13).
   - Todas as etiquetas aparecem com a cor cheia ANTES de marcar
   - Lápis renomeia ali mesmo (só administrador); a cor não muda
   - "Criar nova etiqueta" com cor, já marcada na demanda (na demanda aberta e na Nova demanda)
   - Colaboradora cria, mas não vê o lápis
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs node admin/test/etiquetas-e2e.mjs */

import assert from "node:assert/strict";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5756;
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
const [card] = await call(admin, "tasks", { title: "Cartão de visitas", client_id: padaria.id });
const labelNamed = (name) => fake.tasks.labels.find((l) => l.name === name);
const openTask = async (p, id) => {
  await go(p, "#/gestao?modo=quadro");
  await p.click(`[data-task-open-card="${id}"]`);
  await p.waitForSelector("#task-drawer[open] [data-task-labels-edit]");
  await p.click("[data-task-labels-edit]");
  await p.waitForSelector("[data-task-labels-box]:not([hidden]) .lrow");
};
const closeTask = async (p) => { await p.click('#task-drawer [data-action="close-drawer"]'); await p.waitForSelector("#task-drawer:not([open])", { state: "attached" }); };

await step("Etiquetas com a cor cheia à vista antes de marcar, cada uma com o lápis", async () => {
  await openTask(admin, card.id);
  const rows = await admin.$$eval("[data-task-labels-box] .lrow", (rs) => rs.map((r) => {
    const bar = r.querySelector(".label-bar"); const cs = getComputedStyle(bar);
    return { name: bar.textContent.trim(), bg: cs.backgroundColor, color: cs.color, opacity: cs.opacity, checked: r.querySelector("input").checked, pencil: Boolean(r.querySelector("[data-label-rename]")) };
  }));
  assert.ok(rows.length >= 5, `${rows.length} etiquetas`);
  for (const r of rows) {
    assert.equal(r.checked, false);
    assert.equal(r.opacity, "1", `${r.name} não fica apagada`);
    assert.notEqual(r.bg, "rgba(0, 0, 0, 0)", `${r.name} tem cor cheia`);
    assert.ok(r.pencil, `${r.name} tem lápis`);
  }
  const lum = (c) => { const [r, g, b] = c.match(/\d+/g).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (const r of rows) { const [a, b] = [lum(r.bg), lum(r.color)].sort((x, y) => y - x); assert.ok((a + 0.05) / (b + 0.05) >= 4.5, `contraste de ${r.name}: ${((a + 0.05) / (b + 0.05)).toFixed(2)}`); }
  await shot(admin, "etq-1-lista");
});

await step("Marcar com um toque salva na demanda e aparece no cartão", async () => {
  await admin.click('[data-task-labels-box] .pick-label:has-text("Design")');
  await admin.waitForFunction(() => /Design/.test(document.querySelector("[data-labels-now]").textContent));
  await admin.waitForTimeout(300);
  assert.deepEqual(fake.tasks.get(card.id).task_labels.map((l) => l.label_id), [labelNamed("Design").id]);
});

await step("Lápis: renomeia ali mesmo com Enter e a cor continua a mesma; Esc cancela", async () => {
  const before = labelNamed("Design").color;
  await admin.click('[data-task-labels-box] .lrow:has-text("Design") [data-label-rename]');
  const input = admin.locator("[data-label-rename-input]");
  await input.waitFor();
  assert.equal(await input.inputValue(), "Design");
  await shot(admin, "etq-2-lapis");
  await input.fill("Design gráfico");
  await input.press("Enter");
  await admin.waitForSelector('[data-task-labels-box] .lrow:has-text("Design gráfico")');
  assert.equal(labelNamed("Design gráfico")?.color, before, "cor fixa");
  assert.match(await admin.textContent("[data-labels-now]"), /Design gráfico/);
  assert.ok(await admin.isChecked('[data-task-labels-box] .lrow:has-text("Design gráfico") input'), "continua marcada");
  await admin.click('[data-task-labels-box] .lrow:has-text("Reels") [data-label-rename]');
  await admin.locator("[data-label-rename-input]").fill("Outro nome");
  await admin.locator("[data-label-rename-input]").press("Escape");
  await admin.waitForSelector("[data-label-rename-input]", { state: "detached" });
  assert.ok(labelNamed("Reels"), "Esc não renomeia");
  assert.ok(await admin.isVisible("#task-drawer[open]"), "Esc não fecha a demanda");
});

await step("Criar nova etiqueta: escolhe a cor e já entra marcada na demanda", async () => {
  await admin.click("[data-task-labels-box] [data-label-new]");
  await admin.fill("[data-task-labels-box] [data-label-new-name]", "Impresso");
  await admin.click('[data-task-labels-box] .swatch:has([value="verde"])');
  await shot(admin, "etq-3-nova");
  await admin.click("[data-task-labels-box] [data-label-new-save]");
  await admin.waitForSelector('[data-task-labels-box] .lrow:has-text("Impresso")');
  assert.equal(labelNamed("Impresso").color, "verde");
  assert.ok(await admin.isChecked('[data-task-labels-box] .lrow:has-text("Impresso") input'));
  await admin.waitForTimeout(300);
  const ids = fake.tasks.get(card.id).task_labels.map((l) => l.label_id).sort();
  assert.deepEqual(ids, [labelNamed("Design gráfico").id, labelNamed("Impresso").id].sort());
  assert.equal(await admin.isVisible("[data-task-labels-box] [data-label-new-box]"), false, "formulário fecha");
  await closeTask(admin);
  await admin.waitForFunction(() => [...document.querySelectorAll(".tcard")].some((c) => /Impresso/.test(c.textContent) && /Design gráfico/.test(c.textContent)));
});

await step("Nova demanda: criar etiqueta no formulário (Enter não envia a demanda) e ela vai junto", async () => {
  await admin.click('#view-gestao [data-action="new-task"]');
  await admin.waitForSelector("#task-drawer[open] [data-task-new]");
  await admin.fill("[data-task-new] [name=title]", "Folder da padaria");
  await admin.click("[data-task-new] [data-new-more] summary");
  await admin.click("[data-task-new] [data-label-new]");
  await admin.fill("[data-task-new] [data-label-new-name]", "Gráfica");
  await admin.press("[data-task-new] [data-label-new-name]", "Enter");
  await admin.waitForSelector('[data-task-new] .lrow:has-text("Gráfica")');
  assert.ok(await admin.isVisible("#task-drawer[open] [data-task-new]"), "a demanda ainda não foi criada");
  assert.equal(labelNamed("Gráfica").color, "roxo", "cor padrão");
  assert.ok(await admin.isChecked('[data-task-new] .lrow:has-text("Gráfica") input'));
  await admin.click("[data-task-new] .btn--primary[type=submit]");
  await admin.waitForSelector("#task-drawer:not([open]), #task-drawer[open] [data-task-labels-edit]", { state: "attached" });
  await admin.waitForTimeout(400);
  const t = fake.tasks.all().find((x) => x.title === "Folder da padaria");
  assert.deepEqual(t.task_labels.map((l) => l.label_id), [labelNamed("Gráfica").id]);
});

await step("Colaboradora: vê as cores e cria etiqueta, mas não tem o lápis", async () => {
  const ana = await login("ana.teste", "Senha-da-Ana-123");
  await openTask(ana, card.id);
  assert.equal(await ana.locator("[data-task-labels-box] [data-label-rename]").count(), 0);
  assert.ok(await ana.locator("[data-task-labels-box] .lrow").count() >= 5);
  assert.ok(await ana.isVisible("[data-task-labels-box] [data-label-new]"));
  await ana.context().close();
});

await step("Celular: lista de etiquetas cabe e o lápis tem área de toque", async () => {
  const phone = await login("admdg-teste", "Senha-de-teste-123", { ...devices["iPhone 13"] });
  await openTask(phone, card.id);
  const over = await phone.evaluate(() => [...document.querySelectorAll("[data-task-labels-box] .label-bar")].filter((b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > innerWidth).length);
  assert.equal(over, 0);
  const box = await phone.locator("[data-task-labels-box] [data-label-rename]").first().boundingBox();
  assert.ok(box.width >= 32 && box.height >= 32, `${box.width}x${box.height}`);
  await phone.locator("[data-task-labels-box]").scrollIntoViewIfNeeded();
  await shot(phone, "etq-4-celular");
  await phone.context().close();
});

await step("Sem erros no console", async () => { assert.deepEqual(consoleErrors, []); });
await browser.close(); server.close();
console.log(`\n${results.filter((r) => r.startsWith("✔")).length}/${results.length} passos ok`);
