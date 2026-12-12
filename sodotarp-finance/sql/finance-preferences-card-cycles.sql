alter table public.cartoes add column if not exists fechamento_dia integer check (fechamento_dia between 1 and 31), add column if not exists vencimento_dia integer check (vencimento_dia between 1 and 31);
create table if not exists public.finance_preferencias (
 user_id uuid not null references auth.users(id) on delete cascade,
 workspace_id uuid not null,
 favoritos jsonb not null default '[]'::jsonb check (jsonb_typeof(favoritos)='array' and jsonb_array_length(favoritos)<=30),
 lembretes_ativos boolean not null default false,
 lembretes_dias integer not null default 3 check (lembretes_dias between 0 and 14),
 updated_at timestamptz not null default now(),
 primary key(user_id,workspace_id)
);
alter table public.finance_preferencias enable row level security;
revoke all on public.finance_preferencias from anon;
grant select,insert,update,delete on public.finance_preferencias to authenticated;
create policy preferencias_proprias on public.finance_preferencias for all to authenticated
using(user_id=auth.uid() and (workspace_id=auth.uid() or public.is_workspace_member(workspace_id)) and public.finance_access_allowed())
with check(user_id=auth.uid() and (workspace_id=auth.uid() or public.is_workspace_member(workspace_id)) and public.finance_access_allowed());
