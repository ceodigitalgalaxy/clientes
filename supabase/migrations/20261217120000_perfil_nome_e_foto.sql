-- Proposta de melhorias, ponto 8: responsável com nome e foto.
-- 1. agency_members.avatar_path: foto da pessoa no bucket público team-photos (<user_id>/<arquivo>).
-- 2. my_profile_update: cada pessoa da equipe troca o próprio nome e a própria foto (sem mexer em papel/permissões).
-- 3. agency_members_guard só barra a pessoa quando ela tenta mudar o PRÓPRIO papel/acesso
--    (antes, uma colaboradora não conseguia salvar nem o próprio nome).
-- 4. team_photos(): foto de cada pessoa (team_directory continua igual).

alter table public.agency_members add column avatar_path text
  check (avatar_path is null or (length(avatar_path) <= 200 and avatar_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]+$'));
comment on column public.agency_members.avatar_path is 'Foto da pessoa no bucket team-photos (<user_id>/<arquivo>).';

create or replace function public.agency_members_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.user_id = (select auth.uid())
     and (new.role is distinct from old.role or new.active is distinct from old.active)
     and (new.role <> 'admin' or not new.active) then
    raise exception 'nao_pode_proprio_acesso';
  end if;
  if (old.role = 'admin' and old.active) and (new.role <> 'admin' or not new.active)
     and not exists (select 1 from public.agency_members where user_id <> old.user_id and role = 'admin' and active) then
    raise exception 'ultimo_admin';
  end if;
  return new;
end $$;

create function public.my_profile_update(p_name text, p_avatar_path text default null, p_clear_avatar boolean default false)
returns table (name text, avatar_path text)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
begin
  if v_uid is null or not private.is_agency_member() then raise exception 'sem_permissao'; end if;
  if v_name = '' or length(v_name) > 80 then raise exception 'nome_invalido'; end if;
  if p_avatar_path is not null and p_avatar_path not like v_uid::text || '/%' then raise exception 'foto_invalida'; end if;
  return query
    update public.agency_members m
       set name = v_name,
           avatar_path = case when p_clear_avatar then null when p_avatar_path is not null then p_avatar_path else m.avatar_path end
     where m.user_id = v_uid
     returning m.name, m.avatar_path;
end $$;
revoke all on function public.my_profile_update(text, text, boolean) from public, anon;
grant execute on function public.my_profile_update(text, text, boolean) to authenticated;

-- Fotos da equipe numa função à parte (team_directory fica como está; nada é apagado)
create function public.team_photos()
returns table (user_id uuid, avatar_path text)
language sql stable security definer set search_path = '' as $$
  select m.user_id, m.avatar_path
    from public.agency_members m
   where private.is_agency_member() and m.avatar_path is not null and (m.active or private.is_agency_admin())
$$;
revoke all on function public.team_photos() from public, anon;
grant execute on function public.team_photos() to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('team-photos', 'team-photos', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- Cada pessoa mexe só na própria pasta (<user_id>/...); a leitura é pública (bucket público)
create policy "Equipe envia a própria foto" on storage.objects for insert to authenticated
  with check (bucket_id = 'team-photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_agency_member()));
create policy "Equipe troca a própria foto" on storage.objects for update to authenticated
  using (bucket_id = 'team-photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_agency_member()));
create policy "Equipe apaga a própria foto" on storage.objects for delete to authenticated
  using (bucket_id = 'team-photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_agency_member()));
