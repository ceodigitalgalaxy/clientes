\set ON_ERROR_STOP 1
-- Lixeira de demandas. Roda depois de recorrencia.sql.
create function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); perform set_config('role', 'authenticated', false); end $$;
create function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FALHOU: %', msg; end if; raise notice 'ok: %', msg; end $$;
create function pg_temp.tid(t text) returns uuid language sql security definer as $$ select id from public.tasks where title = t $$;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.tasks (title) values ('Por engano'), ('Fica');
insert into public.tasks (title, parent_id) select 'Sub do engano', id from public.tasks where title = 'Por engano';
select pg_temp.check((select count(*) from public.tasks where title in ('Por engano', 'Fica', 'Sub do engano')) = 3, 'três demandas visíveis');

-- Sócio/colaboradora não manda para a Lixeira
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  begin perform public.task_trash(array[pg_temp.tid('Fica')]); raise exception 'deveria recusar';
  exception when others then if sqlerrm not like '%sem_permissao%' then raise; end if; end;
end $$;
select pg_temp.check(true, 'sócio não exclui a demanda de outra pessoa');
-- ...mas exclui a que ele criou e a que está com ele (e o administrador restaura)
insert into public.tasks (title) values ('Do sócio');
select pg_temp.check(public.task_trash(array[pg_temp.tid('Do sócio')]) = 1, 'sócio exclui a demanda que criou');
reset role;
insert into public.tasks (title, created_by) values ('Com o sócio', '00000000-0000-0000-0000-00000000000a');
insert into public.task_assignees (task_id, user_id) select id, '00000000-0000-0000-0000-00000000000b' from public.tasks where title = 'Com o sócio';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
update public.tasks set archived_at = now() where id = pg_temp.tid('Com o sócio');
select pg_temp.check((select archived_at is not null from public.tasks where id = pg_temp.tid('Com o sócio')), 'sócio arquiva a demanda que está com ele');
update public.tasks set archived_at = null where id = pg_temp.tid('Com o sócio');
do $$ begin
  begin update public.tasks set archived_at = now() where id = pg_temp.tid('Fica');
  exception when others then if sqlerrm not like '%sem_permissao_arquivar%' then raise; end if; end;
end $$;
reset role;
select pg_temp.check((select archived_at is null from public.tasks where title = 'Fica'), 'sócio não arquiva a demanda de outra pessoa');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check(public.task_trash(array[pg_temp.tid('Com o sócio')]) = 1, 'sócio exclui a demanda que está com ele');
do $$ begin
  begin perform public.task_trash_list(); raise exception 'deveria recusar';
  exception when others then if sqlerrm not like '%sem_permissao%' then raise; end if; end;
end $$;
select pg_temp.check(true, 'a Lixeira continua só do administrador');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.task_restore(array[pg_temp.tid('Do sócio'), pg_temp.tid('Com o sócio')]);
delete from public.tasks where title in ('Do sócio', 'Com o sócio');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');

select pg_temp.check(public.task_trash(array[pg_temp.tid('Por engano')]) = 2, 'demanda e subtarefa vão para a Lixeira');
select pg_temp.check(not exists (select 1 from public.tasks where title in ('Por engano', 'Sub do engano')), 'somem das telas (RLS)');
select pg_temp.check(exists (select 1 from public.tasks where title = 'Fica'), 'a outra continua');
select pg_temp.check((select count(*) from public.task_trash_list()) = 1 and (select subtasks from public.task_trash_list() limit 1) = 1, 'Lixeira lista a demanda (com 1 subtarefa), não a subtarefa solta');
select pg_temp.check((select purge_at::date - deleted_at::date from public.task_trash_list() limit 1) = 30, 'some de vez em 30 dias');
-- não dá para editar o que está na Lixeira
update public.tasks set title = 'Mexida' where id = pg_temp.tid('Por engano');
select pg_temp.check(not exists (select 1 from public.tasks where title = 'Mexida') and exists (select 1 from public.task_trash_list() where title = 'Por engano'), 'não edita demanda na Lixeira');

select pg_temp.check(public.task_restore(array[pg_temp.tid('Por engano')]) = 2, 'restaurar traz a subtarefa junto');
select pg_temp.check((select count(*) from public.tasks where title in ('Por engano', 'Sub do engano')) = 2, 'voltaram para as telas');
reset role;
select pg_temp.check(exists (select 1 from public.task_events where event_type = 'excluida') and exists (select 1 from public.task_events where event_type = 'restaurada'), 'histórico registra excluída e restaurada');

-- Limpeza automática: só o que passou de 30 dias
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.task_trash(array[pg_temp.tid('Por engano'), pg_temp.tid('Fica')]);
reset role;
update public.tasks set deleted_at = now() - interval '31 days' where title in ('Por engano', 'Sub do engano');
select private.task_trash_purge();
select pg_temp.check(not exists (select 1 from public.tasks where title in ('Por engano', 'Sub do engano')) and exists (select 1 from public.tasks where title = 'Fica'), 'apaga de vez só o que passou de 30 dias');
select pg_temp.check(true, 'lixeira conferida');
