-- Distinct purchases may share name, due day and class. The application asks
-- for explicit confirmation; this legacy index rejected even confirmed saves.
-- Preserve lookup performance, primary keys and the unique purchase link.
create index if not exists contas_busca_cadastros
  on public.contas (workspace_id, descricao, dia_vencimento, classe);
drop index if exists public.contas_unicas;
