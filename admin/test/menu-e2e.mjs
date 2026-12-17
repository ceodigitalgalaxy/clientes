/* Teste de ponta a ponta: menu novo e Demandas num lugar só (proposta de melhorias, fase "Por último").
   - Menu: Produção no topo (Rotina, Demandas, Aprovações, Lixeira) e Gestão embaixo (Dashboard, Financeiro…)
   - Colaboradora sem financeiro: o grupo Gestão some inteiro
   - Demandas: abas Quadro, Lista, Calendário, Anúncios + Minhas | Todas, lembrado e coerente entre as abas
   - Criar: digitar o título e Enter abre o cartão; o modelo (Post, Reels…) se escolhe dentro do cartão
   - Rotina abre primeiro, com "Nova demanda" e uma lista só de atrasadas
   - Celular: abas e seletor cabem na tela
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs node admin/test/menu-e2e.mjs */

import assert from "node:assert/strict";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5759;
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
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const navText = (p) => p.$$eval(".admin-nav > *:not([hidden])", (els) => els.filter((e) => e.offsetParent !== null || e.matches(".admin-nav__group")).map((e) => (e.matches(".nav-group") ? e.querySelector(".nav-group__toggle") : e).textContent.replace(/\d+/g, "").trim()));
const pressed = (p, view) => p.$eval(`#view-${view} [data-dnav-quem][aria-pressed="true"]`, (b) => b.dataset.dnavQuem);
const currentTab = (p, view) => p.$eval(`#view-${view} [data-ptab][aria-current="page"]`, (a) => a.dataset.ptab);

const admin = await login("admdg-teste", "Senha-de-teste-123");

await step("Abre na Rotina; menu com Produção no topo e Gestão embaixo", async () => {
  await admin.waitForFunction(() => location.hash === "#/inicio");
  const items = await navText(admin);
  assert.deepEqual(items.slice(0, 5), ["Produção", "Rotina", "Demandas", "Aprovações", "Lixeira"]);
  assert.deepEqual(items.slice(5), ["Gestão", "Dashboard", "Clientes", "Financeiro", "Calendário de pagamentos", "Contratos e serviços", "Relatórios", "Equipe"]);
  assert.equal(await admin.locator('.admin-nav a[href="#/conteudos"], .admin-nav a[href="#/demandas"]').count(), 0, "Conteúdos e Minhas demandas saem do menu");
  assert.equal(await admin.textContent('#view-inicio [data-action="new-task"]'), "Nova demanda");
  await shot(admin, "menu-1-rotina");
});

await step("Rotina: \"Nova demanda\" abre o formulário (tarefa, edição de vídeo ou post)", async () => {
  await admin.click('#view-inicio [data-action="new-task"]');
  await admin.waitForSelector("#task-drawer[open] [data-task-new]");
  const kinds = await admin.$$eval("#task-drawer .kind-pick .kind-chip", (b) => b.map((x) => x.textContent.trim()));
  assert.deepEqual(kinds, ["Tarefa", "Edição de vídeo", "Post do calendário"]);
  await admin.keyboard.press("Escape");
  await admin.waitForSelector("#task-drawer:not([open])", { state: "attached" });
});

await step("Demandas: abas Quadro, Lista, Calendário, Anúncios e o menu marca Demandas em todas", async () => {
  await admin.click('.admin-nav [data-route="gestao"]');
  await admin.waitForSelector("#view-gestao:not([hidden]) .tcol");
  assert.deepEqual(await admin.$$eval("#view-gestao [data-ptab]", (a) => a.map((x) => x.textContent.replace(/\d+/g, "").trim())), ["Quadro", "Lista", "Calendário", "Anúncios"]);
  assert.equal(await currentTab(admin, "gestao"), "quadro");
  await admin.click('#view-gestao [data-ptab="calendario"]');
  await admin.waitForSelector("#view-conteudos:not([hidden])");
  assert.equal(await currentTab(admin, "conteudos"), "calendario");
  assert.equal(await admin.getAttribute('.admin-nav [data-route="gestao"]', "aria-current"), "page");
  await admin.click('#view-conteudos [data-ptab="anuncios"]');
  await admin.waitForSelector("#view-anuncios:not([hidden])");
  assert.equal(await admin.isVisible("#view-anuncios .dnav__who"), false, "anúncios não têm Minhas/Todas");
  assert.equal(await admin.getAttribute('.admin-nav [data-route="gestao"]', "aria-current"), "page");
});

await step("Minhas | Todas: vale no quadro (filtro Só as minhas), na lista (Minhas demandas) e no calendário", async () => {
  await admin.click('#view-anuncios [data-ptab="quadro"]');
  await admin.waitForSelector("#view-gestao:not([hidden]) .tcol");
  assert.equal(await pressed(admin, "gestao"), "todas");
  await admin.click('#view-gestao [data-dnav-quem="minhas"]');
  await admin.waitForFunction(() => document.querySelector('#board-bar [name="person"]')?.value === "me");
  assert.equal(await pressed(admin, "gestao"), "minhas");
  await admin.click('#view-gestao [data-ptab="lista"]');
  await admin.waitForFunction(() => location.hash === "#/demandas");
  await admin.waitForSelector("#view-demandas:not([hidden])");
  assert.equal(await pressed(admin, "demandas"), "minhas");
  assert.equal(await currentTab(admin, "demandas"), "lista");
  await admin.click('#view-demandas [data-ptab="calendario"]');
  await admin.waitForFunction(() => /^#\/conteudos\?assignee=/.test(location.hash));
  assert.equal(await pressed(admin, "conteudos"), "minhas");
  await admin.click('#view-conteudos [data-dnav-quem="todas"]');
  await admin.waitForFunction(() => location.hash === "#/conteudos");
  await admin.click('#view-conteudos [data-ptab="lista"]');
  await admin.waitForFunction(() => location.hash === "#/gestao?modo=lista");
  await admin.waitForSelector("#view-gestao:not([hidden])");
  assert.equal(await pressed(admin, "gestao"), "todas");
  assert.equal(await admin.inputValue('#board-bar [name="person"]'), "");
});

await step("Escolher \"Só as minhas\" no filtro do quadro acende o Minhas lá em cima", async () => {
  await admin.click('#view-gestao [data-ptab="quadro"]');
  await admin.waitForSelector("#view-gestao .tcol");
  if (!(await admin.isVisible('#board-bar [name="person"]'))) await admin.click("#board-bar [data-board-filters]");
  await admin.selectOption('#board-bar [name="person"]', "me");
  await admin.waitForFunction(() => document.querySelector('#view-gestao [data-dnav-quem="minhas"]').getAttribute("aria-pressed") === "true");
  await admin.click('#view-gestao [data-dnav-quem="todas"]');
});

let created;
await step("Criar: Nova demanda abre o painel na hora; título + Enter cria e já abre o cartão", async () => {
  assert.equal(await admin.locator('#view-gestao [data-action="new-edit-request"]').count(), 0, "sem botão separado de Pedido de edição");
  await admin.click('#view-gestao [data-action="new-task"]');
  await admin.waitForSelector("#task-drawer[open] [data-task-new] [name=title]");
  await admin.fill("#task-drawer[open] [data-task-new] [name=title]", "Carrossel de Natal");
  await admin.press("#task-drawer[open] [data-task-new] [name=title]", "Enter");
  await admin.waitForSelector("#task-drawer[open] .tcard-layout");
  created = fake.tasks.all().find((t) => t.title === "Carrossel de Natal");
  assert.ok(created, "demanda criada");
  assert.equal(await admin.inputValue("#task-drawer .task-title"), "Carrossel de Natal");
});

await step("Modelo dentro do cartão: soma o checklist, sugere prazo e não duplica", async () => {
  await admin.waitForSelector("[data-task-template]");
  await admin.selectOption("[data-task-template]", "carrossel");
  await admin.waitForFunction(() => document.querySelectorAll("[data-checklist] [data-check-done]").length === 4);
  const items = await admin.$$eval("[data-checklist] .check-item, [data-checklist] li", (n) => n.map((x) => x.textContent.trim()).join(" | "));
  assert.match(items, /Roteiro das telas.*Arte das telas.*Legenda.*Revisão/s);
  await admin.waitForFunction(() => document.querySelector('[data-task-due="date"]')?.value);
  await admin.selectOption("[data-task-template]", "post");
  // Post traz Legenda e Revisão de novo: só entram Arte e Enviar para aprovação
  await admin.waitForFunction(() => document.querySelectorAll("[data-checklist] [data-check-done]").length === 6);
  await shot(admin, "menu-2-modelo");
  await admin.keyboard.press("Escape");
});

await step("Colaboradora sem financeiro: o grupo Gestão não aparece", async () => {
  const ana = await login("ana.teste", "Senha-da-Ana-123");
  await ana.waitForFunction(() => location.hash === "#/inicio");
  const items = await navText(ana);
  assert.ok(!items.includes("Gestão"), items.join(", "));
  assert.deepEqual(items, ["Produção", "Rotina", "Demandas"]);
  await ana.context().close();
});

await step("Celular: seletor e abas de Demandas cabem na tela", async () => {
  const phone = await login("admdg-teste", "Senha-de-teste-123", { ...devices["iPhone 13"] });
  await phone.evaluate(() => { location.hash = "#/gestao?modo=quadro"; });
  await phone.waitForSelector("#view-gestao:not([hidden]) .dnav");
  await phone.waitForTimeout(400);
  const r = await phone.evaluate(() => {
    const nav = document.querySelector("#view-gestao .dnav").getBoundingClientRect();
    return { wide: document.documentElement.scrollWidth - innerWidth, right: nav.right, w: innerWidth };
  });
  assert.ok(r.wide <= 0, `sem rolagem lateral (${r.wide})`);
  assert.ok(r.right <= r.w + 1);
  await shot(phone, "menu-3-celular");
  await phone.context().close();
});

await step("Sem erros no console", async () => { assert.deepEqual(consoleErrors, []); });
await browser.close(); server.close();
console.log(`\n${results.filter((r) => r.startsWith("✔")).length}/${results.length} passos ok`);
