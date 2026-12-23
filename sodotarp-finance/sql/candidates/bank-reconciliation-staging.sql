-- CANDIDATO PARA HOMOLOGAÇÃO APENAS. NÃO aplicar automaticamente.
-- Nenhuma modificação em tabelas, permissões, funções ou políticas existentes.
-- O schema privado e as duas RPCs NOVAS são a única superfície.
begin;
create schema finance_bank_private;
revoke all on schema finance_bank_private from public,anon,authenticated,service_role;
create table finance_bank_private.revisions (
  workspace_id uuid primary key, revision bigint not null default 0 check (revision>=0)
);
create table finance_bank_private.accounts (
  workspace_id uuid not null references finance_bank_private.revisions(workspace_id),
  id uuid not null, name text not null check(name=btrim(name) and length(name) between 1 and 120),
  created_by uuid not null, created_at timestamptz not null default now(),
  primary key(workspace_id,id)
);
create unique index bank_account_names on finance_bank_private.accounts(workspace_id,lower(name));
create table finance_bank_private.observations (
  workspace_id uuid not null, id uuid not null, account_id uuid not null,
  date date not null, amount bigint not null check(abs(amount::numeric)<=999999999999),
  expected bigint check(abs(expected::numeric)<=999999999999),
  difference bigint,
  created_by uuid not null, created_at timestamptz not null default now(),
  primary key(workspace_id,id), unique(workspace_id,account_id,date),
  foreign key(workspace_id,account_id) references finance_bank_private.accounts(workspace_id,id),
  check((expected is null and difference is null) or (expected is not null and difference=amount-expected))
);
create table finance_bank_private.movements (
  workspace_id uuid not null, id uuid not null,
  date date not null, amount bigint not null check(amount between 1 and 999999999999),
  kind text not null, description text not null check(description=btrim(description) and length(description) between 1 and 120),
  account_id uuid, from_account_id uuid, to_account_id uuid,
  created_by uuid not null, created_at timestamptz not null default now(),
  primary key(workspace_id,id),
  foreign key(workspace_id,account_id) references finance_bank_private.accounts(workspace_id,id),
  foreign key(workspace_id,from_account_id) references finance_bank_private.accounts(workspace_id,id),
  foreign key(workspace_id,to_account_id) references finance_bank_private.accounts(workspace_id,id),
  check((kind in ('in','out') and account_id is not null and from_account_id is null and to_account_id is null)
     or (kind='transfer' and account_id is null and from_account_id is not null and to_account_id is not null and from_account_id<>to_account_id))
);
create index bank_movements_account_date on finance_bank_private.movements(workspace_id,account_id,date);
create index bank_movements_from_date on finance_bank_private.movements(workspace_id,from_account_id,date);
create index bank_movements_to_date on finance_bank_private.movements(workspace_id,to_account_id,date);
create table finance_bank_private.commands (
 workspace_id uuid not null references finance_bank_private.revisions(workspace_id),
 request_id uuid not null, actor_id uuid not null, payload jsonb not null, applied_revision bigint not null,
 created_at timestamptz not null default now(), primary key(workspace_id,request_id)
);
alter table finance_bank_private.revisions enable row level security;
alter table finance_bank_private.accounts enable row level security;
alter table finance_bank_private.observations enable row level security;
alter table finance_bank_private.movements enable row level security;
alter table finance_bank_private.commands enable row level security;
revoke all on all tables in schema finance_bank_private from public,anon,authenticated,service_role;
-- Called inside each definer RPC. Authenticated JWT + live session + existing Finance gate + current membership.
-- User-editable claims are never read. This helper itself is inaccessible to clients.
create function finance_bank_private.require_scope(w uuid) returns uuid
language plpgsql security invoker set search_path='' as $$
declare actor uuid:=auth.uid(); claims jsonb:=auth.jwt(); sid text:=claims->>'session_id';
begin
 if actor is null or w is null or claims->>'role' is distinct from 'authenticated'
   or sid is null or sid !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
  raise exception 'Espaço indisponível' using errcode='42501';end if;
 if not exists(select 1 from auth.sessions s where s.id=sid::uuid and s.user_id=actor and (s.not_after is null or s.not_after>clock_timestamp()))
    or public.finance_access_allowed() is not true
    or (w<>actor and public.is_workspace_member(w) is not true) then
  raise exception 'Espaço indisponível' using errcode='42501';end if;
 return actor;
end $$;
create function finance_bank_private.movement_delta(w uuid,a uuid,d1 date,d2 date) returns bigint
language sql stable set search_path='' as $$
 select coalesce(sum(case when kind='transfer' then case when from_account_id=a then -amount when to_account_id=a then amount else 0 end
   else case when kind='in' then amount else -amount end end),0)::bigint
 from finance_bank_private.movements m where m.workspace_id=w and m.date>d1 and m.date<=d2
   and (account_id=a or from_account_id=a or to_account_id=a)
$$;
create function finance_bank_private.estimate(w uuid,a uuid,d date) returns bigint
language sql stable set search_path='' as $$
 select o.amount+finance_bank_private.movement_delta(w,a,o.date,d)
 from finance_bank_private.observations o where o.workspace_id=w and o.account_id=a and o.date<=d order by o.date desc limit 1
$$;
-- Single-query snapshot to avoid mixing a new revision with old movements under READ COMMITTED.
create function finance_bank_private.snapshot(w uuid,d date) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('workspace',w,'asOf',d,'revision',coalesce((select revision from finance_bank_private.revisions where workspace_id=w),0),
 'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'observed',case when o.id is null then null else jsonb_build_object('date',o.date,'amount',o.amount) end,
  'movements',case when o.id is null then null else finance_bank_private.movement_delta(w,a.id,o.date,d) end,
  'estimated',case when o.id is null then null else o.amount+finance_bank_private.movement_delta(w,a.id,o.date,d) end) order by a.name,a.id)
  from finance_bank_private.accounts a left join lateral(select id,date,amount from finance_bank_private.observations where workspace_id=w and account_id=a.id and date<=d order by date desc limit 1)o on true where a.workspace_id=w),'[]'::jsonb),
 'observations',coalesce((select jsonb_agg(jsonb_build_object('id',id,'accountId',account_id,'date',date,'amount',amount,'expected',expected,'difference',difference) order by date desc,id)
  from finance_bank_private.observations where workspace_id=w and date<=d),'[]'::jsonb),
 'movements',coalesce((select jsonb_agg(jsonb_build_object('id',id,'kind',kind,'accountId',account_id,'from',from_account_id,'to',to_account_id,'date',date,'amount',amount,'description',description) order by date desc,id)
  from finance_bank_private.movements where workspace_id=w and date<=d),'[]'::jsonb))
$$;
create function public.finance_bank_read(p_workspace uuid,p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if finance_bank_private.require_scope(p_workspace) is distinct from p_actor then raise exception 'Espaço indisponível' using errcode='42501';end if;
 return finance_bank_private.snapshot(p_workspace,(clock_timestamp() at time zone 'America/Sao_Paulo')::date);
end $$;
create function public.finance_bank_command(p_workspace uuid,p_actor uuid,p_revision bigint,p_request uuid,p_event jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid; current_revision bigint; previous finance_bank_private.commands%rowtype;
 kind text; d date; day_now date:=(clock_timestamp() at time zone 'America/Sao_Paulo')::date;
 amount bigint; description text; a uuid; b uuid; account_check uuid; anchor date; old_est bigint;
 expected_keys text[]; given_keys text[];
begin
 actor:=finance_bank_private.require_scope(p_workspace);
 if actor is distinct from p_actor then raise exception 'Espaço indisponível' using errcode='42501';end if;
 if p_request is null or p_revision is null or p_revision<0 or jsonb_typeof(p_event) is distinct from 'object' or octet_length(p_event::text)>2048 then raise exception 'Operação inválida';end if;
 insert into finance_bank_private.revisions(workspace_id) values(p_workspace) on conflict do nothing;
 select revision into current_revision from finance_bank_private.revisions where workspace_id=p_workspace for update;
 -- Revalidate live session/membership after any lock wait before reading or replaying.
 actor:=finance_bank_private.require_scope(p_workspace);
 if actor is distinct from p_actor then raise exception 'Espaço indisponível' using errcode='42501';end if;
 select * into previous from finance_bank_private.commands where workspace_id=p_workspace and request_id=p_request;
 if found then
  if previous.actor_id<>actor or previous.payload is distinct from p_event then raise exception 'Chave de operação em conflito';end if;
  return finance_bank_private.snapshot(p_workspace,day_now);
 end if;
 if current_revision<>p_revision then raise exception 'Os dados mudaram; atualize e reveja antes de confirmar' using errcode='40001';end if;
 if current_revision>=10000 then raise exception 'Limite de operações do piloto atingido';end if;
 kind:=p_event->>'kind';
 expected_keys:=case kind when 'account' then array['kind','name'] when 'observe' then array['accountId','amount','date','kind']
 when 'in' then array['accountId','amount','date','description','kind'] when 'out' then array['accountId','amount','date','description','kind']
 when 'transfer' then array['amount','date','description','from','kind','to'] else null end;
 select array_agg(k order by k collate "C") into given_keys from jsonb_object_keys(p_event) as k;
 if expected_keys is null or expected_keys is distinct from given_keys then raise exception 'Operação inválida';end if;
 if kind='account' then
  description:=btrim(p_event->>'name');
  if jsonb_typeof(p_event->'name') is distinct from 'string' or length(description) not between 1 and 120 then raise exception 'Nome inválido';end if;
  if (select count(*) from finance_bank_private.accounts where workspace_id=p_workspace)>=100 then raise exception 'Limite de contas do piloto atingido';end if;
  insert into finance_bank_private.accounts(workspace_id,id,name,created_by) values(p_workspace,p_request,description,actor);
 else
  if jsonb_typeof(p_event->'date') is distinct from 'string' or p_event->>'date' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Data inválida';end if;
  d:=(p_event->>'date')::date;
  if d<'1900-01-01' or d>day_now or to_char(d,'YYYY-MM-DD')<>p_event->>'date' then raise exception 'Data inválida';end if;
  if jsonb_typeof(p_event->'amount') is distinct from 'number' or p_event->>'amount' !~ '^-?[0-9]{1,12}$' then raise exception 'Valor inválido';end if;
  amount:=(p_event->>'amount')::bigint;
  if abs(amount::numeric)>999999999999 or (kind<>'observe' and amount<=0) then raise exception 'Valor inválido';end if;
  if kind='transfer' then
   a:=(p_event->>'from')::uuid;b:=(p_event->>'to')::uuid;
   if a is not distinct from b then raise exception 'Escolha duas contas diferentes';end if;
  else a:=(p_event->>'accountId')::uuid; end if;
  if a is null or (kind='transfer' and b is null) then raise exception 'Conta indisponível';end if;
  foreach account_check in array (case when kind='transfer' then array[a,b] else array[a] end) loop
   if not exists(select 1 from finance_bank_private.accounts where workspace_id=p_workspace and accounts.id=account_check) then raise exception 'Conta indisponível';end if;
   select max(date) into anchor from finance_bank_private.observations where workspace_id=p_workspace and account_id=account_check;
   if kind='observe' then
    if anchor is not null and d<=anchor then raise exception 'Nova conferência precisa ser posterior à última';end if;
    if exists(select 1 from finance_bank_private.movements where workspace_id=p_workspace and date>d and (account_id=account_check or from_account_id=account_check or to_account_id=account_check)) then raise exception 'Confira saldo em data igual ou posterior aos movimentos';end if;
   elsif anchor is null or d<=anchor then raise exception 'Movimento deve ser posterior ao último saldo informado';end if;
  end loop;
  if kind='observe' then
   old_est:=finance_bank_private.estimate(p_workspace,a,d);
   insert into finance_bank_private.observations(workspace_id,id,account_id,date,amount,expected,difference,created_by)
    values(p_workspace,p_request,a,d,amount,old_est,amount-old_est,actor);
  else
   description:=btrim(p_event->>'description');
   if jsonb_typeof(p_event->'description') is distinct from 'string' or length(description) not between 1 and 120 then raise exception 'Descrição inválida';end if;
   insert into finance_bank_private.movements(workspace_id,id,date,amount,kind,description,account_id,from_account_id,to_account_id,created_by)
    values(p_workspace,p_request,d,amount,kind,description,case when kind='transfer' then null else a end,case when kind='transfer' then a else null end,b,actor);
   -- Reject overflow not only today but on each historical movement date; no hidden invalid intermediate balance.
   if exists(select 1 from finance_bank_private.accounts ac cross join lateral (select distinct m.date from finance_bank_private.movements m where m.workspace_id=p_workspace and m.date>=d and (m.account_id=ac.id or m.from_account_id=ac.id or m.to_account_id=ac.id)) x
    where ac.workspace_id=p_workspace and ac.id in (a,b) and abs(finance_bank_private.estimate(p_workspace,ac.id,x.date)::numeric)>999999999999) then raise exception 'Saldo estimado fora do limite';end if;
  end if;
 end if;
 insert into finance_bank_private.commands(workspace_id,request_id,actor_id,payload,applied_revision) values(p_workspace,p_request,actor,p_event,current_revision+1);
 update finance_bank_private.revisions set revision=current_revision+1 where workspace_id=p_workspace;
 return finance_bank_private.snapshot(p_workspace,day_now);
end $$;
revoke all on all functions in schema finance_bank_private from public,anon,authenticated,service_role;
revoke all on function public.finance_bank_read(uuid,uuid),public.finance_bank_command(uuid,uuid,bigint,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.finance_bank_read(uuid,uuid),public.finance_bank_command(uuid,uuid,bigint,uuid,jsonb) to authenticated;
commit;
