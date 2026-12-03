\set ON_ERROR_STOP 1
-- Pessoas: administrador, sócio (ver financeiro) e colaboradora sem acesso
insert into auth.users (id) values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b'), ('00000000-0000-0000-0000-00000000000c');
insert into public.agency_members (user_id, role, name, active, all_clients) values
  ('00000000-0000-0000-0000-00000000000a', 'admin', 'Admin', true, true),
  ('00000000-0000-0000-0000-00000000000b', 'colaborador', 'Sócio', true, true),
  ('00000000-0000-0000-0000-00000000000c', 'colaborador', 'Ana', true, false);
update public.agency_members set finance_access = 'ver' where name = 'Sócio';

create function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); perform set_config('role', 'authenticated', false); end $$;
create function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FALHOU: %', msg; end if; raise notice 'ok: %', msg; end $$;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
-- CRM: cliente novo com etapa e campos
insert into public.clients (name, slug, stage, whatsapp, instagram, document, city, services, tags)
values ('Padaria Central', 'padaria-central', 'lead', '19987654321', 'padariacentral', '12345678000199', 'Campinas', '{Tráfego pago}', '{vip}');
select pg_temp.check((select active from public.clients where slug = 'padaria-central'), 'lead fica ativo');
update public.clients set stage = 'encerrado' where slug = 'padaria-central';
select pg_temp.check(not (select active from public.clients where slug = 'padaria-central'), 'encerrado desliga o ativo');
update public.clients set active = true where slug = 'padaria-central';
select pg_temp.check((select stage from public.clients where slug = 'padaria-central') = 'ativo', 'religar ativo volta a etapa para ativo');
do $$ begin
  begin update public.clients set whatsapp = '123' where slug = 'padaria-central'; raise exception 'deveria recusar'; exception when check_violation then null; end;
end $$;
select pg_temp.check(true, 'WhatsApp inválido recusado');

-- Linha do tempo: autor vem da sessão
insert into public.client_notes (client_id, kind, body) select id, 'reuniao', 'Reunião de kickoff' from public.clients where slug = 'padaria-central';
select pg_temp.check((select author_name from public.client_notes limit 1) = 'Admin', 'autor da anotação vem da sessão');

-- Mensalidade do cliente + recorrência de despesa
insert into public.fin_contracts (client_id, amount_cents, due_day, start_month, category_id)
select c.id, 150000, 31, date_trunc('month', private.fin_today())::date, k.id from public.clients c, public.fin_categories k
 where c.slug = 'padaria-central' and k.name = 'Mensalidade de cliente';
insert into public.fin_contracts (direction, description, counterparty, amount_cents, due_day, start_month, category_id)
select 'despesa', 'Canva Pro', 'Canva', 3490, 10, date_trunc('month', private.fin_today())::date, id from public.fin_categories where name = 'Ferramentas e assinaturas';
do $$ begin
  begin insert into public.fin_contracts (direction, description, amount_cents, due_day, start_month, category_id)
        select 'despesa', 'Errado', 100, 5, date_trunc('month', now())::date, id from public.fin_categories where name = 'Mensalidade de cliente';
        raise exception 'deveria recusar'; exception when others then if sqlerrm not like '%categoria_de_outro_tipo%' then raise; end if; end;
end $$;
select pg_temp.check(true, 'recorrência de despesa com categoria de receita recusada');
select public.fin_generate_until((date_trunc('month', private.fin_today()) + interval '1 month')::date);
select pg_temp.check((select count(*) from public.fin_entries where contract_id is not null) = 24, 'sem fim: gera 12 meses de cada recorrência (24 lançamentos)');
select public.fin_generate_until((date_trunc('month', private.fin_today()) + interval '1 month')::date);
select pg_temp.check((select count(*) from public.fin_entries where contract_id is not null) = 24, 'gerar de novo não duplica');
select pg_temp.check((select count(*) from public.fin_entries where contract_id is not null and direction = 'despesa' and counterparty = 'Canva') = 12, 'despesa recorrente com fornecedor');

-- Muda o valor da mensalidade: meses futuros não pagos acompanham
update public.fin_contracts set amount_cents = 180000 where client_id is not null;
select public.fin_contract_apply(id) from public.fin_contracts where client_id is not null;
select pg_temp.check((select count(*) from public.fin_entries where contract_id is not null and direction = 'receita' and amount_cents = 180000 and due_date >= private.fin_today()) >= 1, 'valor novo nos meses em aberto');
-- Pausa: o mês atual em aberto é cancelado; os meses futuros em aberto somem (reativar lança de novo)
update public.fin_contracts set paused = true where direction = 'despesa';
select public.fin_contract_apply(id) from public.fin_contracts where direction = 'despesa';
select pg_temp.check((select count(*) from public.fin_entries_view where contract_id is not null and direction = 'despesa' and status <> 'cancelado' and due_date >= private.fin_today()) = 0, 'pausar: nada em aberto daqui para frente (mês atual cancelado, meses futuros apagados)');

-- Parcelado: R$ 1.000,00 em 3x (sobra na última), 1ª em 31/01
select public.fin_create_installments('despesa', 'Notebook', (select id from public.fin_categories where name = 'Equipamentos'), 'total', 100000, 3,
  date '2027-01-31', null, 'Loja X', (select id from public.fin_accounts limit 1), 'cartao', null, '11111111-1111-1111-1111-111111111111');
select pg_temp.check((select array_agg(amount_cents order by installment_number)::text from public.fin_entries where installment_group_id is not null) = '{33333,33333,33334}', 'centavos na última parcela');
select pg_temp.check((select array_agg(due_date order by installment_number)::text from public.fin_entries where installment_group_id is not null) = '{2027-01-31,2027-02-28,2027-03-31}', 'vencimentos mensais (31 → último dia)');
do $$ begin
  begin perform public.fin_create_installments('despesa', 'Notebook', (select id from public.fin_categories where name = 'Equipamentos'), 'total', 100000, 3,
          date '2027-01-31', null, null, null, null, null, '11111111-1111-1111-1111-111111111111');
        raise exception 'deveria recusar'; exception when unique_violation then null; end;
end $$;
select pg_temp.check(true, 'mesmo envio (request) não duplica o parcelamento');
-- Paga a 1ª; "editar esta e as próximas" a partir da 1ª só muda as não pagas
insert into public.fin_settlements (entry_id, account_id, amount_cents, paid_on, request_id)
select id, (select id from public.fin_accounts limit 1), amount_cents, date '2027-01-31', gen_random_uuid() from public.fin_entries where installment_number = 1;
select pg_temp.check(public.fin_installments_edit((select id from public.fin_installment_groups), 1, 40000) = 2, 'edita só as 2 não pagas');
select pg_temp.check((select paid_count from public.fin_installment_summary) = 1 and (select remaining_cents from public.fin_installment_summary) = 80000, 'resumo: 1 paga, faltam R$ 800');
-- Quitar antecipadamente
select pg_temp.check(public.fin_installments_settle((select id from public.fin_installment_groups), date '2027-01-31', (select id from public.fin_accounts limit 1), 'pix') = 2, 'quita as 2 restantes');
select pg_temp.check((select remaining_cents from public.fin_installment_summary) = 0, 'nada a pagar depois de quitar');
-- Receita parcelada de cliente e "excluir" (cancelar)
select public.fin_create_installments('receita', 'Site institucional', (select id from public.fin_categories where name = 'Projeto avulso'), 'parcela', 50000, 3,
  date '2027-02-10', (select id from public.clients where slug = 'padaria-central'), null, null, 'pix', null, gen_random_uuid());
select pg_temp.check(public.fin_installments_cancel((select id from public.fin_installment_groups where direction = 'receita'), 'Projeto cancelado') = 3, 'cancela as 3 parcelas');

-- Sócio vê mas não cria; colaboradora não vê nada do financeiro nem cliente não liberado
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check((select count(*) from public.fin_installment_summary) = 2, 'sócio vê os parcelamentos');
do $$ begin
  begin perform public.fin_create_installments('despesa', 'X', (select id from public.fin_categories where name = 'Equipamentos'), 'total', 1000, 2, date '2027-01-01', null, null, null, null, null, gen_random_uuid());
        raise exception 'deveria recusar'; exception when others then if sqlerrm not like '%sem_permissao%' then raise; end if; end;
end $$;
select pg_temp.check(true, 'sócio não cria parcelamento');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check((select count(*) from public.fin_entries_view) = 0 and (select count(*) from public.fin_installment_summary) = 0, 'sem acesso: não vê lançamentos');
select pg_temp.check((select count(*) from public.client_notes) = 0, 'cliente não liberado: não vê a linha do tempo');
do $$ begin
  begin insert into public.client_notes (client_id, body) select id, 'x' from public.clients; raise notice 'nenhuma linha (cliente invisível)';
  exception when insufficient_privilege then null; end;
end $$;
select pg_temp.check(true, 'tudo conferido');
