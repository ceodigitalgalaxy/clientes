-- =============================================================================
-- Demandas e conteúdos recorrentes ("carrossel toda sexta").
--
-- O painel cria uma demanda (ou um post do calendário) para cada data escolhida —
-- toda semana nos dias marcados, ou datas soltas — e marca todas com o mesmo
-- series_id. Assim, ao excluir uma, dá para escolher "só esta", "esta e as
-- próximas" ou "todas da série". Cada item continua independente (prazo,
-- responsável, etapa e aprovação próprios); series_id só agrupa.
-- Nada muda nas permissões: quem cria/edita/exclui é quem já podia.
-- =============================================================================

alter table public.tasks add column series_id uuid;
alter table public.contents add column series_id uuid;
create index tasks_series_idx on public.tasks (series_id) where series_id is not null;
create index contents_series_idx on public.contents (series_id) where series_id is not null;

comment on column public.tasks.series_id is 'Mesma demanda recorrente (criadas juntas pela opção Repetir). Só agrupa.';
comment on column public.contents.series_id is 'Mesmo conteúdo recorrente (criados juntos pela opção Repetir). Só agrupa.';
