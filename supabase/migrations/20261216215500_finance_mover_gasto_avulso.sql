-- Keep the original transaction; do not loosen membership or ownership RLS.
alter table public.finance_change_history add column if not exists hidden_after_space_move boolean not null default false;
create policy finance_history_hide_moved_expense on public.finance_change_history
  as restrictive for select to authenticated using (not hidden_after_space_move);

create or replace function finance_security_private.guard_expense_space_move()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  actor uuid := auth.uid();
  shared_space uuid;
begin
  if new.workspace_id is not distinct from old.workspace_id then return new; end if;
  if actor is null or old.user_id is distinct from actor
     or not public.finance_access_allowed()
     or new.workspace_id is null or old.workspace_id is null
     or (to_jsonb(new) - 'workspace_id') is distinct from (to_jsonb(old) - 'workspace_id')
     or coalesce(old.historico,false)
     or coalesce(old.kind,'expense') <> 'expense'
     or old.despesa_fixa_id is not null or old.origem = 'Compra parcelada'
     or exists(select 1 from public.contas c where c.compra_lancamento_id=old.id)
     or exists(select 1 from public.finance_account_reconciliation r where r.lancamento_id=old.id)
  then raise exception using errcode='42501', message='Só quem lançou pode mover um gasto avulso, sem vínculo com contas ou parcelas.'; end if;
  if old.workspace_id=actor then shared_space:=new.workspace_id;
  elsif new.workspace_id=actor then shared_space:=old.workspace_id;
  else raise exception using errcode='42501', message='Escolha Pessoal ou seu espaço Casal.';
  end if;
  perform 1 from public.workspaces w join public.workspace_members m
    on m.workspace_id=w.id
    where w.id=shared_space and w.tipo='casal' and m.user_id=actor
    for key share of w,m;
  if not found then raise exception using errcode='42501', message='Sem acesso a este espaço Casal.'; end if;

  if new.workspace_id=actor then
    update public.finance_change_history set hidden_after_space_move=true
      where workspace_id=old.workspace_id and entity_type='expense' and entity_id=old.id and not hidden_after_space_move;
    delete from public.finance_notifications
      where workspace_id=old.workspace_id and entity_type='expense' and entity_id=old.id;
  end if;
  -- Record the move without exposing an earlier scope's data to the target.
  insert into public.finance_change_history(workspace_id,personal_owner_id,couple_workspace_id,actor_id,actor_name,entity_type,entity_id,entity_month,record_label,operation,before_data,after_data)
    values(new.workspace_id,case when new.workspace_id=actor then actor end,
      case when new.workspace_id<>actor then new.workspace_id end,
      actor,coalesce((select nome from public.workspace_members where workspace_id=shared_space and user_id=actor),'Titular'),
      'expense',new.id,to_char(new.data,'YYYY-MM'),'Gasto movido de espaço','update',null,null);
  return new;
end $$;
revoke all on function finance_security_private.guard_expense_space_move() from public, anon, authenticated;

create trigger finance_guard_expense_space_move before update of workspace_id on public.lancamentos
  for each row execute function finance_security_private.guard_expense_space_move();

create or replace function finance_security_private.preserve_scope()
returns trigger language plpgsql set search_path to '' as $$
begin
 if new.id is distinct from old.id or
    (new.workspace_id is distinct from old.workspace_id and tg_relid<>'public.lancamentos'::regclass)
 then raise exception 'Não é permitido mudar o identificador ou o espaço do registro.'; end if;
 if old.user_id is not null and new.user_id is distinct from old.user_id then raise exception 'Não é permitido mudar o titular do registro.'; end if;
 if old.user_id is null and auth.uid() is not null and new.user_id is distinct from auth.uid() and new.user_id is not null then raise exception 'Titular inválido.'; end if;
 return new;
end $$;

create or replace function public.finance_mover_lancamento(p_id uuid,p_origem uuid,p_destino uuid)
returns uuid language plpgsql security invoker set search_path to '' as $$
declare moved uuid;
begin
 if p_origem is null or p_destino is null or p_origem=p_destino then
   raise exception using errcode='22023', message='Escolha um espaço diferente.';
 end if;
 update public.lancamentos set workspace_id=p_destino
   where id=p_id and user_id=(select auth.uid()) and workspace_id=p_origem
   returning id into moved;
 if moved is null then
   -- An earlier click may have committed even if its response was lost.
   select id into moved from public.lancamentos
     where id=p_id and user_id=(select auth.uid()) and workspace_id=p_destino and not coalesce(historico,false);
 end if;
 if moved is null then raise exception using errcode='42501', message='O gasto já saiu deste espaço ou não pertence à sua conta.'; end if;
 return moved;
end $$;
revoke all on function public.finance_mover_lancamento(uuid,uuid,uuid) from public, anon;
grant execute on function public.finance_mover_lancamento(uuid,uuid,uuid) to authenticated;
