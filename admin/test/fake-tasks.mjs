/* Gestão de demandas no Supabase de mentira (SÓ PARA TESTE): as mesmas regras
   da migração 20261116120000_gestao_de_demandas.sql — quem vê, quem cria,
   quem edita, quem pode ser responsável, versão (edição simultânea),
   coluna ↔ status oficial, subtarefa herda o cliente, histórico e a sincronia
   com a aprovação do conteúdo. */

import { randomUUID } from "node:crypto";

const STATUSES = ["a_fazer", "em_andamento", "em_revisao", "aguardando_pessoa", "aguardando_cliente", "ajustes", "concluido"];

export function createFakeTasks({ store, h }) {
  const { sees, editsClient, isAdmin, active, memberName, userById, json, raise, rlsDenied, eq } = h;
  const now = () => new Date().toISOString();
  const columns = [["A fazer", "a_fazer", "cinza"], ["Em andamento", "em_andamento", "azul"], ["Em revisão", "em_revisao", "roxo"],
    ["Aguardando outra pessoa", "aguardando_pessoa", "laranja"], ["Aguardando cliente", "aguardando_cliente", "amarelo"],
    ["Ajustes solicitados", "ajustes", "vermelho"], ["Concluído", "concluido", "verde"]]
    // Migração 20261219120000: só as três etapas do quadro ficam à vista
    .map(([name, status, color], i) => ({ id: randomUUID(), name, status, color, position: i + 1, hidden: !["a_fazer", "em_andamento", "concluido"].includes(status) }));
  const labels = [["Reels", "rosa"], ["Design", "roxo"], ["Captação", "laranja"], ["Edição", "azul"], ["Social media", "verde"],
    ["Cliente prioritário", "amarelo"], ["Aguardando material", "cinza"], ["Ajuste solicitado", "vermelho"]]
    .map(([name, color]) => ({ id: randomUUID(), name, color, archived_at: null }));
  const projects = [];
  const tasks = new Map();
  const assignees = new Map();   // task → Set(user)
  const taskLabels = new Map();  // task → Set(label)
  const events = [];
  const comments = [];           // task_comments
  const commentEdits = [];       // task_comment_edits
  const checklist = [];          // task_checklist
  const rounds = [];             // task_rounds (pedido de edição)
  const HTTPS = /^https:\/\/[^\s/@]+(\/\S*)?$/;
  const okUrl = (v) => v == null || (String(v).length <= 1000 && HTTPS.test(v));

  const asg = (id) => assignees.get(id) || new Set();
  // Na Lixeira (deleted_at): some de tudo, como a política do banco
  const seesRow = (u, t) => !t.deleted_at && active(u) && (isAdmin(u) || (t.client_id ? sees(u, t.client_id)
    : (t.created_by === u.id || asg(t.id).has(u.id)
       || [...tasks.values()].some((c) => c.parent_id === t.id && asg(c.id).has(u.id))
       || (t.parent_id && asg(t.parent_id).has(u.id)))));
  const edits = (u, t) => !t.deleted_at && active(u) && (isAdmin(u) || ((!t.client_id || sees(u, t.client_id))
    && (t.created_by === u.id || asg(t.id).has(u.id) || (t.parent_id && tasks.get(t.parent_id)?.created_by === u.id) || (t.client_id && editsClient(u, t.client_id)))));
  const canTake = (target, t) => active(target) && (!t.client_id || sees(target, t.client_id));
  const row = (t) => ({ ...t, task_assignees: [...asg(t.id)].map((user_id) => ({ user_id })), task_labels: [...(taskLabels.get(t.id) || [])].map((label_id) => ({ label_id })),
    task_comments: [{ count: comments.filter((c) => c.task_id === t.id && !c.deleted_at).length }],
    task_checklist: checklist.filter((i) => i.task_id === t.id).sort((a, b) => a.position - b.position).map((i) => ({ done: i.done })),
    task_rounds: rounds.filter((r) => r.task_id === t.id).map(({ round, delivered_at, decision }) => ({ round, delivered_at, decision })) });
  /** Como private.user_sees_task: a pessoa (não só quem está logado) enxerga a demanda? */
  const userSees = (uid, t) => { const u = userById(uid); return Boolean(u && t) && seesRow(u, t); };
  /** Como private.notify_task: só quem enxerga a demanda e não fez a ação */
  const notify = (uid, kind, taskId, body, actor) => {
    const t = tasks.get(taskId);
    if (!uid || uid === actor?.id || !userSees(uid, t)) return;
    store.pushNotification({ user_id: uid, kind, task_id: taskId, actor_name: actor ? memberName(actor) : "Sistema", body });
  };
  const log = (taskId, type, actor, from = null, to = null, metadata = {}) => events.push({ id: randomUUID(), task_id: taskId, event_type: type, actor_name: actor ? memberName(actor) : (type === "status" ? "Cliente (pelo link)" : "Sistema"), from_value: from, to_value: to, metadata, created_at: now() });

  /** Como private.tasks_prepare: coluna manda no status; mudou só o status, vai para a 1ª coluna daquela etapa */
  function prepare(next, prev, actor) {
    if (next.parent_id) {
      const parent = tasks.get(next.parent_id);
      if (!parent) return "fk";
      if (parent.parent_id) return "subtarefa_de_subtarefa";
      next.client_id = parent.client_id;
      if (!prev && !next.project_id) next.project_id = parent.project_id;
    }
    if (prev) {
      if (next.parent_id !== prev.parent_id) return "nao_pode_mover_subtarefa";
      if ((next.archived_at || null) !== (prev.archived_at || null) && actor && !(isAdmin(actor) || prev.created_by === actor.id || asg(prev.id).has(actor.id))) return "sem_permissao_arquivar";
      next.version = prev.version + 1;
      next.updated_at = now();
      next.created_by = prev.created_by;
    }
    if (next.column_id && (!prev || next.column_id !== prev.column_id)) {
      const col = columns.find((c) => c.id === next.column_id);
      if (col) next.status = col.status;
    } else if (!prev || next.status !== prev.status) {
      next.column_id = [...columns].sort((a, b) => Number(a.hidden) - Number(b.hidden) || a.position - b.position).find((c) => c.status === next.status)?.id || null;
    }
    if (next.status === "concluido" && (!prev || prev.status !== "concluido")) { next.completed_at = now(); next.completed_by = actor?.id || null; }
    else if (next.status !== "concluido") { next.completed_at = null; next.completed_by = null; }
    return null;
  }
  function logChanges(prev, next, actor) {
    const pairs = [["status", "status"], ["due_at", "prazo"], ["priority", "prioridade"], ["title", "titulo"], ["client_id", "cliente"], ["content_id", "conteudo"]];
    for (const [field, type] of pairs) if ((prev[field] ?? null) !== (next[field] ?? null)) log(next.id, type, actor, prev[field] ?? null, next[field] ?? null);
    if ((prev.archived_at || null) !== (next.archived_at || null)) log(next.id, next.archived_at ? "arquivada" : "restaurada", actor);
  }

  /** Como private.sync_tasks_from_content: conteúdo aprovado conclui a demanda ligada; ajuste devolve para Em andamento */
  function syncFromContent(before, after) {
    let status = null;
    if (after.final_status === "aprovado" && before.final_status !== "aprovado") status = "concluido";
    else if ((after.approval_status === "ajustes" && before.approval_status !== "ajustes") || (after.final_status === "ajustes" && before.final_status !== "ajustes")) status = "em_andamento";   // migração 20261219120000: aprovação e fluxo interno separados
    if (!status) return;
    for (const t of tasks.values()) {
      if (t.content_id !== after.id || t.parent_id || t.archived_at || t.status === "concluido" || t.status === status) continue;
      const next = { ...t, status };
      prepare(next, t, null);
      tasks.set(t.id, next);
      logChanges(t, next, null);
    }
  }

  const ids = (params, key) => (params.get(key)?.match(/^in\.\((.*)\)$/)?.[1] || "").split(",").filter(Boolean);

  /** Devolve undefined quando a tabela não é da gestão de demandas */
  async function route(method, table, params, body, user) {
    if (table === "board_columns") {
      if (method === "GET") return [...columns].sort((a, b) => a.position - b.position);
      if (!isAdmin(user)) return method === "POST" ? rlsDenied() : [];
      if (method === "POST") { const c = { id: randomUUID(), hidden: false, position: 0, color: "cinza", ...body }; if (!STATUSES.includes(c.status)) return raise("check"); columns.push(c); return [c]; }
      const id = eq(params, "id");
      const i = columns.findIndex((c) => c.id === id);
      if (i < 0) return [];
      if (method === "PATCH") { columns[i] = { ...columns[i], ...body }; return [columns[i]]; }
      if (method === "DELETE") { columns.splice(i, 1); for (const t of tasks.values()) if (t.column_id === id) t.column_id = null; return []; }
    }
    if (table === "labels") {
      if (method === "GET") return [...labels].sort((a, b) => a.name.localeCompare(b.name));
      if (method === "POST") {
        if (labels.some((l) => l.name.trim().toLowerCase() === String(body.name).trim().toLowerCase())) return { error: json(409, { code: "23505", message: "duplicate key" }) };
        const l = { id: randomUUID(), archived_at: null, ...body }; labels.push(l); return [l];
      }
      if (method === "PATCH") {
        if (!isAdmin(user)) return [];
        const l = labels.find((x) => x.id === eq(params, "id"));
        if (!l) return [];
        if (body.name && labels.some((x) => x.id !== l.id && x.name.trim().toLowerCase() === body.name.trim().toLowerCase())) return { error: json(409, { code: "23505", message: "duplicate key" }) };
        Object.assign(l, body);
        return [l];
      }
    }
    if (table === "projects") {
      if (method === "GET") return projects.filter((p) => sees(user, p.client_id));
      if (method === "POST") { if (!editsClient(user, body.client_id)) return rlsDenied(); const p = { id: randomUUID(), status: "ativo", archived_at: null, ...body, created_by: user.id }; projects.push(p); return [p]; }
    }
    if (table === "tasks") {
      if (method === "GET") {
        const id = eq(params, "id");
        const series = eq(params, "series_id");
        const archived = params.get("archived_at");
        return [...tasks.values()].filter((t) => seesRow(user, t) && (!id || t.id === id) && (!series || t.series_id === series)
          && (archived === "is.null" ? !t.archived_at : archived === "not.is.null" ? Boolean(t.archived_at) : true))
          .sort((a, b) => a.position - b.position).map(row);
      }
      if (method === "POST") {
        const t = { id: randomUUID(), parent_id: null, client_id: null, project_id: null, content_id: null, description: null, status: "a_fazer", column_id: null, priority: "media", due_at: null, position: 0, completed_at: null, completed_by: null, archived_at: null, created_at: now(), updated_at: now(),
          kind: "geral", drive_url: null, reference_url: null, video_format: null, video_duration: null, series_id: null, ...body, created_by: user.id, version: 1 };
        if (!["geral", "edicao"].includes(t.kind) || !okUrl(t.drive_url) || !okUrl(t.reference_url)) return raise("check");
        if (!t.position) t.position = Date.now() / 1000 + Math.random();
        if (!STATUSES.includes(t.status)) return raise("check");
        if (t.client_id && !sees(user, t.client_id)) return rlsDenied();
        if (t.parent_id && !(tasks.get(t.parent_id) && seesRow(user, tasks.get(t.parent_id)))) return rlsDenied();
        const problem = prepare(t, null, user);
        if (problem) return raise(problem);
        if (t.client_id && !sees(user, t.client_id)) return rlsDenied();
        tasks.set(t.id, t);
        log(t.id, "criada", user);
        if (t.kind === "edicao") rounds.push({ id: randomUUID(), task_id: t.id, round: 1, requested_notes: null, requested_by: user.id, requested_name: memberName(user), requested_at: now(), delivery_url: null, delivery_note: null, delivered_by: null, delivered_name: null, delivered_at: null, decision: null, decided_at: null });
        return [row(t)];
      }
      if (method === "PATCH") {
        const prev = tasks.get(eq(params, "id"));
        const version = params.get("version")?.replace(/^eq\./, "");
        if (!prev || !edits(user, prev) || (version !== undefined && Number(version) !== prev.version)) return [];
        const next = { ...prev, ...body };
        if (next.kind !== prev.kind) return raise("tipo_nao_muda");
        if (!okUrl(next.drive_url) || !okUrl(next.reference_url)) return raise("check");
        const problem = prepare(next, prev, user);
        if (problem) return raise(problem);
        if (next.client_id && !sees(user, next.client_id) && !isAdmin(user)) return rlsDenied();
        tasks.set(prev.id, next);
        logChanges(prev, next, user);
        if (next.parent_id && next.status === "concluido" && prev.status !== "concluido") {
          const parent = tasks.get(next.parent_id);
          new Set([...asg(parent.id), parent.created_by]).forEach((uid) => notify(uid, "subtarefa_concluida", parent.id, `${next.title} (em "${parent.title}")`, user));
        }
        return [row(next)];
      }
      if (method === "DELETE") {
        if (!isAdmin(user)) return [];
        const id = eq(params, "id");
        for (const t of [...tasks.values()]) if (t.id === id || t.parent_id === id) tasks.delete(t.id);
        return [];
      }
    }
    if (table === "task_assignees" || table === "task_labels") {
      const isPeople = table === "task_assignees";
      const map = isPeople ? assignees : taskLabels;
      const key = isPeople ? "user_id" : "label_id";
      if (method === "POST") {
        for (const r of [].concat(body)) {
          const t = tasks.get(r.task_id);
          if (!t || !edits(user, t)) return rlsDenied();
          if (isPeople && !canTake(userById(r.user_id), t)) return rlsDenied();
        }
        for (const r of [].concat(body)) {
          const set = map.get(r.task_id) || new Set();
          if (set.has(r[key])) return { error: json(409, { code: "23505", message: "duplicate key" }) };
          set.add(r[key]); map.set(r.task_id, set);
          if (isPeople) {
            log(r.task_id, "responsavel_adicionado", user, null, r.user_id, { name: memberName(userById(r.user_id)) });
            notify(r.user_id, "tarefa_atribuida", r.task_id, tasks.get(r.task_id).title, user);
          }
        }
        return [];
      }
      if (method === "DELETE") {
        const t = tasks.get(eq(params, "task_id"));
        if (!t || !edits(user, t)) return [];
        for (const id of ids(params, key)) {
          if (map.get(t.id)?.delete(id) && isPeople) log(t.id, "responsavel_removido", user, id, null, { name: memberName(userById(id)) });
        }
        return [];
      }
    }
    if (table === "task_comments") {
      if (method === "GET") {
        const t = tasks.get(eq(params, "task_id"));
        return t && seesRow(user, t) ? comments.filter((c) => c.task_id === t.id).sort((a, b) => a.created_at.localeCompare(b.created_at)) : [];
      }
      const cleanMentions = (list, taskId, authorId) => [...new Set(list || [])].filter((m) => m !== authorId && userSees(m, tasks.get(taskId)));
      if (method === "POST") {
        const t = tasks.get(body.task_id);
        if (!t || !seesRow(user, t)) return rlsDenied();
        const text = String(body.body || "").trim();
        if (!text || text.length > 5000) return raise("check");
        let parentId = body.parent_id || null;
        if (parentId) {
          const parent = comments.find((c) => c.id === parentId);
          if (!parent || parent.task_id !== t.id) return raise("resposta_invalida");
          if (parent.parent_id) parentId = parent.parent_id;
        }
        const c = { id: randomUUID(), task_id: t.id, parent_id: parentId, author_id: user.id, author_name: memberName(user), body: text, mentions: cleanMentions(body.mentions, t.id, user.id), edited_at: null, deleted_at: null, created_at: now() };
        comments.push(c);
        c.mentions.forEach((m) => notify(m, "tarefa_mencao", t.id, text, user));
        new Set([...asg(t.id), t.created_by]).forEach((uid) => { if (!c.mentions.includes(uid)) notify(uid, "tarefa_comentario", t.id, text, user); });
        return [c];
      }
      if (method === "PATCH") {
        const c = comments.find((x) => x.id === eq(params, "id"));
        if (!c || !seesRow(user, tasks.get(c.task_id)) || !(c.author_id === user.id || isAdmin(user))) return [];
        if (c.deleted_at) return raise("comentario_apagado");
        if (body.deleted_at) { c.deleted_at = now(); return [c]; }
        if (c.author_id !== user.id) return raise("so_o_autor_edita");
        const text = String(body.body || "").trim();
        if (!text || text.length > 5000) return raise("check");
        if (text === c.body) return [c];
        commentEdits.push({ id: randomUUID(), comment_id: c.id, body: c.body, edited_at: now() });
        const before = c.mentions;
        Object.assign(c, { body: text, edited_at: now(), mentions: cleanMentions(body.mentions, c.task_id, user.id) });
        c.mentions.filter((m) => !before.includes(m)).forEach((m) => notify(m, "tarefa_mencao", c.task_id, text, user));
        return [c];
      }
    }
    if (table === "task_comment_edits" && method === "GET") {
      const c = comments.find((x) => x.id === eq(params, "comment_id"));
      return c && seesRow(user, tasks.get(c.task_id)) ? commentEdits.filter((e) => e.comment_id === c.id).slice().reverse() : [];
    }
    if (table === "task_checklist") {
      if (method === "GET") {
        const t = tasks.get(eq(params, "task_id"));
        return t && seesRow(user, t) ? checklist.filter((i) => i.task_id === t.id).sort((a, b) => a.position - b.position) : [];
      }
      if (method === "POST") {
        const t = tasks.get(body.task_id);
        if (!t || !edits(user, t)) return rlsDenied();
        const text = String(body.body || "").trim();
        if (!text || text.length > 300) return raise("check");
        const i = { id: randomUUID(), task_id: t.id, body: text, done: false, done_at: null, position: Date.now() / 1000 + Math.random(), created_at: now() };
        checklist.push(i);
        return [i];
      }
      const i = checklist.find((x) => x.id === eq(params, "id"));
      if (!i || !edits(user, tasks.get(i.task_id))) return [];
      if (method === "PATCH") {
        if ("done" in body) { i.done = Boolean(body.done); i.done_at = i.done ? now() : null; }
        if ("body" in body) i.body = String(body.body).trim();
        return [i];
      }
      if (method === "DELETE") { checklist.splice(checklist.indexOf(i), 1); return []; }
    }
    if (table === "task_rounds" && method === "GET") {
      const t = tasks.get(eq(params, "task_id"));
      return t && seesRow(user, t) ? rounds.filter((r) => r.task_id === t.id).sort((a, b) => a.round - b.round) : [];
    }
    if (table === "task_events" && method === "GET") {
      const t = tasks.get(eq(params, "task_id"));
      return t && seesRow(user, t) ? events.filter((e) => e.task_id === t.id).slice().reverse() : [];
    }
    return undefined;
  }

  /** Como edit_deliver / edit_review (pedido de edição) */
  function setStatus(t, status, actor) {
    const prev = tasks.get(t.id);
    if (prev.status === status) return;
    const next = { ...prev, status, column_id: null };
    prepare(next, prev, actor);
    tasks.set(t.id, next);
    logChanges(prev, next, actor);
  }
  function rpc(name, body, user) {
    // Lixeira (public.task_trash / task_restore / task_trash_list)
    if (["task_trash", "task_restore", "task_trash_list"].includes(name)) {
      if (name === "task_trash" && !isAdmin(user)) {
        const ids = Array.isArray(body.p_ids) ? body.p_ids : [];
        const mine = (id) => { const x = tasks.get(id); return x && !x.deleted_at && (x.created_by === user.id || asg(id).has(user.id)); };
        if (!active(user) || !ids.length || !ids.every(mine)) return raise("sem_permissao_excluir");
      } else if (!isAdmin(user)) return raise("sem_permissao");
      if (name === "task_trash_list") {
        return [...tasks.values()].filter((x) => x.deleted_at && !(x.parent_id && tasks.get(x.parent_id)?.deleted_at))
          .sort((a, b) => (a.deleted_at < b.deleted_at ? 1 : -1))
          .map((x) => ({ id: x.id, title: x.title, client_id: x.client_id, parent_id: x.parent_id, status: x.status, kind: x.kind, deleted_at: x.deleted_at,
            deleted_by_name: x.deleted_by ? memberName(userById(x.deleted_by)) : null, purge_at: new Date(Date.parse(x.deleted_at) + 30 * 864e5).toISOString(),
            subtasks: [...tasks.values()].filter((c) => c.parent_id === x.id).length }));
      }
      const ids = Array.isArray(body.p_ids) ? body.p_ids : [];
      if (!ids.length || ids.length > 500) return raise("selecao_invalida");
      const want = new Set(ids);
      if (name === "task_restore") for (const id of ids) { const p = tasks.get(id)?.parent_id; if (p) want.add(p); }
      for (const x of tasks.values()) if (want.has(x.parent_id)) want.add(x.id);
      let n = 0;
      for (const id of want) {
        const x = tasks.get(id);
        if (!x) continue;
        if (name === "task_trash" && !x.deleted_at) { x.deleted_at = now(); x.deleted_by = user.id; n += 1; }
        if (name === "task_restore" && x.deleted_at) { x.deleted_at = null; x.deleted_by = null; n += 1; }
      }
      ids.forEach((id) => tasks.has(id) && log(id, name === "task_trash" ? "excluida" : "restaurada", user, null, null));
      return n;
    }
    const t = tasks.get(body.p_task);
    if (!t || t.kind !== "edicao" || t.archived_at) return raise("pedido_invalido");
    const last = rounds.filter((r) => r.task_id === t.id).sort((a, b) => b.round - a.round)[0];
    if (name === "edit_deliver") {
      if (!edits(user, t)) return raise("sem_permissao");
      if (!body.p_url || !okUrl(body.p_url)) return raise("link_invalido");
      if (last.decision) return raise("rodada_fechada");
      Object.assign(last, { delivery_url: body.p_url, delivery_note: String(body.p_note || "").trim() || null, delivered_by: user.id, delivered_name: memberName(user), delivered_at: now() });
      setStatus(t, "em_revisao", user);
      log(t.id, "edicao_entregue", user, null, String(last.round));
      new Set([t.created_by, last.requested_by]).forEach((uid) => notify(uid, "edicao_entregue", t.id, `${t.title} · rodada ${last.round}`, user));
      return { round: last.round };
    }
    if (name === "edit_review") {
      if (!(isAdmin(user) || (active(user) && (t.created_by === user.id || (t.client_id && editsClient(user, t.client_id)))))) return raise("so_quem_pediu_revisa");
      if (!["aprovado", "ajustes"].includes(body.p_decision)) return raise("decisao_invalida");
      if (!last.delivered_at) return raise("sem_entrega");
      if (last.decision) return raise("rodada_fechada");
      const notes = String(body.p_notes || "").trim();
      if (body.p_decision === "ajustes" && !notes) return raise("ajuste_sem_pontos");
      Object.assign(last, { decision: body.p_decision, decided_by: user.id, decided_at: now() });
      if (body.p_decision === "aprovado") { setStatus(t, "concluido", user); log(t.id, "edicao_aprovada", user, null, String(last.round)); }
      else {
        rounds.push({ id: randomUUID(), task_id: t.id, round: last.round + 1, requested_notes: notes, requested_by: user.id, requested_name: memberName(user), requested_at: now(), delivery_url: null, delivery_note: null, delivered_by: null, delivered_name: null, delivered_at: null, decision: null, decided_at: null });
        setStatus(t, "ajustes", user);
        log(t.id, "edicao_ajuste", user, null, String(last.round + 1));
      }
      asg(t.id).forEach((uid) => notify(uid, body.p_decision === "aprovado" ? "edicao_aprovada" : "edicao_ajuste", t.id,
        body.p_decision === "aprovado" ? `${t.title} · aprovado na rodada ${last.round}` : `${t.title} · rodada ${last.round + 1}: ${notes}`, user));
      return { round: body.p_decision === "aprovado" ? last.round : last.round + 1, decision: body.p_decision };
    }
    return undefined;
  }

  /** Para os testes: outra pessoa salva a demanda (a versão sobe) */
  function editAsOther(id, patch) {
    const prev = tasks.get(id);
    const next = { ...prev, ...patch };
    prepare(next, prev, null);
    tasks.set(id, next);
    logChanges(prev, next, null);
    return row(next);
  }

  function remove(ids) {
    const set = new Set(ids);
    for (const t of tasks.values()) if (set.has(t.parent_id)) set.add(t.id);
    let n = 0;
    for (const id of set) if (tasks.delete(id)) { n += 1; assignees.delete(id); taskLabels.delete(id); }
    return n;
  }
  function removeForClients(clientIds) {
    const set = new Set(clientIds);
    return remove([...tasks.values()].filter((t) => set.has(t.client_id)).map((t) => t.id));
  }
  /** Como private.member_sees_task (vale também para demanda na Lixeira) */
  const seesTask = (u, id) => { const t = tasks.get(id); return Boolean(t) && seesRow(u, { ...t, deleted_at: null }); };
  const taskExists = (id) => tasks.has(id);
  return { seesTask, taskExists, remove, removeForClients, route, rpc, syncFromContent, editAsOther, comments, checklist, rounds, all: () => [...tasks.values()].map(row), get: (id) => (tasks.has(id) ? row(tasks.get(id)) : null), columns, labels };
}
