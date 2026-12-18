/* ==========================================================================
   Painel da agência · Digital Galaxy
   --------------------------------------------------------------------------
   1. Sem sessão: mostra só a tela de entrada. Nenhum dado é pedido ao banco.
   2. Depois do login: confere se a pessoa faz parte da equipe
      (agency_members). Se não fizer, encerra a sessão e avisa.
   3. Com acesso: liga as seções (Conteúdos e Clientes) ao banco e cuida da
      navegação por endereço: #/conteudos?client_id=...&from=...&status=...
   O banco aplica as mesmas regras (RLS): esconder a tela não é a proteção.
   ========================================================================== */

import { $, on } from "../../js/lib/dom.js?v=abcc156025";
import { icon, brandMark, brandLogo } from "../../js/lib/icons.js?v=abcc156025";
import { toast } from "../../js/ui/toast.js?v=abcc156025";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../js/config.js?v=abcc156025";
import { createAuth } from "../../js/lib/auth.js?v=abcc156025";
import { createStorage } from "../../js/lib/storage.js?v=abcc156025";
import { createSupabaseStore } from "./data/store.js?v=abcc156025";
import { createApi } from "./api.js?v=abcc156025";
import { validateContentFilters } from "./domain/rules.js?v=abcc156025";
import { createConfirm, showFieldErrors, setBusy } from "./ui/dialogs.js?v=abcc156025";
import { createDeleteFlow } from "./ui/delete.js?v=abcc156025";
import { setupClients } from "./views/clients.js?v=abcc156025";
import { setupContents } from "./views/contents.js?v=abcc156025";
import { setupAccess } from "./views/access.js?v=abcc156025";
import { setupImport } from "./views/import.js?v=abcc156025";
import { setupAds } from "./views/ads.js?v=abcc156025";
import { setupBrand } from "./views/brand.js?v=abcc156025";
import { setupApprovals } from "./views/approvals.js?v=abcc156025";
import { setupTrash } from "./views/trash.js?v=abcc156025";
import { setupTeam } from "./views/team.js?v=abcc156025";
import { setupTasks } from "./views/tasks.js?v=abcc156025";
import { setupBoard } from "./views/board.js?v=abcc156025";
import { formatFromContent } from "./domain/tasks.js?v=abcc156025";
import { setupHome } from "./views/home.js?v=abcc156025";
import { setupInbox } from "./views/inbox.js?v=abcc156025";
import { setupPush } from "./views/push.js?v=abcc156025";
import { wireMenus } from "./ui/menu.js?v=abcc156025";
import { labelTables } from "./ui/table-labels.js?v=abcc156025";
import { setupSearch } from "./views/search.js?v=abcc156025";
import { setupFinance } from "./views/finance.js?v=abcc156025";
import { setupCrm } from "./views/crm.js?v=abcc156025";
import { setupDashboard } from "./views/dashboard.js?v=abcc156025";
import { setupSettings } from "./views/settings.js?v=abcc156025";
import { setupDemandasNav } from "./ui/demandas-nav.js?v=abcc156025";

/* O painel não abre dentro de outro site (proteção contra clique disfarçado).
   A página fica invisível até esta checagem (veja .admin em admin.css). */
if (window.top !== window.self) throw new Error("O painel não pode ser aberto dentro de outra página.");
document.body.classList.add("is-ready");

const ROUTES = ["dashboard", "inicio", "demandas", "gestao", "conteudos", "aprovacoes", "anuncios", "clientes", "cliente", "importar", "financeiro", "entradas", "despesas", "parcelamentos",
  "pagamentos", "contratos", "relatorios", "equipe", "lixeira", "configuracoes"];
const TITLES = { dashboard: "Dashboard", inicio: "Rotina", demandas: "Minhas demandas", gestao: "Demandas", conteudos: "Calendário de posts", aprovacoes: "Aprovações", anuncios: "Anúncios a subir",
  clientes: "Clientes", cliente: "Cliente", importar: "Importar por planilha", financeiro: "Visão geral", entradas: "Entradas (a receber)", despesas: "Despesas (a pagar)", parcelamentos: "Parcelamentos",
  pagamentos: "Calendário de pagamentos", contratos: "Contratos e serviços", relatorios: "Relatórios", equipe: "Equipe", lixeira: "Lixeira", configuracoes: "Configurações" };
// Seções que dependem do perfil (o banco recusa de qualquer jeito; aqui só não mostramos)
const NEEDS = { clientes: "admin", cliente: "admin", equipe: "admin", lixeira: "admin", importar: "edit", aprovacoes: "send", dashboard: "finance", financeiro: "finance", entradas: "finance",
  despesas: "finance", parcelamentos: "finance", pagamentos: "finance", contratos: "finance", relatorios: "finance" };
// Partes do financeiro: a mesma seção, cada uma com seu endereço
const FINANCE_ROUTES = ["financeiro", "entradas", "despesas", "parcelamentos", "pagamentos", "contratos", "relatorios"];
const homeRoute = () => "inicio";   // a Rotina (resumo do dia) é a tela inicial de todo mundo

const auth = createAuth({ url: SUPABASE_URL, apiKey: SUPABASE_PUBLISHABLE_KEY, kind: "equipe" });
const store = createSupabaseStore({
  url: SUPABASE_URL,
  apiKey: SUPABASE_PUBLISHABLE_KEY,
  getToken: () => auth.accessToken(),
  onUnauthorized: () => auth.refresh()
});
// Arquivos (foto do cliente e arte final), sempre com a sessão da equipe
const storage = createStorage({ url: SUPABASE_URL, apiKey: SUPABASE_PUBLISHABLE_KEY, getToken: () => auth.accessToken(), refresh: () => auth.refresh() });
const api = createApi({
  store,
  storage,
  onSessionLost: (message) => showLogin(message),
  // Logins de cliente: função no Supabase que guarda a chave secreta (supabase/functions/acesso-cliente)
  access: { url: `${SUPABASE_URL}/functions/v1/acesso-cliente`, apiKey: SUPABASE_PUBLISHABLE_KEY, getToken: () => auth.accessToken(), refresh: () => auth.refresh() },
  // Logins da equipe: função "equipe" (só administrador)
  team: { url: `${SUPABASE_URL}/functions/v1/equipe`, apiKey: SUPABASE_PUBLISHABLE_KEY, getToken: () => auth.accessToken(), refresh: () => auth.refresh() },
  // Avisos no celular: função "avisos-push" (guarda a chave de envio)
  push: { url: `${SUPABASE_URL}/functions/v1/avisos-push`, apiKey: SUPABASE_PUBLISHABLE_KEY, getToken: () => auth.accessToken(), refresh: () => auth.refresh() }
});

const state = {
  route: "conteudos",
  clients: [],
  clientsLoaded: false,
  filters: {},
  signedIn: false,
  me: null,          // cadastro de quem entrou (perfil e permissões)
  team: [],          // diretório da equipe (para escolher responsáveis)
  can: { admin: false, edit: false, send: false, finance: false, finmanage: false },
  alerts: { soon: 3, urgent: 1 }   // limites das cores de alerta (ajustes da agência)
};

/** O que o perfil pode fazer (espelha as regras do banco) */
function permissions(me) {
  const admin = me?.role === "admin";
  // Financeiro: administrador gerencia; quem tem acesso "ver" só consulta; o resto não vê
  return { admin, edit: admin || me?.edit_scope === "todos", send: admin || Boolean(me?.can_send_approval),
    finance: admin || me?.finance_access === "ver", finmanage: admin };
}
const allowed = (route) => !NEEDS[route] || state.can[NEEDS[route]];
async function loadTeam() {
  try { state.team = await api.teamDirectory(); } catch { state.team = []; }
  return state.team;
}

const confirm = createConfirm($("#confirm-modal"));
const del = createDeleteFlow({ confirm });   // exclusão definitiva: 2 confirmações

function navigate(route, params = {}, { replace = false } = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  const hash = `#/${route}${query ? `?${query}` : ""}`;
  if (replace) { history.replaceState(null, "", hash); showRoute(); }
  else if (location.hash === hash) showRoute();
  else location.hash = hash;
}

async function loadClients() {
  try {
    state.clients = await api.listClients();
    state.clientsLoaded = true;
    clients.render();
    return true;
  } catch (error) {
    state.clientsLoaded = false;
    clients.renderError(error.message);
    return false;
  }
}

let crmView = null;   // tela de Clientes (criada depois do financeiro)
const clients = setupClients({ api, state, toast, confirm, navigate, del,
  onRender: (kind, message) => { if (crmView && state.route === "clientes") crmView.render(kind, message); },
  onClientsChanged: async () => { await loadClients(); if (state.route === "conteudos") await contents.load(); await crmView?.changed(); } });
setupBrand({ api, state, toast });
const contents = setupContents({ api, state, toast, confirm, navigate, del, openTaskFor: (id) => boardView.openTaskForContent(id) });
setupAccess({ api, state, toast, confirm, onChanged: async () => { await loadClients(); await crmView?.changed(); } });
const importer = setupImport({ api, state, toast, navigate });
const adsView = setupAds({ api, state, toast, confirm, navigate, del });
const teamView = setupTeam({ api, state, toast, confirm, loadTeam });
const trashView = setupTrash({ api, state, toast, del });
const tasksView = setupTasks({ api, state, toast, openContent: (id) => contents.openById(id), openTask: (id) => boardView.openTask(id), unreadFor: (kinds) => inbox.unreadFor(kinds) });
const boardView = setupBoard({ api, state, toast, confirm, del, openContent: (id) => contents.openById(id) });
const demandasNav = setupDemandasNav({ state, board: boardView });
const homeView = setupHome({ api, state, navigate, openContent: (id) => contents.openById(id), openTask: (id) => boardView.openTask(id), focusContents: (opts) => contents.focus(opts) });
const push = setupPush({ api, toast });
const inbox = setupInbox({ api, state, push, openContent: (id) => contents.openById(id), openTask: (id) => boardView.openTask(id), openEntry: (id) => financeView.openEntry(id), onNew: newsArrived });

/* Chegou aviso novo (quem passou a demanda não precisa avisar ninguém): as telas se atualizam sozinhas */
const NEWS_TEXT = {
  tarefa_atribuida: (n) => `${n.actor_name} te passou uma demanda: ${n.body || ""}`,
  atribuicao: (n) => `${n.actor_name} te passou um conteúdo: ${n.body || ""}`,
  edicao_entregue: (n) => `${n.actor_name} entregou a edição: ${n.body || ""}`,
  edicao_ajuste: (n) => `${n.actor_name} pediu ajuste: ${n.body || ""}`,
  edicao_aprovada: (n) => `${n.actor_name} aprovou a edição: ${n.body || ""}`
};
function newsArrived(fresh) {
  const assigned = fresh.filter((n) => NEWS_TEXT[n.kind]);
  if (assigned.length === 1) toast(NEWS_TEXT[assigned[0].kind](assigned[0]).slice(0, 120), "info");
  else if (assigned.length > 1) toast(`${assigned.length} novidades nas suas demandas · veja em Minhas`, "info");
  tasksView.refresh();
  if (state.route === "gestao") boardView.load();
  if (state.route === "inicio") homeView.load();
}
// Pedido de edição a partir de um conteúdo do calendário: prazo = véspera da publicação às 18h
document.addEventListener("edit-request", (event) => {
  const c = event.detail;
  const day = (() => {
    if (!c.scheduled_date) return "";
    const [y, m, d] = c.scheduled_date.split("-").map(Number);
    const before = new Date(y, m - 1, d - 1);
    const pad = (n) => String(n).padStart(2, "0");
    const iso = `${before.getFullYear()}-${pad(before.getMonth() + 1)}-${pad(before.getDate())}`;
    return iso >= new Date().toISOString().slice(0, 10) ? iso : "";
  })();
  boardView.openEditRequest({ title: `Edição: ${c.title}`, client_id: c.client_id, content_id: c.id, video_format: formatFromContent(c.format), description: c.content_plan || "", due_date: day, due_time: "18:00" });
});
// Abriu a demanda (de qualquer lugar): os avisos dela contam como lidos e o "Nova" sai
document.addEventListener("task-opened", (event) => { if (inbox.markItemRead("demanda", event.detail)) tasksView.repaint(); });

/* Tocar num aviso do celular abre o painel com ?abrir=demanda.<id> (ou conteudo.<id>): abre o item e limpa o endereço */
const OPEN_ITEM = /^(demanda|conteudo)\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
function openFromAddress(href = location.href) {
  let wanted = null;
  try { wanted = new URL(href, location.href).searchParams.get("abrir"); } catch { wanted = null; }
  if (new URLSearchParams(location.search).has("abrir")) history.replaceState(null, "", `${location.pathname}${location.hash}`);
  const match = OPEN_ITEM.exec(wanted || "");
  if (!match || !state.signedIn) return;
  if (match[1] === "demanda") boardView.openTask(match[2]); else contents.openById(match[2]);
  inbox.refresh();
}
navigator.serviceWorker?.addEventListener("message", (event) => {
  if (event.data?.type === "abrir-aviso") openFromAddress(event.data.url);
  if (event.data?.type === "novo-aviso") inbox.refresh();   // o aviso chegou no aparelho: atualiza na hora
});
wireMenus();
labelTables();
const search = setupSearch({ api, state, navigate, openTask: (id) => boardView.openTask(id), openContent: (id) => contents.openById(id),
  openClient: (id) => (state.can.admin ? navigate("cliente", { id }) : contents.focus({ client: id })), openEntry: (id) => financeView.openEntry(id) });
const financeView = setupFinance({ api, state, toast, confirm, navigate, del });
crmView = setupCrm({ api, state, toast, confirm, navigate, del, reloadClients: async () => { await loadClients(); await crmView?.changed(); }, clientsForm: clients, finance: financeView });
const dashboardView = setupDashboard({ api, state, toast, navigate, finance: financeView });
const approvalsView = setupApprovals({ api, state, toast, confirm, navigate, openContentForm: (content, preset) => contents.openForm(content, preset) });

/** Mostra a seção do endereço atual */
async function showRoute() {
  if (!state.signedIn) return;
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  // Endereço antigo das mensalidades: agora em Contratos e serviços
  if (path === "financeiro" && new URLSearchParams(query).get("aba") === "mensalidades") {
    const q = new URLSearchParams(query); q.delete("aba");
    history.replaceState(null, "", `#/contratos${q.toString() ? `?${q}` : ""}`);
    return showRoute();
  }
  const previous = state.route;
  state.route = ROUTES.includes(path) && allowed(path) ? path : homeRoute();
  // Endereço de uma seção sem permissão (ou inexistente): a barra de endereço mostra onde a pessoa está
  if (path !== state.route) history.replaceState(null, "", `#/${state.route}`);
  // Trocou de seção: painéis e janelas da seção anterior fecham (não ficam por cima)
  if (previous && previous !== state.route) document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  state.filters = state.route === "conteudos" ? validateContentFilters(Object.fromEntries(new URLSearchParams(query))) : {};
  document.querySelectorAll("[data-view]").forEach((view) => { view.hidden = view.dataset.view !== state.route && !(view.dataset.viewAlso || "").split(" ").includes(state.route); });
  // Troca de seção com uma entrada curta (some com "reduzir movimento", via CSS)
  if (previous !== state.route) {
    document.querySelectorAll("[data-view]:not([hidden])").forEach((view) => { view.classList.remove("view-enter"); void view.offsetWidth; view.classList.add("view-enter"); });
  }
  document.querySelectorAll("[data-route]").forEach((link) => {
    if (link.dataset.route === state.route || (link.dataset.routeAlso || "").split(" ").includes(state.route)) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  // Cliente aberto (ficha) marca "Clientes" no menu
  if (state.route === "cliente") document.querySelector('.admin-nav [data-route="clientes"]')?.setAttribute("aria-current", "page");
  // Demandas: abas Quadro, Lista, Calendário, Anúncios e o seletor Minhas | Todas
  demandasNav.sync();
  // Grupo do Financeiro abre sozinho quando a seção está dentro dele
  if (FINANCE_ROUTES.slice(0, 4).includes(state.route)) setNavGroup(true);
  document.title = `${TITLES[state.route]} · Painel da agência`;
  closeSidebar();
  if (!state.clientsLoaded) {
    clients.renderLoading();
    if (state.route === "conteudos") contents.renderLoading();
    if (state.route === "anuncios") adsView.renderLoading();
    if (state.route === "aprovacoes") approvalsView.renderLoading();
    const ok = await loadClients();
    if (!ok && state.route === "conteudos") { await contents.load(); return; }
  }
  if (state.route === "conteudos") await contents.load();
  if (state.route === "inicio") await homeView.load();
  if (state.route === "gestao") await boardView.load();
  if (state.route === "demandas") await tasksView.load();
  if (state.route === "equipe") await teamView.load();
  if (state.route === "lixeira") await trashView.load();
  if (FINANCE_ROUTES.includes(state.route)) await financeView.load(Object.fromEntries(new URLSearchParams(query)), state.route);
  if (state.route === "dashboard") await dashboardView.load();
  if (state.route === "clientes") await crmView.load(Object.fromEntries(new URLSearchParams(query)));
  if (state.route === "cliente") await crmView.openPage(new URLSearchParams(query).get("id"), new URLSearchParams(query).get("aba"));
  if (state.route === "configuracoes") settingsView.show();
  if (state.route === "importar") importer.show();
  if (state.route === "anuncios") await adsView.load(Object.fromEntries(new URLSearchParams(query)));
  if (state.route === "aprovacoes") await approvalsView.load(Object.fromEntries(new URLSearchParams(query)));
}

/* ---------- Entrada e saída ---------- */

const loginScreen = $("#login");
const loginForm = $("#login-form");
const app = $("#app");

/** Volta para a tela de entrada, apagando da tela tudo o que veio do banco */
function showLogin(message = "", { info = false } = {}) {
  const wasSignedIn = state.signedIn;
  state.signedIn = false;
  state.me = null;
  state.team = [];
  state.can = permissions(null);
  state.clients = [];
  state.clientsLoaded = false;
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  $("#contents-list").innerHTML = "";
  $("#ads-list").innerHTML = "";
  document.querySelectorAll("[data-ads-attention]").forEach((el) => { el.hidden = true; });
  approvalsView.stopPolling();
  approvalsView.reset();
  inbox.stop();
  homeView.reset();
  financeView.reset();
  crmView.reset();
  dashboardView.reset();
  search.reset();
  boardView.reset();
  $("#tboard").innerHTML = "";
  tasksView.reset();
  $("#home").innerHTML = "";
  $("#contents-calendar").innerHTML = "";
  $("#clients-list").innerHTML = "";
  $("#contents-count").textContent = "";
  $("#clients-count").textContent = "";
  app.hidden = true;
  loginScreen.hidden = false;
  document.title = "Entrar · Painel da agência";
  showFieldErrors(loginForm, {}, message);
  loginForm.querySelector(".form-error").classList.toggle("is-info", info);
  if (wasSignedIn || !loginForm.elements.username.value) loginForm.elements.username.focus();
}

/** Confere se quem entrou faz parte da equipe e abre o painel */
async function enterApp() {
  const user = auth.user;
  let me = null;
  try {
    me = await api.getProfile(user.id);
  } catch (error) {
    if (error.status === 401) return;          // sessão vencida: o login já foi mostrado
    showLogin(error.message);
    return;
  }
  if (!me || me.active === false) {
    await auth.signOut();
    showLogin(me ? "Seu acesso ao painel foi desativado. Fale com um administrador." : "Este usuário não tem acesso ao painel da agência.");
    return;
  }
  state.signedIn = true;
  state.me = { ...me, user_id: user.id, role: me.role || "admin" };
  state.can = permissions(state.me);
  // Menu e botões conforme o perfil (o banco aplica as mesmas regras)
  document.querySelectorAll("[data-needs]").forEach((el) => { el.hidden = !state.can[el.dataset.needs]; });
  // Grupo "Gestão" do menu só aparece se a pessoa tiver alguma seção dele
  const gestao = document.querySelector("[data-nav-gestao]");
  if (gestao) { let el = gestao.nextElementSibling, any = false; while (el) { if (!el.hidden) any = true; el = el.nextElementSibling; } gestao.hidden = !any; }
  document.body.classList.toggle("is-admin", state.can.admin);
  document.body.classList.toggle("can-edit", state.can.edit);
  document.body.classList.toggle("can-send", state.can.send);
  $("[data-me-role]").textContent = state.can.admin ? "Administrador" : me.job_title || "Equipe";
  [, state.alerts] = await Promise.all([loadTeam(), api.alertSettings()]);
  paintMe();
  loginScreen.hidden = true;
  app.hidden = false;
  if (!location.hash) history.replaceState(null, "", `#/${homeRoute()}`);
  // Recorrências do mês atual e do próximo entram sozinhas (administrador; não duplica)
  if (state.can.finmanage) api.finAutoGenerate().catch(() => {});
  await showRoute();
  tasksView.refreshCount();
  inbox.start();
  push.start(user.id);
  openFromAddress();
  // Contador do menu "Anúncios": quantos o cliente pediu para alterar
  if (state.route !== "anuncios") adsView.refreshAttention();
  // Avisos da central de aprovação (decisões dos clientes), a cada 30 s
  if (state.can.send) {
    if (state.route !== "aprovacoes") approvalsView.refreshAttention();
    approvalsView.startPolling();
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = loginForm.querySelector("[type=submit]");
  const { username, password } = loginForm.elements;
  const fields = {};
  if (!username.value.trim()) fields.username = "Informe o usuário.";
  if (!password.value) fields.password = "Informe a senha.";
  if (Object.keys(fields).length) { showFieldErrors(loginForm, fields); return; }
  showFieldErrors(loginForm, {});
  setBusy(submit, true);
  try {
    await auth.signIn(username.value, password.value);
    password.value = "";
    await enterApp();
  } catch (error) {
    password.value = "";
    showFieldErrors(loginForm, {}, error.message);
    loginForm.querySelector(".form-error").classList.remove("is-info");
    password.focus();
  } finally {
    setBusy(submit, false);
  }
});

/* Menu da conta (inicial no topo): nome, perfil e Sair */
/** Nome e foto de quem está logado no topo; aviso quando a conta ainda não tem nome */
function paintMe() {
  const user = auth.user;
  const mine = state.team.find((m) => m.user_id === user?.id);
  const name = (state.me?.name || "").trim();
  $("#user-name").lastChild.textContent = name || user?.username || user?.name || "";
  const av = $("[data-me-initials]");
  av.replaceChildren();
  if (mine?.photo) {
    const img = document.createElement("img");
    img.className = "me-btn__photo"; img.src = mine.photo; img.alt = "";
    av.append(img);
  } else av.textContent = initialsOf(name || user?.username || user?.name);
  const nudge = $("#profile-nudge");
  nudge.hidden = Boolean(name);
  nudge.querySelector("[data-nudge-user]").textContent = user?.username || "";
}
const initialsOf = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
function setMeMenu(open) {
  const btn = $("[data-me-toggle]");
  $("#me-pop").hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
}
on(document, "click", "[data-me-toggle]", () => setMeMenu($("#me-pop").hidden));
document.addEventListener("click", (event) => { if (!event.target.closest?.(".me-wrap")) setMeMenu(false); });
// Escolheu uma opção: fecha. Com mouse, fecha também ao tirar o mouse de cima (um instante depois)
on(document, "click", "#me-pop a", () => setMeMenu(false));
{
  const wrap = $(".me-wrap");
  let leave = 0;
  if (wrap && window.matchMedia("(hover: hover)").matches) {
    wrap.addEventListener("mouseleave", () => { clearTimeout(leave); leave = setTimeout(() => setMeMenu(false), 350); });
    wrap.addEventListener("mouseenter", () => clearTimeout(leave));
  }
}
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !$("#me-pop").hidden) { setMeMenu(false); $("[data-me-toggle]").focus(); } });

on(document, "click", '[data-action="sign-out"]', async () => {
  await push.beforeSignOut();
  await auth.signOut();
  showLogin("Você saiu do painel.", { info: true });
});

/* Saiu em outra aba: sai aqui também */
auth.onChange((session) => { if (!session && state.signedIn) showLogin("Você saiu do painel.", { info: true }); });
auth.syncTabs();

/* ---------- Início ---------- */

function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((node) => {
    node.insertAdjacentHTML("afterbegin", icon(node.dataset.icon));
    node.removeAttribute("data-icon");
  });
  root.querySelectorAll('[data-slot="brand-mark"]').forEach((node) => { node.innerHTML = brandMark(); });
  root.querySelectorAll('[data-slot="brand-logo"]').forEach((node) => { node.innerHTML = brandLogo(); });
}

/* ---------- Menu lateral: recolher (computador) e abrir/fechar (celular) ---------- */
const root = document.documentElement;
const sidebarBtn = document.querySelector("[data-sidebar-open]");
const scrim = document.querySelector(".sidebar-scrim");
const mobileNav = window.matchMedia("(max-width: 1024px)");
function openSidebar() {
  document.body.classList.add("sidebar-open");
  scrim.hidden = false;
  sidebarBtn.setAttribute("aria-expanded", "true");
  $("#sidebar").querySelector("[aria-current=page], .admin-nav__link")?.focus({ preventScroll: true });
}
function closeSidebar() {
  if (!document.body.classList.contains("sidebar-open")) return;
  document.body.classList.remove("sidebar-open");
  scrim.hidden = true;
  sidebarBtn.setAttribute("aria-expanded", "false");
}
sidebarBtn.addEventListener("click", openSidebar);
on(document, "click", "[data-sidebar-close]", () => { closeSidebar(); sidebarBtn.focus(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && document.body.classList.contains("sidebar-open")) { closeSidebar(); sidebarBtn.focus(); } });
mobileNav.addEventListener("change", () => closeSidebar());
const collapseBtn = document.querySelector("[data-sidebar-collapse]");
function syncCollapse() {
  const collapsed = root.classList.contains("sidebar-collapsed");
  collapseBtn.setAttribute("aria-pressed", String(collapsed));
  collapseBtn.querySelector(".admin-nav__text").textContent = collapsed ? "Abrir menu" : "Recolher menu";
  collapseBtn.title = collapsed ? "Abrir menu" : "Recolher menu";
  // Recolhido: o nome de cada seção aparece ao passar o mouse
  document.querySelectorAll(".sidebar .admin-nav__link").forEach((a) => { const t = a.querySelector(".admin-nav__text")?.textContent; if (collapsed && t) a.title = t; else if (a !== collapseBtn) a.removeAttribute("title"); });
}
collapseBtn.addEventListener("click", () => {
  const collapsed = root.classList.toggle("sidebar-collapsed");
  try { localStorage.setItem("dg-painel-menu", collapsed ? "recolhido" : "aberto"); } catch { /* sem armazenamento */ }
  syncCollapse();
});
syncCollapse();
const navGroupBtn = document.querySelector("[data-nav-group]");
function setNavGroup(open) {
  navGroupBtn.setAttribute("aria-expanded", String(open));
  $("#nav-fin").hidden = !open;
}
navGroupBtn.addEventListener("click", () => {
  // Recolhido: o botão leva direto para a visão geral
  if (root.classList.contains("sidebar-collapsed") && !mobileNav.matches) { navigate("financeiro"); return; }
  setNavGroup(navGroupBtn.getAttribute("aria-expanded") !== "true");
});

/* ---------- Tema claro / escuro (vale para este aparelho) ---------- */
const themeQuery = window.matchMedia("(prefers-color-scheme: dark)");
const themeBtn = document.querySelector("[data-theme-toggle]");
const readTheme = () => { try { return localStorage.getItem("dg-painel-tema") || "auto"; } catch { return "auto"; } };
function applyTheme(choice = readTheme()) {
  const dark = choice === "escuro" || (choice === "auto" && themeQuery.matches);
  root.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#0E0A1F" : "#F7F6FB";
  themeBtn.setAttribute("aria-label", dark ? "Mudar para o tema claro" : "Mudar para o tema escuro");
  document.dispatchEvent(new CustomEvent("theme-changed", { detail: { dark, choice } }));
}
function setTheme(choice) {
  try { localStorage.setItem("dg-painel-tema", choice); } catch { /* sem armazenamento */ }
  applyTheme(choice);
}
themeBtn.addEventListener("click", () => setTheme(root.dataset.theme === "dark" ? "claro" : "escuro"));
themeQuery.addEventListener("change", () => applyTheme());
applyTheme();
const settingsView = setupSettings({ state, setTheme, readTheme, auth, toast, api,
  onProfile(saved) {
    state.me = { ...state.me, name: saved.name };
    state.team = state.team.map((m) => (m.user_id === state.me.user_id ? { ...m, name: saved.name, avatar_path: saved.avatar_path, photo: saved.photo } : m));
    paintMe();
  } });

function wireFilterToggles() {
  document.querySelectorAll("form.filters").forEach((form) => {
    if (!form.id) return;
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "btn btn--ghost btn--sm filters-toggle";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", form.id);
    toggle.innerHTML = `${icon("list")}<span>Filtros</span><span class="filters-toggle__count" hidden></span>`;
    form.before(toggle);
    const sync = () => {
      const active = [...form.elements].filter((el) => el.name && !el.closest("[hidden]") && el.value && el.type !== "checkbox").length;
      const badge = toggle.querySelector(".filters-toggle__count");
      badge.hidden = !active;
      badge.textContent = String(active);
    };
    toggle.addEventListener("click", () => {
      const open = !form.classList.contains("is-open");
      form.classList.toggle("is-open", open);
      toggle.setAttribute("aria-expanded", String(open));
    });
    form.addEventListener("change", sync);
    form.addEventListener("reset", () => setTimeout(sync));
    window.addEventListener("hashchange", () => setTimeout(sync, 50));
    setTimeout(sync, 300);
  });
}

hydrateIcons();
wireFilterToggles();
$("#user-name").append(document.createTextNode(""));
window.addEventListener("hashchange", showRoute);
on(document, "click", "[data-route]", (event, link) => {
  if (link.dataset.route === state.route && location.hash.startsWith(`#/${state.route}`)) { event.preventDefault(); navigate(state.route); }
});
if (auth.session) enterApp(); else showLogin();
