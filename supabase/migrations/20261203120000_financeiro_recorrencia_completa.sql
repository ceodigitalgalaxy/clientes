-- =============================================================================
-- Recorrências lançadas por inteiro e exclusão "só este / daqui pra frente / todos".
--
-- * public.fin_generate_until(p_until): antes lançava no máximo 3 meses à frente,
--   então uma despesa "recorrente até dezembro do ano que vem" aparecia só nos
--   primeiros meses e o resto ficava em branco. Agora cada recorrência ativa é
--   lançada do mês atual até:
--     - o mês final dela (quando tem fim), ou
--     - 12 meses à frente (quando não tem fim; a janela anda sozinha todo mês),
--   sempre com teto de 36 meses. Meses passados continuam fora (não nascem atrasados).
--   Não duplica: um mês por recorrência (mesma regra de antes).
-- * public.fin_delete_series(p_entry, p_scope): exclusão a partir de um lançamento.
--     'este'  → só este lançamento (como admin_delete 'lancamento')
--     'daqui' → recorrência: este mês e os próximos somem e a recorrência termina no
--               mês anterior (os já pagos ficam no histórico como avulsos)
--     'todos' → parcelamento: todas as parcelas (mesmo quitadas);
--               recorrência: todos os meses, inclusive os pagos, e a recorrência
--   Só administrador. Cada exclusão fica na trilha (fin_audit, "excluiu").
-- =============================================================================

create or replace function public.fin_generate_until(p_until date)
returns integer
language plpgsql security invoker set search_path = '' as $$
declare v_cur date := date_trunc('month', private.fin_today())::date;
        v_open date;   -- até onde vai quem não tem fim
        v_cap date;    -- teto geral
        v_count int;
begin
  if not private.finance_manages() then raise exception 'sem_permissao'; end if;
  v_cap := (v_cur + interval '36 months')::date;
  v_open := least(greatest(coalesce(date_trunc('month', p_until)::date, v_cur), (v_cur + interval '11 months')::date), v_cap);
  insert into public.fin_entries (direction, description, amount_cents, category_id, account_id, client_id, revenue_kind, counterparty,
                                  competence_date, due_date, confirmed, request_id, contract_id, method)
  select c.direction, c.description, c.amount_cents, c.category_id, c.account_id, c.client_id,
         case when c.direction = 'receita' then 'recorrente' end, c.counterparty,
         m.month, m.month + (least(c.due_day, extract(day from (m.month + interval '1 month')::date - 1)::int) - 1),
         true, gen_random_uuid(), c.id, c.method
    from public.fin_contracts c
    cross join lateral (
      select g::date as month
        from generate_series(greatest(c.start_month, v_cur),
                             least(coalesce(c.end_month, v_open), v_cap),
                             interval '1 month') g
    ) m
   where not c.paused
     and not exists (select 1 from public.fin_entries e where e.contract_id = c.id and e.competence_date = m.month)
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create function public.fin_delete_series(p_entry uuid, p_scope text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_e public.fin_entries; v_c public.fin_contracts; v_ids uuid[]; v_n int := 0; v_end date;
begin
  if not private.is_agency_admin() then raise exception 'sem_permissao'; end if;
  if p_scope not in ('este', 'daqui', 'todos') then raise exception 'escopo_invalido'; end if;
  select * into v_e from public.fin_entries where id = p_entry;
  if not found then raise exception 'lancamento_nao_encontrado'; end if;
  perform set_config('app.exclusao', 'on', true);

  if p_scope = 'este' or (v_e.installment_group_id is null and v_e.contract_id is null) then
    v_n := private.del_entries(array[v_e.id]);

  elsif v_e.installment_group_id is not null then
    if p_scope <> 'todos' then raise exception 'escopo_invalido'; end if;
    select coalesce(array_agg(id), '{}') into v_ids from public.fin_entries where installment_group_id = v_e.installment_group_id;
    v_n := private.del_entries(v_ids);   -- apaga o grupo junto quando fica vazio
    perform private.fin_log_delete('fin_installment_groups', to_jsonb(g)) from public.fin_installment_groups g where g.id = v_e.installment_group_id;
    delete from public.fin_installment_groups where id = v_e.installment_group_id;

  else
    select * into v_c from public.fin_contracts where id = v_e.contract_id;
    if p_scope = 'todos' then
      select coalesce(array_agg(id), '{}') into v_ids from public.fin_entries where contract_id = v_c.id;
      v_n := private.del_entries(v_ids);
      perform private.fin_log_delete('fin_contracts', to_jsonb(v_c));
      delete from public.fin_contracts where id = v_c.id;
    else -- 'daqui': este mês e os próximos (sem pagamento) somem; a recorrência termina no mês anterior
      select coalesce(array_agg(e.id), '{}') into v_ids from public.fin_entries e
       where e.contract_id = v_c.id and e.competence_date >= v_e.competence_date
         and not exists (select 1 from public.fin_settlements s where s.entry_id = e.id and s.voided_at is null);
      v_n := private.del_entries(v_ids);
      v_end := (v_e.competence_date - interval '1 month')::date;
      if v_end < v_c.start_month then
        update public.fin_entries set contract_id = null where contract_id = v_c.id;
        perform private.fin_log_delete('fin_contracts', to_jsonb(v_c));
        delete from public.fin_contracts where id = v_c.id;
      else
        update public.fin_contracts set end_month = v_end where id = v_c.id;
        -- pagos que ficaram depois do fim viram avulsos
        update public.fin_entries set contract_id = null where contract_id = v_c.id and competence_date > v_end;
      end if;
    end if;
  end if;
  return jsonb_build_object('deleted', v_n);
end $$;

revoke all on function public.fin_delete_series(uuid, text) from public, anon;
grant execute on function public.fin_delete_series(uuid, text) to authenticated;

-- Mudou a recorrência (valor, dia, pausa, fim). Com os meses lançados à frente:
--   * meses FUTUROS (depois do mês atual) sem pagamento que saíram do período
--     (pausada, depois do fim ou antes do início) são apagados — assim, ao reativar
--     ou estender, fin_generate_until lança de novo (antes ficavam "cancelados" para sempre);
--   * o mês atual em aberto que saiu do período é cancelado (fica no histórico);
--   * os demais meses em aberto, de hoje em diante, acompanham valor, dia, descrição etc.
create or replace function public.fin_contract_apply(p_contract uuid)
returns integer
language plpgsql security definer set search_path = '' as $$
declare v_c public.fin_contracts; v_count int := 0; v_n int; v_cur date := date_trunc('month', private.fin_today())::date; v_ids uuid[];
begin
  if not private.finance_manages() then raise exception 'sem_permissao'; end if;
  select * into v_c from public.fin_contracts where id = p_contract;
  if not found then raise exception 'mensalidade_nao_encontrada'; end if;
  select coalesce(array_agg(e.id), '{}') into v_ids from public.fin_entries e
   where e.contract_id = v_c.id and e.competence_date > v_cur
     and (v_c.paused or (v_c.end_month is not null and e.competence_date > v_c.end_month) or e.competence_date < v_c.start_month)
     and not exists (select 1 from public.fin_settlements s where s.entry_id = e.id and s.voided_at is null);
  if cardinality(v_ids) > 0 then
    perform set_config('app.exclusao', 'on', true);
    v_count := v_count + private.del_entries(v_ids);
  end if;
  update public.fin_entries e
     set cancelled_at = now(), cancel_reason = case when v_c.paused then 'Recorrência pausada' else 'Recorrência encerrada' end
   where e.contract_id = v_c.id and e.cancelled_at is null and e.due_date >= private.fin_today()
     and (v_c.paused or (v_c.end_month is not null and e.competence_date > v_c.end_month) or e.competence_date < v_c.start_month)
     and not exists (select 1 from public.fin_settlements s where s.entry_id = e.id and s.voided_at is null);
  get diagnostics v_n = row_count; v_count := v_count + v_n;
  update public.fin_entries e
     set amount_cents = v_c.amount_cents, description = v_c.description, category_id = v_c.category_id,
         account_id = v_c.account_id, method = v_c.method, counterparty = v_c.counterparty,
         due_date = least(e.competence_date + (v_c.due_day - 1), (e.competence_date + interval '1 month')::date - 1)
   where e.contract_id = v_c.id and e.cancelled_at is null and e.due_date >= private.fin_today()
     and not exists (select 1 from public.fin_settlements s where s.entry_id = e.id and s.voided_at is null);
  get diagnostics v_n = row_count; v_count := v_count + v_n;
  return v_count;
end $$;
revoke all on function public.fin_contract_apply(uuid) from public, anon;
grant execute on function public.fin_contract_apply(uuid) to authenticated;
