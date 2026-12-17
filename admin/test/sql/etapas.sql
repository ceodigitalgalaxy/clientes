\set ON_ERROR_STOP 1
-- Demandas com três etapas: colunas antigas escondidas, aprovação do conteúdo separada do quadro.
create function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FALHOU: %', msg; end if; raise notice 'ok: %', msg; end $$;

select pg_temp.check((select array_agg(status order by position) from public.board_columns where not hidden) = array['a_fazer', 'em_andamento', 'concluido'], 'quadro mostra só A fazer, Em andamento e Concluído');
select pg_temp.check((select count(*) from public.board_columns where hidden) = 4, 'as outras 4 colunas ficam escondidas, não apagadas');

insert into public.clients (name, slug) values ('Loja Etapas', 'loja-etapas');
insert into public.contents (client_id, title, scheduled_date, network, format)
  select id, 'Post das etapas', current_date + 3, 'instagram', 'reels' from public.clients where slug = 'loja-etapas';
insert into public.tasks (title, content_id, status)
  select 'Produzir post das etapas', id, 'a_fazer' from public.contents where title = 'Post das etapas';
create function pg_temp.st() returns text language sql as $$ select status from public.tasks where title = 'Produzir post das etapas' $$;

update public.contents set approval_status = 'aguardando_aprovacao' where title = 'Post das etapas';
select pg_temp.check(pg_temp.st() = 'a_fazer', 'enviar para o cliente não muda a etapa da demanda');
select pg_temp.check((select approval_status from public.contents where title = 'Post das etapas') = 'aguardando_aprovacao', 'o conteúdo continua Aguardando aprovação (Aprovações intactas)');
update public.contents set approval_status = 'ajustes' where title = 'Post das etapas';
select pg_temp.check(pg_temp.st() = 'em_andamento', 'pedido de ajuste devolve a demanda para Em andamento');
update public.contents set approval_status = 'aprovado', final_status = 'aguardando_aprovacao' where title = 'Post das etapas';
select pg_temp.check(pg_temp.st() = 'em_andamento', 'ideia aprovada não conclui sozinha');
update public.contents set final_status = 'aprovado' where title = 'Post das etapas';
select pg_temp.check(pg_temp.st() = 'concluido', 'aprovação final conclui a demanda');
update public.contents set final_status = 'ajustes' where title = 'Post das etapas';
select pg_temp.check(pg_temp.st() = 'concluido', 'demanda concluída não volta sozinha');
select pg_temp.check(not has_function_privilege('authenticated', 'private.sync_tasks_from_content()', 'execute'), 'função do gatilho fechada para o app');
