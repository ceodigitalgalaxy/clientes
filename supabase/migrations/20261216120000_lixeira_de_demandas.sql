-- =============================================================================
-- Lixeira de demandas (proposta de melhorias, dez/2026, ponto 12).
--
-- "Excluir" numa demanda não apaga mais na hora: ela vai para a Lixeira
-- (deleted_at), some de todas as telas e dos avisos, e pode ser restaurada por
-- 30 dias. Depois disso é apagada de vez sozinha (pg_cron, todo dia).
-- Subtarefas vão e voltam junto com a demanda. Na Lixeira dá para apagar de vez
-- antes dos 30 dias (admin_delete 'demanda', como antes).
--
-- Quem pode: o administrador (como a exclusão de antes).
--   public.task_trash(ids)    → manda para a Lixeira
--   public.task_restore(ids)  → tira da Lixeira
--   public.task_trash_list()  → o que está na Lixeira (com quem excluiu e quando some)
-- =============================================================================

alter table public.tasks add column deleted_at timestamptz;
alter table public.tasks add column deleted_by uuid references auth.users (id) on delete set null;
create index tasks_deleted_idx on public.tasks (deleted_at) where deleted_at is not null;
comment on column public.tasks.deleted_at is 'Na Lixeira desde (some de todas as telas; apagada de vez 30 dias depois).';

-- Histórico da demanda registra "excluída" (a volta já usa "restaurada")
alter table public.task_events drop constraint task_events_event_type_check;
alter table public.task_events add constraint task_events_event_type_check
  check (event_type in ('criada', 'status', 'responsavel_adicionado', 'responsavel_removido', 'prazo', 'prioridade', 'titulo', 'cliente', 'arquivada', 'restaurada', 'conteudo',
                        'edicao_entregue', 'edicao_ajuste', 'edicao_aprovada', 'excluida'));

-- Na Lixeira: ninguém vê pelas telas normais nem edita
drop policy "Equipe vê as tarefas que pode ver" on public.tasks;
create policy "Equipe vê as tarefas que pode ver" on public.tasks for select to authenticated
  using (deleted_at is null and private.member_sees_task_row(id, client_id, created_by, parent_id));
drop policy "Equipe edita as tarefas que pode editar" on public.tasks;
create policy "Equipe edita as tarefas que pode editar" on public.tasks for update to authenticated
  using (deleted_at is null and private.member_edits_task(id))
  with check (client_id is null or private.member_sees_client(client_id) or (select private.is_agency_admin()));

-- Avisos (atribuída, prazo, atraso, comentário) não saem para demanda na Lixeira
create or replace function private.user_sees_task(p_user uuid, p_task uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tasks t join public.agency_members m on m.user_id = p_user and m.active
     where t.id = p_task and t.deleted_at is null
       and (m.role = 'admin'
            or (t.client_id is not null and private.user_sees_client(p_user, t.client_id))
            or (t.client_id is null and (t.created_by = p_user
                 or exists (select 1 from public.task_assignees a where a.task_id = t.id and a.user_id = p_user)
                 or exists (select 1 from public.tasks c join public.task_assignees a on a.task_id = c.id where c.parent_id = t.id and a.user_id = p_user)
                 or (t.parent_id is not null and exists (select 1 from public.task_assignees a where a.task_id = t.parent_id and a.user_id = p_user))))));
$$;

-- Demandas escolhidas + as subtarefas delas
create function private.task_with_children(p_ids uuid[]) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(id), '{}') from public.tasks where id = any (p_ids) or parent_id = any (p_ids);
$$;

create function public.task_trash(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n int; v_ids uuid[];
begin
  if not private.is_agency_admin() then raise exception 'sem_permissao'; end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 500 then raise exception 'selecao_invalida'; end if;
  v_ids := private.task_with_children(p_ids);
  update public.tasks set deleted_at = now(), deleted_by = (select auth.uid()) where id = any (v_ids) and deleted_at is null;
  get diagnostics v_n = row_count;
  perform private.task_event(id, 'excluida', null, null) from public.tasks where id = any (p_ids);
  return v_n;
end $$;

create function public.task_restore(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n int; v_ids uuid[];
begin
  if not private.is_agency_admin() then raise exception 'sem_permissao'; end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 500 then raise exception 'selecao_invalida'; end if;
  -- Restaurar uma subtarefa cuja demanda está na Lixeira traz a demanda junto
  v_ids := private.task_with_children(p_ids || coalesce((select array_agg(parent_id) from public.tasks where id = any (p_ids) and parent_id is not null), '{}'));
  update public.tasks set deleted_at = null, deleted_by = null where id = any (v_ids) and deleted_at is not null;
  get diagnostics v_n = row_count;
  perform private.task_event(id, 'restaurada', null, null) from public.tasks where id = any (p_ids);
  return v_n;
end $$;

create function public.task_trash_list()
returns table (id uuid, title text, client_id uuid, parent_id uuid, status text, kind text, deleted_at timestamptz,
               deleted_by_name text, purge_at timestamptz, subtasks integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_agency_admin() then raise exception 'sem_permissao'; end if;
  return query
    select t.id, t.title, t.client_id, t.parent_id, t.status, t.kind, t.deleted_at,
           private.member_name(t.deleted_by), t.deleted_at + interval '30 days',
           (select count(*)::int from public.tasks c where c.parent_id = t.id)
      from public.tasks t
     where t.deleted_at is not null
       -- subtarefa só aparece sozinha quando a demanda dela não está na Lixeira
       and (t.parent_id is null or not exists (select 1 from public.tasks p where p.id = t.parent_id and p.deleted_at is not null))
     order by t.deleted_at desc
     limit 500;
end $$;

-- Apaga de vez o que está na Lixeira há mais de 30 dias (todo dia, 4h de Brasília)
create function private.task_trash_purge() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  perform set_config('app.exclusao', 'on', true);
  delete from public.tasks where deleted_at < now() - interval '30 days';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function private.task_with_children(uuid[]), private.task_trash_purge() from public, anon, authenticated;
revoke all on function public.task_trash(uuid[]), public.task_restore(uuid[]), public.task_trash_list() from public, anon;
grant execute on function public.task_trash(uuid[]), public.task_restore(uuid[]), public.task_trash_list() to authenticated;

select cron.schedule('lixeira-de-demandas', '17 7 * * *', $$select private.task_trash_purge()$$);
