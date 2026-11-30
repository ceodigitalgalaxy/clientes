\set ON_ERROR_STOP 1
-- Exclusão definitiva (admin_delete) e parcelas com datas livres. Roda depois de crm-e-parcelamentos.sql.
create function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); perform set_config('role', 'authenticated', false); end $$;
create function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FALHOU: %', msg; end if; raise notice 'ok: %', msg; end $$;
create function pg_temp.cli(s text) returns uuid language sql as $$ select id from public.clients where slug = s $$;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.clients (name, slug) values ('Loja Apagar', 'loja-apagar'), ('Loja Fica', 'loja-fica');

-- Tudo o que um cliente acumula: conteúdo com versão e decisão de aprovação, anúncio já enviado,
-- demanda, anotação, mensalidade com mês pago, parcelamento
insert into public.contents (client_id, title, scheduled_date, network, format) values (pg_temp.cli('loja-apagar'), 'Post 1', current_date, 'instagram', 'post');
reset role;
insert into public.content_versions (client_id, content_id, version_number, content_version, snapshot)
  select client_id, id, 1, 1, '{}' from public.contents where title = 'Post 1';
insert into public.approval_batches (client_id, title, month) values (pg_temp.cli('loja-apagar'), 'Lote', date_trunc('month', current_date)::date);
insert into public.approval_items (batch_id, content_id, version_id)
  select b.id, v.content_id, v.id from public.approval_batches b, public.content_versions v where b.title = 'Lote';
insert into public.approval_decisions (batch_id, item_id, content_id, version_id, action)
  select i.batch_id, i.id, i.content_id, i.version_id, 'aprovado' from public.approval_items i;
insert into public.ads (client_id, title, platform, format, first_submitted_at) values (pg_temp.cli('loja-apagar'), 'Anúncio enviado', 'meta', 'imagem', now());
insert into public.ad_assets (ad_id, kind, storage_path, position) select id, 'image', pg_temp.cli('loja-apagar') || '/' || id || '/a.jpg', 0 from public.ads;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.tasks (title, client_id) values ('Arte', pg_temp.cli('loja-apagar')), ('Arte que fica', pg_temp.cli('loja-fica'));
insert into public.client_notes (client_id, body) values (pg_temp.cli('loja-apagar'), 'Anotação');
insert into public.fin_contracts (client_id, amount_cents, due_day, start_month, category_id)
  select pg_temp.cli('loja-apagar'), 50000, 5, date_trunc('month', private.fin_today())::date, id from public.fin_categories where name = 'Mensalidade de cliente';
select public.fin_generate_until((date_trunc('month', private.fin_today()) + interval '1 month')::date);
insert into public.fin_settlements (entry_id, account_id, amount_cents, paid_on, request_id)
  select e.id, (select id from public.fin_accounts limit 1), e.amount_cents, private.fin_today(), gen_random_uuid()
    from public.fin_entries e where e.client_id = pg_temp.cli('loja-apagar') order by due_date limit 1;
select public.fin_create_installments('receita', 'Site', (select id from public.fin_categories where name = 'Projeto avulso'), 'total', 300000, 3,
  private.fin_today(), pg_temp.cli('loja-apagar'), null, null, 'pix', null, gen_random_uuid());

-- Sócio (só consulta) e colaboradora não apagam nada
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  begin perform public.admin_delete('cliente', array[pg_temp.cli('loja-apagar')]); raise exception 'deveria recusar';
  exception when others then if sqlerrm not like '%sem_permissao%' then raise; end if; end;
end $$;
select pg_temp.check(true, 'sócio não exclui');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin
  begin perform public.admin_delete('cliente', '{}'); raise exception 'deveria recusar';
  exception when others then if sqlerrm not like '%selecao_invalida%' then raise; end if; end;
end $$;
select pg_temp.check(true, 'seleção vazia recusada');

-- Apaga o cliente com tudo
select pg_temp.check((public.admin_delete('cliente', array[pg_temp.cli('loja-apagar')]))->>'deleted' = '1', 'cliente apagado de vez');
reset role;
select pg_temp.check(not exists (select 1 from public.contents where title = 'Post 1')
  and not exists (select 1 from public.content_versions where snapshot = '{}' and version_number = 1 and client_id not in (select id from public.clients))
  and not exists (select 1 from public.approval_batches where title = 'Lote')
  and not exists (select 1 from public.ads where title = 'Anúncio enviado')
  and not exists (select 1 from public.tasks where title = 'Arte')
  and not exists (select 1 from public.fin_entries where description in ('Site') or client_id is null and revenue_kind = 'recorrente')
  and not exists (select 1 from public.fin_installment_groups where description = 'Site'), 'conteúdos, aprovações, anúncios, demandas e financeiro foram junto');
select pg_temp.check(exists (select 1 from public.tasks where title = 'Arte que fica'), 'outro cliente intacto');
select pg_temp.check(exists (select 1 from public.fin_audit where action = 'excluiu' and table_name = 'fin_settlements'), 'trilha registra o pagamento apagado');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');

-- Parcelas com datas livres (cliente paga no Pix em datas combinadas)
select public.fin_create_installments_custom('receita', 'Projeto', (select id from public.fin_categories where name = 'Projeto avulso'),
  '[{"due_date": "2027-01-20", "amount_cents": 30000}, {"due_date": "2026-12-10", "amount_cents": 50000}, {"due_date": "2027-02-05", "amount_cents": 20000}]',
  pg_temp.cli('loja-fica'), null, null, 'pix', null, gen_random_uuid()) as grupo \gset
select pg_temp.check((select count(*) from public.fin_entries where installment_group_id = :'grupo') = 3, 'parcelas com datas livres');
select pg_temp.check((select string_agg(installment_number || ':' || due_date || ':' || amount_cents, ' ' order by installment_number) from public.fin_entries where description = 'Projeto')
  = '1:2026-12-10:50000 2:2027-01-20:30000 3:2027-02-05:20000', 'parcelas em ordem de data, valores como informados');
select pg_temp.check((select total_cents from public.fin_installment_groups where description = 'Projeto') = 100000, 'total soma as parcelas');
do $$ begin
  begin perform public.fin_create_installments_custom('receita', 'X', (select id from public.fin_categories where name = 'Projeto avulso'), '[{"due_date": "2027-01-20", "amount_cents": 0}, {"due_date": "2027-02-20", "amount_cents": 10}]', null, null, null, null, null, gen_random_uuid());
        raise exception 'deveria recusar'; exception when others then if sqlerrm not like '%valor_invalido%' then raise; end if; end;
end $$;
select pg_temp.check(true, 'parcela zerada recusada');

-- Apaga uma parcela e depois o lançamento avulso
select public.admin_delete('lancamento', array[(select id from public.fin_entries where description = 'Projeto' and installment_number = 1)]);
select pg_temp.check((select count(*) from public.fin_entries where description = 'Projeto') = 2, 'apaga só a parcela escolhida');
select public.admin_delete('parcelamento', array[(select id from public.fin_installment_groups where description = 'Projeto')]);
select pg_temp.check(not exists (select 1 from public.fin_entries where description = 'Projeto') and not exists (select 1 from public.fin_installment_groups where description = 'Projeto'), 'apaga o parcelamento inteiro');

-- Recorrência: meses sem pagamento vão embora, os pagos ficam avulsos
insert into public.fin_contracts (direction, description, amount_cents, due_day, start_month, category_id)
  select 'despesa', 'Ferramenta', 1000, 1, date_trunc('month', private.fin_today())::date, id from public.fin_categories where name = 'Ferramentas e assinaturas';
select public.fin_generate_until((date_trunc('month', private.fin_today()) + interval '1 month')::date);
insert into public.fin_settlements (entry_id, account_id, amount_cents, paid_on, request_id)
  select e.id, (select id from public.fin_accounts limit 1), 1000, private.fin_today(), gen_random_uuid() from public.fin_entries e where description = 'Ferramenta' order by due_date limit 1;
select public.admin_delete('recorrencia', array[(select id from public.fin_contracts where description = 'Ferramenta')]);
select pg_temp.check((select count(*) from public.fin_entries where description = 'Ferramenta' and contract_id is null) = 1, 'recorrência apagada; mês pago fica');

-- Demanda e conteúdo avulsos
select public.admin_delete('demanda', array[(select id from public.tasks where title = 'Arte que fica')]);
select pg_temp.check(not exists (select 1 from public.tasks where title = 'Arte que fica'), 'demanda apagada');
select pg_temp.check(true, 'exclusão conferida');
