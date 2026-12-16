\set ON_ERROR_STOP 1
-- Anexos da demanda. Roda depois de perfil.sql (pessoas a = admin, b = sócio, c = Ana sem todos os clientes).
create function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); perform set_config('role', 'authenticated', false); end $$;
create function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FALHOU: %', msg; end if; raise notice 'ok: %', msg; end $$;
create function pg_temp.tid(t text) returns uuid language sql security definer as $$ select id from public.tasks where title = t $$;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.tasks (title) values ('Com anexo');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
-- sócio vê a demanda interna? (só se criou, é responsável...): não vê, então não anexa
do $$ begin
  begin insert into public.task_attachments (task_id, name, path, size_bytes, mime)
    values (pg_temp.tid('Com anexo'), 'x.pdf', pg_temp.tid('Com anexo')::text || '/x.pdf', 10, 'application/pdf'); raise exception 'deveria recusar';
  exception when insufficient_privilege then null; end;
end $$;
select pg_temp.check(true, 'quem não vê a demanda não anexa');

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.task_attachments (task_id, name, path, size_bytes, mime)
  values (pg_temp.tid('Com anexo'), 'briefing.pdf', pg_temp.tid('Com anexo')::text || '/briefing.pdf', 1200, 'application/pdf');
select pg_temp.check((select uploaded_by from public.task_attachments where name = 'briefing.pdf') = '00000000-0000-0000-0000-00000000000a', 'autor gravado pelo banco');
do $$ begin
  begin insert into public.task_attachments (task_id, name, path, size_bytes, mime)
    values (pg_temp.tid('Com anexo'), 'y.pdf', '00000000-0000-0000-0000-000000000000/y.pdf', 10, 'application/pdf'); raise exception 'deveria recusar';
  exception when check_violation then null; end;
end $$;
select pg_temp.check(true, 'arquivo só na pasta da própria demanda');
insert into storage.objects (bucket_id, name) values ('task-files', pg_temp.tid('Com anexo')::text || '/briefing.pdf');
select pg_temp.check(true, 'envia o arquivo na pasta da demanda');

-- Excluir a demanda apaga as linhas dos anexos
reset role;
delete from public.tasks where title = 'Com anexo';
select pg_temp.check(not exists (select 1 from public.task_attachments where name = 'briefing.pdf'), 'anexos somem com a demanda');
