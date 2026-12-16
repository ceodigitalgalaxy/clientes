/* Diagnóstico visual da página de aprovação com cada tipo de mídia (vídeo enviado,
   YouTube, YouTube Shorts, Google Drive, imagem 4:5), no iPhone e no computador.
   Usa a internet de verdade para os players do YouTube e do Drive.
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs SHOTS=/pasta node admin/test/aprovacao-midia-shots.mjs */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { validateContent } from "../../site/admin/js/domain/rules.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = (name) => readFileSync(path.join(HERE, "fixtures", name));
const PORT = 5754;
const SHOTS = process.env.SHOTS || "/tmp";
const store = createMemoryStore();
const fake = createFakeSupabase({ store, publishableKey: SUPABASE_PUBLISHABLE_KEY });
const padaria = await store.createClient({ name: "Padaria Central", slug: "padaria-central", active: true });
const actor = { id: "x", member: true, username: "admdg-teste" };
const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function linkFor(title, format, asset) {
  const c = await store.createContent(validateContent({ client_id: padaria.id, title, scheduled_date: today, scheduled_time: "10:00", network: "instagram", format, caption: "Legenda de teste para o cliente aprovar. #padaria" }).value);
  if (asset.file) {
    const p = `${padaria.id}/${c.id}/${asset.file}`;
    fake.files.set(`content-media/${p}`, { type: asset.type, body: FIX(asset.file) });
    await store.addAsset({ content_id: c.id, kind: asset.kind, role: "midia", storage_path: p, position: 0 });
  } else {
    await store.addAsset({ content_id: c.id, kind: asset.kind, role: "midia", url: asset.url, position: 0 });
  }
  const b = await store.createBatch({ client_id: padaria.id, title, month: `${today.slice(0, 7)}-01`, approval_mode: "final" }, actor);
  await store.approvalSetItems(actor, { p_batch: b.id, p_contents: [c.id] });
  const { token } = await store.approvalPublish(actor, { p_batch: b.id, p_items: null, p_title: title, p_intro: "", p_mode: "final" });
  return `http://localhost:${PORT}/aprovacao/#${token}`;
}

const CASES = [
  ["video-enviado-vertical", "Reels enviado (arquivo)", "reels", { file: "video-vertical.webm", type: "video/webm", kind: "video" }],
  ["youtube", "Vídeo do YouTube", "reels", { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", kind: "video" }],
  ["youtube-shorts", "YouTube Shorts", "reels", { url: "https://www.youtube.com/shorts/aqz-KE-bpKQ", kind: "video" }],
  ["drive-reels", "Reels no Google Drive", "reels", { url: "https://drive.google.com/file/d/1DcydF38P5X_O4YqIpXRzn1VZudOnos2l/view?usp=drive_link", kind: "video" }],
  ["imagem-4x5", "Post 4:5", "post", { file: "post-4x5.png", type: "image/png", kind: "image" }]
];
const links = [];
for (const [key, title, format, asset] of CASES) links.push([key, await linkFor(title, format, asset)]);

const server = createPreviewServer({ port: PORT });
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
const browser = await chromium.launch();
const report = [];
const ONLY = process.env.ONLY;
for (const [size, opts] of [["celular", { ...devices["iPhone 13"] }], ["celular-alto", { viewport: { width: 390, height: 780 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }], ["computador", { viewport: { width: 1366, height: 800 } }]]) {
  const ctx = await browser.newContext({ locale: "pt-BR", ...opts });
  await ctx.route(`${SUPABASE_URL}/**`, async (route) => {
    const req = route.request();
    const a = await fake.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData(), bodyBuffer: req.postDataBuffer() });
    return a === "abort" ? route.abort("failed") : route.fulfill(a);
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const [key, url] of links.filter(([k]) => !ONLY || k === ONLY)) {
    const t0 = Date.now();
    await page.goto("about:blank");
    await page.goto(url);
    await page.waitForSelector("[data-ap-single], .ap-list, .ap-error", { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(4000);   // players externos carregando
    const box = await page.evaluate(() => {
      const el = document.querySelector(".media video, .media img, .media__frame, .media-fallback, .ap-player");
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const v = el.tagName === "VIDEO" ? { vw: el.videoWidth, vh: el.videoHeight } : {};
      return { tag: el.tagName.toLowerCase() + (el.className ? `.${String(el.className).split(" ")[0]}` : ""), w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top + scrollY), ...v, vpw: innerWidth, vph: innerHeight };
    });
    report.push(`${size} ${key}: ${JSON.stringify(box)} (${Date.now() - t0} ms)`);
    await page.screenshot({ path: `${SHOTS}/${size}-${key}.png` });
    // Vídeo do Drive: tocar na capa abre o player grande, em tela cheia
    if (await page.locator("[data-viewer-src]").count()) {
      await page.click("[data-viewer-src]");
      await page.waitForTimeout(6000);
      const frame = await page.evaluate(() => { const r = document.querySelector(".media-viewer__frame")?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null; });
      report.push(`${size} ${key} aberto: ${JSON.stringify(frame)}`);
      await page.screenshot({ path: `${SHOTS}/${size}-${key}-aberto.png` });
      await page.keyboard.press("Escape");
    }
  }
  if (errors.length) report.push(`${size} ERROS: ${errors.join(" | ")}`);
  await ctx.close();
}
console.log(report.join("\n"));
await browser.close(); server.close();
