/* Conexão da tela com o banco (Supabase), com a sessão de quem entrou.
   Valida os dados antes de enviar (domain/rules.js); o banco confere de novo
   com as próprias regras e só aceita membros da equipe (RLS). */

import { validateClient, validateContent, validateContentFilters, parseUsername, passwordProblem, CONTENT_STATUS, PRODUCTION_STATUS, isUuid, validateAd, validateAdFilters, AD_LIMITS, validateBrandKit, validateBatch, validateMember } from "./domain/rules.js?v=edce170582";
import { validateTask, isId, TASK_STATUS, COLORS, httpsUrl } from "./domain/tasks.js?v=edce170582";
import { ALERT_DEFAULTS, validateAlertSettings } from "./domain/deadlines.js?v=edce170582";
import { validateEntry, validateSettlement, validateAccount, validateCategory, validateReason, validateEntryFilters, monthRange, isDate, validateGoal, parseMoney, validateContract, validateInstallments, validateCustomInstallments, todayBR, monthDue } from "./domain/finance.js?v=edce170582";
import { NOTE_KINDS, FILE_KINDS } from "./domain/crm.js?v=edce170582";
import { UPLOAD_LIMITS, fileName, fileProblem, resizeImage } from "../../js/lib/storage.js?v=edce170582";


/* Anexos da demanda: tipos aceitos e limite. Usado ao enviar e antes, no "Nova demanda". */
export const TASK_FILE_TYPES = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "text/plain": "txt",
        "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "application/msword": "doc", "application/vnd.ms-excel": "xls",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx" };
export function taskFileProblem(file) {
  if (!TASK_FILE_TYPES[file?.type]) return `"${file?.name || "Arquivo"}": envie imagem, PDF, vídeo, Word, Excel, PowerPoint ou texto.`;
  if (file.size > 25 * 1024 * 1024) return `"${file.name}" passa de 25 MB. Para vídeo grande, cole o link do Drive na descrição.`;
  if (!file.size) return `"${file.name}" está vazio.`;
  return "";
}

export class ApiError extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields || {}; }
}

function requireValidMember(result) {
  requireValid(result);
  return result;
}

function requireValid({ value, errors }) {
  if (Object.keys(errors).length) throw new ApiError(422, "Revise os campos destacados.", errors);
  return value;
}

/**
 * @param {object} options
 * @param {ReturnType<import("./data/store.js").createSupabaseStore>} options.store
 * @param {(message: string) => void} options.onSessionLost  chamada quando a sessão acaba (volta para o login)
 * @param {object} [options.access]  função acesso-cliente (logins de cliente), com a sessão da equipe
 * @param {string} options.access.url        endereço da função
 * @param {string} options.access.apiKey     chave publicável
 * @param {() => Promise<string>} options.access.getToken
 * @param {() => Promise<unknown>} options.access.refresh
 * @param {ReturnType<import("../../js/lib/storage.js").createStorage>} [options.storage]  arquivos (foto e arte final)
 */
/** Id obrigatório (uuid): pedido com id torto nem sai do navegador */
function requireId(id) {
  if (!isUuid(id)) throw new ApiError(422, "Registro inválido.");
  return id;
}

function commentText(body) {
  const text = String(body || "").trim();
  if (!text) throw new ApiError(422, "Escreva o comentário.", { body: "Escreva o comentário." });
  if (text.length > 5000) throw new ApiError(422, "Comentário longo demais (até 5.000 caracteres).", { body: "Até 5.000 caracteres." });
  return text;
}
function checklistText(body) {
  const text = String(body || "").trim();
  if (!text || text.length > 300) throw new ApiError(422, "Item do checklist: de 1 a 300 caracteres.");
  return text;
}

export function createApi({ store, onSessionLost, access = null, storage = null, team = null, push = null }) {
  /** Erros viram ApiError; sessão encerrada também leva de volta ao login */
  const guard = (fn) => async (...args) => {
    try {
      return await fn(...args);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      // Sem internet ao renovar a sessão não é fim de sessão: vira erro de conexão comum
      const status = error?.reason === "offline" ? 503 : error?.status || 0;
      if (status === 401) onSessionLost(error.message);
      throw new ApiError(status, error?.message || "Algo deu errado. Tente de novo.", error?.fields);
    }
  };

  /* Logins de cliente: pela função acesso-cliente (a chave secreta fica no servidor) */
  const callAccess = (body) => callFunction(access, body);
  /* Logins da equipe: pela função equipe (só administrador) */
  const callTeam = (body) => callFunction(team, body);
  async function callFunction(access, body, retry = true) {
    if (!access) throw new ApiError(500, "Esta ação não está disponível aqui.");
    const token = await access.getToken();
    let response;
    try {
      response = await fetch(access.url, {
        method: "POST",
        headers: { apikey: access.apiKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000)
      });
    } catch {
      throw new ApiError(503, "Não foi possível conectar. Verifique a internet e tente de novo.");
    }
    if (response.status === 401 && retry) { await access.refresh(); return callFunction(access, body, false); }
    const data = await response.json().catch(() => null);
    if (response.status === 401) throw Object.assign(new Error(data?.error || "Sua sessão expirou. Entre de novo."), { status: 401 });
    if (!response.ok) throw new ApiError(response.status, data?.error || "Não foi possível concluir agora. Tente de novo.", data?.fields);
    return data;
  }

  /** Mesmas regras da função, antes de enviar */
  function checkAccess({ username, password }, { needUsername = true } = {}) {
    const fields = {};
    const user = parseUsername(username);
    if (needUsername && !user) fields.username = "Use de 3 a 32 caracteres: letras, números, ponto, hífen ou sublinhado.";
    const problem = passwordProblem(password, user || "");
    if (problem) fields.password = problem;
    if (Object.keys(fields).length) throw new ApiError(422, "Revise os campos destacados.", fields);
    return user;
  }

  const isLink = (value) => { try { return ["http:", "https:"].includes(new URL(value).protocol) && value.length <= 2000; } catch { return false; } };

  /** Arte final com os links (assinados) para mostrar no painel */
  async function assetsWithSources(contentId) {
    const assets = await store.listAssets(contentId);
    const signed = storage ? await storage.sign("content-media", assets.map((a) => a.storage_path)) : {};
    return assets.map((a) => ({ ...a, src: a.url || signed[a.storage_path] || null }));
  }

  /* ---------- Anúncios ---------- */
  const AD_BUCKET = "ad-media";
  /** Links assinados (1 hora) para os arquivos do criativo */
  async function signAdPaths(paths) {
    const list = [...new Set(paths.filter(Boolean))];
    return storage && list.length ? storage.sign(AD_BUCKET, list) : {};
  }
  const withSrc = (assets, signed) => assets.map((a) => ({ ...a, src: a.url || signed[a.storage_path] || null }));

  async function adWithSources(ad) {
    const signed = await signAdPaths(ad.assets.map((a) => a.storage_path));
    return { ...ad, assets: withSrc(ad.assets, signed) };
  }

  const ads = {
    /** Lista com a capa (primeiro item do criativo) já com link */
    listAds: guard(async (filters = {}) => {
      const rows = await store.listAds(validateAdFilters(filters));
      const signed = await signAdPaths(rows.map((ad) => ad.assets[0]?.storage_path));
      return rows.map((ad) => ({ ...ad, assets: withSrc(ad.assets, signed) }));
    }),
    getAd: guard(async (id) => adWithSources(await store.getAd(id))),
    createAd: guard((data) => store.createAd(requireValid(validateAd(data)))),
    updateAd: guard((id, data) => store.updateAd(id, requireValid(validateAd(data)))),
    /** Só rascunhos nunca enviados (o banco recusa os demais); apaga os arquivos depois */
    deleteAd: guard(async (ad) => {
      await store.deleteAd(ad.id);
      const paths = (ad.assets || []).map((a) => a.storage_path).filter(Boolean);
      if (paths.length) await storage.remove(AD_BUCKET, paths).catch(() => {});
    }),
    setAdsStage: guard((ids, stage) => {
      if (!["referencia", "final"].includes(stage)) throw new ApiError(422, "Tipo de criativo inválido.");
      const unique = [...new Set(ids)];
      if (!unique.length || unique.length > 500 || !unique.every(isUuid)) throw new ApiError(422, "Seleção inválida.");
      return store.setAdsStage(unique, stage);
    }),
    adTransition: guard((id, action, message = "") => {
      const text = String(message || "").trim();
      if (text.length > AD_LIMITS.message) throw new ApiError(422, `Use até ${AD_LIMITS.message} caracteres.`);
      return store.adTransition(id, action, text || null);
    }),
    addAdAssetFile: guard(async (ad, file, { position, onProgress } = {}) => {
      const problem = fileProblem(file, { types: UPLOAD_LIMITS.mediaTypes, maxBytes: UPLOAD_LIMITS.mediaBytes });
      if (problem) throw new ApiError(422, problem);
      const path = `${ad.client_id}/${ad.id}/${fileName(file.type)}`;
      await storage.upload(AD_BUCKET, path, file, { onProgress });
      try {
        return await store.addAdAsset({ ad_id: ad.id, kind: file.type.startsWith("video/") ? "video" : "image", storage_path: path, position });
      } catch (error) {
        await storage.remove(AD_BUCKET, [path]).catch(() => {});
        throw error;
      }
    }),
    addAdAssetLink: guard(async (ad, { url, kind, position }) => {
      const value = String(url || "").trim();
      if (!isLink(value)) throw new ApiError(422, "Use um link que comece com https://", { asset_url: "Use um link que comece com https://" });
      return store.addAdAsset({ ad_id: ad.id, kind: kind === "video" ? "video" : "image", url: value, position });
    }),
    swapAdAssets: guard(async (a, b) => {
      await store.moveAdAsset(a.id, b.position);
      await store.moveAdAsset(b.id, a.position);
    }),
    /** Anúncio já enviado: o arquivo fica guardado (as versões antigas continuam com a prévia) */
    deleteAdAsset: guard(async (ad, asset) => {
      const removed = await store.deleteAdAsset(asset.id);
      const path = removed?.storage_path || asset.storage_path;
      if (path && !ad.first_submitted_at) await storage.remove(AD_BUCKET, [path]).catch(() => {});
    }),
    /**
     * Importação de anúncios (planilha): cria cada um como rascunho, liga os links do
     * criativo e envia para aprovação os marcados. Um por vez; o que falhar é informado.
     * @param {Array<{line: number, value: object, creative: Array<{url, kind}>, send: boolean}>} items
     */
    importAds: guard(async (items, { onProgress } = {}) => {
      const report = { created: 0, sent: 0, problems: [] };
      for (const [n, item] of items.entries()) {
        let ad = null;
        try {
          ad = await store.createAd(requireValid(validateAd(item.value)));
          report.created += 1;
          for (const [position, c] of item.creative.entries()) {
            if (!isLink(c.url)) throw new ApiError(422, "Link do criativo inválido.");
            await store.addAdAsset({ ad_id: ad.id, kind: c.kind === "video" ? "video" : "image", url: c.url, position });
          }
          if (item.send && item.creative.length) { await store.adTransition(ad.id, "enviar", null); report.sent += 1; }
        } catch (error) {
          if (error?.status === 401) throw error;
          report.problems.push({ line: item.line, title: item.value.title, message: ad ? `Criado como rascunho, mas: ${error.message}` : error.message });
        }
        onProgress?.((n + 1) / items.length);
      }
      return report;
    }),
    /** Histórico e versões (com links para a prévia de cada versão) */
    adHistory: guard(async (id) => {
      const [events, versions] = await Promise.all([store.listAdEvents(id), store.listAdVersions(id)]);
      const signed = await signAdPaths(versions.flatMap((v) => (v.snapshot?.assets || []).map((a) => a.storage_path)));
      return { events, versions: versions.map((v) => ({ ...v, snapshot: { ...v.snapshot, assets: withSrc(v.snapshot?.assets || [], signed) } })) };
    })
  };

  /* ---------- Central de aprovação ---------- */
  const ids = (list, label = "Seleção inválida.") => {
    const unique = [...new Set(list || [])];
    if (unique.length > 200 || !unique.every(isUuid)) throw new ApiError(422, label);
    return unique;
  };
  const expiresOf = (date) => {
    if (!date) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError(422, "Data de expiração inválida.", { expires_at: "Data inválida." });
    const end = new Date(`${date}T23:59:59`);
    if (!(end > new Date())) throw new ApiError(422, "A data de expiração precisa ser no futuro.", { expires_at: "Escolha uma data no futuro." });
    return end.toISOString();
  };
  /** Arquivos das versões enviadas, com link assinado (equipe) */
  async function signView(view) {
    const paths = (view.items || []).flatMap((i) => (i.content?.assets || []).map((a) => a.storage_path)).filter(Boolean);
    const signed = storage && paths.length ? await storage.sign("content-media", [...new Set(paths)]) : {};
    return {
      ...view,
      client: { name: view.client?.name || "", logo: view.client?.logo_path && storage ? storage.publicUrl("client-logos", view.client.logo_path) : null },
      items: (view.items || []).map((i) => ({ ...i, content: i.content ? { ...i.content, assets: (i.content.assets || []).map(({ storage_path, url, ...a }) => ({ ...a, src: url || signed[storage_path] || null, file: Boolean(storage_path) })) } : null }))
    };
  }
  const approvals = {
    listBatches: guard((filters = {}) => store.listBatches(isUuid(filters.client_id) ? { client_id: filters.client_id } : {})),
    createBatch: guard((data) => store.createBatch(requireValid(validateBatch(data)))),
    updateBatch: guard((id, data) => store.updateBatch(id, requireValid(validateBatch(data, { requireClient: false })))),
    setBatchOptions: guard((id, { allow_individual, allow_bulk }) => {
      if (!allow_individual && !allow_bulk) throw new ApiError(422, "Deixe o cliente aprovar de pelo menos um jeito (individual ou em lote).");
      return store.updateBatch(id, { allow_individual: Boolean(allow_individual), allow_bulk: Boolean(allow_bulk) });
    }),
    archiveBatch: guard((id, archived) => store.updateBatch(id, { archived_at: archived ? new Date().toISOString() : null })),
    deleteBatch: guard((id) => store.deleteBatch(id)),
    /** Tudo do lote para gerenciar: itens, versões enviadas, decisões e histórico */
    batchDetail: guard(async (batchId) => {
      const [items, decisions, events, staleRows] = await Promise.all([store.listBatchItems(batchId), store.listDecisions({ batchId }), store.listEvents({ batchId }),
        store.approvalRpc("approval_stale", { p_batch: batchId }).catch(() => [])]);
      const versions = await store.listVersions({ ids: [...new Set(items.map((i) => i.version_id).filter(Boolean))] });
      // Itens cujo conteúdo mudou (só nos campos daquela etapa) depois do envio
      const stale = new Set((staleRows || []).filter((r) => r.stale).map((r) => r.item_id));
      return { items, decisions, events, versions, stale };
    }),
    setBatchItems: guard((batchId, contentIds) => store.approvalRpc("approval_set_items", { p_batch: batchId, p_contents: ids(contentIds, "Seleção de conteúdos inválida.") })),
    /** "Gerar link para aprovação": envia os escolhidos e devolve o token do link */
    publishBatch: guard(async (batchId, { items, title, intro, mode, expiresOn = null, allowIndividual = true, allowBulk = true, regenerate = false }) => {
      const fields = {};
      const chosen = ids(items, "Seleção de conteúdos inválida.");
      if (!chosen.length) fields.items = "Escolha pelo menos um conteúdo.";
      if (!String(title || "").trim()) fields.title = "Dê um título ao lote.";
      if (String(intro || "").length > 1000) fields.intro = "Use até 1.000 caracteres.";
      if (!allowIndividual && !allowBulk) fields.allow_individual = "Deixe o cliente aprovar de pelo menos um jeito.";
      if (Object.keys(fields).length) throw new ApiError(422, "Revise os campos destacados.", fields);
      return store.approvalRpc("approval_publish", { p_batch: batchId, p_items: chosen, p_title: String(title).trim().slice(0, 120), p_intro: String(intro || "").trim() || null,
        p_mode: mode === "final" ? "final" : "planejamento", p_expires: expiresOf(expiresOn), p_allow_individual: Boolean(allowIndividual), p_allow_bulk: Boolean(allowBulk), p_regenerate: Boolean(regenerate) });
    }),
    resendItems: guard((batchId, itemIds) => store.approvalRpc("approval_resend", { p_batch: batchId, p_items: ids(itemIds) })),
    linkToken: guard((batchId) => store.approvalRpc("approval_link_token", { p_batch: batchId })),
    regenerateLink: guard((batchId, expiresOn = null) => store.approvalRpc("approval_link_regenerate", { p_batch: batchId, p_expires: expiresOf(expiresOn) })),
    revokeLink: guard((batchId) => store.approvalRpc("approval_link_revoke", { p_batch: batchId })),
    previewBatch: guard(async (batchId) => signView(await store.approvalRpc("approval_preview", { p_batch: batchId }))),
    unreadEvents: guard(() => store.listEvents({ unread: true })),
    markRead: guard((eventIds = null) => store.approvalRpc("approval_mark_read", { p_ids: eventIds ? ids(eventIds) : null }))
  };

  /* ---------- Financeiro ----------
     Cada envio leva um request_id (gerado quando o formulário abre). Se o mesmo
     envio chegar duas vezes, o banco recusa o repetido (23505) e a tela recebe
     o registro que já foi gravado — nada duplica. */
  const sameRequest = async (create, lookup, requestId, duplicateMessage) => {
    try { return await create(); }
    catch (error) {
      if (error?.code !== "23505") throw error;
      const existing = await lookup(requestId).catch(() => null);
      if (existing) return { ...existing, repeated: true };
      throw new ApiError(409, duplicateMessage);
    }
  };
  const requireRequestId = (id) => { if (!isUuid(id)) throw new ApiError(422, "Envio inválido. Feche e abra o formulário de novo."); return id; };
  const finance = {
    finSettings: guard(() => store.finSettings()),
    finSaveHistoryStart: guard((date) => {
      if (date && !isDate(date)) throw new ApiError(422, "Data inválida.", { history_start: "Data inválida." });
      return store.finUpdateSettings({ history_start: date || null });
    }),
    finAccounts: guard(() => store.finAccounts()),
    finSaveAccount: guard(async (id, data) => {
      const value = requireValid(validateAccount(data));
      try { return id ? await store.finUpdateAccount(requireId(id), value) : await store.finCreateAccount(value); }
      catch (error) { if (error?.code === "23505") throw new ApiError(409, "Já existe uma conta com esse nome.", { name: "Já existe uma conta com esse nome." }); throw error; }
    }),
    finCategories: guard(() => store.finCategories()),
    finSaveCategory: guard(async (id, data) => {
      const { value, errors } = validateCategory(data);
      requireValid({ value, errors });
      try {
        const revenue = value.direction === "receita" ? !(data.counts_as_revenue === false || data.counts_as_revenue === "false") : true;
        if (id) return await store.finUpdateCategory(requireId(id), { name: value.name, active: value.active, counts_as_revenue: revenue });
        return await store.finCreateCategory({ ...value, counts_as_revenue: revenue, position: Number(data.position) || 99 });
      } catch (error) { if (error?.code === "23505") throw new ApiError(409, "Já existe uma categoria com esse nome.", { name: "Já existe uma categoria com esse nome." }); throw error; }
    }),
    finEntries: guard((filters = {}) => {
      const f = validateEntryFilters(filters);
      const range = f.month ? monthRange(f.month) : {};
      return store.finEntries({ ...f, ...range });
    }),
    finEntry: guard((id) => store.finEntry(requireId(id))),
    /** Lançamentos de um período (por vencimento): painéis, calendário, avisos e relatórios */
    finRange: guard(({ from, to, ...rest } = {}) => {
      if (!isDate(from) || !isDate(to) || from > to) throw new ApiError(422, "Período inválido.");
      const f = validateEntryFilters(rest);
      delete f.month; delete f.basis;
      return store.finEntries({ ...f, from, to, basis: "vencimento" });
    }),
    finContracts: guard(() => store.finContracts()),
    finCreateEntry: guard(async (data, requestId, { categories = [] } = {}) => {
      const value = requireValid(validateEntry(data, { categories }));
      const rid = requireRequestId(requestId);
      const saved = await sameRequest(() => store.finCreateEntry({ ...value, request_id: rid }), (r) => store.finEntryByRequest(r), rid, "Este lançamento já foi enviado.");
      return store.finEntry(saved.id);
    }),
    finUpdateEntry: guard(async (id, version, data, { categories = [] } = {}) => {
      const { direction, ...value } = requireValid(validateEntry(data, { categories }));
      await store.finUpdateEntry(requireId(id), version, value);
      return store.finEntry(id);
    }),
    finCancelEntry: guard(async (id, version, reason) => {
      const r = validateReason(reason);
      if (r.error) throw new ApiError(422, r.error, { reason: r.error });
      await store.finUpdateEntry(requireId(id), version, { cancelled_at: new Date().toISOString(), cancel_reason: r.value });
      return store.finEntry(id);
    }),
    finSettlements: guard((entryId) => store.finSettlements(requireId(entryId))),
    finSettle: guard(async (data, requestId, { openCents = null } = {}) => {
      const value = requireValid(validateSettlement(data, { openCents }));
      const rid = requireRequestId(requestId);
      await sameRequest(() => store.finCreateSettlement({ ...value, request_id: rid }), (r) => store.finSettlementByRequest(r), rid, "Este registro já foi enviado.");
      return store.finEntry(value.entry_id);
    }),
    finVoidSettlement: guard(async (settlement, reason) => {
      const r = validateReason(reason);
      if (r.error) throw new ApiError(422, r.error, { reason: r.error });
      await store.finVoidSettlement(requireId(settlement.id), r.value);
      return store.finEntry(settlement.entry_id);
    }),
    finAudit: guard((rowIds = []) => store.finAudit({ rowIds: rowIds.filter(isUuid) })),
    /* Metas: quem define é o administrador; o realizado vem do banco */
    finGoals: guard(async (year) => {
      if (!/^\d{4}$/.test(String(year))) throw new ApiError(422, "Ano inválido.");
      const [goals, revenue] = await Promise.all([store.finGoals(year), store.finYearRevenue(year)]);
      return { goals, revenue };
    }),
    finSaveGoal: guard(async (id, data) => {
      const { value, errors } = validateGoal(data, { editing: Boolean(id) });
      requireValid({ value, errors });
      try {
        if (id) return await store.finUpdateGoal(requireId(id), { target: value.target, basis: value.basis, category_id: value.category_id, notes: value.notes });
        return await store.finCreateGoal(value);
      } catch (error) {
        if (error?.code === "23505") throw new ApiError(409, "Já existe uma meta desse tipo para esse período. Edite a que está lá.", { kind: "Já existe uma meta igual neste período." });
        throw error;
      }
    }),
    finArchiveGoal: guard((id) => store.finUpdateGoal(requireId(id), { active: false })),
    /** Repete as metas de um mês em outro (as que já existirem lá ficam como estão) */
    finCopyGoals: guard(async (goals, month) => {
      if (!monthRange(month)) throw new ApiError(422, "Mês inválido.");
      let created = 0;
      for (const g of goals) {
        try {
          await store.finCreateGoal({ kind: g.kind, period: "mes", period_start: `${month}-01`, target: g.target, basis: g.basis, category_id: g.category_id, notes: g.notes });
          created += 1;
        } catch (error) { if (error?.code !== "23505") throw error; }
      }
      return created;
    }),
    /* Mensalidades: contrato do cliente e o lançamento de cada mês */
    finMonthly: guard(async (month) => {
      const range = monthRange(month);
      if (!range) throw new ApiError(422, "Mês inválido.");
      const [contracts, entries] = await Promise.all([store.finContracts(), store.finContractEntries(range.from, range.to)]);
      return { contracts, entries };
    }),
    finSaveContract: guard(async (id, data, { categories = [] } = {}) => {
      const { client_id, direction, ...value } = requireValid(validateContract(data, { editing: Boolean(id), categories }));
      let saved;
      if (id) {
        saved = await store.finUpdateContract(requireId(id), value);
        // Meses já lançados e ainda não pagos acompanham a mudança (valor, dia, pausa, fim)
        await store.finRpc("fin_contract_apply", { p_contract: id });
      } else {
        saved = await store.finCreateContract({ client_id, direction, ...value });
      }
      // Lança automaticamente até o fim do mês que vem (não duplica)
      await store.finRpc("fin_generate_until", { p_until: monthDue(`${todayBR().slice(0, 7)}-01`, 1) });
      return saved;
    }),
    /** Lança as recorrências até o fim do mês que vem (só administrador; não duplica) */
    finAutoGenerate: guard(() => store.finRpc("fin_generate_until", { p_until: monthDue(`${todayBR().slice(0, 7)}-01`, 1) })),
    /* Parcelamentos */
    finInstallments: guard(() => store.finInstallments()),
    finCreateInstallments: guard(async (data, requestId, { categories = [] } = {}) => {
      const value = requireValid(validateInstallments(data, { categories }));
      const rid = requireRequestId(requestId);
      try { return await store.finRpc("fin_create_installments", { ...value, p_request: rid }); }
      catch (error) {
        if (error?.code !== "23505") throw error;
        const existing = await store.finInstallmentByRequest(rid).catch(() => null);
        if (existing) return existing.id;
        throw new ApiError(409, "Este parcelamento já foi enviado.");
      }
    }),
    /** Parcelas com datas e valores escolhidos à mão */
    finCreateInstallmentsCustom: guard(async (data, requestId, { categories = [] } = {}) => {
      const value = requireValid(validateCustomInstallments(data, { categories }));
      const rid = requireRequestId(requestId);
      try { return await store.finRpc("fin_create_installments_custom", { ...value, p_request: rid }); }
      catch (error) {
        if (error?.code !== "23505") throw error;
        const existing = await store.finInstallmentByRequest(rid).catch(() => null);
        if (existing) return existing.id;
        throw new ApiError(409, "Este parcelamento já foi enviado.");
      }
    }),
    finInstallmentEntries: guard((groupId) => store.finEntries({ installment_group_id: requireId(groupId) })),
    finInstallmentsEdit: guard(({ group, from, amount, description, category_id, due_day }) => {
      const cents = amount == null || amount === "" ? null : parseMoney(amount);
      if (amount != null && amount !== "" && (cents == null || cents <= 0)) throw new ApiError(422, "Valor inválido (ex.: 1.500,00).", { amount: "Valor inválido (ex.: 1.500,00)." });
      const day = due_day == null || due_day === "" ? null : Number(due_day);
      if (day != null && !(Number.isInteger(day) && day >= 1 && day <= 31)) throw new ApiError(422, "Dia de 1 a 31.", { due_day: "Dia de 1 a 31." });
      return store.finRpc("fin_installments_edit", { p_group: requireId(group), p_from: Number(from) || 1, p_amount_cents: cents,
        p_description: String(description || "").trim() || null, p_category: category_id || null, p_due_day: day });
    }),
    finInstallmentsSettle: guard(({ group, paid_on, account_id, method }) => {
      if (!isDate(paid_on)) throw new ApiError(422, "Informe a data do pagamento.", { paid_on: "Informe a data do pagamento." });
      return store.finRpc("fin_installments_settle", { p_group: requireId(group), p_paid_on: paid_on, p_account: requireId(account_id), p_method: method || null });
    }),
    finInstallmentsCancel: guard((group, reason) => {
      const r = validateReason(reason);
      if (r.error) throw new ApiError(422, r.error, { reason: r.error });
      return store.finRpc("fin_installments_cancel", { p_group: requireId(group), p_reason: r.value });
    }),
    finGenerateMonthly: guard((month) => {
      if (!monthRange(month)) throw new ApiError(422, "Mês inválido.");
      return store.finGenerateMonthly(month);
    }),
    finSaveMeiLimit: guard((text) => {
      const raw = String(text ?? "").trim();
      const cents = raw ? parseMoney(raw) : null;
      if (raw && (cents == null || cents <= 0)) throw new ApiError(422, "Valor inválido (ex.: 81.000,00).", { mei_limit: "Valor inválido (ex.: 81.000,00)." });
      return store.finUpdateSettings({ mei_annual_limit_cents: cents });
    })
  };

  return {
    ...ads,
    ...approvals,
    ...finance,
    logoUrl: (path) => (storage && path ? storage.publicUrl("client-logos", path) : null),

    /** Foto do cliente: diminui no navegador, envia e troca a antiga */
    setClientLogo: guard(async (client, file) => {
      const problem = fileProblem(file, { types: UPLOAD_LIMITS.logoTypes, maxBytes: 10 * 1024 * 1024 });
      if (problem) throw new ApiError(422, problem, { logo: problem });
      const small = await resizeImage(file, 512);
      const path = `${client.id}/${fileName(small.type)}`;
      await storage.upload("client-logos", path, small);
      try {
        await store.setClientLogo(client.id, path);
      } catch (error) {
        await storage.remove("client-logos", [path]).catch(() => {});
        throw error;
      }
      if (client.logo_path) await storage.remove("client-logos", [client.logo_path]).catch(() => {});
      return path;
    }),
    /* ---------- Gerador de artes: identidade do cliente ---------- */
    brandKit: guard((clientId) => store.getBrandKit(clientId)),
    saveBrandKit: guard(async (client, input) => store.saveBrandKit({ client_id: client.id, ...requireValid(validateBrandKit(input)) })),
    /** Logo da identidade: mantém a transparência, até 1200 px, no bucket público client-logos */
    uploadBrandLogo: guard(async (client, slot, file) => {
      const problem = fileProblem(file, { types: UPLOAD_LIMITS.logoTypes, maxBytes: 10 * 1024 * 1024 });
      if (problem) throw new ApiError(422, problem, { [`logo_${slot}`]: problem });
      const small = await resizeImage(file, 1200);
      const path = `${client.id}/marca-${slot}-${fileName(small.type)}`;
      await storage.upload("client-logos", path, small);
      return path;
    }),
    removeBrandFiles: guard(async (paths) => { if (paths.length) await storage.remove("client-logos", paths).catch(() => {}); }),
    removeClientLogo: guard(async (client) => {
      await store.setClientLogo(client.id, null);
      if (client.logo_path) await storage.remove("client-logos", [client.logo_path]).catch(() => {});
    }),

    listAssets: guard((contentId) => assetsWithSources(contentId)),
    /** Envia um arquivo da arte final (imagem ou vídeo) para o fim do carrossel */
    addAssetFile: guard(async (content, file, { position, onProgress, role = "midia" } = {}) => {
      const problem = fileProblem(file, { types: UPLOAD_LIMITS.contentTypes, maxBytes: UPLOAD_LIMITS.mediaBytes });
      if (problem) throw new ApiError(422, problem);
      const path = `${content.client_id}/${content.id}/${fileName(file.type)}`;
      await storage.upload("content-media", path, file, { onProgress });
      const kind = file.type === "application/pdf" ? "pdf" : file.type.startsWith("video/") ? "video" : "image";
      const name = String(file.name || "").replace(/[\u0000-\u001f]/g, "").slice(0, 160) || null;
      try {
        return await store.addAsset({ content_id: content.id, kind, role: kind === "pdf" ? "midia" : role, name, storage_path: path, position });
      } catch (error) {
        await storage.remove("content-media", [path]).catch(() => {});
        throw error;
      }
    }),
    addAssetLink: guard(async (content, { url, kind, position }) => {
      const value = String(url || "").trim();
      if (!isLink(value)) throw new ApiError(422, "Use um link que comece com https://", { asset_url: "Use um link que comece com https://" });
      return store.addAsset({ content_id: content.id, kind: kind === "video" ? "video" : "image", url: value, position });
    }),
    /** Troca a posição de dois itens do carrossel */
    swapAssets: guard(async (a, b) => {
      await store.moveAsset(a.id, b.position);
      await store.moveAsset(b.id, a.position);
    }),
    /** Capa, thumbnail do vídeo ou mídia comum (galeria/carrossel) */
    setAssetRole: guard((asset, role) => {
      if (!["midia", "capa", "thumbnail"].includes(role)) throw new ApiError(422, "Papel do arquivo inválido.");
      return store.setAssetRole(asset.id, role);
    }),
    /** O arquivo só sai do armazenamento se nenhuma versão enviada ao cliente usar */
    deleteAsset: guard(async (asset) => {
      const removed = await store.deleteAsset(asset.id);
      const path = removed?.storage_path || asset.storage_path;
      if (!path) return;
      const inHistory = await store.approvalRpc("media_in_history", { p_path: path }).catch(() => true);
      if (!inHistory) await storage.remove("content-media", [path]).catch(() => {});
    }),
    moveContent: guard((contentId, date) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new ApiError(422, "Data inválida.");
      return store.moveContent(contentId, date);
    }),
    setContentProduction: guard((contentId, production) => {
      if (production !== null && !PRODUCTION_STATUS[production]) throw new ApiError(422, "Etapa de produção inválida.");
      return store.setContentProduction(contentId, production);
    }),
    /** Versões enviadas e decisões do cliente pelo link (mais recentes primeiro) */
    contentApprovalHistory: guard(async (contentId) => {
      const [versions, decisions, legacy, stale] = await Promise.all([
        store.listVersions({ contentId }), store.listDecisions({ contentId }), store.listApprovals(contentId).catch(() => []),
        store.approvalRpc("approval_stale", { p_content: contentId }).catch(() => [])
      ]);
      return { versions, decisions, legacy, stale: stale || [] };
    }),
    listApprovals: guard((contentId) => store.listApprovals(contentId)),
    /** Só a legenda (link de aprovação rápido) */
    setContentCaption: guard((contentId, caption) => {
      const value = String(caption ?? "").trim();
      if (value.length > 2200) throw new ApiError(422, "A legenda pode ter até 2.200 caracteres.", { caption: "Use até 2.200 caracteres." });
      return store.updateContent(requireId(contentId), { caption: value || null });
    }),
    sendForApproval: guard((contentId) => store.setContentStatus(contentId, "aguardando_aprovacao")),
    setContentStatus: guard((contentId, status) => store.setContentStatus(contentId, status)),
    /** Troca em massa: só status conhecido e ids válidos (até 500 por vez) */
    setContentsStatus: guard((ids, status) => {
      const unique = [...new Set(ids)];
      if (!CONTENT_STATUS[status]) throw new ApiError(422, "Escolha um status válido.");
      if (!unique.length) throw new ApiError(422, "Selecione pelo menos um conteúdo.");
      if (unique.length > 500 || !unique.every(isUuid)) throw new ApiError(422, "Seleção inválida. Recarregue a lista e tente de novo.");
      return store.setContentsStatus(unique, status);
    }),
    /** Importação: todos válidos ou nada (uma gravação só) */
    createContents: guard((rows) => store.createContents(rows.map((row) => requireValid(validateContent(row))))),

    createClientAccess: guard((clientId, data) => callAccess({ action: "criar", client_id: clientId, username: checkAccess(data), password: data.password })),
    setClientPassword: guard((username, password) => callAccess({ action: "senha", username: checkAccess({ username, password }), password })),
    removeClientAccess: guard((username) => callAccess({ action: "remover", username })),
    isAgencyMember: guard((userId) => store.isAgencyMember(userId)),
    getProfile: guard((userId) => store.getProfile(userId)),

    /* ---------- Equipe (só administrador; o banco e a função conferem) ---------- */
    /** Diretório da equipe com a URL pública da foto de cada pessoa */
    teamDirectory: guard(async () => {
      // Fotos vêm de team_photos(); se falhar (banco antigo), a equipe aparece com as iniciais
      const [team, photos] = await Promise.all([store.teamDirectory(), store.teamPhotos().catch(() => [])]);
      const pathOf = new Map((photos || []).map((p) => [p.user_id, p.avatar_path]));
      return team.map((m) => {
        const avatar_path = pathOf.get(m.user_id) || null;
        return { ...m, avatar_path, photo: avatar_path && storage ? storage.publicUrl("team-photos", avatar_path) : null };
      });
    }),
    /** Meu perfil: nome e foto da própria pessoa (a foto fica na pasta dela, no bucket público team-photos) */
    updateMyProfile: guard(async ({ userId, name, file = null, removePhoto = false, oldPath = null }) => {
      const clean = String(name || "").trim();
      if (!clean || clean.length > 80) throw new ApiError(422, "Digite seu nome (até 80 caracteres).", { name: "Digite seu nome." });
      let path = null;
      if (file) {
        const problem = fileProblem(file, { types: UPLOAD_LIMITS.logoTypes, maxBytes: 10 * 1024 * 1024 });
        if (problem) throw new ApiError(422, problem, { photo: problem });
        const small = await resizeImage(file, 400);
        path = `${requireId(userId)}/${fileName(small.type)}`;
        await storage.upload("team-photos", path, small);
      }
      let saved;
      try { saved = await store.updateMyProfile({ p_name: clean, p_avatar_path: path, p_clear_avatar: Boolean(removePhoto && !path) }); }
      catch (error) { if (path) await storage.remove("team-photos", [path]).catch(() => {}); throw error; }
      if (oldPath && (path || removePhoto)) await storage.remove("team-photos", [oldPath]).catch(() => {});
      return { ...saved, photo: saved?.avatar_path && storage ? storage.publicUrl("team-photos", saved.avatar_path) : null };
    }),
    /** Limites das cores de alerta; sem a tabela (banco antigo) valem os padrões */
    alertSettings: async () => {
      try {
        const row = await store.getSettings();
        return row ? { soon: row.alert_soon_days, urgent: row.alert_urgent_days } : { ...ALERT_DEFAULTS };
      } catch { return { ...ALERT_DEFAULTS }; }
    },
    saveAlertSettings: guard(async (data) => {
      const { value, errors } = validateAlertSettings(data);
      if (Object.keys(errors).length) throw new ApiError(422, "Confira os campos destacados.", errors);
      const row = await store.updateSettings({ alert_soon_days: value.soon, alert_urgent_days: value.urgent });
      return { soon: row.alert_soon_days, urgent: row.alert_urgent_days };
    }),
    createMember: guard((data) => {
      const { value, clientIds, errors } = validateMember(data);
      const username = parseUsername(data.username);
      if (!username) errors.username = "Use de 3 a 32 caracteres: letras, números, ponto, hífen ou sublinhado.";
      const problem = passwordProblem(data.password, username || "");
      if (problem) errors.password = problem;
      requireValid({ value, errors });
      return callTeam({ action: "criar", username, password: data.password, ...value, client_ids: clientIds });
    }),
    memberFinanceAccess: guard(() => store.memberFinanceAccess()),
    updateMember: guard(async (userId, data, currentClientIds = []) => {
      const { value, clientIds } = requireValidMember(validateMember(data));
      // Financeiro: só "ver" ou "nenhum" (o administrador sempre gerencia)
      if (data.finance_access !== undefined) value.finance_access = value.role === "colaborador" && data.finance_access === "ver" ? "ver" : "nenhum";
      const saved = await store.updateMember(userId, value);
      await store.setMemberClients(userId, value.all_clients ? [] : clientIds, currentClientIds);
      return saved;
    }),
    setMemberActive: guard((userId, active) => callTeam({ action: "acesso", user_id: userId, active: Boolean(active) })),
    setMemberPassword: guard((userId, password) => {
      const problem = passwordProblem(password, "");
      if (problem) throw new ApiError(422, "Revise os campos destacados.", { password: problem });
      return callTeam({ action: "senha", user_id: userId, password });
    }),

    /* ---------- Tarefa: responsáveis e histórico ---------- */
    /** Grava só a diferença entre os responsáveis atuais e os escolhidos */
    setAssignees: guard(async (contentId, next = [], current = []) => {
      const wanted = [...new Set(next)].filter(isUuid);
      await store.removeAssignees(contentId, current.filter((id) => !wanted.includes(id)));
      await store.addAssignees(contentId, wanted.filter((id) => !current.includes(id)));
      return wanted;
    }),
    listAssignees: guard((contentId) => store.listAssignees(contentId)),
    contentEvents: guard((contentId) => store.listContentEvents(contentId)),
    recentEvents: guard((limit) => store.recentEvents(limit)),

    /* ---------- Gestão de demandas ---------- */
    listTasks: guard((opts) => store.listTasks(opts)),
    getTask: guard((id) => store.getTask(requireId(id))),
    /** Cria a demanda (ou subtarefa) e já põe responsáveis e etiquetas */
    /* Lixeira de demandas: excluir manda para lá; 30 dias para restaurar; depois some de vez */
    trashTasks: guard(async (ids = []) => {
      const valid = [...new Set(ids)].filter(isUuid);
      if (!valid.length) throw new ApiError(422, "Nada selecionado.");
      if (valid.length > 500) throw new ApiError(422, "Exclua no máximo 500 de cada vez.");
      return store.finRpc("task_trash", { p_ids: valid });
    }),
    restoreTasks: guard(async (ids = []) => {
      const valid = [...new Set(ids)].filter(isUuid);
      if (!valid.length) throw new ApiError(422, "Nada selecionado.");
      return store.finRpc("task_restore", { p_ids: valid });
    }),
    trashList: guard(async () => (await store.finRpc("task_trash_list", {})) || []),
    /** Demandas ou conteúdos da mesma série (criados juntos pelo "Repetir") */
    seriesItems: guard(async (kind, seriesId) => {
      if (!["tasks", "contents"].includes(kind)) throw new ApiError(422, "Tipo inválido.");
      const rows = await store.seriesItems(kind, requireId(seriesId));
      return rows.map((r) => ({ id: r.id, date: String(r.due_at || r.scheduled_date || "") }));
    }),
    createTask: guard(async (data, { assignees = [], labels = [], checklist = [] } = {}) => {
      const { value, errors } = validateTask(data, { creating: true });
      if (Object.keys(errors).length) throw new ApiError(422, "Confira os campos destacados.", errors);
      const task = await store.createTask(value);
      await store.addTaskAssignees(task.id, [...new Set(assignees)].filter(isId));
      await store.addTaskLabels(task.id, [...new Set(labels)].filter(isId));
      for (const item of checklist.map((x) => String(x || "").trim()).filter((x) => x && x.length <= 300).slice(0, 20)) await store.addChecklist({ task_id: task.id, body: item });
      return { ...task, task_assignees: assignees.filter(isId).map((user_id) => ({ user_id })), task_labels: labels.filter(isId).map((label_id) => ({ label_id })) };
    }),
    /** Altera só o que veio; recusa se outra pessoa salvou antes (version) */
    updateTask: guard((id, version, data) => {
      const { value, errors } = validateTask(data);
      if (Object.keys(errors).length) throw new ApiError(422, "Confira os campos destacados.", errors);
      return store.updateTask(requireId(id), version, value);
    }),
    deleteTask: guard((id) => store.deleteTask(requireId(id))),
    /** Troca os responsáveis pela lista nova (só a diferença vai ao banco) */
    setTaskAssignees: guard(async (taskId, next, current = []) => {
      const want = [...new Set(next)].filter(isId);
      await store.removeTaskAssignees(requireId(taskId), current.filter((id) => !want.includes(id)));
      await store.addTaskAssignees(taskId, want.filter((id) => !current.includes(id)));
    }),
    setTaskLabels: guard(async (taskId, next, current = []) => {
      const want = [...new Set(next)].filter(isId);
      await store.removeTaskLabels(requireId(taskId), current.filter((id) => !want.includes(id)));
      await store.addTaskLabels(taskId, want.filter((id) => !current.includes(id)));
    }),
    taskEvents: guard((taskId) => store.listTaskEvents(requireId(taskId))),
    listColumns: guard(() => store.listColumns()),
    saveColumn: guard((id, data) => {
      const value = {};
      if ("name" in data) { value.name = String(data.name || "").trim(); if (!value.name || value.name.length > 40) throw new ApiError(422, "Nome da coluna: de 1 a 40 caracteres.", { name: "De 1 a 40 caracteres." }); }
      if ("status" in data) { value.status = data.status; if (!TASK_STATUS[value.status]) throw new ApiError(422, "Escolha a etapa oficial da coluna."); }
      if ("color" in data) { value.color = data.color; if (!COLORS[value.color]) throw new ApiError(422, "Cor inválida."); }
      if ("position" in data) value.position = Math.round(Number(data.position) || 0);
      if ("hidden" in data) value.hidden = Boolean(data.hidden);
      return id ? store.updateColumn(requireId(id), value) : store.createColumn(value);
    }),
    deleteColumn: guard((id) => store.deleteColumn(requireId(id))),
    listLabels: guard(() => store.listLabels()),
    createLabel: guard((data) => {
      const name = String(data.name || "").trim();
      if (!name || name.length > 30) throw new ApiError(422, "Nome da etiqueta: de 1 a 30 caracteres.", { name: "De 1 a 30 caracteres." });
      if (!COLORS[data.color]) throw new ApiError(422, "Escolha a cor.");
      return store.createLabel({ name, color: data.color });
    }),
    /** Administrador renomeia, troca a cor ou arquiva/restaura a etiqueta */
    updateLabel: guard((id, data) => {
      const value = {};
      if ("name" in data) { value.name = String(data.name || "").trim(); if (!value.name || value.name.length > 30) throw new ApiError(422, "Nome da etiqueta: de 1 a 30 caracteres."); }
      if ("color" in data) { value.color = data.color; if (!COLORS[value.color]) throw new ApiError(422, "Cor inválida."); }
      if ("archived" in data) value.archived_at = data.archived ? new Date().toISOString() : null;
      return store.updateLabel(requireId(id), value);
    }),
    listTaskComments: guard((taskId) => store.listTaskComments(requireId(taskId))),
    addTaskComment: guard((taskId, body, { mentions = [], parentId = null } = {}) => {
      const text = commentText(body);
      return store.addTaskComment({ task_id: requireId(taskId), body: text, mentions: [...new Set(mentions)].filter(isUuid), ...(parentId ? { parent_id: requireId(parentId) } : {}) });
    }),
    editTaskComment: guard((id, body, mentions = []) => store.updateTaskComment(requireId(id), { body: commentText(body), mentions: [...new Set(mentions)].filter(isUuid) })),
    deleteTaskComment: guard((id) => store.updateTaskComment(requireId(id), { deleted_at: new Date().toISOString() })),
    commentEdits: guard((id) => store.listCommentEdits(requireId(id))),
    listRounds: guard((taskId) => store.listRounds(requireId(taskId))),
    /** Editor entrega a rodada aberta (link do vídeo pronto) */
    editDeliver: guard((taskId, url, note = "") => {
      const link = httpsUrl(url);
      if (!link) throw new ApiError(422, "Cole o link do vídeo pronto (começa com https://).", { url: "Cole o link do vídeo (https://)." });
      if (String(note || "").length > 2000) throw new ApiError(422, "Observação longa demais (até 2.000 caracteres).");
      return store.editDeliver(requireId(taskId), link, String(note || "").trim());
    }),
    /** Quem pediu aprova ou pede ajuste (com os pontos) */
    editReview: guard((taskId, decision, notes = "") => {
      if (!["aprovado", "ajustes"].includes(decision)) throw new ApiError(422, "Decisão inválida.");
      const text = String(notes || "").trim();
      if (decision === "ajustes" && !text) throw new ApiError(422, "Escreva o que precisa mudar.", { notes: "Escreva o que precisa mudar." });
      if (text.length > 5000) throw new ApiError(422, "Texto longo demais (até 5.000 caracteres).");
      return store.editReview(requireId(taskId), decision, text);
    }),
    listChecklist: guard((taskId) => store.listChecklist(requireId(taskId))),
    addChecklist: guard((taskId, body) => store.addChecklist({ task_id: requireId(taskId), body: checklistText(body) })),
    updateChecklist: guard((id, data) => {
      const value = {};
      if ("done" in data) value.done = Boolean(data.done);
      if ("body" in data) value.body = checklistText(data.body);
      return store.updateChecklist(requireId(id), value);
    }),
    deleteChecklist: guard((id) => store.deleteChecklist(requireId(id))),
    listProjects: guard(() => store.listProjects()),
    createProject: guard((clientId, name) => {
      const text = String(name || "").trim();
      if (!text || text.length > 120) throw new ApiError(422, "Nome do projeto: de 1 a 120 caracteres.");
      return store.createProject({ client_id: requireId(clientId), name: text });
    }),
    listComments: guard((contentId) => store.listComments(requireId(contentId))),
    addComment: guard((contentId, body, mentions = []) => {
      const text = String(body || "").trim();
      if (!text) throw new ApiError(422, "Escreva o comentário.", { body: "Escreva o comentário." });
      if (text.length > 2000) throw new ApiError(422, "Comentário longo demais (até 2.000 caracteres).", { body: "Até 2.000 caracteres." });
      return store.addComment({ content_id: requireId(contentId), body: text, mentions: [...new Set(mentions)].filter(isUuid) });
    }),
    deleteComment: guard((id) => store.deleteComment(requireId(id))),
    /* Avisos no celular (Web Push): a chave pública vem da função; o aparelho é gravado pelo banco (só o próprio) */
    pushKey: guard(() => callFunction(push, { action: "chave" })),
    pushTest: guard(() => callFunction(push, { action: "teste" })),
    pushSubscribe: guard(({ endpoint, p256dh, auth, agent }) => {
      if (!/^https:\/\//.test(String(endpoint || "")) || !p256dh || !auth) throw new ApiError(422, "Este navegador não entregou os dados para os avisos.");
      return store.approvalRpc("push_subscribe", { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_agent: String(agent || "").slice(0, 300) });
    }),
    pushUnsubscribe: guard((endpoint) => store.approvalRpc("push_unsubscribe", { p_endpoint: String(endpoint || "") })),
    listNotifications: guard((limit) => store.listNotifications(limit)),
    markNotificationsRead: guard((ids = null) => store.markNotificationsRead(ids ? ids.filter(isUuid) : null)),
    listClients: guard(() => store.listClients()),
    /* CRM: linha do tempo e arquivos do cliente */
    clientNotes: guard((clientId) => store.clientNotes(requireId(clientId))),
    addClientNote: guard((clientId, data = {}) => {
      const body = String(data.body || "").trim();
      if (!body) throw new ApiError(422, "Escreva a anotação.", { body: "Escreva a anotação." });
      if (body.length > 4000) throw new ApiError(422, "Use até 4.000 caracteres.", { body: "Use até 4.000 caracteres." });
      const kind = Object.hasOwn(NOTE_KINDS, data.kind) ? data.kind : "anotacao";
      const value = { client_id: requireId(clientId), kind, body };
      if (data.happened_at) {
        const when = new Date(data.happened_at);
        if (Number.isNaN(when.getTime())) throw new ApiError(422, "Data inválida.", { happened_at: "Data inválida." });
        value.happened_at = when.toISOString();
      }
      return store.createClientNote(value);
    }),
    deleteClientNote: guard((id) => store.deleteClientNote(requireId(id))),
    /* ---------- Anexos da demanda (bucket privado task-files, <task_id>/<arquivo>) ---------- */
    /** Lista com link temporário de cada arquivo (as imagens viram miniatura) */
    taskAttachments: guard(async (taskId) => {
      const rows = await store.taskAttachments(requireId(taskId));
      const signed = storage && rows.length ? await storage.sign("task-files", rows.map((r) => r.path), 3600) : {};
      return rows.map((r) => ({ ...r, url: signed[r.path] || null }));
    }),
    uploadTaskAttachment: guard(async (taskId, file, { onProgress } = {}) => {
      if (!storage) throw new ApiError(500, "Envio de arquivos indisponível.");
      const problem = taskFileProblem(file);
      if (problem) throw new ApiError(422, problem);
      const ext = TASK_FILE_TYPES[file.type];
      const id = requireId(taskId);
      const path = `${id}/${Date.now().toString(36)}-${globalThis.crypto.randomUUID().slice(0, 8)}.${ext}`;
      await storage.upload("task-files", path, file, { onProgress });
      try {
        const row = await store.createTaskAttachment({ task_id: id, name: String(file.name || "arquivo").slice(0, 160), path, size_bytes: file.size, mime: file.type });
        return { ...row, url: (await storage.sign("task-files", [path], 3600))[path] || null };
      } catch (error) {
        await storage.remove("task-files", [path]).catch(() => {});
        throw error;
      }
    }),
    deleteTaskAttachment: guard(async (id) => {
      const row = await store.deleteTaskAttachment(requireId(id));
      if (!row) throw new ApiError(403, "Só quem enviou ou o administrador apaga este anexo.");
      if (row.path) await storage.remove("task-files", [row.path]).catch(() => {});
      return row;
    }),
    clientFiles: guard((clientId) => store.clientFiles(requireId(clientId))),
    uploadClientFile: guard(async (clientId, file, kind = "outro", { onProgress } = {}) => {
      if (!storage) throw new ApiError(500, "Envio de arquivos indisponível.");
      const TYPES = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "text/plain": "txt", "application/msword": "doc", "application/vnd.ms-excel": "xls",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx" };
      const ext = TYPES[file?.type];
      if (!ext) throw new ApiError(422, "Envie PDF, imagem, Word, Excel ou texto.");
      if (file.size > 20 * 1024 * 1024) throw new ApiError(422, "Arquivo acima de 20 MB.");
      const id = requireId(clientId);
      const path = `${id}/${Date.now().toString(36)}-${globalThis.crypto.randomUUID().slice(0, 8)}.${ext}`;
      await storage.upload("client-files", path, file, { onProgress });
      try {
        return await store.createClientFile({ client_id: id, kind: Object.hasOwn(FILE_KINDS, kind) ? kind : "outro", name: String(file.name || "arquivo").slice(0, 160), path, size_bytes: file.size, mime: file.type });
      } catch (error) {
        await storage.remove("client-files", [path]).catch(() => {});
        throw error;
      }
    }),
    clientFileUrl: guard(async (path) => (await storage.sign("client-files", [path], 600))[path] || null),
    deleteClientFile: guard(async (id) => {
      const row = await store.deleteClientFile(requireId(id));
      if (row?.path) await storage.remove("client-files", [row.path]).catch(() => {});
      return row;
    }),
    createClient: guard((data) => store.createClient(requireValid(validateClient(data)))),
    updateClient: guard((id, data) => store.updateClient(id, requireValid(validateClient(data)))),
    deleteClient: guard((id) => store.deleteClient(id)),
    /** Exclusão definitiva (só administrador): apaga no banco com tudo o que depende e depois os arquivos */
    /** Excluir a partir de um lançamento de série: "este", "daqui" (recorrência) ou "todos" */
    finDeleteSeries: guard(async (entryId, scope) => {
      if (!["este", "daqui", "todos"].includes(scope)) throw new ApiError(422, "Escolha o que excluir.");
      const out = await store.finRpc("fin_delete_series", { p_entry: requireId(entryId), p_scope: scope });
      return out?.deleted ?? 0;
    }),
    adminDelete: guard(async (kind, ids = []) => {
      if (!["cliente", "conteudo", "anuncio", "demanda", "lancamento", "parcelamento", "recorrencia"].includes(kind)) throw new ApiError(422, "Tipo inválido.");
      const valid = [...new Set(ids)].filter(isUuid);
      if (!valid.length) throw new ApiError(422, "Nada selecionado.");
      if (valid.length > 500) throw new ApiError(422, "Exclua no máximo 500 de cada vez.");
      // Anexos da demanda: o banco apaga as linhas junto; os arquivos saem daqui, depois
      const taskFiles = kind === "demanda" ? (await Promise.all(valid.map((id) => store.taskAttachments(id).catch(() => [])))).flat().map((r) => ({ bucket: "task-files", path: r.path })) : [];
      const out = await store.finRpc("admin_delete", { p_kind: kind, p_ids: valid });
      const byBucket = {};
      for (const f of taskFiles) (byBucket[f.bucket] ||= []).push(f.path);
      for (const f of out?.files || []) if (f?.bucket && f?.path) (byBucket[f.bucket] ||= []).push(f.path);
      for (const [bucket, paths] of Object.entries(byBucket)) {
        for (let i = 0; i < paths.length; i += 100) await storage.remove(bucket, paths.slice(i, i + 100)).catch(() => {});
      }
      return Number(out?.deleted) || 0;
    }),
    listContents: guard((filters = {}) => store.listContents(validateContentFilters(filters))),
    getContent: guard((id) => store.getContent(id)),
    createContent: guard((data) => store.createContent(requireValid(validateContent(data)))),
    updateContent: guard((id, data) => store.updateContent(id, requireValid(validateContent(data)))),
    deleteContent: guard((id) => store.deleteContent(id)),
    deleteContents: guard(async (ids = []) => {
      const valid = [...new Set(ids)].filter(isUuid);
      if (!valid.length) throw new ApiError(422, "Nenhum conteúdo selecionado.");
      if (valid.length > 200) throw new ApiError(422, "Exclua no máximo 200 de cada vez.");
      return store.deleteContents(valid);
    })
  };
}
