/* Teste de ponta a ponta: otimização do painel (dez/2026).
   - Cliente que paga parcelado no Pix, nas datas combinadas (datas e valores editáveis)
   - Lançamento parcelado no financeiro com data trocada à mão
   - Exclusão definitiva com DUAS confirmações (Continuar + digitar EXCLUIR):
     lançamento, vários lançamentos, parcelamento, mensalidade, anúncio, demandas, cliente inteiro
   - Anúncios dentro de Demandas, agrupados por cliente e recolhidos
   - Demandas: criação rápida em uma linha, modelos prontos (checklist), lista agrupada
   - Sócio (só consulta) não vê caixinhas nem botões de excluir
   Rode: PLAYWRIGHT=/caminho/playwright/index.mjs node admin/test/otimizacao-e2e.mjs */

import assert from "node:assert/strict";
import { createPreviewServer } from "../server.mjs";
import { createMemoryStore } from "./memory-store.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../site/js/config.js";
import { todayBR, monthDue } from "../../site/admin/js/domain/finance.js";

const { chromium, devices } = await import(process.env.PLAYWRIGHT || "playwright");
const PORT = 5746;
const ORIGIN = `http://localhost:${PORT}`;
const store = createMemoryStore();
const fake = createFakeSupabase({ store, publishableKey: SUPABASE_PUBLISHABLE_KEY });
const loja = await store.createClient({ name: "Loja Verde", slug: "loja-verde", active: true });
const pet = await store.createClient({ name: "Pet Amigo", slug: "pet-amigo", active: true });
fake.addUser("admdg-teste", "Senha-de-teste-123", { name: "Bruna Admin" });
fake.addUser("socio.teste", "Senha-do-Socio-123", { name: "Sócio Teste", profile: { role: "colaborador", all_clients: true, client_ids: [], edit_scope: "todos", can_send_approval: false, finance_access: "ver" } });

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
async function login(user, pass, options = { viewport: { width: 1440, height: 900 }, locale: "pt-BR" }) {
  const context = await browser.newContext(options);
  await context.route(`${SUPABASE_URL}/**`, async (route) => {
    const req = route.request();
    const a = await fake.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData(), bodyBuffer: req.postDataBuffer() });
    return a === "abort" ? route.abort("failed") : route.fulfill(a);
  });
  const p = await context.newPage();
  p.setDefaultTimeout(8000);
  p.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) consoleErrors.push(`${user}: ${m.text()}`); });
  p.on("pageerror", (e) => consoleErrors.push(`${user}: ${e.message}`));
  await p.goto(`${ORIGIN}/admin/`);
  await p.fill('#login-form [name="username"]', user);
  await p.fill('#login-form [name="password"]', pass);
  await p.click("#login-form [type=submit]");
  await p.waitForSelector("#app:not([hidden])");
  return p;
}
const go = async (p, hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(350); };
/** As duas confirmações da exclusão definitiva */
async function confirmTwice(p, { cancelAtSecond = false } = {}) {
  await p.waitForSelector("#confirm-modal[open]");
  await p.click('#confirm-modal [data-confirm="ok"]');
  await p.waitForSelector("#bulk-delete-modal[open]");
  assert.equal(await p.isDisabled("[data-bulk-delete-ok]"), true, "sem digitar, não libera");
  if (cancelAtSecond) { await p.click("[data-bulk-delete-cancel]"); return; }
  await p.fill("#bulk-delete-modal [name=word]", "excluir");
  await p.click("[data-bulk-delete-ok]");
}
const today = todayBR();
const F = fake.finance;
const admin = await login("admdg-teste", "Senha-de-teste-123");

await step("Cliente paga parcelado no Pix nas datas combinadas (troca a data e o valor de uma parcela)", async () => {
  await go(admin, `#/cliente?id=${loja.id}`);
  await go(admin, "#/clientes");
  await admin.click('#view-clientes [data-action="new-client"]');
  const m = "#client-modal";
  await admin.fill(`${m} [name="name"]`, "Estúdio Sol");
  await admin.click(`${m} .seg__opt:has(input[value="parcelado"])`);
  assert.equal(await admin.isVisible(`${m} [name=monthly_value]`), false, "mensalidade some no parcelado");
  await admin.fill(`${m} [name=bill_desc]`, "Site institucional");
  await admin.fill(`${m} [name=bill_total]`, "3.000,00");
  await admin.fill(`${m} [name=bill_count]`, "3");
  await admin.fill(`${m} [name=bill_first]`, today);
  await admin.waitForSelector(`${m} [data-bill-date="2"]`);
  const second = monthDue(today, 1).slice(0, 8) + "28";
  await admin.fill(`${m} [data-bill-date="1"]`, second);
  await admin.fill(`${m} [data-bill-amount="2"]`, "500,00");
  await admin.press(`${m} [data-bill-amount="2"]`, "Tab");
  assert.match(await admin.textContent(`${m} [data-bill-schedule]`), /total R\$\s?2\.500,00/);
  await admin.selectOption(`${m} [name=payment_method]`, "pix");
  await admin.click(`${m} [type=submit]`);
  await admin.waitForFunction(() => !document.querySelector("#client-modal").open);
  const sol = (await store.listClients()).find((c) => c.name === "Estúdio Sol");
  const rows = F.entries.filter((e) => e.client_id === sol.id).sort((a, b) => a.installment_number - b.installment_number);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.amount_cents), [100000, 100000, 50000]);
  assert.equal(rows[1].due_date, second);
  assert.ok(rows.every((r) => r.method === "pix" && r.installment_total === 3));
  assert.equal(F.contracts.filter((k) => k.client_id === sol.id).length, 0, "não cria mensalidade");
});

await step("Cliente à vista: uma entrada a receber na data informada", async () => {
  await admin.click('#view-clientes [data-action="new-client"]');
  const m = "#client-modal";
  await admin.fill(`${m} [name="name"]`, "Café Bom");
  await admin.click(`${m} .seg__opt:has(input[value="avista"])`);
  await admin.fill(`${m} [name=cash_desc]`, "Identidade visual");
  await admin.fill(`${m} [name=cash_value]`, "1.200,00");
  await admin.click(`${m} [type=submit]`);
  await admin.waitForFunction(() => !document.querySelector("#client-modal").open);
  const cafe = (await store.listClients()).find((c) => c.name === "Café Bom");
  const rows = F.entries.filter((e) => e.client_id === cafe.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount_cents, 120000);
  assert.equal(rows[0].due_date, today);
});

await step("Lançamento parcelado no financeiro: troca a data da 2ª parcela à mão", async () => {
  await go(admin, "#/entradas");
  await admin.click('[data-fin-new="receita"]');
  await admin.waitForSelector("#fin-modal[open]");
  await admin.click('#fin-modal .fin-kind__opt:has(input[value="parcelado"])');
  await admin.fill('#fin-modal [name="description"]', "Pacote de fotos");
  await admin.fill('#fin-modal [name="amount"]', "900,00");
  await admin.fill('#fin-modal [name="count"]', "3");
  await admin.fill('#fin-modal [name="due_date"]', today);
  await admin.selectOption('#fin-modal [name="category_id"]', { label: "Projeto avulso" });
  await admin.waitForSelector('#fin-modal [data-sched-date="1"]');
  const d2 = monthDue(today, 1).slice(0, 8) + "05";
  await admin.fill('#fin-modal [data-sched-date="1"]', d2);
  await admin.click("#fin-modal [type=submit]");
  await admin.waitForFunction(() => !document.querySelector("#fin-modal").open);
  const rows = F.entries.filter((e) => e.description === "Pacote de fotos").sort((a, b) => a.installment_number - b.installment_number);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].due_date, d2);
});

await step("Excluir um lançamento: 1ª confirmação, 2ª exige digitar EXCLUIR; cancelar não apaga", async () => {
  await go(admin, "#/entradas");
  const cafeEntry = F.entries.find((e) => e.description === "Identidade visual");
  await admin.click(`[data-fin-open="${cafeEntry.id}"]`);
  await admin.waitForSelector("#fin-drawer[open] [data-fin-delete]");
  await admin.click("[data-fin-delete]");
  await confirmTwice(admin, { cancelAtSecond: true });
  assert.ok(F.entries.some((e) => e.id === cafeEntry.id), "cancelado na 2ª: continua");
  await admin.click("[data-fin-delete]");
  await confirmTwice(admin);
  await admin.waitForFunction(() => !document.querySelector("#fin-drawer").open);
  assert.ok(!F.entries.some((e) => e.id === cafeEntry.id));
  assert.ok(F.audit.some((a) => a.action === "excluiu" && a.row_id === cafeEntry.id), "fica na trilha");
});

await step("Excluir vários lançamentos de uma vez (marcar e Excluir selecionados)", async () => {
  await go(admin, "#/entradas");
  const ids = F.entries.filter((e) => e.description === "Pacote de fotos" && e.due_date.slice(0, 7) === today.slice(0, 7)).map((e) => e.id);
  assert.ok(ids.length >= 1);
  for (const id of ids) await admin.check(`[data-pick-fin="${id}"]`);
  await admin.waitForSelector('[data-bulk-scope="fin"]:not([hidden])');
  assert.match(await admin.textContent('[data-bulk-scope="fin"]'), new RegExp(`${ids.length} lançamento`));
  await admin.click('[data-bulk-scope="fin"] [data-bulk-del]');
  // São parcelas de um parcelamento: primeiro pergunta se é só o marcado ou a série inteira
  await admin.waitForSelector("#delete-scope-modal[open]");
  assert.equal(await admin.isChecked('#delete-scope-modal input[value="este"]'), true, "padrão: só o que foi marcado");
  await admin.click("#delete-scope-modal [data-scope-ok]");
  if (ids.length > 1) await confirmTwice(admin);
  else {
    await admin.waitForSelector("#bulk-delete-modal[open]");
    await admin.fill('#bulk-delete-modal [name="word"]', "EXCLUIR");
    await admin.click("#bulk-delete-modal [data-bulk-delete-ok]");
  }
  await admin.waitForFunction((n) => document.querySelectorAll("[data-pick-fin]").length >= 0 && !document.querySelector('[data-bulk-scope="fin"]:not([hidden])'), ids.length);
  assert.ok(ids.every((id) => !F.entries.some((e) => e.id === id)));
});

await step("Excluir o parcelamento inteiro (todas as parcelas somem)", async () => {
  const g = F.groups.find((x) => x.description === "Site institucional");
  await go(admin, "#/parcelamentos");
  await admin.click(`[data-inst-open="${g.id}"]`);
  await admin.waitForSelector("#fin-drawer[open] [data-inst-delete]");
  await admin.click("[data-inst-delete]");
  await confirmTwice(admin);
  await admin.waitForFunction(() => !document.querySelector("#fin-drawer").open);
  assert.ok(!F.groups.some((x) => x.id === g.id));
  assert.ok(!F.entries.some((e) => e.installment_group_id === g.id));
});

await step("Excluir uma mensalidade: meses sem pagamento somem", async () => {
  await admin.evaluate(async () => {});
  const cat = F.categories.find((c) => c.name === "Mensalidade de cliente").id;
  F.contracts.push({ id: crypto.randomUUID(), direction: "receita", client_id: pet.id, description: "Mensalidade", amount_cents: 80000, due_day: 10, start_month: `${today.slice(0, 7)}-01`, end_month: null, category_id: cat, account_id: null, method: "pix", notes: null, paused: false, counterparty: null, created_by: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  const k = F.contracts.at(-1);
  await go(admin, "#/contratos");
  await admin.waitForSelector(`[data-contract-delete="${k.id}"]`);
  await admin.click(`[data-contract-delete="${k.id}"]`);
  await confirmTwice(admin);
  await admin.waitForFunction((id) => !document.querySelector(`[data-contract-delete="${id}"]`), k.id);
  assert.ok(!F.contracts.some((x) => x.id === k.id));
});

await step("Anúncios: dentro de Demandas, agrupados por cliente e recolhidos; excluir um enviado ao cliente", async () => {
  assert.equal(await admin.isVisible('.admin-nav [data-route="anuncios"]'), false, "saiu do menu");
  const a1 = await store.createAd({ client_id: loja.id, title: "Black Friday", platform: "meta", format: "imagem", creative_stage: "referencia", campaign_context: "Ideia" }, { id: "x", name: "Teste" });
  await store.createAd({ client_id: pet.id, title: "Banho e tosa", platform: "meta", format: "imagem", creative_stage: "referencia", campaign_context: "Ideia" }, { id: "x", name: "Teste" });
  const ad = store.peekAd(a1.id);
  ad.first_submitted_at = new Date().toISOString();   // já foi enviado (antes não podia excluir)
  await go(admin, "#/gestao");
  await admin.click('#view-gestao [data-ptab="anuncios"]');
  await admin.waitForSelector(".adg");
  assert.equal(await admin.getAttribute('.admin-nav [data-route="gestao"]', "aria-current"), "page");
  assert.equal(await admin.locator(".adg").count(), 2);
  assert.equal(await admin.locator(".adg[open]").count(), 0, "começam recolhidos");
  await admin.click(`.adg[data-adg="${loja.id}"] summary`);
  await admin.click(`[data-ad-del="${a1.id}"]`);
  await confirmTwice(admin);
  await admin.waitForFunction((id) => !document.querySelector(`[data-ad-del="${id}"]`), a1.id);
  assert.equal((await store.listAds({})).some((a) => a.id === a1.id), false);
});

await step("Demandas: criar é um fluxo só (título + Enter abre o cartão) e o modelo se escolhe no cartão", async () => {
  await go(admin, "#/gestao?modo=lista");
  await admin.waitForSelector('#view-gestao [data-action="new-task"]');
  // O cliente vem do filtro do quadro
  await admin.selectOption('#board-bar [name="client"]', pet.id);
  await admin.click('#view-gestao [data-action="new-task"]');
  await admin.fill("#task-drawer[open] [data-task-new] [name=title]", "Reels · Pet Amigo");
  await admin.press("#task-drawer[open] [data-task-new] [name=title]", "Enter");
  await admin.waitForSelector("#task-drawer[open] [data-task-template]");
  await admin.selectOption("[data-task-template]", "reels");
  await admin.waitForFunction(() => document.querySelectorAll("[data-checklist] [data-check-done]").length === 5);
  const t = fake.tasks.all().find((x) => x.title === "Reels · Pet Amigo");
  assert.equal(t.client_id, pet.id);
  assert.equal(fake.tasks.checklist.filter((c) => c.task_id === t.id).length, 5, "checklist do modelo");
  await admin.waitForFunction(() => document.querySelector('[data-task-due="date"]')?.value);
  assert.ok(fake.tasks.all().find((x) => x.id === t.id).due_at, "com prazo sugerido pelo modelo");
  await admin.keyboard.press("Escape");
  await admin.waitForSelector("#task-drawer:not([open])", { state: "attached" });
  await admin.selectOption('#board-bar [name="client"]', "");
  // Sem modelo: só o título + Enter
  await admin.click('#view-gestao [data-action="new-task"]');
  await admin.fill("#task-drawer[open] [data-task-new] [name=title]", "Ligar para o cliente");
  await admin.press("#task-drawer[open] [data-task-new] [name=title]", "Enter");
  await admin.waitForSelector("#task-drawer[open] .tcard-layout");
  await admin.keyboard.press("Escape");
  await admin.waitForSelector('.trow:has-text("Ligar para o cliente")');
});

await step("Demandas em lista: agrupa por cliente/responsável e atalhos (Atrasadas)", async () => {
  assert.ok(await admin.locator(`.tgroup[aria-label="Pet Amigo"]`).count() === 1);
  await admin.selectOption("[data-group-by]", "pessoa");
  await admin.waitForSelector('.tgroup[aria-label="Bruna Admin"]');
  await admin.click('[data-quick="atrasadas"]');
  await admin.waitForSelector('[data-quick="atrasadas"][aria-pressed="true"]');
  await admin.click('[data-quick=""]');
  await admin.selectOption("[data-group-by]", "cliente");
});

await step("Demandas: marcar todas e excluir em massa (vão para a Lixeira, 30 dias para restaurar)", async () => {
  await admin.check("[data-pickall-task]");
  await admin.click('[data-bulk-scope="task"] [data-bulk-del]');
  await admin.waitForSelector("#confirm-modal[open]");
  assert.match(await admin.textContent("#confirm-text"), /Lixeira.*30 dias/s);
  await admin.click('#confirm-modal [data-confirm="ok"]');
  await admin.waitForSelector('.tboard--list .state');
  assert.equal(fake.tasks.all().filter((t) => !t.parent_id && !t.deleted_at).length, 0, "somem das telas");
  assert.ok(fake.tasks.all().filter((t) => !t.parent_id).every((t) => t.deleted_at), "ficam na Lixeira");
});

await step("Excluir o cliente inteiro pela lista (vai junto o financeiro e os anúncios)", async () => {
  await go(admin, "#/clientes");
  await admin.waitForSelector("#clients-list .crm-table");
  await admin.check(`[data-pick-crm="${pet.id}"]`);
  await admin.click('[data-bulk-scope="crm"] [data-bulk-del]');
  await admin.waitForSelector("#confirm-modal[open]");
  assert.match(await admin.textContent("#confirm-text"), /financeiro/);
  await admin.click('#confirm-modal [data-confirm="ok"]');
  await admin.fill("#bulk-delete-modal [name=word]", "EXCLUIR");
  await admin.click("[data-bulk-delete-ok]");
  await admin.waitForFunction((id) => !document.querySelector(`[data-client-row="${id}"]`), pet.id);
  assert.equal((await store.listClients()).some((c) => c.id === pet.id), false);
  assert.equal((await store.listAds({})).some((a) => a.client_id === pet.id), false);
});

await step("Sócio (só consulta) não vê caixinhas nem botões de excluir", async () => {
  const socio = await login("socio.teste", "Senha-do-Socio-123");
  await go(socio, "#/entradas");
  await socio.waitForSelector("#fin-list[aria-busy=false]");
  assert.equal(await socio.locator("[data-pick-fin]").count(), 0);
  const any = F.entries[0];
  if (any) {
    await go(socio, `#/entradas?month=${any.due_date.slice(0, 7)}`);
    await socio.click(`[data-fin-open="${any.id}"]`).catch(() => {});
    assert.equal(await socio.locator("[data-fin-delete]").count(), 0);
  }
  // E o banco recusa se tentar direto
  const out = await socio.evaluate(async ({ url, key }) => {
    let token = null;
    for (const k of Object.keys(localStorage)) { try { const v = JSON.parse(localStorage.getItem(k)); if (v?.access_token) token = v.access_token; } catch { /* outra */ } }
    const r = await fetch(`${url}/rest/v1/rpc/admin_delete`, { method: "POST", body: JSON.stringify({ p_kind: "cliente", p_ids: ["00000000-0000-0000-0000-000000000000"] }), headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
    return r.status;
  }, { url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY });
  assert.notEqual(out, 200);
  await socio.context().close();
});

await step("Configurações: trocar a própria senha (confere a atual)", async () => {
  await go(admin, "#/configuracoes");
  const f = "[data-set-pass]";
  await admin.waitForSelector(f);
  await admin.fill(`${f} [name=current]`, "senha-errada");
  await admin.fill(`${f} [name=next]`, "Nova-Senha-987");
  await admin.fill(`${f} [name=again]`, "Nova-Senha-987");
  await admin.click(`${f} [type=submit]`);
  await admin.waitForFunction(() => /não confere/.test(document.querySelector("[data-set-pass] .form-error")?.textContent || ""));
  await admin.fill(`${f} [name=current]`, "Senha-de-teste-123");
  await admin.fill(`${f} [name=next]`, "Nova-Senha-987");
  await admin.fill(`${f} [name=again]`, "Nova-Senha-987");
  await admin.click(`${f} [type=submit]`);
  await admin.waitForFunction(() => document.querySelector("[data-set-pass] [name=current]")?.value === "");
  // Entra com a senha nova
  const again = await login("admdg-teste", "Nova-Senha-987");
  assert.equal(await again.isVisible("#app"), true);
  await again.context().close();
});

await step("Celular: Demandas em lista e Anúncios sem rolagem para o lado", async () => {
  const phone = await login("admdg-teste", "Nova-Senha-987", { ...devices["iPhone 13"], locale: "pt-BR" });
  for (const h of ["#/gestao?modo=lista", "#/gestao", "#/anuncios", "#/entradas", "#/clientes"]) {
    await go(phone, h); await phone.waitForTimeout(400);
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, `rolagem lateral em ${h}`);
  }
  await phone.context().close();
});

await step("Sem erros no console", async () => { assert.deepEqual(consoleErrors, []); });

await browser.close();
server.close();
console.log(`\n${results.filter((r) => r.startsWith("✔")).length}/${results.length} passos ok`);
