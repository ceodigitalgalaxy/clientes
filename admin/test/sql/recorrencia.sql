\set ON_ERROR_STOP 1
-- Recorrências lançadas por inteiro e fin_delete_series. Roda depois de exclusao.sql.
create function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); perform set_config('role', 'authenticated', false); end $$;
create function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FALHOU: %', msg; end if; raise notice 'ok: %', msg; end $$;
create function pg_temp.mes(n int) returns date language sql as $$ select (date_trunc('month', private.fin_today()) + make_interval(months => n))::date $$;
create function pg_temp.cat() returns uuid language sql as $$ select id from public.fin_categories where name = 'Ferramentas e assinaturas' $$;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');

-- 1) Recorrente até dezembro do ano que vem: todos os meses aparecem (não só os primeiros)
insert into public.fin_contracts (direction, description, amount_cents, due_day, start_month, end_month, category_id)
  values ('despesa', 'Software anual', 9900, 10, pg_temp.mes(0), pg_temp.mes(13), pg_temp.cat());
select public.fin_generate_until(pg_temp.mes(1));
select pg_temp.check((select count(*) from public.fin_entries where description = 'Software anual') = 14, 'recorrente com fim: lança do mês atual até o mês final (14 meses)');
select pg_temp.check((select max(competence_date) from public.fin_entries where description = 'Software anual') = pg_temp.mes(13), 'último mês é o mês final');
select public.fin_generate_until(pg_temp.mes(1));
select pg_temp.check((select count(*) from public.fin_entries where description = 'Software anual') = 14, 'chamar de novo não duplica');

-- 2) Sem fim: 12 meses à frente
insert into public.fin_contracts (direction, description, amount_cents, due_day, start_month, category_id)
  values ('despesa', 'Hospedagem', 5000, 5, pg_temp.mes(0), pg_temp.cat());
select public.fin_generate_until(pg_temp.mes(1));
select pg_temp.check((select count(*) from public.fin_entries where description = 'Hospedagem') = 12, 'sem fim: 12 meses lançados');

-- 3) Começa no futuro: lança a partir do mês de início
insert into public.fin_contracts (direction, description, amount_cents, due_day, start_month, end_month, category_id)
  values ('despesa', 'Contador', 30000, 20, pg_temp.mes(3), pg_temp.mes(5), pg_temp.cat());
select public.fin_generate_until(pg_temp.mes(1));
select pg_temp.check((select string_agg(to_char(competence_date, 'YYYY-MM'), ',' order by competence_date) from public.fin_entries where description = 'Contador')
  = to_char(pg_temp.mes(3), 'YYYY-MM') || ',' || to_char(pg_temp.mes(4), 'YYYY-MM') || ',' || to_char(pg_temp.mes(5), 'YYYY-MM'), 'começa no futuro: só os meses do período');

-- 4) Excluir "só este mês"
select public.fin_delete_series((select id from public.fin_entries where description = 'Hospedagem' and competence_date = pg_temp.mes(2)), 'este');
select pg_temp.check((select count(*) from public.fin_entries where description = 'Hospedagem') = 11
  and exists (select 1 from public.fin_contracts where description = 'Hospedagem'), 'só este mês: os outros e a recorrência ficam');

-- 5) Excluir "deste mês em diante": paga o 1º mês, apaga do 4º em diante
reset role;
insert into public.fin_settlements (entry_id, account_id, amount_cents, paid_on, request_id)
  select id, (select id from public.fin_accounts limit 1), 9900, private.fin_today(), gen_random_uuid()
    from public.fin_entries where description = 'Software anual' and competence_date = pg_temp.mes(0);
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.fin_delete_series((select id from public.fin_entries where description = 'Software anual' and competence_date = pg_temp.mes(3)), 'daqui');
select pg_temp.check((select count(*) from public.fin_entries where description = 'Software anual') = 3, 'daqui em diante: ficam os 3 primeiros meses');
select pg_temp.check((select end_month from public.fin_contracts where description = 'Software anual') = pg_temp.mes(2), 'a recorrência termina no mês anterior');
select public.fin_generate_until(pg_temp.mes(1));
select pg_temp.check((select count(*) from public.fin_entries where description = 'Software anual') = 3, 'não volta a lançar os meses apagados');

-- 6) Excluir "todos os meses": some tudo, inclusive o mês pago, e a recorrência
select public.fin_delete_series((select id from public.fin_entries where description = 'Software anual' and competence_date = pg_temp.mes(1)), 'todos');
select pg_temp.check(not exists (select 1 from public.fin_entries where description = 'Software anual')
  and not exists (select 1 from public.fin_contracts where description = 'Software anual'), 'todos: meses (inclusive o pago) e recorrência apagados');
reset role;
select pg_temp.check(exists (select 1 from public.fin_audit where action = 'excluiu' and table_name = 'fin_contracts' and before->>'description' = 'Software anual'), 'trilha registra a recorrência apagada');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');

-- 7) "Daqui" no primeiro mês = apaga a recorrência
select public.fin_delete_series((select id from public.fin_entries where description = 'Contador' and competence_date = pg_temp.mes(3)), 'daqui');
select pg_temp.check(not exists (select 1 from public.fin_contracts where description = 'Contador') and not exists (select 1 from public.fin_entries where description = 'Contador'), 'daqui no 1º mês: recorrência some');

-- 8) Parcelamento quitado: "todos" apaga as parcelas pagas e o grupo
select public.fin_create_installments('despesa', 'Câmera', pg_temp.cat(), 'total', 300000, 3, private.fin_today(), null, null, null, 'pix', null, gen_random_uuid());
reset role;
insert into public.fin_settlements (entry_id, account_id, amount_cents, paid_on, request_id)
  select id, (select id from public.fin_accounts limit 1), amount_cents, private.fin_today(), gen_random_uuid() from public.fin_entries where description = 'Câmera';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.fin_delete_series((select id from public.fin_entries where description = 'Câmera' and installment_number = 2), 'todos');
select pg_temp.check(not exists (select 1 from public.fin_entries where description = 'Câmera') and not exists (select 1 from public.fin_installment_groups where description = 'Câmera'), 'parcelamento quitado apagado por completo');

-- 9) Permissões e escopo inválido
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  begin perform public.fin_delete_series((select id from public.fin_entries where description = 'Hospedagem' limit 1), 'todos'); raise exception 'deveria recusar';
  exception when others then if sqlerrm not like '%sem_permissao%' then raise; end if; end;
end $$;
select pg_temp.check(true, 'sócio não exclui');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin
  begin perform public.fin_delete_series((select id from public.fin_entries where description = 'Hospedagem' limit 1), 'tudo'); raise exception 'deveria recusar';
  exception when others then if sqlerrm not like '%escopo_invalido%' then raise; end if; end;
end $$;
select pg_temp.check(true, 'escopo inválido recusado');
select pg_temp.check(true, 'recorrência conferida');

-- 10) Pausar apaga os meses futuros em aberto; reativar lança de novo
update public.fin_contracts set paused = true where description = 'Hospedagem';
select public.fin_contract_apply((select id from public.fin_contracts where description = 'Hospedagem'));
select pg_temp.check((select count(*) from public.fin_entries where description = 'Hospedagem' and competence_date > pg_temp.mes(0)) = 0, 'pausar: meses futuros em aberto somem');
select pg_temp.check((select cancel_reason = 'Recorrência pausada' or due_date < private.fin_today() from public.fin_entries where description = 'Hospedagem' and competence_date = pg_temp.mes(0)), 'pausar: o mês atual (se ainda vai vencer) fica cancelado no histórico');
update public.fin_contracts set paused = false where description = 'Hospedagem';
select public.fin_contract_apply((select id from public.fin_contracts where description = 'Hospedagem'));
select public.fin_generate_until(pg_temp.mes(1));
select pg_temp.check((select count(*) from public.fin_entries where description = 'Hospedagem' and competence_date > pg_temp.mes(0)) = 11, 'reativar: os 11 meses seguintes voltam');
-- 11) Encurtar o fim apaga os meses que sobraram; esticar lança os novos
update public.fin_contracts set end_month = pg_temp.mes(4) where description = 'Hospedagem';
select public.fin_contract_apply((select id from public.fin_contracts where description = 'Hospedagem'));
select pg_temp.check((select max(competence_date) from public.fin_entries where description = 'Hospedagem') = pg_temp.mes(4), 'encurtar: termina no novo fim');
update public.fin_contracts set end_month = pg_temp.mes(20) where description = 'Hospedagem';
select public.fin_contract_apply((select id from public.fin_contracts where description = 'Hospedagem'));
select public.fin_generate_until(pg_temp.mes(1));
select pg_temp.check((select max(competence_date) from public.fin_entries where description = 'Hospedagem') = pg_temp.mes(20), 'esticar: lança até o novo fim (20 meses)');
select pg_temp.check(true, 'pausa e fim conferidos');
