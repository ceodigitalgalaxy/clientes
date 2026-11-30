-- =============================================================================
-- Exclusão definitiva (individual e em massa) e parcelamento com datas livres.
--
-- * public.admin_delete(kind, ids): só administrador. Apaga DE VEZ (a pedido da
--   agência), já levando junto o que depende do registro, na ordem certa:
--     cliente     → aprovações, versões, conteúdos, anúncios, demandas,
--                   lançamentos (com pagamentos), parcelamentos, recorrências...
--     conteudo    → decisões/itens de aprovação e versões do conteúdo
--     anuncio     → criativos, versões e histórico (mesmo já enviado ao cliente)
--     demanda     → subtarefas, comentários, checklist
--     lancamento  → pagamentos registrados; parcelamento vazio some junto
--     parcelamento→ todas as parcelas e pagamentos
--     recorrencia → a recorrência e os meses ainda sem pagamento (os pagos
--                   continuam como lançamentos avulsos)
--   Devolve { deleted, files: [{bucket, path}] } para a tela apagar os arquivos
--   do armazenamento. Financeiro: cada exclusão fica na trilha (fin_audit,
--   ação "excluiu", com o registro como era).
-- * public.fin_create_installments_custom: parcelas com datas e valores escolhidos
--   (ex.: cliente paga um projeto em 3 vezes no Pix, nas datas combinadas).
-- =============================================================================

-- Travas antigas abrem só durante a exclusão feita por admin_delete
create or replace function public.ads_no_delete_after_submit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.first_submitted_at is not null and coalesce(current_setting('app.exclusao', true), '') <> 'on' then
    raise exception 'anuncio_com_historico';
  end if;
  return old;
end $$;

create or replace function private.fin_entries_contract() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_contract public.fin_contracts;
begin
  if tg_op = 'UPDATE' and new.contract_id is distinct from old.contract_id then
    if new.contract_id is null and coalesce(current_setting('app.exclusao', true), '') = 'on' then return new; end if;
    raise exception 'campo_imutavel';
  end if;
  if new.contract_id is not null then
    select * into v_contract from public.fin_contracts where id = new.contract_id;
    if not found then raise exception 'mensalidade_nao_encontrada'; end if;
    if new.direction <> v_contract.direction or new.client_id is distinct from v_contract.client_id then
      raise exception 'mensalidade_de_outro_cliente';
    end if;
  end if;
  return new;
end $$;

-- Trilha do financeiro para o que foi apagado
create function private.fin_log_delete(p_table text, p_row jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.fin_audit (table_name, row_id, action, actor, actor_name, before, after)
  values (p_table, p_row->>'id', 'excluiu', (select auth.uid()),
          case when (select auth.uid()) is null then 'Sistema' else private.member_name((select auth.uid())) end, p_row, null);
$$;

-- Lançamentos (e seus pagamentos); parcelamentos que ficarem vazios somem junto
create function private.del_entries(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n int; v_groups uuid[];
begin
  perform private.fin_log_delete('fin_settlements', to_jsonb(s)) from public.fin_settlements s where s.entry_id = any (p_ids);
  delete from public.fin_settlements where entry_id = any (p_ids);
  perform private.fin_log_delete('fin_entries', to_jsonb(e)) from public.fin_entries e where e.id = any (p_ids);
  select coalesce(array_agg(distinct installment_group_id), '{}') into v_groups from public.fin_entries where id = any (p_ids) and installment_group_id is not null;
  delete from public.fin_entries where id = any (p_ids);
  get diagnostics v_n = row_count;
  perform private.fin_log_delete('fin_installment_groups', to_jsonb(g)) from public.fin_installment_groups g
   where g.id = any (v_groups) and not exists (select 1 from public.fin_entries e where e.installment_group_id = g.id);
  delete from public.fin_installment_groups g where g.id = any (v_groups) and not exists (select 1 from public.fin_entries e where e.installment_group_id = g.id);
  return v_n;
end $$;

create function private.del_contents(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  delete from public.approval_decisions where content_id = any (p_ids)
     or item_id in (select id from public.approval_items where content_id = any (p_ids))
     or version_id in (select id from public.content_versions where content_id = any (p_ids));
  delete from public.approval_items where content_id = any (p_ids)
     or version_id in (select id from public.content_versions where content_id = any (p_ids));
  delete from public.content_versions where content_id = any (p_ids);
  delete from public.contents where id = any (p_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public.admin_delete(p_kind text, p_ids uuid[])
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_n int := 0; v_files jsonb := '[]'::jsonb; v_ids uuid[]; v_entries uuid[];
begin
  if not private.is_agency_admin() then raise exception 'sem_permissao'; end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 500 then raise exception 'selecao_invalida'; end if;
  perform set_config('app.exclusao', 'on', true);

  if p_kind = 'conteudo' then
    select coalesce(jsonb_agg(jsonb_build_object('bucket', 'content-media', 'path', storage_path)), '[]') into v_files
      from public.content_assets where content_id = any (p_ids) and storage_path is not null;
    v_n := private.del_contents(p_ids);

  elsif p_kind = 'anuncio' then
    select coalesce(jsonb_agg(jsonb_build_object('bucket', 'ad-media', 'path', storage_path)), '[]') into v_files
      from public.ad_assets where ad_id = any (p_ids) and storage_path is not null;
    delete from public.ads where id = any (p_ids);
    get diagnostics v_n = row_count;

  elsif p_kind = 'demanda' then
    delete from public.tasks where id = any (p_ids);
    get diagnostics v_n = row_count;

  elsif p_kind = 'lancamento' then
    v_n := private.del_entries(p_ids);

  elsif p_kind = 'parcelamento' then
    select coalesce(array_agg(id), '{}') into v_entries from public.fin_entries where installment_group_id = any (p_ids);
    perform private.del_entries(v_entries);
    perform private.fin_log_delete('fin_installment_groups', to_jsonb(g)) from public.fin_installment_groups g where g.id = any (p_ids);
    delete from public.fin_installment_groups where id = any (p_ids);
    get diagnostics v_n = row_count;

  elsif p_kind = 'recorrencia' then
    -- meses sem pagamento vão embora; os pagos ficam como lançamentos avulsos
    select coalesce(array_agg(e.id), '{}') into v_entries from public.fin_entries e
     where e.contract_id = any (p_ids) and not exists (select 1 from public.fin_settlements s where s.entry_id = e.id and s.voided_at is null);
    perform private.del_entries(v_entries);
    update public.fin_entries set contract_id = null where contract_id = any (p_ids);
    perform private.fin_log_delete('fin_contracts', to_jsonb(c)) from public.fin_contracts c where c.id = any (p_ids);
    delete from public.fin_contracts where id = any (p_ids);
    get diagnostics v_n = row_count;

  elsif p_kind = 'cliente' then
    select coalesce(jsonb_agg(f), '[]') into v_files from (
      select jsonb_build_object('bucket', 'content-media', 'path', a.storage_path) f
        from public.content_assets a join public.contents c on c.id = a.content_id where c.client_id = any (p_ids) and a.storage_path is not null
      union all
      select jsonb_build_object('bucket', 'ad-media', 'path', a.storage_path)
        from public.ad_assets a join public.ads d on d.id = a.ad_id where d.client_id = any (p_ids) and a.storage_path is not null
      union all
      select jsonb_build_object('bucket', 'client-files', 'path', path) from public.client_files where client_id = any (p_ids)
      union all
      select jsonb_build_object('bucket', 'client-logos', 'path', logo_path) from public.clients where id = any (p_ids) and logo_path is not null
    ) x;
    -- aprovações e conteúdos
    delete from public.approval_decisions where batch_id in (select id from public.approval_batches where client_id = any (p_ids));
    delete from public.approval_batches where client_id = any (p_ids);
    select coalesce(array_agg(id), '{}') into v_ids from public.contents where client_id = any (p_ids);
    perform private.del_contents(v_ids);
    delete from public.content_versions where client_id = any (p_ids);
    delete from public.ads where client_id = any (p_ids);
    -- financeiro
    select coalesce(array_agg(e.id), '{}') into v_entries from public.fin_entries e
     where e.client_id = any (p_ids)
        or e.contract_id in (select id from public.fin_contracts where client_id = any (p_ids))
        or e.installment_group_id in (select id from public.fin_installment_groups where client_id = any (p_ids));
    perform private.del_entries(v_entries);
    perform private.fin_log_delete('fin_contracts', to_jsonb(c)) from public.fin_contracts c where c.client_id = any (p_ids);
    delete from public.fin_contracts where client_id = any (p_ids);
    perform private.fin_log_delete('fin_installment_groups', to_jsonb(g)) from public.fin_installment_groups g where g.client_id = any (p_ids);
    delete from public.fin_installment_groups where client_id = any (p_ids);
    -- o resto (demandas, anotações, arquivos, acessos, identidade) vai em cascata
    delete from public.clients where id = any (p_ids);
    get diagnostics v_n = row_count;

  else
    raise exception 'tipo_invalido';
  end if;

  return jsonb_build_object('deleted', v_n, 'files', v_files);
end $$;

-- Parcelas com datas e valores escolhidos (2 a 120). p_items: [{"due_date": "2026-12-10", "amount_cents": 50000}, ...]
create function public.fin_create_installments_custom(
  p_direction text, p_description text, p_category uuid, p_items jsonb,
  p_client uuid default null, p_counterparty text default null, p_account uuid default null,
  p_method text default null, p_notes text default null, p_request uuid default null)
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare v_group uuid; v_total bigint := 0; v_count int; v_item jsonb; v_due date; v_amount bigint; i int := 0; v_first date;
begin
  if not private.finance_manages() then raise exception 'sem_permissao'; end if;
  if p_request is null then raise exception 'pedido_sem_id'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'parcelas_invalidas'; end if;
  v_count := jsonb_array_length(p_items);
  if v_count < 2 or v_count > 120 then raise exception 'parcelas_invalidas'; end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_due := (v_item->>'due_date')::date;
    v_amount := (v_item->>'amount_cents')::bigint;
    if v_due is null or v_due < date '2000-01-01' or v_due > date '2100-12-31' then raise exception 'data_invalida'; end if;
    if v_amount is null or v_amount < 1 then raise exception 'valor_invalido'; end if;
    v_total := v_total + v_amount;
    if v_first is null or v_due < v_first then v_first := v_due; end if;
  end loop;
  if v_total > 100000000000 then raise exception 'valor_invalido'; end if;

  insert into public.fin_installment_groups (direction, description, total_cents, installments_count, first_due_date, category_id, client_id, counterparty, request_id)
  values (p_direction, btrim(p_description), v_total, v_count, v_first, p_category, p_client, nullif(btrim(p_counterparty), ''), p_request)
  returning id into v_group;

  for v_item in select value from jsonb_array_elements(p_items) order by (value->>'due_date')::date loop
    i := i + 1;
    v_due := (v_item->>'due_date')::date;
    insert into public.fin_entries (direction, description, amount_cents, category_id, account_id, client_id, revenue_kind, counterparty,
                                    competence_date, due_date, confirmed, notes, request_id, method,
                                    installment_group_id, installment_number, installment_total)
    values (p_direction, btrim(p_description), (v_item->>'amount_cents')::bigint, p_category, p_account,
            p_client, case when p_direction = 'receita' then 'avulsa' end, nullif(btrim(p_counterparty), ''),
            date_trunc('month', v_due)::date, v_due, true, nullif(btrim(p_notes), ''), gen_random_uuid(), p_method,
            v_group, i, v_count);
  end loop;
  return v_group;
end $$;

revoke all on function public.admin_delete(text, uuid[]), public.fin_create_installments_custom(text, text, uuid, jsonb, uuid, text, uuid, text, text, uuid) from public, anon;
grant execute on function public.admin_delete(text, uuid[]), public.fin_create_installments_custom(text, text, uuid, jsonb, uuid, text, uuid, text, text, uuid) to authenticated;
revoke all on function private.fin_log_delete(text, jsonb), private.del_entries(uuid[]), private.del_contents(uuid[]) from public, anon, authenticated;
