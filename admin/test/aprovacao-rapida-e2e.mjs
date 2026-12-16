/* Teste de ponta a ponta: link de aprovação rápido, direto do conteúdo.
   - Nos detalhes do conteúdo: "Link de aprovação" → cola o link do vídeo no Drive e a legenda
     → gera e copia o link (lote criado e enviado por baixo)
   - O cliente abre o link sem login: vê o vídeo do Drive (prévia embutida) e a legenda
   - Aprova; a resposta volta para o painel
   - Vários conteúdos do mesmo cliente num link só (barra de seleção)
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs node admin/test/aprovacao-rapida-e2e.mjs */

import assert from "node:assert/strict";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";
import { validateContent } from "../../site/admin/js/domain/rules.js";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const FIXTURE = (name) => path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", name);

const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5748;
const ORIGIN = `http://localhost:${PORT}`;
const store = createMemoryStore();
const fake = createFakeSupabase({ store, publishableKey: SUPABASE_PUBLISHABLE_KEY });
const padaria = await store.createClient({ name: "Padaria Central", slug: "padaria-central", active: true });
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const make = (title, n, extra = {}) => store.createContent(validateContent({ client_id: padaria.id, title, scheduled_date: day(n), scheduled_time: "10:00", network: "instagram", format: "reels", ...extra }).value);
const reels = await make("Reels da fornada", 3);
const post1 = await make("Post do pão", 4, { caption: "Pão quentinho todo dia." });
const post2 = await make("Post do café", 5, { caption: "Café especial." });
const enviado = await make("Reels do forno a lenha", 6, { caption: "Forno a lenha aceso desde as 5h." });
await store.addAsset({ content_id: post1.id, kind: "image", url: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view", position: 0 });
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
async function context() {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "pt-BR", permissions: ["clipboard-read", "clipboard-write"] });
  await ctx.route(`${SUPABASE_URL}/**`, async (route) => {
    const req = route.request();
    const a = await fake.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData(), bodyBuffer: req.postDataBuffer() });
    return a === "abort" ? route.abort("failed") : route.fulfill(a);
  });
  // A prévia do Drive é de fora: no teste ela não carrega de verdade
  await ctx.route("https://drive.google.com/**", (route) => (route.request().url().includes("/thumbnail?")
    ? route.fulfill({ status: 200, contentType: "image/png", body: readFileSync(FIXTURE("post-4x5.png")) })
    : route.fulfill({ status: 200, contentType: "text/html", body: "<p>video</p>" })));
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|drive\.google/.test(m.text())) consoleErrors.push(m.text()); });
  p.on("pageerror", (e) => consoleErrors.push(e.message));
  return p;
}
const admin = await context();
await admin.goto(`${ORIGIN}/admin/`);
await admin.fill('#login-form [name="username"]', "admdg-teste");
await admin.fill('#login-form [name="password"]', "Senha-de-teste-123");
await admin.click("#login-form [type=submit]");
await admin.waitForSelector("#app:not([hidden])");
const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const go = async (hash) => { await admin.evaluate((h) => { location.hash = h; }, hash); await admin.waitForTimeout(400); };

let link = "";
await step("Conteúdo: \"Link de aprovação\" com o link do Drive e a legenda gera e copia o link", async () => {
  await go("#/conteudos");
  await admin.evaluate(() => { const b = document.querySelector('[data-cal-mode="lista"]'); if (b) b.click(); });
  await admin.waitForSelector(`[data-row="${reels.id}"]`);
  await admin.click('.row__title:text("Reels da fornada")');
  await admin.waitForSelector(`#content-drawer[open] [data-quick-approval="${reels.id}"]`);
  await admin.click(`[data-quick-approval="${reels.id}"]`);
  const m = "#quick-approval-modal";
  await admin.waitForSelector(`${m}[open]`);
  assert.equal(await admin.isChecked(`${m} [name=mode][value="final"]`), true, "padrão: conteúdo pronto");
  assert.equal(await admin.isChecked(`${m} [name=source][value=file]`), true, "padrão: enviar o arquivo");
  await admin.click(`${m} .qa-source .seg__opt:has(input[value=link])`);
  await admin.fill(`${m} [name=url]`, "https://drive.google.com/file/d/1ZyXwVuTsRqPoNmLk/view?usp=sharing");
  await admin.waitForSelector(`${m} .qa-ok`);
  assert.match(await admin.textContent(`${m} [data-qa-preview]`), /Google Drive/);
  await admin.fill(`${m} [name=caption]`, "A fornada das 6h chegou! Passe aqui e garanta o seu.");
  await shot(admin, "qa-1-modal");
  await admin.click(`${m} [type=submit]`);
  await admin.waitForSelector(`${m} [data-qa-result]:not([hidden]) [data-qa-link]`);
  link = await admin.inputValue(`${m} [data-qa-link]`);
  await shot(admin, "qa-2-pronto");
  assert.match(link, /\/aprovacao\/#[A-Za-z0-9_-]{40,}/);
  assert.equal(await admin.evaluate(() => navigator.clipboard.readText()), link, "link copiado");
  assert.match(await admin.getAttribute(`${m} a[href^="https://wa.me/"]`, "href"), /Reels%20da%20fornada/);
  const saved = await store.getContent(reels.id);
  assert.equal(saved.caption, "A fornada das 6h chegou! Passe aqui e garanta o seu.");
  assert.equal((await store.listAssets(reels.id)).length, 1, "link do vídeo vira arquivo do conteúdo");
  await admin.keyboard.press("Escape");
  await admin.waitForSelector("#quick-approval-modal:not([open])", { state: "attached" });
  await admin.keyboard.press("Escape");
  await admin.waitForSelector("#content-drawer:not([open])", { state: "attached" });
});

await step("Cliente abre o link (sem login): cai direto no conteúdo (vídeo do Drive e legenda), sem lista nem calendário, e aprova", async () => {
  const client = await context();
  await client.goto(link.replace(/^https?:\/\/[^/]+/, ORIGIN));
  await client.waitForSelector(".ap-detail--inline[open] .ap-detail__title");
  assert.equal(await client.textContent(".ap-detail__title"), "Reels da fornada");
  assert.equal(await client.locator(".ap-card").count(), 0, "sem lista");
  assert.equal(await client.locator("[data-ap-layout]").count(), 0, "sem lista/calendário");
  assert.equal(await client.locator(".ap-progress").count(), 0, "sem barra de progresso");
  assert.equal(await client.isVisible("[data-ap-close]"), false, "não tem o que fechar");
  // Vídeo do Drive: capa + "Toque para assistir" na página; ao tocar, o player do Drive abre grande (tela cheia)
  assert.equal(await client.locator(".ap-single iframe").count(), 0, "o player do Drive não fica espremido na página");
  assert.match(await client.getAttribute(".ap-single [data-viewer-src] img", "src"), /drive\.google\.com\/thumbnail\?id=1ZyXwVuTsRqPoNmLk/);
  await client.click(".ap-single [data-viewer-src]");
  await client.waitForSelector("dialog.media-viewer[open] iframe[src*='drive.google.com/file/d/1ZyXwVuTsRqPoNmLk/preview']");
  await shot(client, "qa-3b-player-drive");
  await client.click("dialog.media-viewer .media-viewer__close");
  await client.waitForFunction(() => !document.querySelector("dialog.media-viewer"));
  assert.match(await client.textContent(".ap-single"), /A fornada das 6h chegou!/);
  await shot(client, "qa-3-cliente");
  await client.click(".ap-single [data-ap-approve]");
  await client.click(".ap-single [data-ap-approve-now]");
  await client.waitForSelector("dialog.ap-dialog--small [name=name]");
  await client.fill("dialog.ap-dialog--small [name=name]", "Maria");
  await client.click("dialog.ap-dialog--small [type=submit]");
  await client.waitForFunction(() => /Aprovado por Maria/.test(document.querySelector(".ap-single")?.textContent || ""));
  // Celular: também direto no conteúdo, sem rolagem para o lado
  await client.setViewportSize({ width: 390, height: 844 });
  await client.reload();
  await client.waitForSelector(".ap-detail--inline[open] .ap-detail__title");
  assert.ok(await client.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, "sem rolagem lateral");
  await shot(client, "qa-4-cliente-celular");
  await client.context().close();
});

await step("Vários conteúdos do mesmo cliente num link só (barra de seleção)", async () => {
  await go("#/conteudos?modo=lista");
  await admin.evaluate(() => { const b = document.querySelector('[data-cal-mode="lista"]'); if (b) b.click(); });
  await admin.waitForSelector(`[data-pick="${post1.id}"]`);
  await admin.check(`[data-pick="${post1.id}"]`);
  await admin.check(`[data-pick="${post2.id}"]`);
  await admin.click("#bulk-bar [data-bulk-link]");
  const m = "#quick-approval-modal";
  await admin.waitForSelector(`${m}[open]`);
  assert.match(await admin.textContent(`${m} [data-qa-title]`), /2 conteúdos/);
  await admin.click(`${m} [type=submit]`);
  await admin.waitForSelector(`${m} [data-qa-result]:not([hidden])`);
  const batches = await store.listBatchSummary({ client_id: padaria.id });
  assert.equal(batches.length, 2, "um lote por link");
  const multi = await admin.inputValue(`${m} [data-qa-link]`);
  const client = await context();
  await client.goto(multi.replace(/^https?:\/\/[^/]+/, ORIGIN));
  await client.waitForSelector(".ap-card");
  assert.equal(await client.locator(".ap-card").count(), 2, "vários conteúdos: lista como antes");
  await client.context().close();
  await admin.keyboard.press("Escape");
});

await step("Sem vídeo nem legenda: avisa o que falta e não deixa lote sobrando", async () => {
  const empty = await make("Sem nada ainda", 6);
  const before = (await store.listBatchSummary({ client_id: padaria.id })).length;
  await go("#/conteudos?modo=lista");
  await admin.evaluate(() => { const b = document.querySelector('[data-cal-mode="lista"]'); if (b) b.click(); });
  await admin.waitForSelector(`[data-pick="${empty.id}"]`);
  if (await admin.isVisible("#bulk-bar [data-bulk-clear]")) await admin.click("#bulk-bar [data-bulk-clear]");
  await admin.locator(`[data-pick="${empty.id}"]`).scrollIntoViewIfNeeded();
  await admin.check(`[data-pick="${empty.id}"]`, { force: true });
  await admin.click("#bulk-bar [data-bulk-link]");
  const m = "#quick-approval-modal";
  await admin.waitForSelector(`${m}[open]`);
  await admin.click(`${m} [type=submit]`);
  await admin.waitForFunction(() => !document.querySelector("#quick-approval-modal .form-error")?.hidden);
  assert.match(await admin.textContent(`${m} .form-error`), /arte|legenda/i);
  assert.equal((await store.listBatchSummary({ client_id: padaria.id })).length, before, "lote desfeito");
  await admin.keyboard.press("Escape");
});

await step("Enviar o arquivo do vídeo: sobe pelo painel e o cliente assiste no próprio link, inteiro no celular", async () => {
  await go("#/conteudos");
  await admin.waitForSelector(`[data-row="${enviado.id}"]`);
  await admin.click('.row__title:text("Reels do forno a lenha")');
  await admin.waitForSelector(`#content-drawer[open] [data-quick-approval="${enviado.id}"]`);
  await admin.click(`[data-quick-approval="${enviado.id}"]`);
  const m = "#quick-approval-modal";
  await admin.waitForSelector(`${m}[open] [name=file]`);
  assert.equal(await admin.isVisible(`${m} [name=url]`), false, "o campo de link fica escondido");
  await admin.click(`${m} [type=submit]`);
  await admin.waitForSelector(`${m} .form-error:not([hidden])`);
  assert.match(await admin.textContent(`${m} .form-error`), /Escolha o arquivo/);
  await admin.setInputFiles(`${m} [name=file]`, FIXTURE("video-vertical.webm"));
  assert.match(await admin.textContent(`${m} [data-qa-file-name]`), /video-vertical\.webm · 0,3 MB/);
  await shot(admin, "qa-5-arquivo");
  await admin.click(`${m} [type=submit]`);
  await admin.waitForSelector(`${m} [data-qa-result]:not([hidden]) [data-qa-link]`, { timeout: 15000 });
  const url = await admin.inputValue(`${m} [data-qa-link]`);
  const assets = await store.listAssets?.(enviado.id) ?? [];
  assert.ok(assets.some((a) => a.kind === "video" && a.storage_path), "arquivo guardado no armazenamento do painel");
  // O roteador do navegador de teste não repassa o corpo de um File enviado por XHR (chega vazio);
  // no Supabase de verdade o arquivo chega inteiro. Recoloca os bytes para conferir a tela do cliente.
  const stored = fake.files.get(`content-media/${assets.find((a) => a.storage_path).storage_path}`);
  assert.equal(stored.type, "video/webm");
  if (!stored.body.length) stored.body = readFileSync(FIXTURE("video-vertical.webm"));
  await admin.keyboard.press("Escape");
  await admin.waitForSelector(`${m}:not([open])`, { state: "attached" });
  await admin.keyboard.press("Escape");
  // Cliente no iPhone: o vídeo (em pé) aparece inteiro acima dos botões, já carregado
  const phone = await browser.newContext({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "pt-BR" });
  await phone.route(`${SUPABASE_URL}/**`, async (route) => {
    const req = route.request();
    const a = await fake.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData(), bodyBuffer: req.postDataBuffer() });
    return a === "abort" ? route.abort("failed") : route.fulfill(a);
  });
  const c = await phone.newPage();
  await c.goto(url.replace(/^https?:\/\/[^/]+/, ORIGIN));
  await c.waitForSelector(".ap-detail--inline[open] video");
  await c.waitForFunction(() => document.querySelector(".ap-single video")?.videoWidth > 0, null, { timeout: 10000 });
  const fit = await c.evaluate(() => {
    const v = document.querySelector(".ap-single video").getBoundingClientRect();
    const foot = document.querySelector(".ap-single .ap-detail__foot").getBoundingClientRect();
    return { top: v.top, bottom: v.bottom, w: v.width, h: v.height, footTop: foot.top };
  });
  assert.ok(fit.h > fit.w * 1.5, `vídeo em pé, sem faixas pretas (${Math.round(fit.w)}x${Math.round(fit.h)})`);
  assert.ok(fit.top >= 0 && fit.bottom <= fit.footTop + 1, `vídeo inteiro acima dos botões (${Math.round(fit.bottom)} ≤ ${Math.round(fit.footTop)})`);
  assert.match(await c.textContent(".ap-single [data-ap-approve]"), /Aprovar/);
  await shot(c, "qa-6-cliente-celular");
  await phone.close();
});

await step("Sem erros no console", async () => { if (consoleErrors.length) console.log(consoleErrors.join(" || ")); assert.deepEqual(consoleErrors, []); });

await browser.close();
server.close();
console.log(`\n${results.filter((r) => r.startsWith("✔")).length}/${results.length} passos ok`);
