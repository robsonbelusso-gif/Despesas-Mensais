alter table public.despesas_fixas
 add column if not exists parcelas integer,
 add column if not exists inicio_mes text,
 add column if not exists valor_total numeric;
alter table public.despesas_fixas add constraint despesas_fixas_parcelamento_check check (
 (parcelas is null and inicio_mes is null and valor_total is null) or
 (parcelas between 1 and 600 and inicio_mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and valor_total > 0 and valor_total*100 >= parcelas)
);
alter table public.lancamentos add column if not exists despesa_fixa_id uuid;
create unique index if not exists lancamentos_fixa_mes_unique on public.lancamentos
 (workspace_id,despesa_fixa_id,extract(year from data),extract(month from data))
 where despesa_fixa_id is not null;