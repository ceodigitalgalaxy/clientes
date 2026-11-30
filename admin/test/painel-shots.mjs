/* Revisão visual do painel novo (menu lateral, Dashboard, Clientes, Financeiro)
   no emulador, com dados de TESTE (nada vai para o banco). Claro e escuro, computador e celular.
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs SHOTS=/pasta node admin/test/painel-shots.mjs */
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";
import { todayBR, monthDue } from "../../site/admin/js/domain/finance.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5741;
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

const shot = async (pg, name, full = false) => { await pg.waitForTimeout(500); await pg.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }); };
const go = async (pg, hash) => { await pg.evaluate((h) => { location.hash = h; }, hash); await pg.waitForTimeout(700); };

for (const [scheme, tag] of [["light", "claro"], ["dark", "escuro"]]) {
  const d = await page({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, scheme);
  await go(d, "#/dashboard"); await shot(d, `${tag}-01-dashboard`, true);
  await go(d, "#/clientes"); await shot(d, `${tag}-02-clientes`);
  if (tag === "claro") {
    await d.click('[data-crm-mode="kanban"]'); await shot(d, `${tag}-03-kanban`);
    await d.click('[data-crm-mode="lista"]');
    await go(d, `#/cliente?id=${c1.id}`); await shot(d, `${tag}-04-ficha`, true);
    await go(d, `#/cliente?id=${c1.id}&aba=financeiro`); await shot(d, `${tag}-05-ficha-fin`);
    await go(d, `#/cliente?id=${c1.id}&aba=historico`); await shot(d, `${tag}-05b-ficha-hist`);
    await go(d, "#/financeiro"); await shot(d, `${tag}-06-visao`, true);
    await go(d, "#/entradas"); await shot(d, `${tag}-07-entradas`);
    await d.click('[data-fin-new="receita"]'); await d.click('.fin-kind__opt:has(input[value="parcelado"])');
    await d.fill('#fin-modal [name="amount"]', "1.000,00"); await d.fill('#fin-modal [name="count"]', "3"); await shot(d, `${tag}-08-form-parcelado`);
    await d.keyboard.press("Escape");
    await go(d, "#/parcelamentos"); await shot(d, `${tag}-09-parcelamentos`);
    await d.click("[data-inst-open]"); await shot(d, `${tag}-10-parcelas`); await d.keyboard.press("Escape");
    await go(d, "#/pagamentos"); await shot(d, `${tag}-11-calendario`);
    await go(d, "#/contratos"); await shot(d, `${tag}-12-contratos`, true);
    await go(d, "#/relatorios"); await shot(d, `${tag}-13-relatorios`, true);
    await go(d, "#/configuracoes"); await shot(d, `${tag}-14-config`);
    await d.click('[data-action="toggle-inbox"]'); await shot(d, `${tag}-15-avisos`); await d.click('[data-action="toggle-inbox"]');
    await d.click("[data-sidebar-collapse]"); await go(d, "#/conteudos"); await shot(d, `${tag}-16-recolhido-conteudos`);
  } else {
    await go(d, "#/financeiro"); await shot(d, `${tag}-06-visao`);
    await go(d, `#/cliente?id=${c1.id}`); await shot(d, `${tag}-04-ficha`);
    await go(d, "#/gestao"); await shot(d, `${tag}-17-demandas`);
  }
  await d.context().close();
}
const m = await page({ ...devices["iPhone 13"] });
await go(m, "#/dashboard"); await shot(m, "cel-01-dashboard");
await m.click("[data-sidebar-open]"); await m.waitForTimeout(400); await shot(m, "cel-02-menu");
await m.click('.admin-nav [data-route="clientes"]'); await m.waitForTimeout(700); await shot(m, "cel-03-clientes");
await go(m, `#/cliente?id=${c1.id}`); await shot(m, "cel-04-ficha");
await go(m, "#/pagamentos"); await shot(m, "cel-05-calendario");
await go(m, "#/parcelamentos"); await shot(m, "cel-06-parcelamentos");
const side = await m.evaluate(() => document.documentElement.scrollWidth - innerWidth);
console.log("rolagem lateral no celular:", side);
console.log(errors.length ? `ERROS:\n${[...new Set(errors)].join("\n")}` : "sem erros no console");
await browser.close(); server.close();
