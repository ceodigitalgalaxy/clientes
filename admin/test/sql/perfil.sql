\set ON_ERROR_STOP 1
-- Meu perfil: nome e foto da própria pessoa. Roda depois de crm-e-parcelamentos.sql (pessoas a, b, c).
create function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); perform set_config('role', 'authenticated', false); end $$;
create function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FALHOU: %', msg; end if; raise notice 'ok: %', msg; end $$;

-- Colaboradora troca o próprio nome e a foto (antes o gatilho barrava qualquer mudança dela no próprio cadastro)
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check((select name from public.my_profile_update('Ana Designer', '00000000-0000-0000-0000-00000000000c/foto.webp')) = 'Ana Designer', 'colaboradora salva o próprio nome');
select pg_temp.check((select avatar_path from public.team_photos() where user_id = '00000000-0000-0000-0000-00000000000c') = '00000000-0000-0000-0000-00000000000c/foto.webp', 'equipe vê a foto (team_photos)');
select pg_temp.check((select avatar_path from public.my_profile_update('Ana Designer', null, false)) is not null, 'salvar só o nome mantém a foto');
select pg_temp.check((select avatar_path from public.my_profile_update('Ana Designer', null, true)) is null, 'tirar a foto');
do $$ begin
  begin perform public.my_profile_update('Ana', '00000000-0000-0000-0000-00000000000a/foto.webp'); raise exception 'deveria recusar';
  exception when others then if sqlerrm not like '%foto_invalida%' then raise; end if; end;
  begin perform public.my_profile_update('   '); raise exception 'deveria recusar';
  exception when others then if sqlerrm not like '%nome_invalido%' then raise; end if; end;
end $$;
select pg_temp.check(true, 'foto na pasta de outra pessoa e nome vazio são recusados');
-- Só mexe no próprio cadastro: papel e acesso continuam iguais
reset role;
select pg_temp.check((select role from public.agency_members where user_id = '00000000-0000-0000-0000-00000000000c') = 'colaborador'
  and (select name from public.agency_members where user_id = '00000000-0000-0000-0000-00000000000a') = 'Admin', 'papel não muda e o nome dos outros também não');

-- Foto: cada um envia só na própria pasta
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
insert into storage.objects (bucket_id, name) values ('team-photos', '00000000-0000-0000-0000-00000000000c/nova.webp');
do $$ begin
  begin insert into storage.objects (bucket_id, name) values ('team-photos', '00000000-0000-0000-0000-00000000000a/nova.webp'); raise exception 'deveria recusar';
  exception when insufficient_privilege then null; end;
end $$;
select pg_temp.check(true, 'envia foto só na própria pasta');

-- O administrador continua sem conseguir tirar o próprio acesso
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin
  begin update public.agency_members set role = 'colaborador' where user_id = '00000000-0000-0000-0000-00000000000a'; raise exception 'deveria recusar';
  exception when others then if sqlerrm not like '%nao_pode_proprio_acesso%' then raise; end if; end;
end $$;
select pg_temp.check(true, 'administrador não tira o próprio acesso');
select pg_temp.check((select name from public.my_profile_update('Bruna')) = 'Bruna', 'administrador põe o próprio nome');
reset role;
