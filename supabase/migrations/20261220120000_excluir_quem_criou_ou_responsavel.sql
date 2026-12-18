-- Excluir demanda (manda para a Lixeira): além do administrador, quem criou a
-- demanda ou é responsável por ela. A Lixeira (ver e restaurar) continua só do administrador.
-- Mesma assinatura: substitui a função sem apagar nada.
create or replace function public.task_trash(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n int; v_ids uuid[]; v_me uuid := (select auth.uid());
begin
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 500 then raise exception 'selecao_invalida'; end if;
  if not private.is_agency_admin() then
    if not exists (select 1 from public.agency_members m where m.user_id = v_me and m.active) then raise exception 'sem_permissao_excluir'; end if;
    if exists (
      select 1 from unnest(p_ids) as x(id)
       where not exists (
         select 1 from public.tasks t
          where t.id = x.id and t.deleted_at is null
            and (t.created_by = v_me or exists (select 1 from public.task_assignees a where a.task_id = t.id and a.user_id = v_me)))
    ) then raise exception 'sem_permissao_excluir'; end if;
  end if;
  v_ids := private.task_with_children(p_ids);
  update public.tasks set deleted_at = now(), deleted_by = v_me where id = any (v_ids) and deleted_at is null;
  get diagnostics v_n = row_count;
  perform private.task_event(id, 'excluida', null, null) from public.tasks where id = any (p_ids);
  return v_n;
end $$;

revoke all on function public.task_trash(uuid[]) from public, anon;
grant execute on function public.task_trash(uuid[]) to authenticated;
