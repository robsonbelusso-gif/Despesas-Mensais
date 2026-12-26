-- Candidate only. Apply only to separately authorized isolated database.
begin;
create schema finance_bill_reminders_private;
revoke all on schema finance_bill_reminders_private from public,anon,authenticated,service_role;
create table finance_bill_reminders_private.consent (
 user_id uuid not null references auth.users(id) on delete cascade, workspace_id uuid not null,
 scope text not null check(scope in ('pessoal','casal')), chat_id bigint not null check(chat_id>0),
 enabled boolean not null, tomorrow boolean not null, overdue boolean not null,
 last_message bigint not null, last_update bigint not null,
 revision uuid not null default gen_random_uuid(), changed_at timestamptz not null default clock_timestamp(),
 invalidated_at timestamptz, primary key(user_id,workspace_id)
);
-- Per-chat replay barriers are independent of consent (including opt-out before opt-in).
create table finance_bill_reminders_private.command_cursor(
 user_id uuid not null references auth.users(id) on delete cascade, chat_id bigint not null check(chat_id>0),
 message_epoch bigint not null, update_id bigint not null, primary key(user_id,chat_id)
);
create table finance_bill_reminders_private.outbox (
 user_id uuid not null references auth.users(id) on delete cascade,
 local_day date not null, chat_id bigint not null check(chat_id>0),
 claim_token uuid not null unique default gen_random_uuid(),
 state text not null check(state in ('claimed','dispatching','sent','uncertain','failed','skipped')),
 claimed_at timestamptz not null, finished_at timestamptz, primary key(user_id,local_day)
);
alter table finance_bill_reminders_private.consent enable row level security;
alter table finance_bill_reminders_private.command_cursor enable row level security;
alter table finance_bill_reminders_private.outbox enable row level security;
revoke all on all tables in schema finance_bill_reminders_private from public,anon,authenticated,service_role;

create function finance_bill_reminders_private.authorized(p_user uuid,p_workspace uuid,p_scope text,p_chat bigint)
returns boolean language sql security definer set search_path='' as $$
select p_user is not null and p_chat>0 and public.finance_service_access(p_user) is true
 and (select count(*) from public.telegram_links where user_id=p_user and chat_id is not null)=1
 and (select count(*) from public.telegram_links where chat_id=p_chat)=1
 and exists(select 1 from public.telegram_links where user_id=p_user and chat_id=p_chat)
 and (
 (p_scope='pessoal' and p_workspace=p_user)
 or (p_scope='casal' and p_workspace<>p_user and exists(
 select 1 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
 where w.id=p_workspace and w.tipo='casal' and m.user_id=p_user))
 );
$$;

-- Only verified webhook service can call this. Never accept arbitrary actor/chat
-- from browser clients. Message freshness and cursor prevent replay of a
-- previously accepted activation after a later opt-out.
create function public.finance_bill_reminder_set(p_user uuid,p_workspace uuid,p_scope text,p_chat bigint,
 p_enabled boolean,p_tomorrow boolean,p_overdue boolean,p_message bigint,p_update bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare claimed int; stamp bigint:=floor(extract(epoch from clock_timestamp()))::bigint;
begin
 if p_user is null or p_chat is null or p_chat<=0 or p_scope is null or p_scope not in ('pessoal','casal') or p_enabled is null
 or p_tomorrow is null or p_overdue is null or p_message is null or p_update is null or p_update<0
 or p_message<stamp-300 or p_message>stamp+30 then return false;end if;
 -- Lock the existing identity row before writing consent. Link transfer and its
 -- invalidation trigger cannot pass this transaction between recheck and write.
 perform 1 from public.telegram_links where user_id=p_user and chat_id=p_chat for share;
 if not found then return false;end if;
 if p_enabled and p_scope='casal' then
  perform 1 from public.workspaces where id=p_workspace and tipo='casal' for share;
  if not found then return false;end if;
  perform 1 from public.workspace_members where workspace_id=p_workspace and user_id=p_user for share;
  if not found then return false;end if;
 end if;
 if (select count(*) from public.telegram_links where chat_id=p_chat)<>1
 or not exists(select 1 from public.telegram_links where user_id=p_user and chat_id=p_chat) then return false;end if;
 if p_enabled and not finance_bill_reminders_private.authorized(p_user,p_workspace,p_scope,p_chat) then return false;end if;
 -- Conservative after revocation/relink: earlier or same-second old activation
 -- must never restore consent. Fresh command in the next second may succeed.
 if p_enabled and exists(select 1 from finance_bill_reminders_private.consent where user_id=p_user and scope=p_scope
 and invalidated_at is not null and p_message<=floor(extract(epoch from invalidated_at))::bigint) then return false;end if;
 insert into finance_bill_reminders_private.command_cursor(user_id,chat_id,message_epoch,update_id)
 values(p_user,p_chat,p_message,p_update)
 on conflict(user_id,chat_id) do update set message_epoch=excluded.message_epoch,update_id=excluded.update_id
 where (command_cursor.message_epoch,command_cursor.update_id)<(excluded.message_epoch,excluded.update_id);
 get diagnostics claimed=row_count;if claimed<>1 then return false;end if;
 if not p_enabled then
 update finance_bill_reminders_private.consent set enabled=false,revision=gen_random_uuid(),changed_at=clock_timestamp(),last_message=p_message,last_update=p_update
 where user_id=p_user and chat_id=p_chat and scope=p_scope;
 return true;
 end if;
 -- A membership or link changed while waiting for replay cursor: check again.
 if not finance_bill_reminders_private.authorized(p_user,p_workspace,p_scope,p_chat) then return false;end if;
 if exists(select 1 from finance_bill_reminders_private.consent where user_id=p_user and scope=p_scope
 and invalidated_at is not null and p_message<=floor(extract(epoch from invalidated_at))::bigint) then return false;end if;
 insert into finance_bill_reminders_private.consent(user_id,workspace_id,scope,chat_id,enabled,tomorrow,overdue,last_message,last_update)
 values(p_user,p_workspace,p_scope,p_chat,true,p_tomorrow,p_overdue,p_message,p_update)
 on conflict(user_id,workspace_id) do update set scope=excluded.scope,chat_id=excluded.chat_id,enabled=true,tomorrow=excluded.tomorrow,
 overdue=excluded.overdue,last_message=excluded.last_message,last_update=excluded.last_update,changed_at=clock_timestamp(),revision=gen_random_uuid();
 return true;
end;$$;

create function finance_bill_reminders_private.invalidate_link() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' or (new.chat_id,new.user_id) is distinct from (old.chat_id,old.user_id) then
 update finance_bill_reminders_private.consent set enabled=false,revision=gen_random_uuid(),changed_at=clock_timestamp(),invalidated_at=clock_timestamp()
 where user_id=old.user_id or chat_id=old.chat_id;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end;$$;
create trigger finance_bill_reminder_link_change after delete or update of user_id,chat_id on public.telegram_links for each row execute function finance_bill_reminders_private.invalidate_link();

create function finance_bill_reminders_private.invalidate_member() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' or (new.workspace_id,new.user_id) is distinct from (old.workspace_id,old.user_id) then
 update finance_bill_reminders_private.consent set enabled=false,revision=gen_random_uuid(),changed_at=clock_timestamp(),invalidated_at=clock_timestamp()
 where user_id=old.user_id and workspace_id=old.workspace_id and scope='casal';
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end;$$;
create trigger finance_bill_reminder_member_change after delete or update of user_id,workspace_id on public.workspace_members for each row execute function finance_bill_reminders_private.invalidate_member();

create function finance_bill_reminders_private.invalidate_workspace() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' or (new.id,new.tipo) is distinct from (old.id,old.tipo) then
 update finance_bill_reminders_private.consent set enabled=false,revision=gen_random_uuid(),changed_at=clock_timestamp(),invalidated_at=clock_timestamp()
 where workspace_id=old.id and scope='casal';
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end;$$;
create trigger finance_bill_reminder_workspace_change after delete or update of id,tipo on public.workspaces for each row execute function finance_bill_reminders_private.invalidate_workspace();

create function public.finance_bill_reminder_candidates(p_now timestamptz default clock_timestamp())
returns table(user_id uuid) language sql security definer set search_path='' as $$
select distinct c.user_id from finance_bill_reminders_private.consent c
where c.enabled and extract(hour from p_now at time zone 'America/Sao_Paulo')=8
 and finance_bill_reminders_private.authorized(c.user_id,c.workspace_id,c.scope,c.chat_id)
 and not exists(select 1 from finance_bill_reminders_private.outbox o where o.user_id=c.user_id and o.local_day=(p_now at time zone 'America/Sao_Paulo')::date)
order by c.user_id limit 100;$$;

create function public.finance_bill_reminder_claim(p_user uuid,p_now timestamptz default clock_timestamp())
returns table(claim_token uuid,chat_id text) language sql security definer set search_path='' as $$
insert into finance_bill_reminders_private.outbox(user_id,chat_id,local_day,state,claimed_at)
select p_user,min(c.chat_id),(p_now at time zone 'America/Sao_Paulo')::date,'claimed',p_now
from finance_bill_reminders_private.consent c
where c.user_id=p_user and c.enabled and extract(hour from p_now at time zone 'America/Sao_Paulo')=8
 and finance_bill_reminders_private.authorized(c.user_id,c.workspace_id,c.scope,c.chat_id)
having count(*)>0 and count(distinct c.chat_id)=1 on conflict(user_id,local_day) do nothing
returning outbox.claim_token,outbox.chat_id::text;$$;

-- The state transition claimed->dispatching is a second atomic gate. The same
-- token cannot produce payload twice, including concurrency or retry by runner.
create function public.finance_bill_reminder_payload(p_claim uuid,p_now timestamptz default clock_timestamp())
returns table(scope text,account_id uuid,name text,due date,value numeric) language sql security definer set search_path='' as $$
with claim as (
 update finance_bill_reminders_private.outbox o set state='dispatching'
 where o.claim_token=p_claim and o.state='claimed' and o.local_day=(p_now at time zone 'America/Sao_Paulo')::date
 and extract(hour from p_now at time zone 'America/Sao_Paulo')=8 returning o.*
), scopes as (
 select c.*,o.local_day as today from claim o join finance_bill_reminders_private.consent c on c.user_id=o.user_id and c.chat_id=o.chat_id
 where c.enabled and c.changed_at<=o.claimed_at and finance_bill_reminders_private.authorized(c.user_id,c.workspace_id,c.scope,c.chat_id)
), periods as (
 select s.*,g.month::date as m,to_char(g.month,'YYYY-MM') as ym
 from scopes s cross join lateral generate_series(date_trunc('month',s.today-30),date_trunc('month',s.today+1),interval '1 month') as g(month)
), pending as (
 select p.*,a.id as account_id,a.descricao,a.categoria,a.classe,a.valor_parcela,a.valor_total,
 a.inicio_mes,a.recorrencia_variavel_desde,a.valores_mensais,a.valores_fixos_vigencias,
 ((extract(year from p.m)::int-substring(a.inicio_mes from 1 for 4)::int)*12+
 extract(month from p.m)::int-substring(a.inicio_mes from 6 for 2)::int) as idx,
 coalesce(nullif(a.parcelas_total,0),greatest(1,coalesce(a.parcelas,1)+(select count(*)::int from public.contas_pagamentos cp where cp.conta_id=a.id))) as n,
 p.m+(least(greatest(1,coalesce(a.dia_vencimento,1)),extract(day from (p.m+interval '1 month - 1 day'))::int)-1) as due
 from periods p join public.contas a on a.workspace_id=p.workspace_id
 where a.ativa is true and a.inicio_mes ~ '^\d{4}-(0[1-9]|1[0-2])$' and p.ym>=a.inicio_mes
 and not exists(select 1 from public.contas_pagamentos pay where pay.conta_id=a.id and pay.mes=p.ym)
), relevant as (
 select p.* from pending p where
 (p.due=p.today or (p.tomorrow and p.due=p.today+1) or (p.overdue and p.due<p.today and p.due>=p.today-30))
 and ((p.categoria='Parcelado' and p.idx>=0 and p.idx<p.n) or
 (p.categoria<>'Parcelado' and (p.idx=0 or p.classe='Fixa' or p.ym>=p.recorrencia_variavel_desde)))
), amounts as (
 select r.*,case
 when r.recorrencia_variavel_desde is not null and r.ym>=r.recorrencia_variavel_desde then
 case when jsonb_typeof(r.valores_mensais->r.ym)='number' then nullif(greatest(0,(r.valores_mensais->>r.ym)::numeric),0) else null end
 when r.categoria='Única' and r.classe='Fixa' then coalesce((
 select (v.value#>>'{}')::numeric from jsonb_each(case when jsonb_typeof(r.valores_fixos_vigencias)='object' then r.valores_fixos_vigencias else '{}'::jsonb end) v
 where v.key ~ '^\d{4}-(0[1-9]|1[0-2])$' and v.key<=r.ym and v.key>=r.inicio_mes
 and case when jsonb_typeof(v.value)='number' then (v.value#>>'{}')::numeric>0 else false end
 order by v.key desc limit 1),r.valor_parcela)
 when r.categoria='Parcelado' and r.idx=r.n-1 and abs(r.valor_total-r.valor_parcela*r.n)<=r.n*.01+.000001 then round(r.valor_total-r.valor_parcela*(r.n-1),2)
 else r.valor_parcela end as amount from relevant r)
select a.scope,a.account_id,left(coalesce(a.descricao,'Conta'),100),a.due,
case when a.amount>0 and a.amount<1000000000000 then round(a.amount,2) else null end
from amounts a order by a.scope,a.due,a.account_id;$$;

create function public.finance_bill_reminder_finish(p_claim uuid,p_state text,p_now timestamptz default clock_timestamp())
returns boolean language sql security definer set search_path='' as $$
with updated as (update finance_bill_reminders_private.outbox o set state=p_state,finished_at=p_now
where o.claim_token=p_claim and o.state in ('claimed','dispatching') and p_state in ('sent','uncertain','failed','skipped') returning 1)
select exists(select 1 from updated);$$;
revoke all on all functions in schema finance_bill_reminders_private from public,anon,authenticated,service_role;
revoke all on function public.finance_bill_reminder_set(uuid,uuid,text,bigint,boolean,boolean,boolean,bigint,bigint) from public,anon,authenticated;
revoke all on function public.finance_bill_reminder_candidates(timestamptz) from public,anon,authenticated;
revoke all on function public.finance_bill_reminder_claim(uuid,timestamptz) from public,anon,authenticated;
revoke all on function public.finance_bill_reminder_payload(uuid,timestamptz) from public,anon,authenticated;
revoke all on function public.finance_bill_reminder_finish(uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.finance_bill_reminder_set(uuid,uuid,text,bigint,boolean,boolean,boolean,bigint,bigint) to service_role;
grant execute on function public.finance_bill_reminder_candidates(timestamptz) to service_role;
grant execute on function public.finance_bill_reminder_claim(uuid,timestamptz) to service_role;
grant execute on function public.finance_bill_reminder_payload(uuid,timestamptz) to service_role;
grant execute on function public.finance_bill_reminder_finish(uuid,text,timestamptz) to service_role;
commit;
