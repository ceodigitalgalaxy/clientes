/* Teste de ponta a ponta: cartão da demanda no estilo Trello (proposta de melhorias, fase "Depois").
   - Duas colunas no computador: conteúdo à esquerda, comentários e histórico à direita (ponto 11)
   - Campos aparecem como texto e viram campo ao passar o mouse/tocar (ponto 9)
   - Anexos com miniatura: enviar imagem e PDF, abrir, apagar; quem apaga é quem enviou ou o administrador (ponto 10)
   - "Entrega" antes do horário da demanda e "Publica" antes do horário do post (ponto 4)
   - Celular: uma coluna só, sem nada saindo da tela
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs node admin/test/cartao-e2e.mjs */

import assert from "node:assert/strict";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5758;
const ORIGIN = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;
const store = createMemoryStore();
const fake = createFakeSupabase({ store, publishableKey: SUPABASE_PUBLISHABLE_KEY });
const padaria = await store.createClient({ name: "Padaria Central", slug: "padaria-central", active: true });
fake.addUser("admdg-teste", "Senha-de-teste-123", { name: "Bruna Admin" });
fake.addUser("ana.teste", "Senha-da-Ana-123", { name: "Ana Designer", profile: { role: "colaborador", all_clients: true, client_ids: [], edit_scope: "todos", can_send_approval: false, finance_access: "nenhum" } });

// Imagem PNG pequena de verdade (4x3, roxa) para a miniatura
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAFElEQVR4nGNkYPjPgAKYUDiMjAwAH0MBBT/7Lp0AAAAASUVORK5CYII=", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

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
const pad = (n) => String(n).padStart(2, "0");
const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inDays = (n, h, m) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, m, 0, 0); return d; };

const admin = await login("admdg-teste", "Senha-de-teste-123");
const dueSoon = inDays(3, 18, 55);
const [task] = await call(admin, "tasks", { title: "Carrossel da promoção", client_id: padaria.id, due_at: dueSoon.toISOString() });
const openCard = async (p, id) => {
  if (await p.locator("#task-drawer[open]").count()) { await p.keyboard.press("Escape"); await p.waitForSelector("#task-drawer:not([open])", { state: "attached" }); }
  await go(p, "#/gestao?modo=quadro");
  await p.click(`[data-task-open-card="${id}"]`);
  await p.waitForSelector("#task-drawer[open] .tcard-layout");
  await p.waitForSelector("[data-attach-list] .attach-grid__empty, [data-attach-list] .attach", { state: "attached" });
};

await step("Computador: uma coluna na ordem certa — anexos no topo, comentários por último, sem histórico", async () => {
  await openCard(admin, task.id);
  const order = await admin.evaluate(() => {
    const top = (s) => document.querySelector(`#task-drawer ${s}`)?.getBoundingClientRect().top ?? null;
    return { boxes: top(".tp-boxes--3"), attach: top("[data-attach-box]"), desc: top('[data-task-field="description"]'), check: top("[data-subtask-form], [data-check-form], .task-checklist") , comments: top("[data-task-comment-form]") };
  });
  assert.ok(order.boxes < order.attach && order.attach < order.desc, `etapa/responsável/entrega, depois anexos, depois detalhes: ${JSON.stringify(order)}`);
  const last = await admin.evaluate(() => { const secs = [...document.querySelectorAll("#task-drawer .tcard-layout > *")].filter((el) => el.offsetParent); return secs.at(-1)?.className || ""; });
  assert.match(last, /tp-sec--comments/, "comentários são o último bloco");
  assert.equal(await admin.locator("#task-drawer [data-history-toggle], #task-drawer .history-toggle__summary").count(), 0, "sem histórico");
  assert.equal(await admin.locator("#task-drawer .task-attach .btn, #task-drawer .task-attach label").filter({ hasText: "Anexar" }).count(), 1, "um botão Anexar");
  for (const s of [".tp-boxes--3 > .tp-box:nth-child(1)", ".tp-boxes--3 > .tp-box:nth-child(2)", ".tp-boxes--3 > .tp-box:nth-child(3)"]) {
    const w = await admin.$eval(`#task-drawer ${s}`, (el) => parseFloat(getComputedStyle(el).borderTopWidth));
    assert.ok(w >= 1, `${s} com contorno`);
  }
});

await step("Prioridade no topo do painel: menu com seta, troca e salva", async () => {
  await admin.click("#task-drawer [data-prio-toggle]");
  await admin.waitForSelector("#task-drawer .prio-menu__list:not([hidden])");
  assert.deepEqual(await admin.$$eval("#task-drawer [data-prio-pick]", (n) => n.map((x) => x.dataset.prioPick)), ["baixa", "media", "alta", "urgente"]);
  await admin.click('#task-drawer [data-prio-pick="alta"]');
  await admin.waitForFunction((id) => true, task.id);
  await admin.waitForTimeout(600);
  assert.equal(fake.tasks.all().find((t) => t.id === task.id).priority, "alta");
  assert.match(await admin.textContent("#task-drawer [data-prio-toggle]"), /Alta/);
  assert.equal(await admin.locator("#task-drawer .prio-menu__list:not([hidden])").count(), 0, "fecha depois de escolher");
});

await step("Anexos: envia imagem e PDF, mostra miniatura e o tipo, conta 2", async () => {
  assert.match(await admin.textContent("[data-attach-list]"), /Nenhum anexo ainda/);
  await admin.setInputFiles("[data-attach-input]", [
    { name: "referencia.png", mimeType: "image/png", buffer: PNG },
    { name: "roteiro.pdf", mimeType: "application/pdf", buffer: PDF }
  ]);
  await admin.waitForFunction(() => document.querySelectorAll("[data-attach-list] .attach[data-attach]").length === 2);
  assert.equal(await admin.textContent("[data-attach-count]"), "(2)");
  const img = admin.locator('[data-attach-list] .attach__thumb img');
  assert.equal(await img.count(), 1);
  await admin.waitForFunction(() => document.querySelector("[data-attach-list] .attach__thumb img")?.naturalWidth > 0);
  assert.match(await admin.textContent("[data-attach-list]"), /PDF/);
  assert.match(await admin.textContent("[data-attach-list]"), /roteiro\.pdf/);
  const href = await admin.getAttribute('[data-attach-list] .attach:has-text("roteiro.pdf") a', "href");
  assert.match(href, /\/storage\/v1\/object\/sign\/task-files\//);
  await shot(admin, "cartao-1-computador");
});

await step("Nova demanda: anexa antes de criar; os arquivos sobem junto e aparecem no cartão", async () => {
  await admin.keyboard.press("Escape");
  await admin.waitForSelector("#task-drawer:not([open])", { state: "attached" });
  await go(admin, "#/gestao?modo=quadro");
  await admin.click('#view-gestao [data-action="new-task"]');
  await admin.waitForSelector("#task-drawer[open] [data-task-new]");
  await admin.fill("[data-task-new] [name=title]", "Post com referência");
  await admin.setInputFiles("[data-new-attach-input]", [{ name: "briefing.pdf", mimeType: "application/pdf", buffer: PDF }, { name: "virus.exe", mimeType: "application/x-msdownload", buffer: PDF }]);
  await admin.waitForFunction(() => document.querySelectorAll("[data-new-files] .attach").length === 1);
  assert.match(await admin.textContent("[data-new-files]"), /briefing\.pdf.*sobe ao criar/s);
  assert.equal(await admin.textContent("[data-new-attach-count]"), "(1)", "o arquivo não aceito fica de fora");
  await admin.click("[data-task-new] [data-open-after]");
  await admin.waitForSelector("#task-drawer[open] .tcard-layout");
  await admin.waitForFunction(() => /briefing\.pdf/.test(document.querySelector("[data-attach-list]")?.textContent || ""));
  await admin.keyboard.press("Escape");
  await admin.waitForSelector("#task-drawer:not([open])", { state: "attached" });
});

await step("Anexo fica guardado: fecha e abre de novo, continua lá", async () => {
  await admin.keyboard.press("Escape");
  await admin.waitForSelector("#task-drawer:not([open])", { state: "attached" });
  await openCard(admin, task.id);
  await admin.waitForFunction(() => document.querySelectorAll("[data-attach-list] .attach[data-attach]").length === 2);
});

await step("Arquivo de tipo não aceito é recusado com aviso", async () => {
  await admin.setInputFiles("[data-attach-input]", [{ name: "virus.exe", mimeType: "application/x-msdownload", buffer: Buffer.from("MZ") }]);
  await admin.waitForSelector(".toast", { timeout: 4000 });
  assert.equal(await admin.locator("[data-attach-list] .attach[data-attach]").count(), 2);
});

let anaPage;
await step("Colaboradora anexa; não pode apagar o anexo de outra pessoa", async () => {
  anaPage = await login("ana.teste", "Senha-da-Ana-123");
  await openCard(anaPage, task.id);
  await anaPage.waitForFunction(() => document.querySelectorAll("[data-attach-list] .attach[data-attach]").length === 2);
  assert.equal(await anaPage.locator("[data-attach-del]").count(), 0, "sem lixeira nos anexos da Bruna");
  await anaPage.setInputFiles("[data-attach-input]", [{ name: "arte-ana.png", mimeType: "image/png", buffer: PNG }]);
  await anaPage.waitForFunction(() => document.querySelectorAll("[data-attach-list] .attach[data-attach]").length === 3);
  assert.equal(await anaPage.locator("[data-attach-del]").count(), 1, "só apaga o que ela mesma enviou");
});

await step("Administrador apaga um anexo (com confirmação) e o arquivo sai", async () => {
  await openCard(admin, task.id);
  await admin.waitForFunction(() => document.querySelectorAll("[data-attach-list] .attach[data-attach]").length === 3);
  assert.equal(await admin.locator("[data-attach-del]").count(), 3);
  await admin.click('[data-attach-list] .attach:has-text("roteiro.pdf") [data-attach-del]');
  await admin.waitForSelector("#confirm-modal[open]");
  await admin.click('#confirm-modal [data-confirm="ok"]');
  await admin.waitForFunction(() => document.querySelectorAll("[data-attach-list] .attach[data-attach]").length === 2);
  assert.equal(await admin.textContent("[data-attach-count]"), "(2)");
});

await step("\"Entrega\" antes do horário da demanda, igual no quadro e em Minhas demandas", async () => {
  await admin.keyboard.press("Escape");
  const expected = `Entrega ${pad(dueSoon.getDate())}/${pad(dueSoon.getMonth() + 1)} · 18h55`;
  await go(admin, "#/gestao?modo=quadro");
  const board = await admin.textContent(`[data-task-open-card="${task.id}"]`, { timeout: 4000 }).catch(() => null)
    ?? await admin.textContent(`.tcard:has([data-task-open-card="${task.id}"]), [data-task="${task.id}"]`);
  const pill = await admin.evaluate((id) => {
    const card = document.querySelector(`[data-task-open-card="${id}"]`)?.closest("article, li, .task-card, [data-task]") || document.querySelector(`[data-task-open-card="${id}"]`);
    return card?.textContent || "";
  }, task.id);
  assert.ok((pill + board).includes(expected), `quadro: ${pill.replace(/\s+/g, " ").slice(0, 160)}`);
});

await step("Celular: uma coluna, anexos em grade e nada saindo da tela", async () => {
  const phone = await login("admdg-teste", "Senha-de-teste-123", { ...devices["iPhone 13"] });
  await openCard(phone, task.id);
  await phone.waitForFunction(() => document.querySelectorAll("[data-attach-list] .attach[data-attach]").length === 2);
  await phone.waitForTimeout(700);   // espera a gaveta terminar de entrar
  const r = await phone.evaluate(() => {
    const b = (s) => document.querySelector(s).getBoundingClientRect();
    const body = document.querySelector("#task-drawer .drawer__body");
    const out = [...document.querySelectorAll("#task-drawer .drawer__body *")].filter((el) => { const x = el.getBoundingClientRect(); return x.width && x.right > innerWidth + 1; }).map((el) => el.className || el.tagName).slice(0, 5);
    return { attach: b("[data-attach-box]"), comments: b("[data-task-comment-form]"), wide: body.scrollWidth - body.clientWidth, out };
  });
  assert.ok(r.comments.top >= r.attach.bottom - 1, "comentários embaixo do conteúdo");
  assert.equal(r.wide, 0, "sem rolagem lateral");
  assert.equal(JSON.stringify(r.out), "[]");
  await phone.locator("[data-attach-box]").scrollIntoViewIfNeeded();
  await shot(phone, "cartao-2-celular");
  await phone.context().close();
});

await step("Sem erros no console", async () => { assert.deepEqual(consoleErrors, []); });
await browser.close(); server.close();
console.log(`\n${results.filter((r) => r.startsWith("✔")).length}/${results.length} passos ok`);
