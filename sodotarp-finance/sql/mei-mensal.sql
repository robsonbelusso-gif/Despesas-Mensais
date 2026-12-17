begin;
create table if not exists public.finance_mei_mensal (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  mes date not null check (extract(day from mes) = 1),
  entrada_cent integer not null check (entrada_cent between 0 and 1000000000),
  das_cent integer not null check (das_cent between 0 and 1000000000),
  assinaturas_cent integer not null check (assinaturas_cent between 0 and 1000000000),
  reserva_cent integer not null check (reserva_cent between 0 and 1000000000),
  percentual_bp integer not null check (percentual_bp between 0 and 10000),
  percentual_padrao_bp integer check (percentual_padrao_bp between 0 and 10000),
  percentual_excecao boolean not null default false,
  das_pago_em date,
  assinaturas_pago_em date,
  check (das_pago_em is null or das_cent > 0),
  check (assinaturas_pago_em is null or assinaturas_cent > 0),
  primary key (user_id, mes)
);
alter table public.finance_mei_mensal enable row level security;
revoke all on table public.finance_mei_mensal from public, anon, authenticated;
grant select, insert, update on table public.finance_mei_mensal to authenticated;
drop policy if exists mei_proprietario on public.finance_mei_mensal;
create policy mei_proprietario on public.finance_mei_mensal
  for all to authenticated
  using (user_id = (select auth.uid()) and (select public.finance_access_allowed()))
  with check (user_id = (select auth.uid()) and (select public.finance_access_allowed()));
create or replace function public.finance_mei_proteger_despesa_paga()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (old.das_pago_em is not null and new.das_cent is distinct from old.das_cent)
     or (old.assinaturas_pago_em is not null and new.assinaturas_cent is distinct from old.assinaturas_cent) then
    raise exception 'Desfaça a marcação de pago antes de alterar o valor.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.finance_mei_proteger_despesa_paga() from public, anon, authenticated;
drop trigger if exists finance_mei_proteger_despesa_paga on public.finance_mei_mensal;
create trigger finance_mei_proteger_despesa_paga before update on public.finance_mei_mensal
for each row execute function public.finance_mei_proteger_despesa_paga();
create table if not exists public.finance_mei_historico (
  user_id uuid not null references auth.users(id) on delete cascade,
  mes date not null check (extract(day from mes) = 1 and mes < date '2027-01-01'),
  conteudo jsonb not null check (jsonb_typeof(conteudo) = 'object' and octet_length(conteudo::text) <= 65536),
  primary key(user_id, mes)
);
alter table public.finance_mei_historico enable row level security;
revoke all on table public.finance_mei_historico from public, anon, authenticated;
grant select on table public.finance_mei_historico to authenticated;
drop policy if exists mei_historico_proprio on public.finance_mei_historico;
create policy mei_historico_proprio on public.finance_mei_historico for select to authenticated
  using (user_id = (select auth.uid()) and (select public.finance_access_allowed()));
commit;
