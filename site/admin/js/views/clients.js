/* Seção Clientes: lista, cadastro, edição e exclusão (só sem conteúdos) */

import { $, esc, on } from "../../../js/lib/dom.js?v=99f1541f36";
import { icon } from "../../../js/lib/icons.js?v=99f1541f36";
import { validateClient, slugify } from "../domain/rules.js?v=99f1541f36";
import { closeDialog, wireDialog, showFieldErrors, setBusy } from "../ui/dialogs.js?v=99f1541f36";
import { stateBlock, loadingCards, button } from "../ui/states.js?v=99f1541f36";
import { STAGES, SERVICES, formatPhone, formatDocument } from "../domain/crm.js?v=99f1541f36";
import { moneyInput, parseMoney, todayBR } from "../domain/finance.js?v=99f1541f36";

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
    const money = { value: data.monthly_value, day: data.due_day, method: data.payment_method };
    delete data.monthly_value; delete data.due_day; delete data.payment_method;
    const { errors } = validateClient(data);
    // Mensalidade: valor e dia andam juntos
    if (state.can.finmanage && (money.value || money.day)) {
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
      try { await saveMonthly(saved, money); } catch (error) { moneyError = error; }
      closeDialog(dialog);
      toast(editing ? "Cliente atualizado" : "Cliente cadastrado");
      if (logoError) toast(`A foto não foi salva: ${logoError.message}`, "error");
      if (moneyError) toast(`A mensalidade não foi salva: ${moneyError.message}`, "error");
      await onClientsChanged();
    } catch (error) {
      showFieldErrors(form, error.fields || {}, error.message);
    } finally {
      saving = false;
      setBusy(submit, false);
    }
  });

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
  on(document, "click", "[data-delete-client]", async (event, btn) => {
    const client = state.clients.find((c) => c.id === btn.dataset.deleteClient);
    if (!client) return;
    const ok = await confirm({ title: `Excluir ${client.name}?`, text: "O cadastro do cliente será apagado. Esta ação não pode ser desfeita." });
    if (!ok) return;
    try {
      await api.deleteClient(client.id);
      toast("Cliente excluído");
      navigate("clientes");
      await onClientsChanged();
    } catch (error) {
      toast(error.message, "error");
    }
  });

  return { render, renderLoading, renderError, open };
}
