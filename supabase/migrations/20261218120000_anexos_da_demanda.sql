-- =============================================================================
-- Anexos da demanda (proposta de melhorias, dez/2026, ponto 10).
-- Referência, roteiro, arte, documento: ficam dentro da demanda, com miniatura.
--   task_attachments: um arquivo por linha, na pasta da demanda do bucket
--   privado task-files (<task_id>/<arquivo>). Quem vê a demanda vê e anexa;
--   quem enviou (ou o administrador) apaga.
-- Ao apagar a demanda as linhas somem junto (cascade); a tela apaga os
-- arquivos quando a demanda é excluída de vez pela Lixeira.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('task-files', 'task-files', false, 26214400, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif',
    'video/mp4', 'video/quicktime', 'video/webm',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'text/plain'])
on conflict (id) do nothing;

create table public.task_attachments (
  id          uuid primary key default gen_random_uuid(),
  task_id     uuid not null references public.tasks (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 160),
  path        text not null unique check (path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'),
  size_bytes  bigint not null check (size_bytes between 1 and 26214400),
  mime        text not null check (char_length(mime) <= 120),
  uploaded_by uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  -- o arquivo fica na pasta da própria demanda
  check (split_part(path, '/', 1) = task_id::text)
);
create index task_attachments_task_idx on public.task_attachments (task_id, created_at);
comment on table public.task_attachments is 'Anexos da demanda (bucket task-files, <task_id>/<arquivo>).';

create function private.task_attachments_prepare() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.uploaded_by := (select auth.uid());
  new.created_at := now();
  return new;
end $$;
create trigger task_attachments_prepare before insert on public.task_attachments
  for each row execute function private.task_attachments_prepare();

alter table public.task_attachments enable row level security;
create policy "Equipe vê os anexos das demandas que vê" on public.task_attachments for select to authenticated
  using (private.member_sees_task(task_id));
create policy "Equipe anexa nas demandas que vê" on public.task_attachments for insert to authenticated
  with check (private.member_sees_task(task_id));
create policy "Quem enviou ou o administrador apaga o anexo" on public.task_attachments for delete to authenticated
  using (private.member_sees_task(task_id) and (uploaded_by = (select auth.uid()) or (select private.is_agency_admin())));
revoke all on table public.task_attachments from anon, authenticated;
grant select, delete on table public.task_attachments to authenticated;
grant insert (task_id, name, path, size_bytes, mime) on public.task_attachments to authenticated;

create policy "Equipe vê anexos das demandas" on storage.objects for select to authenticated
  using (bucket_id = 'task-files' and private.member_sees_task(nullif((storage.foldername(name))[1], '')::uuid));
create policy "Equipe envia anexos das demandas" on storage.objects for insert to authenticated
  with check (bucket_id = 'task-files' and private.member_sees_task(nullif((storage.foldername(name))[1], '')::uuid));
create policy "Equipe apaga anexos das demandas" on storage.objects for delete to authenticated
  using (bucket_id = 'task-files' and private.member_sees_task(nullif((storage.foldername(name))[1], '')::uuid));

revoke all on function private.task_attachments_prepare() from public, anon, authenticated;
