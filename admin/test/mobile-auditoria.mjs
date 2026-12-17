/* Revisão visual do painel novo (menu lateral, Dashboard, Clientes, Financeiro)
   no emulador, com dados de TESTE (nada vai para o banco). Claro e escuro, computador e celular.
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs SHOTS=/pasta node admin/test/painel-shots.mjs */
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";
import { todayBR, monthDue } from "../../site/admin/js/domain/finance.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5749;
const SHOTS = process.env.SHOTS || "/tmp";
const store = createMemoryStore();
const fake = createFakeSupabase({ store, publishableKey: SUPABASE_PUBLISHABLE_KEY });
const mk = (name, slug, extra) => store.createClient({ name, slug, active: true, ...extra });
const c1 = await mk("Padaria Central", "padaria-central", { stage: "ativo", contact_name: "Ana Souza", whatsapp: "19987654321", city: "Campinas", services: ["Gestão de redes sociais", "Tráfego pago"], tags: ["vip"], segment: "Alimentação" });
const c2 = await mk("Estúdio Luz", "estudio-luz", { stage: "ativo", contact_name: "Bruno Lima", whatsapp: "11912345678", city: "São Paulo", services: ["Fotos e vídeos"] });
const c3 = await mk("Pet Amigo", "pet-amigo", { stage: "negociacao", contact_name: "Carla", city: "Valinhos", services: ["Identidade visual"] });
await mk("Clínica Sorriso", "clinica-sorriso", { stage: "lead", contact_name: "Dr. Paulo", city: "Campinas" });
await mk("Loja Verde", "loja-verde", { stage: "proposta", contact_name: "Júlia", services: ["Sites e landing pages"] });
await mk("Academia Forte", "academia-forte", { stage: "pausado", contact_name: "Rafa" });
fake.addUser("admdg-teste", "Senha-de-teste-123", { name: "Bruna Admin" });
const server = createPreviewServer({ port: PORT });
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
const browser = await chromium.launch();
const errors = [];

async function page(opts, scheme = "light") {
  const ctx = await browser.newContext({ ...opts, colorScheme: scheme });
  await ctx.addInitScript(() => { try { localStorage.setItem("dg-painel-conteudos-modo", "lista"); } catch { /* sem armazenamento */ } });
  await ctx.route(`${SUPABASE_URL}/**`, async (route) => {
    const req = route.request();
    const a = await fake.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData(), bodyBuffer: req.postDataBuffer() });
    return a === "abort" ? route.abort("failed") : route.fulfill(a);
  });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load")) errors.push(m.text()); });
  await p.goto(`http://localhost:${PORT}/admin/`);
  await p.fill('#login-form [name="username"]', "admdg-teste");
  await p.fill('#login-form [name="password"]', "Senha-de-teste-123");
  await p.click("#login-form [type=submit]");
  await p.waitForSelector("#app:not([hidden])");
  return p;
}
const call = (p, path, body) => p.evaluate(async ({ url, key, path, body }) => {
  let token = null;
  for (const k of Object.keys(localStorage)) { try { const v = JSON.parse(localStorage.getItem(k)); if (v?.access_token) token = v.access_token; } catch { /* outra */ } }
  const r = await fetch(`${url}/rest/v1/${path}`, { method: "POST", body: JSON.stringify(body), headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" } });
  return r.json();
}, { url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY, path, body });

// Dados de teste
const p = await page({ viewport: { width: 1440, height: 900 } });
const cats = fake.finance.categories;
const cat = (n) => cats.find((c) => c.name === n).id;
const today = todayBR();
const month = today.slice(0, 7);
const acc = fake.finance.accounts[0].id;
const start = monthDue(`${month}-01`, -5).slice(0, 7);
for (const [cl, cents, day] of [[c1, 180000, 10], [c2, 120000, 5]]) {
  await call(p, "fin_contracts", { client_id: cl.id, amount_cents: cents, due_day: day, start_month: `${start}-01`, category_id: cat("Mensalidade de cliente"), method: "pix" });
}
for (let i = -5; i <= 0; i += 1) await call(p, "rpc/fin_generate_monthly", { p_month: monthDue(`${month}-01`, i) });
await call(p, "rpc/fin_generate_until", { p_until: monthDue(`${month}-01`, 1) });
// Pagou os meses passados, menos o último da Padaria (fica atrasado)
for (const e of fake.finance.entries.filter((x) => x.due_date < today)) {
  if (e.client_id === c1.id && e.due_date.slice(0, 7) === monthDue(`${month}-01`, -1).slice(0, 7)) continue;
  fake.finance.settlements.push({ id: crypto.randomUUID(), entry_id: e.id, account_id: acc, amount_cents: e.amount_cents, paid_on: e.due_date, method: "pix", notes: null, voided_at: null, voided_by: null, void_reason: null, request_id: crypto.randomUUID(), created_by: null, created_at: new Date().toISOString() });
}
await call(p, "fin_contracts", { direction: "despesa", description: "Canva Pro", counterparty: "Canva", amount_cents: 3490, due_day: 12, start_month: `${month}-01`, category_id: cat("Ferramentas e assinaturas"), method: "cartao" });
await call(p, "rpc/fin_generate_until", { p_until: monthDue(`${month}-01`, 1) });
await call(p, "rpc/fin_create_installments", { p_direction: "despesa", p_description: "Notebook", p_category: cat("Equipamentos"), p_mode: "total", p_amount_cents: 600000, p_count: 10, p_first_due: monthDue(`${month}-01`, -2).slice(0, 8) + "15", p_counterparty: "Loja X", p_method: "cartao", p_request: crypto.randomUUID() });
await call(p, "rpc/fin_create_installments", { p_direction: "receita", p_description: "Site institucional", p_category: cat("Projeto avulso"), p_mode: "parcela", p_amount_cents: 150000, p_count: 3, p_first_due: `${month}-20`, p_client: c3.id, p_method: "pix", p_request: crypto.randomUUID() });
for (let i = -5; i <= 0; i += 1) {
  const r = await call(p, "fin_entries", { direction: "despesa", description: "Freelancer de vídeo", amount_cents: 45000 + i * 3000, category_id: cat("Freelancers e terceiros"), competence_date: `${monthDue(`${month}-01`, i).slice(0, 7)}-01`, due_date: `${monthDue(`${month}-01`, i).slice(0, 7)}-25`, request_id: crypto.randomUUID() });
  if (i < 0) fake.finance.settlements.push({ id: crypto.randomUUID(), entry_id: r[0].id, account_id: acc, amount_cents: r[0].amount_cents, paid_on: r[0].due_date, method: "pix", notes: null, voided_at: null, voided_by: null, void_reason: null, request_id: crypto.randomUUID(), created_by: null, created_at: new Date().toISOString() });
}
await call(p, "client_notes", { client_id: c1.id, kind: "reuniao", body: "Reunião de alinhamento: aprovou o calendário de dezembro." });


/* ---------- Auditoria do celular: prints + texto saindo da caixa + rolagem lateral ---------- */
import { validateContent } from "../../site/admin/js/domain/rules.js";
const longClient = await mk("Clínica Odontológica Sorriso Perfeito & Estética Avançada", "clinica-sorriso-perfeito", { stage: "ativo", contact_name: "Dra. Maria Fernanda de Albuquerque", whatsapp: "11987651234", city: "São José dos Campos", services: ["Gestão de redes sociais", "Tráfego pago", "Fotos e vídeos"] });
for (const [i, t] of ["Reels: bastidores da fornada das seis da manhã com o padeiro chefe", "Carrossel 10 dicas para conservar o pão por mais tempo", "Post promoção de Natal", "Stories enquete"].entries()) {
  await store.createContent(validateContent({ client_id: [c1, longClient, c2, c1][i].id, title: t, scheduled_date: today.slice(0, 8) + String(10 + i).padStart(2, "0"), scheduled_time: "10:00", network: "instagram", format: ["reels", "carrossel", "post", "stories"][i], caption: "Legenda de teste com bastante texto para ver a quebra de linha no celular. #padaria #pao" }).value);
}
for (const [i, t] of ["Black Friday - Carrossel com 10 produtos em destaque e frete grátis", "Remarketing site", "Promo Natal Stories"].entries()) await call(p, "ads", { client_id: [c1, longClient, c2][i].id, title: t, platform: "meta", objective: "mensagens", format: "imagem", creative_stage: "referencia", campaign_context: "Ideia geral da campanha" });
for (const [i, t] of ["Editar reels da padaria com legenda e trilha nova para o fim de semana", "Arte promo Natal", "Relatório mensal de resultados do tráfego pago", "Ajustar logo"].entries()) await call(p, "tasks", { title: t, client_id: [c1, longClient, c2, null][i]?.id ?? null, priority: ["alta", "media", "baixa", "urgente"][i] });

const phone = (w, h) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
// tamanho, opções, fonte aumentada?  (320 = iPhone com "Zoom de tela" / Android pequeno)
const ALL_SIZES = [["390", { ...devices["iPhone 13"] }, false], ["360", phone(360, 740), false], ["320", phone(320, 640), false], ["390g", { ...devices["iPhone 13"] }, true], ["360g", phone(360, 740), true], ["1280d", { viewport: { width: 1280, height: 800 } }, false], ["1024d", { viewport: { width: 1024, height: 768 } }, false]];
const SIZES = ALL_SIZES.filter(([s]) => !process.env.SIZES || process.env.SIZES.split(",").includes(s));
const ROUTES = ["#/dashboard", "#/inicio", "#/demandas", "#/gestao?modo=quadro", "#/gestao?modo=lista", "#/anuncios", "#/conteudos", "#/aprovacoes", "#/clientes",
  `#/cliente?id=${longClient.id}`, `#/cliente?id=${c1.id}&aba=financeiro`, `#/cliente?id=${c1.id}&aba=historico`, `#/cliente?id=${c1.id}&aba=arquivos`,
  "#/financeiro", "#/entradas", "#/despesas", "#/parcelamentos", "#/pagamentos", "#/contratos", "#/relatorios", "#/equipe", "#/lixeira", "#/importar", "#/configuracoes"];

const audit = (pg) => pg.evaluate(() => {
  const out = [];
  const vw = document.documentElement.clientWidth;
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${[...el.classList].slice(0, 2).map((c) => `.${c}`).join("")}`;
  const hidden = (el) => el.closest("dialog:not([open]), [hidden], .visually-hidden, .sr-only") || (el.closest("details:not([open])") && !el.closest("summary")) || [el, el.parentElement].some((x) => x && getComputedStyle(x).clip !== "auto" && x.getBoundingClientRect().width <= 2) || (el.closest(".sidebar") && !document.body.classList.contains("sidebar-open"));
  const isBox = (el) => {
    if (el === document.body) return true;
    const cs = getComputedStyle(el);
    if (["BUTTON", "A", "LABEL", "TD", "TH", "LI", "SELECT"].includes(el.tagName) && (cs.backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(cs.borderTopWidth) > 0)) return true;
    if (el.tagName === "BUTTON") return true;
    return cs.backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(cs.borderLeftWidth) > 0 || parseFloat(cs.borderRightWidth) > 0 || cs.overflowX !== "visible";
  };
  const scrollsX = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o === "auto" || o === "scroll") return a; } return null; };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || hidden(el) || el.closest("script, style, option, svg, textarea")) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || parseFloat(cs.opacity) === 0) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0);
    if (!rects.length) continue;
    const left = Math.min(...rects.map((r) => r.left)), right = Math.max(...rects.map((r) => r.right));
    const txt = n.textContent.trim().slice(0, 40);
    // reticências de propósito: o texto é cortado com "…"
    let ell = null; for (let a = el; a && a !== document.body; a = a.parentElement) { const c = getComputedStyle(a); if (c.textOverflow === "ellipsis" && c.overflowX !== "visible") { ell = a; break; } if (c.webkitLineClamp && c.webkitLineClamp !== "none") { ell = a; break; } }
    if (ell) continue;
    const sc = scrollsX(el);
    if (!sc && (right > vw + 1 || left < -1) && getComputedStyle(el).position !== "fixed") out.push(`passa da tela: ${name(el)} "${txt}"`);
    let box = el; while (box && !isBox(box)) box = box.parentElement;
    if (!box || box === document.body) continue;
    if (sc && sc.contains(box) === false) continue;
    const b = box.getBoundingClientRect();
    const bs = getComputedStyle(box);
    if (box === sc) continue;
    if (right > b.right + 1 || left < b.left - 1) out.push(`texto sai da caixa: ${name(box)} "${txt}" (${Math.round(left)}–${Math.round(right)} em ${Math.round(b.left)}–${Math.round(b.right)})`);
    else if (box.tagName !== "TEXTAREA" && bs.overflowY === "visible" && bs.height !== "auto") {
      const top = Math.min(...rects.map((r) => r.top)), bottom = Math.max(...rects.map((r) => r.bottom));
      if (bottom > b.bottom + 2 || top < b.top - 2) out.push(`texto vaza por cima/baixo: ${name(box)} "${txt}"`);
    }
  }
  return [...new Set(out)].slice(0, 30);
});
// Fonte do celular aumentada (Android "tamanho da fonte"/Samsung): +20% em todo texto
const bigText = (pg) => pg.evaluate(() => {
  const els = [...document.querySelectorAll("body *")].filter((el) => !el.hasAttribute("data-big"));
  const sizes = els.map((el) => parseFloat(getComputedStyle(el).fontSize));   // lê tudo antes de mudar (senão o filho herda e soma)
  els.forEach((el, i) => { el.setAttribute("data-big", ""); if (sizes[i]) el.style.fontSize = `${(sizes[i] * 1.2).toFixed(1)}px`; });
});
const shot = async (pg, name, full = false) => { await pg.waitForTimeout(300); try { await pg.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }); } catch { await pg.screenshot({ path: `${SHOTS}/${name}.png` }).catch(() => {}); } };
const go = async (pg, hash) => { await pg.evaluate((h) => { location.hash = h; }, hash); await pg.waitForTimeout(600); };
const report = [];
const MODALS = [
  ["novo-cliente", "#/clientes", ['[data-action="new-client"]:visible']],
  ["nova-receita", "#/entradas", ['[data-fin-new="receita"]:visible']],
  ["nova-receita-parcelada", "#/entradas", ['[data-fin-new="receita"]:visible', '.fin-kind__opt:has-text("Parcelado")']],
  ["nova-despesa", "#/despesas", ['[data-fin-new="despesa"]:visible']],
  ["receber", "#/entradas", ["[data-fin-quickpay]:visible"]],
  ["lancamento", "#/entradas", ["[data-fin-open]:visible"]],
  ["novo-contrato", "#/contratos", ["[data-contract-new]:visible"]],
  ["nova-demanda", "#/gestao", ['[data-action="new-task"]:visible']],
  ["demanda", "#/gestao?modo=lista", ['text="Arte promo Natal"']],
  ["demanda-quadro", "#/gestao?modo=quadro", [".tcard:visible"]],
  ["novo-conteudo", "#/conteudos", ['[data-action="new-content"]:visible']],
  ["conteudo", "#/conteudos", [".row__title:visible"]],
  ["link-aprovacao", "#/conteudos", [".row__title:visible", "#content-drawer [data-quick-approval]:visible"]],
  ["excluir-conteudo", "#/conteudos", [".row__title:visible", "[data-delete-content]:visible"]],
  ["excluir-2a-etapa", "#/conteudos", [".row__title:visible", "[data-delete-content]:visible", 'dialog[open] button:has-text("Continuar")']],
  ["selecao-massa", "#/entradas", ["[data-pick-wrap]:visible"]],
  ["anuncio", "#/anuncios", [".adg__head:visible", ".adrow__main:visible"]],
  ["novo-anuncio", "#/anuncios", ['[data-action="new-ad"]:visible']],
  ["novo-lote", "#/aprovacoes", ['[data-action="new-batch"]:visible']],
  ["editar-cliente", `#/cliente?id=${c1.id}`, ["[data-crm-edit]:visible"]],
  ["novo-membro", "#/equipe", ['[data-action="new-member"]:visible']],
  ["pedido-edicao", "#/gestao", ['#view-gestao [data-action="new-task"]:visible', '#task-drawer [data-new-kind="edicao"]:visible']],
  ["nova-demanda-cartao", "#/gestao", ['#view-gestao [data-action="new-task"]:visible']],
  ["demandas-minhas", "#/demandas", ['[data-dnav-quem="minhas"]:visible']],
  ["avisos", "#/dashboard", ['[data-action="toggle-inbox"]']],
  ["menu", "#/dashboard", ["[data-sidebar-open]"]]
];
const check = async (pg, size, big, label, full) => {
  if (process.env.VERBOSE) console.error(size, label);
  if (big) await bigText(pg);
  const side = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const issues = await audit(pg);
  if (process.env.SHOT_ALL || size === "390" || size.endsWith("g")) await shot(pg, `m-${size}-${label}`, full);
  if (side > 0 || issues.length) report.push(`${size} ${label}: rolagem lateral ${side}px\n   ${issues.join("\n   ")}`);
};
for (const [size, opts, big] of SIZES) {
  let m = await page(opts);
  for (const r of ROUTES) {
    try {
      await go(m, r); await m.waitForTimeout(500);
      await check(m, size, big, r.replace(/id=[0-9a-f-]{36}/, "id").replace(/[#/?=&]+/g, "_").replace(/^_+/, ""), true);
    } catch (e) { report.push(`${size} ${r}: a verificação travou (${e.message.split("\n")[0].slice(0, 80)})`); await m.context().close().catch(() => {}); m = await page(opts); }
  }
  for (const [n, route, clicks] of MODALS) {
    if (n === "menu" && size.endsWith("d")) continue;   // no computador o menu já fica aberto ao lado
    try {
      await go(m, route); await m.waitForTimeout(300);
      for (const sel of clicks) { await m.locator(sel).first().click({ timeout: 3000 }); await m.waitForTimeout(500); }
    } catch (e) { report.push(`${size} ${n}: não abriu (${e.message.split("\n")[0].slice(0, 120)})`); await m.reload(); await m.waitForSelector("#app:not([hidden])"); continue; }
    await check(m, size, big, n, false);
    await m.keyboard.press("Escape"); await m.waitForTimeout(150); await m.keyboard.press("Escape");
    await m.reload(); await m.waitForSelector("#app:not([hidden])");
  }
  await m.context().close();
}
/* ---------- Portal do cliente e página de aprovação ---------- */
fake.addUser("padaria-teste", "Senha-padaria-123", { kind: "cliente", clientId: c1.id });
const actor = { id: "x", member: true, username: "admdg-teste" };
const padariaContents = (await store.listContents({})).filter((c) => c.client_id === c1.id).map((c) => c.id);
const batchLink = async (ids, title) => {
  const b = await store.createBatch({ client_id: c1.id, title, month: `${month}-01`, approval_mode: "ideia" }, actor);
  await store.approvalSetItems(actor, { p_batch: b.id, p_contents: ids });
  return (await store.approvalPublish(actor, { p_batch: b.id, p_items: null, p_title: title, p_intro: "", p_mode: "ideia" })).token;
};
const single = await batchLink(padariaContents.slice(0, 1), "Reels da semana");
const multi = await batchLink(padariaContents, "Calendário de dezembro");
for (const [size, opts, big] of SIZES) {
  const ctx = await browser.newContext({ ...opts });
  await ctx.route(`${SUPABASE_URL}/**`, async (route) => {
    const req = route.request();
    const a = await fake.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData(), bodyBuffer: req.postDataBuffer() });
    return a === "abort" ? route.abort("failed") : route.fulfill(a);
  });
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => errors.push(e.message));
  const see = async (name) => { await pg.waitForTimeout(700); await check(pg, size, big, name, true); };
  const tryClick = async (sel) => { try { await pg.locator(sel).first().click({ timeout: 3000 }); await pg.waitForTimeout(500); return true; } catch { report.push(`${size}: não achei ${sel}`); return false; } };
  const fresh = async (url) => { await pg.goto("about:blank"); await pg.goto(url); await pg.waitForTimeout(900); };
  const ap = `http://localhost:${PORT}/aprovacao/#`;
  await fresh(ap + single); await see("aprovacao-unica");
  if (await tryClick("[data-ap-request]:visible")) await see("aprovacao-unica-ajuste");
  await fresh(ap + single);
  if (await tryClick("[data-ap-approve]:visible")) await see("aprovacao-unica-confirmar");
  await fresh(ap + multi); await see("aprovacao-lote");
  if (await tryClick(".ap-card:visible, [data-ap-open]:visible")) await see("aprovacao-lote-detalhe");
  await fresh(ap + multi);
  if (await tryClick('button:has-text("Calendário"):visible')) await see("aprovacao-lote-calendario");
  await fresh(ap + multi);
  if (await tryClick('button:has-text("Aprovar todos"):visible')) await see("aprovacao-lote-todos");
  await fresh(`http://localhost:${PORT}/`);
  await see("portal-login");
  await pg.fill('#login-form [name="username"]', "padaria-teste");
  await pg.fill('#login-form [name="password"]', "Senha-padaria-123");
  await pg.click("#login-form [type=submit]");
  await pg.waitForTimeout(1500);
  await see("portal");
  if (await tryClick('button:has-text("Ver o conteúdo"):visible, a:has-text("Ver o conteúdo"):visible')) { await see("portal-conteudo"); await pg.keyboard.press("Escape"); await pg.waitForTimeout(300); }
  if (await tryClick('[data-view-mode="week"]:visible')) await see("portal-semana");
  await ctx.close();
}
console.log(report.length ? report.join("\n") : "nada fora do lugar");
console.log(errors.length ? `ERROS:\n${[...new Set(errors)].join("\n")}` : "sem erros no console");
await browser.close(); server.close();
