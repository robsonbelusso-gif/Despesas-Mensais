-- Move one existing expense without widening the read or update policies.
alter table public.finance_change_history add column if not exists hidden_after_space_move boolean not null default false;
drop policy if exists finance_history_hide_moved_expense on public.finance_change_history;
create policy finance_history_hide_moved_expense on public.finance_change_history
  as restrictive for select to authenticated using (not hidden_after_space_move);

-- Non-exposed schema. Only the narrowly checked mover may cross visibility boundaries.
create schema if not exists finance_expense_move_private;
revoke all on schema finance_expense_move_private from public, anon;
grant usage on schema finance_expense_move_private to authenticated;

create or replace function finance_security_private.preserve_scope()
returns trigger language plpgsql set search_path to '' as $$
begin
 if new.id is distinct from old.id or (new.workspace_id is distinct from old.workspace_id and not (
    tg_relid='public.lancamentos'::regclass and current_user='postgres'
    and current_setting('finance.expense_moving',true) is not distinct from old.id::text
    and (to_jsonb(new)-'workspace_id')=(to_jsonb(old)-'workspace_id')
 )) then raise exception 'Não é permitido mudar o identificador ou o espaço do registro.'; end if;
 if old.user_id is not null and new.user_id is distinct from old.user_id then raise exception 'Não é permitido mudar o titular do registro.'; end if;
 if old.user_id is null and auth.uid() is not null and new.user_id is distinct from auth.uid() and new.user_id is not null then raise exception 'Titular inválido.'; end if;
 return new;
end $$;

create or replace function finance_expense_move_private.move_one(p_id uuid,p_origem uuid,p_tipo_destino text)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
 actor uuid := auth.uid();
 original public.lancamentos%rowtype;
 destination uuid;
 shared_space uuid;
 share_count integer;
 previous_marker text;
begin
 if actor is null or not public.finance_access_allowed() then
   raise exception using errcode='42501',message='Sem acesso ao Finance.';
 end if;
 -- Never select a random private row even internally: require visible source.
 if not (p_origem=actor or public.is_workspace_member(p_origem)) then
   raise exception using errcode='42501',message='Gasto indisponível neste espaço.';
 end if;
 select * into original from public.lancamentos
   where id=p_id and workspace_id=p_origem for update;
 if not found or original.user_id is null then
   raise exception using errcode='42501',message='Gasto indisponível neste espaço. Atualize e confira o destino antes de tentar de novo.';
 end if;
 if coalesce(original.historico,false) or coalesce(original.kind,'expense')<>'expense'
    or original.despesa_fixa_id is not null or original.origem='Compra parcelada'
    or exists(select 1 from public.contas c where c.compra_lancamento_id=original.id)
    or exists(select 1 from public.finance_account_reconciliation r where r.lancamento_id=original.id) then
   raise exception using errcode='42501',message='Só é possível mover gastos avulsos, sem vínculo com contas ou parcelas.';
 end if;
 if p_tipo_destino='pessoal' and p_origem<>original.user_id then
   shared_space:=p_origem;
   destination:=original.user_id;
 elsif p_tipo_destino='casal' and p_origem=actor and original.user_id=actor then
   select count(*),min(w.id::text)::uuid into share_count,shared_space
   from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
   where w.tipo='casal' and m.user_id=actor;
   if share_count<>1 then raise exception using errcode='42501',message='Não foi possível identificar um único espaço Casal.';end if;
   destination:=shared_space;
 else
   raise exception using errcode='42501',message='Escolha o outro espaço.';
 end if;
 perform 1 from public.workspaces w where w.id=shared_space and w.tipo='casal' for share;
 if not found then raise exception using errcode='42501',message='Espaço Casal indisponível.';end if;
 perform 1 from public.workspace_members m where m.workspace_id=shared_space and m.user_id=actor for share;
 if not found then raise exception using errcode='42501',message='Sem acesso a este espaço Casal.';end if;
 perform 1 from public.workspace_members m where m.workspace_id=shared_space and m.user_id=original.user_id for share;
 if not found then raise exception using errcode='42501',message='Quem lançou o gasto já não participa deste espaço Casal.';end if;

 previous_marker:=current_setting('finance.expense_moving',true);
 perform set_config('finance.expense_moving',original.id::text,true);
 update public.lancamentos set workspace_id=destination where id=original.id;
 perform set_config('finance.expense_moving',coalesce(previous_marker,''),true);
 if destination=original.user_id then
   update public.finance_change_history set hidden_after_space_move=true
     where workspace_id=shared_space and entity_type='expense' and entity_id=original.id and not hidden_after_space_move;
   delete from public.finance_notifications
     where workspace_id=shared_space and entity_type='expense' and entity_id=original.id;
 end if;
 insert into public.finance_change_history(workspace_id,personal_owner_id,couple_workspace_id,actor_id,actor_name,entity_type,entity_id,entity_month,record_label,operation,before_data,after_data)
 values(destination,case when destination=original.user_id then original.user_id end,
   case when destination=shared_space then shared_space end,actor,
   coalesce((select nome from public.workspace_members where workspace_id=shared_space and user_id=actor),'Titular'),
   'expense',original.id,to_char(original.data,'YYYY-MM'),'Gasto movido de espaço','update',null,null);
 return original.id;
end $$;
alter function finance_expense_move_private.move_one(uuid,uuid,text) owner to postgres;
revoke all on function finance_expense_move_private.move_one(uuid,uuid,text) from public, anon;
grant execute on function finance_expense_move_private.move_one(uuid,uuid,text) to authenticated;

drop trigger if exists finance_guard_expense_space_move on public.lancamentos;
drop function if exists public.finance_mover_lancamento(uuid,uuid,uuid);
create or replace function public.finance_mover_lancamento(p_id uuid,p_origem uuid,p_tipo_destino text)
returns uuid language sql security invoker set search_path to '' as $$
 select finance_expense_move_private.move_one(p_id,p_origem,p_tipo_destino)
$$;
revoke all on function public.finance_mover_lancamento(uuid,uuid,text) from public, anon;
grant execute on function public.finance_mover_lancamento(uuid,uuid,text) to authenticated;
