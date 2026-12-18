-- MEI: edita só a entrada; a linha mensal e seus pagamentos continuam intactos.
begin;
set local lock_timeout = '3s';
alter table public.finance_mei_mensal
  add column if not exists entrada_estado text not null default 'salva'
    check (entrada_estado in ('salva','vazia','excluida')),
  add column if not exists entrada_regra boolean not null default false,
  add column if not exists entrada_repetir_cent integer check (entrada_repetir_cent between 1 and 1000000000),
  add column if not exists entrada_anterior jsonb check (
    entrada_anterior is null or (jsonb_typeof(entrada_anterior) = 'object' and octet_length(entrada_anterior::text) <= 1024)
  ),
  add column if not exists entrada_revisao uuid not null default '00000000-0000-0000-0000-000000000000';

create index if not exists finance_mei_entrada_regra_mes
  on public.finance_mei_mensal(user_id,mes desc) where entrada_regra;

create or replace function public.finance_mei_revisar_entrada()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- A página nova envia revisão nula e compara com a revisão que leu no filtro.
  -- Páginas antigas ainda conseguem marcar despesas, mas não sobrescrevem
  -- a entrada depois que ela tem edição, exclusão ou recorrência registrada.
  if new.entrada_revisao = old.entrada_revisao
     and new.entrada_cent is distinct from old.entrada_cent
     and (old.entrada_estado <> 'salva' or old.entrada_regra or old.entrada_anterior is not null) then
    raise exception 'Atualize a página antes de alterar a entrada.' using errcode = '40001';
  end if;
  -- Qualquer edição invalida uma atualização compare-and-swap em outra aba.
  new.entrada_revisao := pg_catalog.gen_random_uuid();
  return new;
end;
$$;
revoke all on function public.finance_mei_revisar_entrada() from public, anon, authenticated;
drop trigger if exists finance_mei_revisar_entrada on public.finance_mei_mensal;
create trigger finance_mei_revisar_entrada before update on public.finance_mei_mensal
for each row execute function public.finance_mei_revisar_entrada();
commit;
