-- Shared activity only. Existing records are not backfilled.
create table public.finance_notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text not null,
  entity_type text not null check (entity_type in ('expense','account')),
  entity_id uuid not null,
  record_label text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (recipient_id,entity_type,entity_id)
);
create index finance_notifications_inbox on public.finance_notifications(recipient_id,created_at desc);
create index finance_notifications_unread on public.finance_notifications(recipient_id) where read_at is null;
create index finance_notifications_workspace on public.finance_notifications(workspace_id);
create index finance_notifications_actor on public.finance_notifications(actor_id);
alter table public.finance_notifications enable row level security;
revoke all on public.finance_notifications from public,anon,authenticated;
grant select on public.finance_notifications to authenticated;
grant update(read_at) on public.finance_notifications to authenticated;
grant all on public.finance_notifications to service_role;
create policy recipient_reads on public.finance_notifications for select to authenticated
  using (recipient_id=(select auth.uid()) and public.is_workspace_member(workspace_id));
create policy recipient_marks_read on public.finance_notifications for update to authenticated
  using (recipient_id=(select auth.uid()) and public.is_workspace_member(workspace_id))
  with check (recipient_id=(select auth.uid()) and public.is_workspace_member(workspace_id));
create policy valid_finance_access on public.finance_notifications as restrictive for all to authenticated
  using ((select public.finance_access_allowed())) with check ((select public.finance_access_allowed()));

-- The Bot's legacy fixed-account flow needs to preserve its authenticated author
-- while it runs with service_role. Browser sessions always use auth.uid().
alter table public.despesas_fixas add column created_by uuid references auth.users(id) on delete set null;
create index despesas_fixas_created_by on public.despesas_fixas(created_by);
do $$
declare ddl text;
begin
  select pg_get_functiondef(oid) into ddl from pg_proc
    where pronamespace='public'::regnamespace and proname='finance_vincular_despesa_mensal';
  if ddl is null or position('owner_id:=auth.uid();' in ddl)=0 then
    raise exception 'Unexpected monthly-account function; inspect before changing author attribution';
  end if;
  execute replace(ddl,'owner_id:=auth.uid();','owner_id:=coalesce(auth.uid(),new.created_by);');
end $$;

create schema finance_notifications_private;
revoke all on schema finance_notifications_private from public,anon,authenticated;
create function finance_notifications_private.notify_shared_insert()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=coalesce(auth.uid(),new.user_id);
  actor_label text;
  kind text;
  label text;
begin
  if actor is null then return new; end if;
  if not exists(select 1 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where w.id=new.workspace_id and w.tipo='casal' and m.user_id=actor) then return new; end if;
  if tg_table_name='lancamentos' then
    if coalesce(new.historico,false) or coalesce(new.kind,'expense')<>'expense'
      or new.origem='Compra parcelada' then return new; end if;
    kind:='expense';label:=new.local;
  elsif tg_table_name='contas' then
    kind:='account';label:=new.descricao;
  else return new;
  end if;
  select coalesce(nullif(btrim(m.nome),''),'A outra pessoa') into actor_label
    from public.workspace_members m where m.workspace_id=new.workspace_id and m.user_id=actor;
  insert into public.finance_notifications
    (workspace_id,recipient_id,actor_id,actor_name,entity_type,entity_id,record_label)
  select new.workspace_id,m.user_id,actor,actor_label,kind,new.id,left(coalesce(label,''),200)
    from public.workspace_members m where m.workspace_id=new.workspace_id and m.user_id<>actor
  on conflict(recipient_id,entity_type,entity_id) do nothing;
  return new;
end;
$$;
revoke all on function finance_notifications_private.notify_shared_insert() from public,anon,authenticated;
create trigger finance_notify_shared_expense after insert on public.lancamentos
  for each row execute function finance_notifications_private.notify_shared_insert();
create trigger finance_notify_shared_account after insert on public.contas
  for each row execute function finance_notifications_private.notify_shared_insert();
