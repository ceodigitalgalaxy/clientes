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

const SIZES = [["390", { ...devices["iPhone 13"] }], ["360", { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }]];
const ROUTES = ["#/dashboard", "#/inicio", "#/demandas", "#/gestao?modo=quadro", "#/gestao?modo=lista", "#/anuncios", "#/conteudos", "#/aprovacoes", "#/clientes",
  `#/cliente?id=${longClient.id}`, `#/cliente?id=${c1.id}&aba=financeiro`, `#/cliente?id=${c1.id}&aba=historico`, `#/cliente?id=${c1.id}&aba=arquivos`,
  "#/financeiro", "#/entradas", "#/despesas", "#/parcelamentos", "#/pagamentos", "#/contratos", "#/relatorios", "#/equipe", "#/importar", "#/configuracoes"];

const audit = (pg) => pg.evaluate(() => {
  const out = [];
  const vw = document.documentElement.clientWidth;
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${[...el.classList].slice(0, 2).map((c) => `.${c}`).join("")}`;
  const clipped = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o !== "visible") return true; } return false; };
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; };
  for (const el of document.querySelectorAll("body *")) {
    if (!visible(el) || el.closest("dialog:not([open]), [hidden], svg, .visually-hidden") || (el.closest(".sidebar") && !document.body.classList.contains("sidebar-open"))) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if ((r.right > vw + 1 || r.left < -1) && !clipped(el) && cs.position !== "fixed") out.push(`passa da tela: ${name(el)} (${Math.round(r.left)}→${Math.round(r.right)}) "${(el.textContent || "").trim().slice(0, 40)}"`);
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText && el.scrollWidth > el.clientWidth + 2 && cs.overflowX === "visible" && cs.textOverflow !== "ellipsis" && !["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) out.push(`texto sai da caixa: ${name(el)} "${el.textContent.trim().slice(0, 40)}"`);
  }
  return [...new Set(out)].slice(0, 25);
});

const shot = async (pg, name, full = false) => { await pg.waitForTimeout(300); await pg.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }); };
const go = async (pg, hash) => { await pg.evaluate((h) => { location.hash = h; }, hash); await pg.waitForTimeout(600); };
const report = [];
for (const [size, opts] of SIZES) {
  const m = await page(opts);
  for (const r of ROUTES) {
    await go(m, r); await m.waitForTimeout(500);
    const side = await m.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    const issues = await audit(m);
    const tag = `${size}-${r.replace(/id=[0-9a-f-]{36}/, "id").replace(/[#/?=&]+/g, "_").replace(/^_+/, "")}`;
    if (size === "390") await shot(m, `m-${tag}`, true);
    if (side > 0 || issues.length) report.push(`${size} ${r.replace(/id=[0-9a-f-]{36}/, "id=…")}: rolagem lateral ${side}px\n   ${issues.join("\n   ")}`);
  }
  const modals = [
    ["novo-cliente", async () => { await go(m, "#/clientes"); await m.locator('[data-action="new-client"]:visible').first().click(); }],
    ["nova-entrada", async () => { await go(m, "#/entradas"); await m.locator('[data-fin-new="receita"]:visible').first().click(); }],
    ["nova-demanda", async () => { await go(m, "#/gestao"); await m.locator('[data-action="new-task"]:visible').first().click(); }],
    ["novo-conteudo", async () => { await go(m, "#/conteudos"); await m.locator('[data-action="new-content"]:visible').first().click(); }],
    ["avisos", async () => { await go(m, "#/dashboard"); await m.click('[data-action="toggle-inbox"]'); }],
    ["menu", async () => { await go(m, "#/dashboard"); await m.click("[data-sidebar-open]"); }]
  ];
  for (const [n, open] of modals) {
    try { await open(); await m.waitForTimeout(600); } catch (e) { report.push(`${size} ${n}: não abriu (${e.message.split("\n")[0]})`); continue; }
    const issues = await audit(m);
    if (size === "390") await shot(m, `m-${size}-${n}`);
    if (issues.length) report.push(`${size} janela ${n}:\n   ${issues.join("\n   ")}`);
    await m.keyboard.press("Escape"); await m.waitForTimeout(200);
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
for (const [size, opts] of SIZES) {
  const ctx = await browser.newContext({ ...opts });
  await ctx.route(`${SUPABASE_URL}/**`, async (route) => {
    const req = route.request();
    const a = await fake.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData(), bodyBuffer: req.postDataBuffer() });
    return a === "abort" ? route.abort("failed") : route.fulfill(a);
  });
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => errors.push(e.message));
  const check = async (name) => {
    await pg.waitForTimeout(700);
    const side = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    const issues = await audit(pg);
    if (size === "390") await shot(pg, `m-${size}-${name}`, true);
    if (side > 0 || issues.length) report.push(`${size} ${name}: rolagem lateral ${side}px\n   ${issues.join("\n   ")}`);
  };
  for (const [name, token] of [["aprovacao-unica", single], ["aprovacao-lote", multi]]) { await pg.goto(`http://localhost:${PORT}/aprovacao/#${token}`); await check(name); }
  await pg.goto(`http://localhost:${PORT}/`);
  await check("portal-login");
  await pg.fill('#login-form [name="username"]', "padaria-teste");
  await pg.fill('#login-form [name="password"]', "Senha-padaria-123");
  await pg.click("#login-form [type=submit]");
  await pg.waitForTimeout(1200);
  await check("portal");
  await ctx.close();
}
console.log(report.length ? report.join("\n") : "nada fora do lugar");
console.log(errors.length ? `ERROS:\n${[...new Set(errors)].join("\n")}` : "sem erros no console");
await browser.close(); server.close();
