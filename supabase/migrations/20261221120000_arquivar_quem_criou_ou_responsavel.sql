-- Arquivar/restaurar demanda: além do administrador e de quem criou, quem é responsável
-- por ela (a mesma regra do Excluir). Serve o "arquivar direto" dos cartões Concluídos.
-- Mesma assinatura e mesmo corpo de antes, só a regra de arquivar muda.
create or replace function private.tasks_prepare() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_parent public.tasks%rowtype; v_col public.board_columns%rowtype; v_uid uuid := (select auth.uid());
begin
  if new.parent_id is not null then
    select * into v_parent from public.tasks where id = new.parent_id;
    if v_parent.parent_id is not null then raise exception 'subtarefa_de_subtarefa'; end if;
    new.client_id := v_parent.client_id;
    if tg_op = 'INSERT' and new.project_id is null then new.project_id := v_parent.project_id; end if;
  end if;
  if tg_op = 'INSERT' then
    if v_uid is not null then new.created_by := v_uid; end if;
    if new.position = 0 then new.position := extract(epoch from clock_timestamp()); end if;
    new.version := 1;
  else
    if new.parent_id is distinct from old.parent_id then raise exception 'nao_pode_mover_subtarefa'; end if;
    if new.archived_at is distinct from old.archived_at and v_uid is not null
       and not (private.is_agency_admin() or old.created_by = v_uid
                or exists (select 1 from public.task_assignees a where a.task_id = old.id and a.user_id = v_uid)) then
      raise exception 'sem_permissao_arquivar';
    end if;
    new.version := old.version + 1;
    new.updated_at := now();
    new.created_by := old.created_by;
  end if;
  -- A coluna escolhida manda no status; mudou só o status: vai para a primeira coluna visível daquele status
  if new.column_id is not null and (tg_op = 'INSERT' or new.column_id is distinct from old.column_id) then
    select * into v_col from public.board_columns where id = new.column_id;
    if found then new.status := v_col.status; end if;
  elsif tg_op = 'INSERT' or new.status is distinct from old.status then
    select id into new.column_id from public.board_columns where status = new.status order by hidden, position limit 1;
  end if;
  if new.status = 'concluido' and (tg_op = 'INSERT' or old.status <> 'concluido') then
    new.completed_at := now(); new.completed_by := v_uid;
  elsif new.status <> 'concluido' then
    new.completed_at := null; new.completed_by := null;
  end if;
  return new;
end $$;
