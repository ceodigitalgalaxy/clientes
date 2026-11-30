-- =============================================================================
-- Painel novo: CRM de clientes, linha do tempo, arquivos do cliente,
-- parcelamentos e recorrências (receitas E despesas).
--
-- Tudo se apoia no que já existe:
--   * clients ganha os campos de CRM e a etapa do funil (stage). "active"
--     continua valendo para o portal e passa a acompanhar a etapa
--     (encerrado = inativo).
--   * Valor mensal, dia de vencimento e forma de pagamento do cliente ficam na
--     mensalidade (fin_contracts), protegida pelas regras do financeiro: quem
--     não tem acesso ao financeiro não vê valores.
--   * Lançamentos continuam em fin_entries (status calculado na visão; baixas
--     em fin_settlements; nada é apagado: "excluir" = cancelar com motivo).
--   * Parcelamento = um grupo (fin_installment_groups) + uma receita/despesa
--     por parcela, cada uma com vencimento e status próprios ("Parcela 3/10").
--   * Recorrência = fin_contracts, agora também para despesas (assinaturas).
--     Os meses são lançados até o fim do mês seguinte (fin_generate_until);
--     a projeção dos meses depois disso é calculada a partir do contrato.
-- Dinheiro sempre em centavos inteiros.
-- =============================================================================

-- 1. CRM: campos do cliente e etapa do funil ----------------------------------------
alter table public.clients
  add column stage      text not null default 'ativo'
                        check (stage in ('lead', 'proposta', 'negociacao', 'ativo', 'pausado', 'encerrado')),
  add column whatsapp   text check (whatsapp is null or whatsapp ~ '^[0-9]{10,13}$'),        -- só dígitos, com DDD (e DDI opcional)
  add column instagram  text check (instagram is null or instagram ~ '^[A-Za-z0-9._]{1,30}$'), -- sem o @
  add column document   text check (document is null or document ~ '^([0-9]{11}|[0-9]{14})$'), -- CPF ou CNPJ, só dígitos
  add column city       text check (char_length(city) <= 80),
  add column services   text[] not null default '{}' check (cardinality(services) <= 20),
  add column start_date date check (start_date is null or start_date between date '2000-01-01' and date '2100-12-31'),
  add column tags       text[] not null default '{}' check (cardinality(tags) <= 20),
  add column stage_changed_at timestamptz not null default now();
comment on column public.clients.stage is 'Etapa do funil: lead, proposta, negociacao, ativo, pausado, encerrado. Encerrado = inativo (active = false).';

update public.clients set stage = case when active then 'ativo' else 'encerrado' end;

-- Etapa e "ativo" andam juntos: encerrado desliga; voltar para qualquer outra etapa religa.
-- Quem ainda grava só "active" (telas antigas) também mantém a etapa coerente.
create function private.clients_stage_sync() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.stage is null then new.stage := case when coalesce(new.active, true) then 'ativo' else 'encerrado' end; end if;
    new.active := new.stage <> 'encerrado';
    new.stage_changed_at := now();
    return new;
  end if;
  if new.stage is distinct from old.stage then
    new.active := new.stage <> 'encerrado';
    new.stage_changed_at := now();
  elsif new.active is distinct from old.active then
    new.stage := case when new.active then (case when old.stage = 'encerrado' then 'ativo' else old.stage end) else 'encerrado' end;
    new.stage_changed_at := now();
  end if;
  return new;
end $$;
create trigger clients_stage_sync before insert or update on public.clients
  for each row execute function private.clients_stage_sync();
create index clients_stage_idx on public.clients (stage);

-- 2. Linha do tempo do cliente (anotações, reuniões, ligações) --------------------------
create table public.client_notes (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references public.clients (id) on delete cascade,
  kind        text not null default 'anotacao' check (kind in ('anotacao', 'reuniao', 'ligacao', 'whatsapp', 'email')),
  body        text not null check (char_length(btrim(body)) between 1 and 4000),
  happened_at timestamptz not null default now(),
  author_id   uuid default auth.uid(),
  author_name text,
  created_at  timestamptz not null default now()
);
create index client_notes_client_idx on public.client_notes (client_id, happened_at desc);

create function private.client_notes_prepare() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.author_id := (select auth.uid());
  new.author_name := private.member_name((select auth.uid()));
  new.created_at := now();
  if new.happened_at > now() + interval '1 day' or new.happened_at < timestamptz '2000-01-01' then raise exception 'data_invalida'; end if;
  return new;
end $$;
create trigger client_notes_prepare before insert on public.client_notes
  for each row execute function private.client_notes_prepare();

alter table public.client_notes enable row level security;
create policy "Equipe vê a linha do tempo dos clientes liberados" on public.client_notes for select to authenticated
  using (private.member_sees_client(client_id));
create policy "Equipe registra na linha do tempo" on public.client_notes for insert to authenticated
  with check (private.member_sees_client(client_id));
create policy "Autor ou administrador apaga da linha do tempo" on public.client_notes for delete to authenticated
  using (author_id = (select auth.uid()) or (select private.is_agency_admin()));
revoke all on table public.client_notes from anon, authenticated;
grant select, delete on table public.client_notes to authenticated;
grant insert (client_id, kind, body, happened_at) on public.client_notes to authenticated;

-- 3. Arquivos do cliente (contrato, propostas...) ----------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('client-files', 'client-files', false, 20971520, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'text/plain'])
on conflict (id) do nothing;

create table public.client_files (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references public.clients (id) on delete cascade,
  kind        text not null default 'outro' check (kind in ('contrato', 'proposta', 'outro')),
  name        text not null check (char_length(btrim(name)) between 1 and 160),
  path        text not null unique check (path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'),
  size_bytes  bigint not null check (size_bytes between 1 and 20971520),
  mime        text not null check (char_length(mime) <= 120),
  uploaded_by uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  -- o arquivo fica na pasta do próprio cliente
  check (split_part(path, '/', 1) = client_id::text)
);
create index client_files_client_idx on public.client_files (client_id, created_at desc);

create function private.client_files_prepare() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.uploaded_by := (select auth.uid());
  new.created_at := now();
  return new;
end $$;
create trigger client_files_prepare before insert on public.client_files
  for each row execute function private.client_files_prepare();

alter table public.client_files enable row level security;
create policy "Equipe vê os arquivos dos clientes liberados" on public.client_files for select to authenticated
  using (private.member_sees_client(client_id));
create policy "Quem edita o cliente envia arquivos" on public.client_files for insert to authenticated
  with check (private.member_edits_client(client_id));
create policy "Quem edita o cliente apaga arquivos" on public.client_files for delete to authenticated
  using (private.member_edits_client(client_id));
revoke all on table public.client_files from anon, authenticated;
grant select, delete on table public.client_files to authenticated;
grant insert (client_id, kind, name, path, size_bytes, mime) on public.client_files to authenticated;

create policy "Equipe vê arquivos dos clientes" on storage.objects for select to authenticated
  using (bucket_id = 'client-files' and private.member_sees_client(nullif((storage.foldername(name))[1], '')::uuid));
create policy "Equipe envia arquivos dos clientes" on storage.objects for insert to authenticated
  with check (bucket_id = 'client-files' and private.member_edits_client(nullif((storage.foldername(name))[1], '')::uuid));
create policy "Equipe apaga arquivos dos clientes" on storage.objects for delete to authenticated
  using (bucket_id = 'client-files' and private.member_edits_client(nullif((storage.foldername(name))[1], '')::uuid));

-- 4. Lançamentos: forma de pagamento e parcelas ------------------------------------------
create table public.fin_installment_groups (
  id                 uuid primary key default gen_random_uuid(),
  direction          text not null check (direction in ('receita', 'despesa')),
  description        text not null check (char_length(btrim(description)) between 1 and 200),
  total_cents        bigint not null check (total_cents between 2 and 100000000000),
  installments_count smallint not null check (installments_count between 2 and 120),
  first_due_date     date not null check (first_due_date between date '2000-01-01' and date '2100-12-31'),
  category_id        uuid not null references public.fin_categories (id),
  client_id          uuid references public.clients (id) on delete set null,
  counterparty       text check (char_length(counterparty) <= 120),
  request_id         uuid not null unique,
  created_by         uuid default auth.uid(),
  created_at         timestamptz not null default now(),
  check (client_id is null or direction = 'receita')
);

alter table public.fin_entries
  add column method               text check (method in ('pix', 'boleto', 'transferencia', 'cartao', 'dinheiro', 'outro')),
  add column installment_group_id uuid references public.fin_installment_groups (id),
  add column installment_number   smallint,
  add column installment_total    smallint,
  add constraint fin_entries_installment_check check (
    (installment_group_id is null and installment_number is null and installment_total is null)
    or (installment_group_id is not null and installment_total between 2 and 120 and installment_number between 1 and installment_total));
create unique index fin_entries_installment_key on public.fin_entries (installment_group_id, installment_number) where installment_group_id is not null;

-- A parcela não troca de grupo nem de número depois de criada
create function private.fin_entries_installment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_group public.fin_installment_groups;
begin
  if tg_op = 'UPDATE' then
    if new.installment_group_id is distinct from old.installment_group_id or new.installment_number is distinct from old.installment_number
       or new.installment_total is distinct from old.installment_total then raise exception 'campo_imutavel'; end if;
    return new;
  end if;
  if new.installment_group_id is not null then
    select * into v_group from public.fin_installment_groups where id = new.installment_group_id;
    if not found then raise exception 'parcelamento_nao_encontrado'; end if;
    if v_group.direction <> new.direction or v_group.installments_count <> new.installment_total then raise exception 'parcela_invalida'; end if;
  end if;
  return new;
end $$;
create trigger fin_entries_installment before insert or update on public.fin_entries
  for each row execute function private.fin_entries_installment();

create function private.fin_installment_groups_prepare() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_dir text;
begin
  new.created_by := (select auth.uid());
  new.created_at := now();
  select direction into v_dir from public.fin_categories where id = new.category_id;
  if v_dir is distinct from new.direction then raise exception 'categoria_de_outro_tipo'; end if;
  return new;
end $$;
create trigger fin_installment_groups_prepare before insert on public.fin_installment_groups
  for each row execute function private.fin_installment_groups_prepare();
create trigger fin_installment_groups_log after insert on public.fin_installment_groups
  for each row execute function private.fin_log();

alter table public.fin_installment_groups enable row level security;
create policy "Financeiro: quem tem acesso vê" on public.fin_installment_groups for select to authenticated using ((select private.finance_sees()));
create policy "Financeiro: administrador cria" on public.fin_installment_groups for insert to authenticated with check ((select private.finance_manages()));
revoke all on table public.fin_installment_groups from anon, authenticated;
grant select on table public.fin_installment_groups to authenticated;
grant insert (direction, description, total_cents, installments_count, first_due_date, category_id, client_id, counterparty, request_id)
  on public.fin_installment_groups to authenticated;

-- A parcela é criada por fin_create_installments (permissões de quem chama; só o administrador
-- passa na RLS). O gatilho fin_entries_installment confere grupo, tipo e número.
grant insert (method, installment_group_id, installment_number, installment_total) on public.fin_entries to authenticated;
grant update (method) on public.fin_entries to authenticated;

-- Vencimento do mês N a partir da 1ª parcela, mantendo o dia (31 → último dia nos meses curtos)
create function private.fin_month_due(p_first date, p_offset integer) returns date
language sql immutable set search_path = '' as $$
  select least(
    (date_trunc('month', p_first) + make_interval(months => p_offset))::date + (extract(day from p_first)::int - 1),
    ((date_trunc('month', p_first) + make_interval(months => p_offset + 1))::date - 1));
$$;

-- Cria o parcelamento inteiro de uma vez (ou nada). p_mode: 'total' (informou o valor total;
-- os centavos que sobram vão na última parcela) ou 'parcela' (informou o valor de cada uma).
create function public.fin_create_installments(
  p_direction text, p_description text, p_category uuid, p_mode text, p_amount_cents bigint, p_count integer,
  p_first_due date, p_client uuid default null, p_counterparty text default null, p_account uuid default null,
  p_method text default null, p_notes text default null, p_request uuid default null)
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare v_group uuid; v_total bigint; v_base bigint; v_last bigint; v_due date; i int;
begin
  if not private.finance_manages() then raise exception 'sem_permissao'; end if;
  if p_count is null or p_count < 2 or p_count > 120 then raise exception 'parcelas_invalidas'; end if;
  if p_mode not in ('total', 'parcela') or p_amount_cents is null or p_amount_cents < 1 then raise exception 'valor_invalido'; end if;
  if p_request is null then raise exception 'pedido_sem_id'; end if;
  if p_mode = 'total' then
    if p_amount_cents < p_count then raise exception 'valor_invalido'; end if;
    v_total := p_amount_cents;
    v_base := p_amount_cents / p_count;
    v_last := p_amount_cents - v_base * (p_count - 1);
  else
    v_total := p_amount_cents * p_count;
    v_base := p_amount_cents;
    v_last := p_amount_cents;
  end if;
  if v_total > 100000000000 then raise exception 'valor_invalido'; end if;

  insert into public.fin_installment_groups (direction, description, total_cents, installments_count, first_due_date, category_id, client_id, counterparty, request_id)
  values (p_direction, btrim(p_description), v_total, p_count, p_first_due, p_category, p_client, nullif(btrim(p_counterparty), ''), p_request)
  returning id into v_group;

  for i in 1..p_count loop
    v_due := private.fin_month_due(p_first_due, i - 1);
    insert into public.fin_entries (direction, description, amount_cents, category_id, account_id, client_id, revenue_kind, counterparty,
                                    competence_date, due_date, confirmed, notes, request_id, method,
                                    installment_group_id, installment_number, installment_total)
    values (p_direction, btrim(p_description), case when i = p_count then v_last else v_base end, p_category, p_account,
            p_client, case when p_direction = 'receita' then 'avulsa' end, nullif(btrim(p_counterparty), ''),
            date_trunc('month', v_due)::date, v_due, true, nullif(btrim(p_notes), ''), gen_random_uuid(), p_method,
            v_group, i, p_count);
  end loop;
  return v_group;
end $$;

-- "Editar esta e as próximas": muda valor, descrição e categoria das parcelas a partir de
-- p_from que ainda não têm pagamento (as pagas e canceladas ficam como estão).
create function public.fin_installments_edit(p_group uuid, p_from integer, p_amount_cents bigint default null,
  p_description text default null, p_category uuid default null, p_due_day integer default null)
returns integer
language plpgsql security invoker set search_path = '' as $$
declare v_count int;
begin
  if not private.finance_manages() then raise exception 'sem_permissao'; end if;
  if p_amount_cents is not null and (p_amount_cents < 1 or p_amount_cents > 100000000000) then raise exception 'valor_invalido'; end if;
  if p_due_day is not null and (p_due_day < 1 or p_due_day > 31) then raise exception 'dia_invalido'; end if;
  update public.fin_entries e
     set amount_cents = coalesce(p_amount_cents, e.amount_cents),
         description  = coalesce(nullif(btrim(p_description), ''), e.description),
         category_id  = coalesce(p_category, e.category_id),
         due_date     = case when p_due_day is null then e.due_date
                             else least(date_trunc('month', e.due_date)::date + (p_due_day - 1),
                                        (date_trunc('month', e.due_date) + interval '1 month')::date - 1) end
   where e.installment_group_id = p_group and e.installment_number >= p_from and e.cancelled_at is null
     and not exists (select 1 from public.fin_settlements s where s.entry_id = e.id and s.voided_at is null);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Quitar antecipadamente: registra o pagamento do que falta em cada parcela em aberto
create function public.fin_installments_settle(p_group uuid, p_paid_on date, p_account uuid, p_method text default null)
returns integer
language plpgsql security invoker set search_path = '' as $$
declare v_count int;
begin
  if not private.finance_manages() then raise exception 'sem_permissao'; end if;
  insert into public.fin_settlements (entry_id, account_id, amount_cents, paid_on, method, notes, request_id)
  select e.id, p_account, e.amount_cents - coalesce(s.settled, 0), p_paid_on, p_method, 'Quitação antecipada', gen_random_uuid()
    from public.fin_entries e
    left join lateral (select sum(x.amount_cents) as settled from public.fin_settlements x where x.entry_id = e.id and x.voided_at is null) s on true
   where e.installment_group_id = p_group and e.cancelled_at is null and e.amount_cents > coalesce(s.settled, 0)
   order by e.installment_number;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- "Excluir" o parcelamento = cancelar (com motivo) as parcelas sem pagamento. O histórico fica.
create function public.fin_installments_cancel(p_group uuid, p_reason text)
returns integer
language plpgsql security invoker set search_path = '' as $$
declare v_count int;
begin
  if not private.finance_manages() then raise exception 'sem_permissao'; end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 500 then raise exception 'motivo_obrigatorio'; end if;
  update public.fin_entries e
     set cancelled_at = now(), cancel_reason = btrim(p_reason)
   where e.installment_group_id = p_group and e.cancelled_at is null
     and not exists (select 1 from public.fin_settlements s where s.entry_id = e.id and s.voided_at is null);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- 5. Recorrência também para despesas -----------------------------------------------------
alter table public.fin_contracts
  add column direction    text not null default 'receita' check (direction in ('receita', 'despesa')),
  add column counterparty text check (char_length(counterparty) <= 120),
  alter column client_id drop not null,
  add constraint fin_contracts_direction_client check ((direction = 'receita') = (client_id is not null));

create or replace function private.fin_contracts_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_dir text;
begin
  if tg_op = 'UPDATE' then
    if new.client_id is distinct from old.client_id or new.direction <> old.direction
       or new.created_by is distinct from old.created_by or new.created_at <> old.created_at then
      raise exception 'campo_imutavel';
    end if;
    new.updated_at := now();
  else
    new.created_by := (select auth.uid());
    new.created_at := now();
    new.updated_at := now();
  end if;
  select direction into v_dir from public.fin_categories where id = new.category_id;
  if v_dir is distinct from new.direction then raise exception 'categoria_de_outro_tipo'; end if;
  return new;
end $$;

create or replace function private.fin_entries_contract() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_contract public.fin_contracts;
begin
  if tg_op = 'UPDATE' and new.contract_id is distinct from old.contract_id then raise exception 'campo_imutavel'; end if;
  if new.contract_id is not null then
    select * into v_contract from public.fin_contracts where id = new.contract_id;
    if not found then raise exception 'mensalidade_nao_encontrada'; end if;
    if new.direction <> v_contract.direction or new.client_id is distinct from v_contract.client_id then
      raise exception 'mensalidade_de_outro_cliente';
    end if;
  end if;
  return new;
end $$;

-- Lança o mês (receitas e despesas recorrentes), sem duplicar
create or replace function public.fin_generate_monthly(p_month date)
returns integer
language plpgsql security invoker set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; v_last int; v_count int;
begin
  if not private.finance_manages() then raise exception 'sem_permissao'; end if;
  if v_month < date '2000-01-01' or v_month > date '2100-12-01' then raise exception 'mes_invalido'; end if;
  v_last := extract(day from (v_month + interval '1 month')::date - 1)::int;
  insert into public.fin_entries (direction, description, amount_cents, category_id, account_id, client_id, revenue_kind, counterparty,
                                  competence_date, due_date, confirmed, request_id, contract_id, method)
  select c.direction, c.description, c.amount_cents, c.category_id, c.account_id, c.client_id,
         case when c.direction = 'receita' then 'recorrente' end, c.counterparty,
         v_month, v_month + (least(c.due_day, v_last) - 1), true, gen_random_uuid(), c.id, c.method
    from public.fin_contracts c
   where not c.paused and c.start_month <= v_month and (c.end_month is null or c.end_month >= v_month)
     and not exists (select 1 from public.fin_entries e where e.contract_id = c.id and e.competence_date = v_month)
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Lança automaticamente do mês atual até p_until (no máximo 3 meses à frente).
-- Meses passados não são criados aqui (para não nascerem atrasados): use fin_generate_monthly.
create function public.fin_generate_until(p_until date)
returns integer
language plpgsql security invoker set search_path = '' as $$
declare v_month date := date_trunc('month', private.fin_today())::date;
        v_end date := least(date_trunc('month', p_until)::date, (date_trunc('month', private.fin_today()) + interval '3 months')::date);
        v_total int := 0;
begin
  if not private.finance_manages() then raise exception 'sem_permissao'; end if;
  while v_month <= v_end loop
    v_total := v_total + public.fin_generate_monthly(v_month);
    v_month := (v_month + interval '1 month')::date;
  end loop;
  return v_total;
end $$;

-- Mudou a recorrência (valor, dia, pausa, fim): os meses já lançados que ainda não foram
-- pagos e vencem de hoje em diante acompanham. Pausada ou encerrada: esses meses são cancelados.
create function public.fin_contract_apply(p_contract uuid)
returns integer
language plpgsql security invoker set search_path = '' as $$
declare v_c public.fin_contracts; v_count int := 0; v_n int;
begin
  if not private.finance_manages() then raise exception 'sem_permissao'; end if;
  select * into v_c from public.fin_contracts where id = p_contract;
  if not found then raise exception 'mensalidade_nao_encontrada'; end if;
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

grant insert (direction, counterparty) on public.fin_contracts to authenticated;
grant update (counterparty) on public.fin_contracts to authenticated;

-- 6. Visões -----------------------------------------------------------------------------
-- Lançamentos: forma de pagamento e parcela (colunas novas no fim)
create or replace view public.fin_entries_view with (security_invoker = true) as
select e.id, e.direction, e.description, e.amount_cents, e.category_id, e.account_id, e.client_id, e.revenue_kind, e.counterparty,
       e.competence_date, e.due_date, e.confirmed, e.invoice_number, e.notes, e.cancelled_at, e.cancelled_by, e.cancel_reason,
       e.request_id, e.version, e.created_by, e.created_at, e.updated_at,
       coalesce(s.settled, 0)                         as settled_cents,
       e.amount_cents - coalesce(s.settled, 0)        as open_cents,
       s.last_paid_on,
       case
         when e.cancelled_at is not null                       then 'cancelado'
         when coalesce(s.settled, 0) >= e.amount_cents         then 'quitado'
         when coalesce(s.settled, 0) > 0 and e.due_date < private.fin_today() then 'vencido'
         when coalesce(s.settled, 0) > 0                       then 'parcial'
         when not e.confirmed                                  then 'previsto'
         when e.due_date < private.fin_today()                 then 'vencido'
         else 'aberto'
       end as status,
       e.contract_id,
       e.method, e.installment_group_id, e.installment_number, e.installment_total
  from public.fin_entries e
  left join lateral (select sum(x.amount_cents) as settled, max(x.paid_on) as last_paid_on
                       from public.fin_settlements x where x.entry_id = e.id and x.voided_at is null) s on true;

-- Parcelamentos: progresso de cada compra/venda parcelada
create view public.fin_installment_summary with (security_invoker = true) as
select g.id, g.direction, g.description, g.total_cents, g.installments_count, g.first_due_date, g.category_id, g.client_id,
       g.counterparty, g.created_at,
       count(*) filter (where v.status = 'quitado')                                    as paid_count,
       count(*) filter (where v.status = 'cancelado')                                  as cancelled_count,
       coalesce(sum(v.settled_cents), 0)                                               as settled_cents,
       coalesce(sum(v.open_cents) filter (where v.status <> 'cancelado'), 0)           as remaining_cents,
       min(v.due_date) filter (where v.status not in ('quitado', 'cancelado'))         as next_due_date,
       count(*) filter (where v.status = 'vencido')                                    as overdue_count
  from public.fin_installment_groups g
  left join public.fin_entries_view v on v.installment_group_id = g.id
 group by g.id;

revoke all on table public.fin_entries_view, public.fin_installment_summary from anon, authenticated;
grant select on table public.fin_entries_view, public.fin_installment_summary to authenticated;

revoke all on function public.fin_create_installments(text, text, uuid, text, bigint, integer, date, uuid, text, uuid, text, text, uuid),
  public.fin_installments_edit(uuid, integer, bigint, text, uuid, integer), public.fin_installments_settle(uuid, date, uuid, text),
  public.fin_installments_cancel(uuid, text), public.fin_generate_until(date), public.fin_contract_apply(uuid) from public, anon;
grant execute on function public.fin_create_installments(text, text, uuid, text, bigint, integer, date, uuid, text, uuid, text, text, uuid),
  public.fin_installments_edit(uuid, integer, bigint, text, uuid, integer), public.fin_installments_settle(uuid, date, uuid, text),
  public.fin_installments_cancel(uuid, text), public.fin_generate_until(date), public.fin_contract_apply(uuid) to authenticated;
revoke all on function private.clients_stage_sync(), private.client_notes_prepare(), private.client_files_prepare(),
  private.fin_entries_installment(), private.fin_installment_groups_prepare() from public, anon, authenticated;
revoke all on function private.fin_month_due(date, integer) from public, anon;
grant execute on function private.fin_month_due(date, integer) to authenticated;
