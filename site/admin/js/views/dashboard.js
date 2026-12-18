/* Dashboard: números do mês, entradas × despesas dos últimos 6 meses, próximos
   vencimentos (7 dias) e pagamentos atrasados. Só para quem vê o financeiro
   (o banco não entrega nada para os outros). */

import { $, esc, on } from "../../../js/lib/dom.js?v=abcc156025";
import { icon } from "../../../js/lib/icons.js?v=abcc156025";
import { stateBlock, loadingRows } from "../ui/states.js?v=abcc156025";
import { formatMoney, shortDate, todayBR, monthDue, monthLabel, monthRange, daysBetween, isOpenEntry, whatsappLink, chargeMessage, installmentLabel } from "../domain/finance.js?v=abcc156025";

const MONTHS_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const compact = (cents) => {
  const v = Math.abs(cents) / 100;
  if (v >= 1e6) return `R$ ${(v / 1e6).toFixed(1).replace(".", ",")} mi`;
  if (v >= 1e3) return `R$ ${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1).replace(".", ",")} mil`;
  return `R$ ${Math.round(v)}`;
};

export function setupDashboard({ api, state, toast, navigate, finance }) {
  const root = $("#dashboard");
  const st = { seq: 0, rows: [], late: [] };

  async function load() {
    const seq = ++st.seq;
    root.setAttribute("aria-busy", "true");
    if (!st.rows.length) root.innerHTML = loadingRows(4);
    const today = todayBR();
    const month = today.slice(0, 7);
    const from = `${monthDue(`${month}-01`, -5).slice(0, 7)}-01`;
    const to = [monthRange(month).to, addDays(today, 7)].sort().at(-1);
    document.querySelector("[data-dash-month]").textContent = monthLabel(month).replace(/^./, (c) => c.toUpperCase());
    try {
      const [rows, late] = await Promise.all([api.finRange({ from, to }), api.finRange({ from: "2000-01-01", to: addDays(today, -1), status: "vencido" })]);
      if (seq !== st.seq) return;
      st.rows = rows; st.late = late;
      render();
    } catch (error) {
      if (seq !== st.seq) return;
      root.setAttribute("aria-busy", "false");
      root.innerHTML = stateBlock({ iconName: "message", tone: "error", title: "Não foi possível carregar o dashboard", text: error.message });
    }
  }

  const clientOf = (id) => state.clients.find((c) => c.id === id);
  const who = (e) => (e.direction === "receita" ? clientOf(e.client_id)?.name || e.counterparty || "" : e.counterparty || "");

  function kpis() {
    const today = todayBR();
    const month = today.slice(0, 7);
    const live = st.rows.filter((e) => e.status !== "cancelado" && e.due_date.slice(0, 7) === month);
    const sum = (list, key = "amount_cents") => list.reduce((t, e) => t + Number(e[key]), 0);
    const income = live.filter((e) => e.direction === "receita");
    const expense = live.filter((e) => e.direction === "despesa");
    const billed = sum(income);
    const toReceive = sum(income.filter(isOpenEntry), "open_cents");
    const spent = sum(expense);
    const lateIncome = st.late.filter((e) => e.direction === "receita");
    const debtors = new Set(lateIncome.map((e) => e.client_id || e.counterparty || e.id));
    const active = state.clients.filter((c) => c.stage === "ativo").length;
    // Hierarquia: o resultado do mês em destaque (com faturamento e despesas lado a lado e a
    // proporção entre eles); os outros números ficam numa lista compacta ao lado.
    const result = billed - spent;
    const ratio = billed ? Math.min(100, Math.round((spent / billed) * 100)) : (spent ? 100 : 0);
    const received = sum(income, "settled_cents");
    const paid = sum(expense, "settled_cents");
    const mini = (cls, ic, label, value, sub, href) => `<a class="dstat dstat--${cls}" href="${href}"><span class="dstat__icon">${icon(ic)}</span><span class="dstat__label">${esc(label)}</span><span class="dstat__value">${esc(value)}</span>${sub ? `<span class="dstat__sub">${esc(sub)}</span>` : ""}</a>`;
    return `<div class="dtop" aria-label="Números do mês">
      <section class="dhero${result < 0 ? " is-neg" : ""}" aria-labelledby="dhero-title">
        <div class="dhero__head"><h2 class="dhero__title" id="dhero-title">Lucro previsto</h2><a class="link-btn" href="#/financeiro">Ver financeiro${icon("arrowRight")}</a></div>
        <p class="dhero__value">${esc(formatMoney(result))}</p>
        <p class="dhero__hint">faturamento − despesas de ${esc(monthLabel(month).toLowerCase())}</p>
        <div class="dhero__split">
          <a class="dhero__part dhero__part--in" href="#/entradas"><span class="dhero__label">${icon("trendUp")}Faturamento do mês</span><b>${esc(formatMoney(billed))}</b><small>recebido ${esc(formatMoney(received))}</small></a>
          <a class="dhero__part dhero__part--out" href="#/despesas"><span class="dhero__label">${icon("trendDown")}Despesas do mês</span><b>${esc(formatMoney(spent))}</b><small>pago ${esc(formatMoney(paid))}</small></a>
        </div>
        ${billed || spent ? `<div class="dhero__bar" role="img" aria-label="As despesas são ${ratio}% do faturamento"><span class="dhero__fill" data-ratio="${ratio}"></span></div>
        <p class="dhero__ratio">Despesas = <b>${ratio}%</b> do faturamento</p>` : ""}
      </section>
      <div class="dstats">
        ${mini("plain", "wallet", "A receber no mês", formatMoney(toReceive), `${income.filter(isOpenEntry).length} em aberto`, "#/entradas")}
        ${mini("plain", "users", "Clientes ativos", String(active), `${state.clients.length} no total`, "#/clientes?etapa=ativo")}
        ${mini(debtors.size ? "late" : "ok", "alert", "Inadimplentes", String(debtors.size), debtors.size ? `${formatMoney(sum(lateIncome, "open_cents"))} em atraso` : "ninguém em atraso", "#/clientes?pagamento=atrasado")}
      </div>
    </div>`;
  }

  /* Entradas × despesas por mês (barras agrupadas; mesmo eixo, nunca dois) */
  function chart() {
    const month = todayBR().slice(0, 7);
    const months = Array.from({ length: 6 }, (_, i) => monthDue(`${month}-01`, i - 5).slice(0, 7));
    const data = months.map((m) => {
      const rows = st.rows.filter((e) => e.status !== "cancelado" && e.due_date.slice(0, 7) === m);
      const s = (dir) => rows.filter((e) => e.direction === dir).reduce((t, e) => t + Number(e.amount_cents), 0);
      return { m, inc: s("receita"), exp: s("despesa") };
    });
    const max = Math.max(...data.flatMap((d) => [d.inc, d.exp]));
    if (!max) return `<section class="pcard dash-chart" aria-labelledby="dash-chart-title"><div class="pcard__head"><h2 class="pcard__title" id="dash-chart-title">Entradas × despesas</h2></div>
      <p class="field__hint">Ainda não há lançamentos nos últimos 6 meses. Quando houver, o gráfico aparece aqui.</p></section>`;
    const nice = (() => { const raw = max / 4; const p = 10 ** Math.floor(Math.log10(raw)); return Math.ceil(raw / p) * p * 4; })();
    // No celular o desenho é mais estreito: os rótulos ficam do tamanho certo em vez de encolher
    const narrow = globalThis.matchMedia?.("(max-width: 640px)").matches;
    const W = narrow ? 360 : 640, H = narrow ? 220 : 240, L = narrow ? 46 : 64, B = 28, T = 12, R = 8;
    const plotW = W - L - R, plotH = H - B - T;
    const band = plotW / data.length;
    const barW = Math.min(28, (band - 24) / 2);
    const y = (v) => T + plotH - (v / nice) * plotH;
    const ticks = [0, 1, 2, 3, 4].map((i) => (nice / 4) * i);
    const bar = (x, v, cls, label) => {
      const h = Math.max(0, (v / nice) * plotH);
      if (!h) return "";
      const r = Math.min(4, h, barW / 2);
      const top = T + plotH - h;
      // Ponta de dados arredondada, presa na linha de base
      return `<path class="${cls}" d="M${x},${T + plotH} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${T + plotH} Z"><title>${esc(label)}</title></path>`;
    };
    const groups = data.map((d, i) => {
      const cx = L + band * i + band / 2;
      const [yy, mm] = d.m.split("-").map(Number);
      const name = `${MONTHS_SHORT[mm - 1]}${mm === 1 || i === 0 ? `/${String(yy).slice(2)}` : ""}`;
      return `<g class="chart__group" data-tip="${esc(`${monthLabel(d.m)}: entradas ${formatMoney(d.inc)} · despesas ${formatMoney(d.exp)} · resultado ${formatMoney(d.inc - d.exp)}`)}" tabindex="0">
        <rect class="chart__hit" x="${L + band * i}" y="${T}" width="${band}" height="${plotH}"></rect>
        ${bar(cx - barW - 1, d.inc, "chart__bar chart__bar--in", `Entradas em ${monthLabel(d.m)}: ${formatMoney(d.inc)}`)}
        ${bar(cx + 1, d.exp, "chart__bar chart__bar--out", `Despesas em ${monthLabel(d.m)}: ${formatMoney(d.exp)}`)}
        <text class="chart__x" x="${cx}" y="${H - 8}" text-anchor="middle">${esc(name)}</text>
      </g>`;
    }).join("");
    const grid = ticks.map((v) => `<line class="chart__grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"></line><text class="chart__y" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${esc(v ? compact(v) : "0")}</text>`).join("");
    const table = `<details class="chart__table"><summary>Ver em tabela</summary><table class="crm-table"><thead><tr><th scope="col">Mês</th><th scope="col" class="num">Entradas</th><th scope="col" class="num">Despesas</th><th scope="col" class="num">Resultado</th></tr></thead><tbody>
      ${data.map((d) => `<tr><th scope="row">${esc(monthLabel(d.m))}</th><td class="num">${esc(formatMoney(d.inc))}</td><td class="num">${esc(formatMoney(d.exp))}</td><td class="num">${esc(formatMoney(d.inc - d.exp))}</td></tr>`).join("")}</tbody></table></details>`;
    return `<section class="pcard dash-chart" aria-labelledby="dash-chart-title">
      <div class="pcard__head"><h2 class="pcard__title" id="dash-chart-title">Entradas × despesas</h2><span class="field__hint">últimos 6 meses, por vencimento</span>
        <ul class="chart__legend" aria-label="Legenda"><li><span class="chart__key chart__key--in"></span>Entradas</li><li><span class="chart__key chart__key--out"></span>Despesas</li></ul></div>
      <div class="chart" data-chart><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Entradas e despesas dos últimos 6 meses">${grid}<line class="chart__base" x1="${L}" x2="${W - R}" y1="${T + plotH}" y2="${T + plotH}"></line>${groups}</svg><div class="chart__tip" role="status" hidden></div></div>
      ${table}
    </section>`;
  }

  function entryLine(e, { late = false } = {}) {
    const days = late ? daysBetween(e.due_date, todayBR()) : daysBetween(todayBR(), e.due_date);
    const when = late ? `${days} dia${days > 1 ? "s" : ""} de atraso` : days === 0 ? "vence hoje" : days === 1 ? "amanhã" : `em ${days} dias`;
    const c = e.direction === "receita" ? clientOf(e.client_id) : null;
    const wa = late && c?.whatsapp ? whatsappLink(c.whatsapp, chargeMessage({ name: c.contact_name || c.name, cents: e.open_cents, due: e.due_date })) : "";
    return `<li class="due-item${late ? " due-item--late" : ""}">
      <button class="due-item__main" type="button" data-dash-open="${esc(e.id)}">
        <span class="due-item__title">${esc(e.description)}${installmentLabel(e) ? ` <small>${esc(installmentLabel(e))}</small>` : ""}</span>
        <span class="due-item__meta">${esc([who(e), `${shortDate(e.due_date)} · ${when}`].filter(Boolean).join(" · "))}</span>
      </button>
      <span class="due-item__amount due-item__amount--${e.direction}">${esc(formatMoney(e.open_cents))}</span>
      <span class="due-item__actions">
        ${wa ? `<a class="btn btn--ghost btn--sm" href="${esc(wa)}" target="_blank" rel="noopener">${icon("phone")}<span>Cobrar no WhatsApp</span></a>` : ""}
        ${state.can.finmanage ? `<button class="btn btn--ghost btn--sm" type="button" data-dash-pay="${esc(e.id)}">${icon("check")}<span>${e.direction === "receita" ? "Recebido" : "Pago"}</span></button>` : ""}
      </span>
    </li>`;
  }

  function upcoming() {
    const today = todayBR();
    const end = addDays(today, 7);
    const soon = st.rows.filter((e) => isOpenEntry(e) && e.due_date >= today && e.due_date <= end).sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
    const col = (dir, title, empty) => {
      const list = soon.filter((e) => e.direction === dir);
      const total = list.reduce((t, e) => t + Number(e.open_cents), 0);
      return `<div class="due-col"><p class="due-col__title">${icon(dir === "receita" ? "arrowDownLeft" : "arrowUpRight")}<span>${esc(title)}</span><b>${esc(formatMoney(total))}</b></p>
        ${list.length ? `<ul class="due-list">${list.map((e) => entryLine(e)).join("")}</ul>` : `<p class="field__hint">${esc(empty)}</p>`}</div>`;
    };
    return `<section class="pcard dash-due" aria-labelledby="dash-due-title"><div class="pcard__head"><h2 class="pcard__title" id="dash-due-title">Próximos vencimentos</h2><span class="field__hint">próximos 7 dias</span></div>
      <div class="due-cols">${col("receita", "A receber", "Nada a receber nos próximos 7 dias.")}${col("despesa", "A pagar", "Nada a pagar nos próximos 7 dias.")}</div></section>`;
  }

  function late() {
    const rows = [...st.late].sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
    const total = rows.reduce((t, e) => t + Number(e.open_cents), 0);
    return `<section class="pcard dash-late${rows.length ? " has-late" : ""}" aria-labelledby="dash-late-title"><div class="pcard__head"><h2 class="pcard__title" id="dash-late-title">${icon("alert")}<span>Pagamentos atrasados</span></h2>${rows.length ? `<b class="dash-late__total">${esc(formatMoney(total))}</b>` : ""}</div>
      ${rows.length ? `<ul class="due-list">${rows.slice(0, 30).map((e) => entryLine(e, { late: true })).join("")}</ul>${rows.length > 30 ? `<a class="link-btn" href="#/entradas?status=vencido">Ver todos (${rows.length})</a>` : ""}`
        : `<p class="field__hint dash-ok">${icon("check")}<span>Nenhum pagamento atrasado.</span></p>`}</section>`;
  }

  function render() {
    root.setAttribute("aria-busy", "false");
    root.innerHTML = `${kpis()}<div class="dash-grid">${chart()}${upcoming()}</div>${late()}`;
    // Largura da barra pelo CSSOM (a política de segurança não deixa style="" no HTML)
    root.querySelectorAll("[data-ratio]").forEach((el) => { el.style.width = `${el.dataset.ratio}%`; });
  }

  // Dica do gráfico: passar o mouse, tocar ou focar com o teclado
  function showTip(g) {
    const box = root.querySelector("[data-chart]");
    const tip = box?.querySelector(".chart__tip");
    if (!tip) return;
    if (!g) { tip.hidden = true; root.querySelectorAll(".chart__group.is-on").forEach((x) => x.classList.remove("is-on")); return; }
    root.querySelectorAll(".chart__group.is-on").forEach((x) => x.classList.remove("is-on"));
    g.classList.add("is-on");
    tip.textContent = g.dataset.tip;
    tip.hidden = false;
    const r = g.querySelector(".chart__hit").getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left - b.left + r.width / 2 - tip.offsetWidth / 2), b.width - tip.offsetWidth - 8);
    tip.style.left = `${left}px`;
  }
  root.addEventListener("pointerover", (e) => { const g = e.target.closest?.(".chart__group"); if (g) showTip(g); });
  root.addEventListener("pointerleave", () => showTip(null));
  root.addEventListener("focusin", (e) => { const g = e.target.closest?.(".chart__group"); if (g) showTip(g); });
  root.addEventListener("focusout", (e) => { if (e.target.closest?.(".chart__group")) showTip(null); });

  on(root, "click", "[data-dash-open]", (event, b) => finance.openEntry(b.dataset.dashOpen));
  on(root, "click", "[data-dash-pay]", async (event, b) => {
    const e = [...st.rows, ...st.late].find((x) => x.id === b.dataset.dashPay);
    if (e && await finance.quickPay(e, b)) await load();
  });
  document.addEventListener("finance-changed", () => { if (state.route === "dashboard") load(); });

  return { load, reset() { st.rows = []; st.late = []; root.innerHTML = ""; } };
}
