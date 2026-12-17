-- =============================================================================
-- Demandas com três etapas (proposta de interface, dez/2026, item 5).
--   * O quadro mostra só A fazer, Em andamento e Concluído. As colunas das outras
--     etapas ficam escondidas (não apaga nada; o histórico continua igual).
--   * Demanda que ainda estiver numa etapa antiga aparece em "Em andamento"
--     (regra no painel: boardStage em site/admin/js/domain/tasks.js).
--   * O nome das colunas continua livre (agora dá para renomear direto no quadro).
--   * Aprovação do cliente e fluxo interno ficam separados: a aprovação do
--     conteúdo NÃO coloca mais a demanda em "Aguardando cliente" ou "Ajustes".
--     Só duas coisas continuam automáticas: conteúdo aprovado conclui a demanda
--     ligada, e pedido de ajuste devolve a demanda para "Em andamento".
--   Aprovações e Conteúdos não mudam (status do conteúdo intactos).
-- Só acrescenta/atualiza: não apaga tabela, coluna nem função.
-- =============================================================================

update public.board_columns
   set hidden = true
 where status not in ('a_fazer', 'em_andamento', 'concluido') and not hidden;

create or replace function private.sync_tasks_from_content() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  if new.final_status = 'aprovado' and old.final_status is distinct from 'aprovado' then v_status := 'concluido';
  elsif (new.approval_status = 'ajustes' and old.approval_status is distinct from 'ajustes')
     or (new.final_status = 'ajustes' and old.final_status is distinct from 'ajustes') then v_status := 'em_andamento';
  else return new;
  end if;
  update public.tasks set status = v_status
   where content_id = new.id and parent_id is null and archived_at is null and status <> 'concluido' and status <> v_status;
  return new;
end $$;
revoke all on function private.sync_tasks_from_content() from public, anon, authenticated;
