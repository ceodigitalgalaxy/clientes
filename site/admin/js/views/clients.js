/* Seção Clientes: lista, cadastro, edição e exclusão (só sem conteúdos) */

import { $, esc, on } from "../../../js/lib/dom.js?v=ebbd339cc2";
import { icon } from "../../../js/lib/icons.js?v=ebbd339cc2";
import { validateClient, slugify } from "../domain/rules.js?v=ebbd339cc2";
import { closeDialog, wireDialog, showFieldErrors, setBusy } from "../ui/dialogs.js?v=ebbd339cc2";
import { stateBlock, loadingCards, button } from "../ui/states.js?v=ebbd339cc2";
import { STAGES, SERVICES, formatPhone, formatDocument } from "../domain/crm.js?v=ebbd339cc2";
import { moneyInput, parseMoney, todayBR, formatMoney, scheduleFrom, newRequestId } from "../domain/finance.js?v=ebbd339cc2";

const initials = (name) => name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";

export function setupClients({ api, state, toast, confirm, onClientsChanged, navigate, onRender = () => {} }) {
  const list = $("#clients-list");
  const count = $("#clients-count");
  const dialog = $("#client-modal");
  const form = dialog.querySelector("form");
  const submit = form.querySelector("[type=submit]");
  let editing = null;          // cliente em edição (null = novo)
  let slugTouched = false;     // identificador escrito à mão não é mais gerado pelo nome
  let saving = false;
  let logoFile = null;         // foto escolhida (enviada depois de salvar o cliente)
  let logoRemoved = false;     // "Tirar a foto"
  let previewUrl = null;

  wireDialog(dialog, { canClose: () => !saving });

  const logoInput = form.elements.logo;
  const logoPreview = form.querySelector("[data-logo-preview]");
  const logoRemove = form.querySelector("[data-logo-remove]");

  function showLogo(src) {
    if (previewUrl && previewUrl !== src) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    logoPreview.innerHTML = src ? `<img src="${esc(src)}" alt="">` : icon("image");
    logoRemove.hidden = !src;
  }
  logoInput.addEventListener("change", () => {
    const file = logoInput.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      showFieldErrors(form, { logo: "Use uma imagem PNG, JPG ou WebP." });
      logoInput.value = "";
      return;
    }
    logoFile = file;
    logoRemoved = false;
    previewUrl = URL.createObjectURL(file);
    showLogo(previewUrl);
  });
  logoRemove.addEventListener("click", () => {
    logoFile = null;
    logoRemoved = true;
    logoInput.value = "";
    showLogo(null);
  });
  dialog.addEventListener("close", () => { if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; } });

  /* A lista (tabela e Kanban) fica na tela de Clientes (views/crm.js) */
  const render = () => { count.textContent = ""; onRender("ok"); };
  const renderLoading = () => onRender("loading");
  const renderError = (message) => onRender("error", message);

  // Etapas e serviços no formulário
  form.querySelector("[data-stage-select]").innerHTML = STAGES.map((st) => `<option value="${st.key}">${esc(st.label)}</option>`).join("");
  const servicesBox = form.querySelector("[data-services-list]");
  function fillServices(selected = []) {
    const all = [...SERVICES, ...selected.filter((x) => !SERVICES.includes(x))];
    servicesBox.innerHTML = all.map((name) => `<label class="check-chip"><input type="checkbox" name="services" value="${esc(name)}"${selected.includes(name) ? " checked" : ""}><span>${esc(name)}</span></label>`).join("");
  }
  let contract = null;     // mensalidade atual do cliente (financeiro)
  const moneyBox = form.querySelector("[data-client-money]");
  let schedule = [];       // parcelas (datas combinadas) da cobrança parcelada
  let billRequest = null;  // id do envio (o mesmo clique não cria duas vezes)
  const billKind = () => form.querySelector("[name=bill_kind]:checked")?.value || "mensal";
  function syncBill() {
    form.querySelectorAll("[data-bill]").forEach((el) => { el.hidden = el.dataset.bill !== billKind(); });
  }
  function drawBillSchedule() {
    const box = form.querySelector("[data-bill-schedule]");
    if (!schedule.length) { box.innerHTML = ""; return; }
    const total = schedule.reduce((t, r) => t + (r.amount_cents || 0), 0);
    box.innerHTML = `<div class="fin-preview fin-sched"><p class="fin-preview__title">${schedule.length} parcelas · total ${esc(formatMoney(total))} <span class="field__optional">· troque a data ou o valor de qualquer parcela</span></p>
      <ol class="sched">${schedule.map((r, i) => `<li class="sched__row"><span class="sched__n">${i + 1}/${schedule.length}</span>
        <input class="field__input" type="date" value="${esc(r.due_date)}" data-bill-date="${i}" aria-label="Data da parcela ${i + 1}">
        <span class="input-row"><span class="field__suffix">R$</span><input class="field__input" inputmode="decimal" value="${esc(moneyInput(r.amount_cents))}" data-bill-amount="${i}" aria-label="Valor da parcela ${i + 1}"></span></li>`).join("")}</ol>
      <p class="field__error" data-field-error="bill_schedule" hidden></p></div>`;
  }
  const recalcBill = () => {
    schedule = scheduleFrom({ amount: form.elements.bill_total.value, count: form.elements.bill_count.value, first_due: form.elements.bill_first.value, mode: "total" });
    drawBillSchedule();
  };
  form.querySelectorAll("[name=bill_kind]").forEach((r) => r.addEventListener("change", syncBill));
  ["bill_total", "bill_count", "bill_first"].forEach((n) => form.elements[n].addEventListener("input", recalcBill));
  form.addEventListener("change", (event) => {
    const t = event.target;
    if (t.dataset.billDate) schedule[Number(t.dataset.billDate)].due_date = t.value;
    else if (t.dataset.billAmount) { schedule[Number(t.dataset.billAmount)].amount_cents = parseMoney(t.value); drawBillSchedule(); }
  });

  function open(client = null, { contract: current = null, stage = null } = {}) {
    editing = client;
    contract = current;
    slugTouched = Boolean(client);
    form.reset();
    showFieldErrors(form, {});
    dialog.querySelector(".modal__title").textContent = client ? "Editar cliente" : "Novo cliente";
    submit.querySelector("span").textContent = client ? "Salvar alterações" : "Cadastrar cliente";
    logoFile = null;
    logoRemoved = false;
    showLogo(client?.logo_path ? api.logoUrl(client.logo_path) : null);
    if (client) {
      ["name", "slug", "segment", "contact_name", "contact_email", "notes", "city", "start_date"].forEach((name) => { form.elements[name].value = client[name] || ""; });
      form.elements.stage.value = client.stage || (client.active ? "ativo" : "encerrado");
      form.elements.whatsapp.value = client.whatsapp ? formatPhone(client.whatsapp) : "";
      form.elements.instagram.value = client.instagram ? `@${client.instagram}` : "";
      form.elements.document.value = client.document ? formatDocument(client.document) : "";
      form.elements.tags.value = (client.tags || []).join(", ");
    } else {
      form.elements.stage.value = stage || "ativo";
    }
    fillServices(client?.services || []);
    moneyBox.hidden = !state.can.finmanage;
    form.elements.monthly_value.value = contract ? moneyInput(contract.amount_cents) : "";
    form.elements.due_day.value = contract ? String(contract.due_day) : "";
    form.elements.payment_method.value = contract?.method || "pix";
    form.querySelector('[name=bill_kind][value="mensal"]').checked = true;
    schedule = []; billRequest = newRequestId(); drawBillSchedule(); syncBill();
    form.elements.bill_first.value = todayBR();
    form.elements.cash_date.value = todayBR();
    dialog.showModal();
    form.elements.name.focus();
  }

  form.elements.name.addEventListener("input", () => { if (!slugTouched) form.elements.slug.value = slugify(form.elements.name.value); });
  form.elements.slug.addEventListener("input", () => { slugTouched = true; });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    delete data.logo;
    data.services = new FormData(form).getAll("services");
    const kind = billKind();
    const money = { kind, value: data.monthly_value, day: data.due_day, method: data.payment_method, desc: data.bill_desc, cashDesc: data.cash_desc, cash: data.cash_value, cashDate: data.cash_date };
    for (const k of ["monthly_value", "due_day", "payment_method", "bill_kind", "bill_desc", "bill_total", "bill_count", "bill_first", "cash_desc", "cash_value", "cash_date"]) delete data[k];
    const { errors } = validateClient(data);
    if (state.can.finmanage && kind === "parcelado" && (form.elements.bill_total.value || schedule.length)) {
      if (!money.desc) errors.bill_desc = "Diga o que está sendo pago.";
      if (schedule.length < 2) errors.bill_count = "Informe valor total, vezes (2 ou mais) e o 1º pagamento.";
      else if (schedule.some((r) => !r.due_date || !(r.amount_cents > 0))) errors.bill_count = "Confira as datas e os valores das parcelas.";
    }
    if (state.can.finmanage && kind === "avista" && (money.cash || money.cashDesc)) {
      if (!money.cashDesc) errors.cash_desc = "Diga o que está sendo pago.";
      const c = parseMoney(money.cash);
      if (c == null || c <= 0) errors.cash_value = "Informe o valor (ex.: 1.500,00).";
      if (!money.cashDate) errors.cash_date = "Informe a data.";
    }
    // Mensalidade: valor e dia andam juntos
    if (state.can.finmanage && kind === "mensal" && (money.value || money.day)) {
      const cents = parseMoney(money.value);
      if (cents == null || cents <= 0) errors.monthly_value = "Informe o valor (ex.: 1.500,00).";
      if (!/^\d{1,2}$/.test(String(money.day || "")) || Number(money.day) < 1 || Number(money.day) > 31) errors.due_day = "Dia de 1 a 31.";
    }
    if (Object.keys(errors).length) { showFieldErrors(form, errors); return; }
    saving = true;
    setBusy(submit, true);
    try {
      const saved = editing ? await api.updateClient(editing.id, data) : await api.createClient(data);
      // A foto vai depois do cadastro (o caminho do arquivo usa o id do cliente)
      let logoError = null;
      try {
        if (logoFile) await api.setClientLogo(saved, logoFile);
        else if (logoRemoved && saved.logo_path) await api.removeClientLogo(saved);
      } catch (error) {
        logoError = error;
      }
      // Mensalidade (cobranças recorrentes em Entradas)
      let moneyError = null;
      try {
        if (money.kind === "mensal") await saveMonthly(saved, money);
        else if (money.kind === "parcelado") await saveInstallments(saved, money);
        else await saveCash(saved, money);
      } catch (error) { moneyError = error; }
      closeDialog(dialog);
      toast(editing ? "Cliente atualizado" : "Cliente cadastrado");
      if (logoError) toast(`A foto não foi salva: ${logoError.message}`, "error");
      if (moneyError) toast(`A cobrança não foi salva: ${moneyError.message}`, "error");
      await onClientsChanged();
    } catch (error) {
      showFieldErrors(form, error.fields || {}, error.message);
    } finally {
      saving = false;
      setBusy(submit, false);
    }
  });

  const revenueCategory = async (pattern) => {
    const categories = await api.finCategories();
    return { categories, id: categories.find((c) => c.direction === "receita" && c.active && pattern.test(c.name))?.id || categories.find((c) => c.direction === "receita" && c.active)?.id };
  };
  /** Cobrança parcelada nas datas combinadas (cada parcela vira uma entrada a receber) */
  async function saveInstallments(client, money) {
    if (!state.can.finmanage || schedule.length < 2) return;
    const { categories, id } = await revenueCategory(/projeto|avuls/i);
    await api.finCreateInstallmentsCustom({ direction: "receita", description: money.desc, category_id: id, client_id: client.id, method: money.method,
      items: schedule.map((r) => ({ due_date: r.due_date, amount_cents: r.amount_cents })) }, billRequest, { categories });
    toast(`${schedule.length} parcelas lançadas em Entradas`);
    document.dispatchEvent(new CustomEvent("finance-changed"));
  }
  /** Cobrança à vista: uma entrada a receber */
  async function saveCash(client, money) {
    if (!state.can.finmanage || !money.cash) return;
    const { categories, id } = await revenueCategory(/projeto|avuls/i);
    await api.finCreateEntry({ direction: "receita", description: money.cashDesc, amount: money.cash, category_id: id, client_id: client.id, revenue_kind: "avulsa",
      due_date: money.cashDate, method: money.method }, billRequest, { categories });
    toast("Cobrança lançada em Entradas");
    document.dispatchEvent(new CustomEvent("finance-changed"));
  }

  /** Cria ou atualiza a mensalidade do cliente; o banco lança os meses sozinho */
  async function saveMonthly(client, money) {
    if (!state.can.finmanage) return;
    const cents = parseMoney(money.value);
    if (!money.value && !money.day) return;
    if (contract && contract.amount_cents === cents && contract.due_day === Number(money.day) && (contract.method || "pix") === money.method) return;
    const categories = await api.finCategories();
    const category = contract?.category_id || categories.find((c) => c.direction === "receita" && c.active && /mensalidade/i.test(c.name))?.id
      || categories.find((c) => c.direction === "receita" && c.active)?.id;
    const start = contract ? contract.start_month.slice(0, 7) : (client.start_date && client.start_date.slice(0, 7) > todayBR().slice(0, 7) ? client.start_date.slice(0, 7) : todayBR().slice(0, 7));
    await api.finSaveContract(contract?.id || null, {
      direction: "receita", client_id: client.id, description: contract?.description || "Mensalidade", amount: money.value, due_day: money.day,
      start_month: start, end_month: contract?.end_month ? contract.end_month.slice(0, 7) : "", category_id: category, account_id: contract?.account_id || "",
      method: money.method, notes: contract?.notes || "", paused: contract?.paused || false
    }, { categories });
  }

  on(document, "click", '[data-action="new-client"]', (event, btn) => open(null, { stage: btn.dataset.stage || null }));
  on(document, "click", "[data-client-contents]", (event, btn) => navigate("conteudos", { client_id: btn.dataset.clientContents }));
  on(document, "click", '[data-action="reload-clients"]', () => onClientsChanged());
  return { render, renderLoading, renderError, open };
}
