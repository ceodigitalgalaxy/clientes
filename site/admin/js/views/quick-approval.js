/* Link de aprovação rápido, direto do conteúdo (ou de vários conteúdos do mesmo cliente).
   Num passo só: cola o link do vídeo/arte (Drive, YouTube, Vimeo, Instagram...) e confere a
   legenda → o painel cria o lote, envia e devolve o link para mandar ao cliente.
   O cliente abre o link (sem login), vê o vídeo e a legenda e aprova ou pede ajuste.
   Por baixo é a mesma Central de Aprovação (lote em Aprovações, com histórico e versões). */

import { $, esc } from "../../../js/lib/dom.js?v=edce170582";
import { icon } from "../../../js/lib/icons.js?v=edce170582";
import { approvalUrl } from "../../../js/domain/approvals.js?v=edce170582";
import { describeMedia } from "../../../js/ui/media.js?v=edce170582";
import { closeDialog, wireDialog, setBusy } from "../ui/dialogs.js?v=edce170582";

const monthOf = (date) => (date ? `${String(date).slice(0, 7)}-01` : `${new Date().toISOString().slice(0, 7)}-01`);
const UPLOAD_MB = 50;   // limite por arquivo do armazenamento (content-media)
const isHttps = (url) => /^https:\/\/[^\s/@]+(\/\S*)?$/i.test(String(url || "").trim());

/** Mensagem pronta para o WhatsApp do cliente */
export function quickMessage(link, { client = "", titles = [], mode = "final" } = {}) {
  const what = titles.length === 1 ? `o conteúdo "${titles[0]}"` : `${titles.length} conteúdos`;
  return [
    `Olá${client ? `, ${client}` : ""}! ${what[0].toUpperCase()}${what.slice(1)} ${titles.length === 1 ? "está pronto" : "estão prontos"} para sua aprovação.`,
    mode === "final" ? "É só abrir o link, ver o vídeo/arte e a legenda e tocar em Aprovar ou Pedir ajuste:" : "É só abrir o link, ver a ideia e tocar em Aprovar ou Pedir ajuste:",
    link
  ].join("\n");
}

export function setupQuickApproval({ api, state, toast, onDone = async () => {} }) {
  const modal = $("#quick-approval-modal");
  const form = modal.querySelector("form");
  const body = modal.querySelector("[data-qa-body]");
  const result = modal.querySelector("[data-qa-result]");
  const submit = form.querySelector("[type=submit]");
  let chosen = [];
  let busy = false;
  wireDialog(modal, { canClose: () => !busy });

  const clientName = (id) => state.clients.find((c) => c.id === id)?.name || "";

  function previewLink() {
    const box = form.querySelector("[data-qa-preview]");
    if (!box) return;
    const url = form.elements.url?.value.trim();
    const kind = form.elements.kind?.value || "video";
    if (!url) { box.innerHTML = ""; return; }
    if (!isHttps(url)) { box.innerHTML = `<p class="field__error">Use um link que comece com https://</p>`; return; }
    const m = describeMedia(url, kind);
    box.innerHTML = m && m.type === "embed" && m.provider === "Google Drive"
      ? `<p class="qa-ok">${icon("check")}<span>Google Drive: o cliente vê o vídeo direto no link.</span></p><p class="qa-warn">${icon("alert")}<span><b>Antes de mandar:</b> no Drive, abra o arquivo → Compartilhar → Acesso geral → <b>Qualquer pessoa com o link</b>. Se não, o cliente vê uma tela pedindo login. Dica: "Enviar o arquivo" evita isso e carrega mais rápido.</span></p>`
      : m && m.type === "embed" ? `<p class="qa-ok">${icon("check")}<span>${esc(m.provider)}: o cliente vai ver o vídeo direto no link.${m.hint ? ` ${esc(m.hint)}` : ""}</span></p>`
      : m && (m.type === "video" || m.type === "image") ? `<p class="qa-ok">${icon("check")}<span>O cliente vai ver o arquivo direto no link.</span></p>`
      : `<p class="field__hint">Esse link aparece para o cliente como botão "Abrir" (não dá para mostrar o vídeo dentro). Links que aparecem direto: Google Drive (arquivo), YouTube, Vimeo, TikTok, Instagram ou .mp4.</p>`;
  }

  async function open(contents) {
    chosen = contents.filter(Boolean);
    if (!chosen.length) return;
    if (new Set(chosen.map((c) => c.client_id)).size > 1) { toast("Escolha conteúdos de um cliente só para gerar o mesmo link.", "error"); return; }
    const single = chosen.length === 1 ? chosen[0] : null;
    let assets = [];
    if (single) { try { assets = await api.listAssets(single.id); } catch { assets = []; } }
    const firstLink = assets.find((a) => a.url)?.url || "";
    form.reset();
    result.hidden = true;
    form.hidden = false;
    modal.querySelector("[data-qa-title]").textContent = single ? "Link de aprovação" : `Link de aprovação · ${chosen.length} conteúdos`;
    body.innerHTML = `
      <p class="qa-who">${icon("user")}<span><b>${esc(clientName(chosen[0].client_id))}</b> · ${single ? esc(single.title) : chosen.map((c) => esc(c.title)).join(", ")}</span></p>
      <fieldset class="field qa-group"><legend class="field__label">O que o cliente vai aprovar</legend>
        <div class="seg seg--full qa-mode" role="radiogroup">
          <label class="seg__opt"><input type="radio" name="mode" value="final" checked><span>Conteúdo pronto</span></label>
          <label class="seg__opt"><input type="radio" name="mode" value="planejamento"><span>Só a ideia</span></label>
        </div>
      </fieldset>
      ${single ? `
      <div class="qa-final">
        ${firstLink ? "" : `<fieldset class="field qa-group"><legend class="field__label">Vídeo ou arte</legend>
          <div class="seg seg--full qa-source" role="radiogroup">
            <label class="seg__opt"><input type="radio" name="source" value="file" checked><span>${icon("upload")}Enviar arquivo</span></label>
            <label class="seg__opt"><input type="radio" name="source" value="link"><span>${icon("link")}Colar link</span></label>
          </div>
        </fieldset>
        <div class="qa-file" data-qa-for="file">
          <label class="qa-drop"><input type="file" name="file" accept="video/mp4,video/quicktime,video/webm,image/png,image/jpeg,image/webp">
            <span class="qa-drop__icon">${icon("upload")}</span>
            <span class="qa-drop__text"><b data-qa-file-name>Escolher vídeo ou imagem</b><small>MP4, MOV ou imagem · até ${UPLOAD_MB} MB</small></span></label>
          <div class="qa-progress" data-qa-progress hidden><span data-qa-progress-bar></span></div>
        </div>`}
        <label class="field" data-qa-for="link" ${firstLink ? "" : "hidden"}><span class="field__label">Link do vídeo ou da arte <span class="field__optional">(Drive, YouTube, Vimeo, Instagram...)</span></span>
          <input class="field__input" name="url" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://drive.google.com/file/d/..." value="${esc(firstLink)}" ${firstLink ? "readonly" : ""}></label>
        ${firstLink ? `<p class="field__hint">Este conteúdo já tem ${assets.length} ${assets.length === 1 ? "arquivo/link" : "arquivos/links"} em "Arquivos e materiais"; vão todos para o cliente.</p>`
          : assets.length ? `<p class="field__hint">Já tem ${assets.length} ${assets.length === 1 ? "arquivo" : "arquivos"} enviado(s). Pode deixar o link em branco.</p>` : ""}
        ${firstLink ? "" : `<label class="field qa-kind" data-qa-for="link" hidden><span class="field__label">Tipo</span><select class="field__input" name="kind"><option value="video">Vídeo</option><option value="image">Imagem</option></select></label>`}
        <div data-qa-preview data-qa-for="link" ${firstLink ? "" : "hidden"}></div>
        <label class="field"><span class="field__label">Legenda</span>
          <textarea class="field__input field__input--area" name="caption" rows="6" maxlength="2200" placeholder="A legenda que vai no post">${esc(single.caption || "")}</textarea></label>
      </div>` : `<p class="field__hint qa-final">Cada conteúdo vai com os arquivos/links e a legenda que já estão nele. Para colocar o link do vídeo de um por um, gere o link de cada conteúdo separado.</p>`}
      <p class="form-error" role="alert" hidden></p>`;
    const syncMode = () => { body.querySelectorAll(".qa-final").forEach((el) => { el.hidden = form.elements.mode.value !== "final"; }); };
    form.querySelectorAll("[name=mode]").forEach((r) => r.addEventListener("change", syncMode));
    const syncSource = () => {
      const src = form.elements.source?.value || "link";
      body.querySelectorAll("[data-qa-for]").forEach((el) => { el.hidden = el.dataset.qaFor !== src; });
    };
    form.querySelectorAll("[name=source]").forEach((r) => r.addEventListener("change", syncSource));
    syncSource();
    form.elements.file?.addEventListener("change", () => {
      const f = form.elements.file.files[0];
      body.querySelector("[data-qa-file-name]").textContent = f ? `${f.name} · ${(f.size / 1048576).toFixed(1).replace(".", ",")} MB` : "Escolher vídeo ou imagem";
      showError(f && f.size > UPLOAD_MB * 1048576 ? `Esse arquivo tem ${(f.size / 1048576).toFixed(0)} MB; o limite é ${UPLOAD_MB} MB. Exporte em 1080p com tamanho menor ou use "Colar um link" (Drive ou YouTube).` : "");
    });
    form.elements.url?.addEventListener("input", previewLink);
    form.elements.kind?.addEventListener("change", previewLink);
    previewLink();
    submit.querySelector("span").textContent = "Gerar e copiar link";
    modal.showModal();
    (form.elements.url && !firstLink ? form.elements.url : submit).focus();
  }

  const showError = (msg) => { const p = body.querySelector(".form-error"); p.textContent = msg; p.hidden = !msg; };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const mode = form.elements.mode.value;
    const single = chosen.length === 1 ? chosen[0] : null;
    const source = form.elements.source?.value || "link";
    const file = source === "file" ? form.elements.file?.files[0] || null : null;
    const url = source === "link" && form.elements.url && !form.elements.url.readOnly ? form.elements.url.value.trim() : "";
    if (single && mode === "final" && source === "file" && !file && !(await api.listAssets(single.id).catch(() => [])).length) { showError("Escolha o arquivo do vídeo ou da arte (ou troque para \"Colar um link\")."); return; }
    if (file && file.size > UPLOAD_MB * 1048576) { showError(`O limite é ${UPLOAD_MB} MB por arquivo. Exporte o vídeo menor ou use "Colar um link".`); return; }
    const caption = form.elements.caption ? form.elements.caption.value : null;
    if (url && !isHttps(url)) { showError("O link precisa começar com https://"); return; }
    showError("");
    busy = true;
    setBusy(submit, true);
    let batch = null;
    try {
      // 1) O que o cliente vai ver: link do vídeo/arte e legenda
      if (single && mode === "final") {
        if (file) {
          const bar = body.querySelector("[data-qa-progress]");
          const fill = body.querySelector("[data-qa-progress-bar]");
          bar.hidden = false;
          const label = submit.querySelector("span");
          const assets = await api.listAssets(single.id).catch(() => []);
          await api.addAssetFile(single, file, { position: assets.length, onProgress: (p) => { const pct = Math.round(Math.min(1, Math.max(0, Number(p) || 0)) * 100); fill.style.setProperty("--p", `${pct}%`); label.textContent = `Enviando… ${pct}%`; } });
          label.textContent = "Gerando o link…";
        }
        if (url) {
          const assets = await api.listAssets(single.id).catch(() => []);
          if (!assets.some((a) => a.url === url)) await api.addAssetLink(single, { url, kind: form.elements.kind?.value || "video", position: assets.length });
        }
        if (caption !== null && caption !== (single.caption || "")) await api.setContentCaption(single.id, caption);
      }
      // 2) Lote só com estes conteúdos → envia → link
      const first = chosen[0];
      batch = await api.createBatch({ client_id: first.client_id, title: single ? single.title : `Aprovação de ${chosen.length} conteúdos`, month: monthOf(first.scheduled_date), approval_mode: mode });
      await api.setBatchItems(batch.id, chosen.map((c) => c.id));
      const detail = await api.batchDetail(batch.id);
      const sent = await api.publishBatch(batch.id, { items: detail.items.map((i) => i.id), title: batch.title, mode });
      const link = approvalUrl(location.origin, sent.token);
      showResult(link, mode);
      try { await navigator.clipboard.writeText(link); toast("Link copiado. Cole no WhatsApp do cliente.", "success"); } catch { toast("Link pronto", "success"); }
      await onDone();
    } catch (error) {
      // Lote que não chegou a ser enviado não fica sobrando em Aprovações
      if (batch && !batch.sent_at) await api.deleteBatch(batch.id).catch(() => {});
      showError(error.message);
    } finally {
      busy = false;
      setBusy(submit, false);
    }
  });

  function showResult(link, mode) {
    form.hidden = true;
    result.hidden = false;
    const titles = chosen.map((c) => c.title);
    const client = clientName(chosen[0].client_id);
    const wa = `https://wa.me/?text=${encodeURIComponent(quickMessage(link, { client, titles, mode }))}`;
    result.innerHTML = `
      <p class="qa-done">${icon("check")}<span><b>Link pronto e copiado.</b> O cliente abre sem login, vê ${mode === "final" ? "o vídeo/arte e a legenda" : "a ideia"} e aprova ou pede ajuste. A resposta aparece no sininho e em Aprovações.</span></p>
      <label class="field"><span class="field__label">Link para o cliente</span><input class="field__input" readonly value="${esc(link)}" data-qa-link></label>
      <div class="modal__actions qa-actions">
        <button class="btn btn--ghost" type="button" data-qa-copy>${icon("link")}<span>Copiar de novo</span></button>
        <a class="btn btn--ghost" href="${esc(link)}" target="_blank" rel="noopener">${icon("eye")}<span>Ver como o cliente</span></a>
        <a class="btn btn--primary" href="${esc(wa)}" target="_blank" rel="noopener">${icon("message")}<span>Enviar no WhatsApp</span></a>
      </div>`;
    result.querySelector("[data-qa-copy]").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(link); toast("Link copiado", "success"); } catch { result.querySelector("[data-qa-link]").select(); }
    });
  }
  modal.addEventListener("close", () => { form.hidden = false; result.hidden = true; });

  return { open };
}
