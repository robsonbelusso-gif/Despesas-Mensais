-- Recuperação atômica por 30 dias; snapshots privados e imutáveis para clientes.
create schema if not exists finance_recovery_private;
revoke all on schema finance_recovery_private from public,anon;
grant usage on schema finance_recovery_private to authenticated,service_role;
create table finance_recovery_private.items(
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null,
 actor_id uuid references auth.users(id) on delete cascade,
 entity_type text not null check(entity_type in ('lancamentos','contas','cartoes')),
 entity_id uuid not null, label text not null, snapshot jsonb not null,
 payments jsonb not null default '[]', reconciliations jsonb not null default '[]', models jsonb not null default '[]',
 deleted_at timestamptz not null default now(),restored_at timestamptz
);
alter table finance_recovery_private.items enable row level security;
revoke all on finance_recovery_private.items from public,anon,authenticated;
create index on finance_recovery_private.items(workspace_id,deleted_at desc);
create table finance_recovery_private.context(transaction_id xid8 primary key,actor_id uuid not null,account_id uuid not null);
alter table finance_recovery_private.context enable row level security;
revoke all on finance_recovery_private.context from public,anon,authenticated;
create function finance_recovery_private.restoring_account(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from finance_recovery_private.context where transaction_id=pg_current_xact_id() and actor_id=auth.uid() and account_id=p_id);
$$;
revoke all on function finance_recovery_private.restoring_account(uuid) from public,anon;
grant execute on function finance_recovery_private.restoring_account(uuid) to authenticated,service_role;
create function finance_recovery_private.capture_delete() returns trigger language plpgsql security definer set search_path='' as $$
declare r jsonb:=to_jsonb(old);ws uuid:=(r->>'workspace_id')::uuid;who uuid:=auth.uid();p jsonb:='[]';q jsonb:='[]';m jsonb:='[]';
begin
 if who is null then who:=(r->>'user_id')::uuid;end if;
 if tg_table_name='contas' then
  select coalesce(jsonb_agg(to_jsonb(x)),'[]') into p from public.contas_pagamentos x where conta_id=old.id;
  select coalesce(jsonb_agg(to_jsonb(x)),'[]') into q from public.finance_account_reconciliation x where conta_id=old.id;
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'arquivada',x.arquivada,'unificacao_revisar',x.unificacao_revisar)),'[]') into m from public.despesas_fixas x where conta_id=old.id and workspace_id=ws;
 end if;
 insert into finance_recovery_private.items(workspace_id,actor_id,entity_type,entity_id,label,snapshot,payments,reconciliations,models)
 values(ws,who,tg_table_name,old.id,left(coalesce(r->>'descricao',r->>'local',r->>'nome','Registro'),200),r,p,q,m);
 delete from finance_recovery_private.items where workspace_id=ws and deleted_at<now()-interval '30 days';
 return old;
end $$;
revoke all on function finance_recovery_private.capture_delete() from public,anon,authenticated;
create trigger finance_000_recovery before delete on public.contas for each row execute function finance_recovery_private.capture_delete();
create trigger finance_000_recovery before delete on public.lancamentos for each row execute function finance_recovery_private.capture_delete();
create trigger finance_000_recovery before delete on public.cartoes for each row execute function finance_recovery_private.capture_delete();
create function finance_recovery_private.list_items(p_workspace uuid) returns table(id uuid,entity_type text,label text,deleted_at timestamptz,expires_at timestamptz) language sql stable security definer set search_path='' as $$
 select i.id,i.entity_type,i.label,i.deleted_at,i.deleted_at+interval '30 days' from finance_recovery_private.items i
 where auth.uid() is not null and public.finance_access_allowed() and i.workspace_id=p_workspace
 and (p_workspace=auth.uid() or public.is_workspace_member(p_workspace))
 and (i.entity_type<>'lancamentos' or (i.snapshot->>'user_id')::uuid=auth.uid())
 and i.restored_at is null and i.deleted_at>=now()-interval '30 days'
 order by i.deleted_at desc,i.id limit 100;
$$;
revoke all on function finance_recovery_private.list_items(uuid) from public,anon;
grant execute on function finance_recovery_private.list_items(uuid) to authenticated;
create function public.finance_lixeira(p_workspace uuid) returns table(id uuid,entity_type text,label text,deleted_at timestamptz,expires_at timestamptz) language sql security invoker set search_path='' as $$select * from finance_recovery_private.list_items(p_workspace)$$;
revoke all on function public.finance_lixeira(uuid) from public,anon;
grant execute on function public.finance_lixeira(uuid) to authenticated;
create function finance_recovery_private.restore_item(p_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare i finance_recovery_private.items%rowtype;model jsonb;
begin
 if auth.uid() is null or not public.finance_access_allowed() then raise exception 'Entre na sua conta para recuperar.';end if;
 select * into i from finance_recovery_private.items where id=p_id for update;
 if not found or i.restored_at is not null or i.deleted_at<now()-interval '30 days' then raise exception 'Item indisponível ou já recuperado. Atualize a lixeira.';end if;
 if i.workspace_id<>auth.uid() then
  perform 1 from public.workspace_members where workspace_id=i.workspace_id and user_id=auth.uid() for share;
  if not found then raise exception 'Espaço indisponível.';end if;
 end if;
 if i.entity_type='lancamentos' then
  if (i.snapshot->>'user_id')::uuid<>auth.uid() or coalesce((i.snapshot->>'historico')::boolean,false) then raise exception 'Este lançamento não pode ser recuperado por esta conta.';end if;
  insert into public.lancamentos select * from jsonb_populate_record(null::public.lancamentos,i.snapshot);
 elsif i.entity_type='cartoes' then
  if exists(select 1 from public.cartoes c where c.workspace_id=i.workspace_id and lower(btrim(c.nome))=lower(btrim(i.snapshot->>'nome'))) then raise exception 'Já existe cartão/conta com esse nome. Confira antes de recuperar.';end if;
  insert into public.cartoes select * from jsonb_populate_record(null::public.cartoes,i.snapshot);
 elsif i.entity_type='contas' then
  insert into public.contas select * from jsonb_populate_record(null::public.contas,i.snapshot);
  insert into finance_recovery_private.context values(pg_current_xact_id(),auth.uid(),i.entity_id);
  insert into public.contas_pagamentos select * from jsonb_populate_recordset(null::public.contas_pagamentos,i.payments);
  delete from finance_recovery_private.context where transaction_id=pg_current_xact_id();
  -- Não reativa correspondências para um gasto que já deixou de existir.
  insert into public.finance_account_reconciliation select r.* from jsonb_populate_recordset(null::public.finance_account_reconciliation,i.reconciliations) r where r.lancamento_id is null or exists(select 1 from public.lancamentos t where t.id=r.lancamento_id and t.workspace_id=i.workspace_id);
  for model in select * from jsonb_array_elements(i.models) loop
   update public.despesas_fixas set conta_id=i.entity_id,arquivada=(model->>'arquivada')::boolean,unificacao_revisar=(model->>'unificacao_revisar')::boolean
   where id=(model->>'id')::uuid and workspace_id=i.workspace_id and conta_id is null and arquivada=true;
  end loop;
 else raise exception 'Tipo indisponível.';end if;
 update finance_recovery_private.items set restored_at=now() where id=p_id;
end $$;
revoke all on function finance_recovery_private.restore_item(uuid) from public,anon;
grant execute on function finance_recovery_private.restore_item(uuid) to authenticated;
create function public.finance_recuperar_exclusao(p_id uuid) returns void language sql security invoker set search_path='' as $$select finance_recovery_private.restore_item(p_id)$$;
revoke all on function public.finance_recuperar_exclusao(uuid) from public,anon;
grant execute on function public.finance_recuperar_exclusao(uuid) to authenticated;
CREATE OR REPLACE FUNCTION public.finance_snapshot_conta_paga()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare c public.contas%rowtype;
begin
 if finance_recovery_private.restoring_account(new.conta_id) then return new;end if;
 if tg_op='UPDATE' then
  new.valor_pago:=old.valor_pago;new.descricao_paga:=old.descricao_paga;new.classe_paga:=old.classe_paga;new.categoria_gasto_paga:=old.categoria_gasto_paga;new.pagamento_registrado:=old.pagamento_registrado;new.banco_registrado:=old.banco_registrado;new.split_user_id_pago:=old.split_user_id_pago;new.split_pct_pago:=old.split_pct_pago;new.forma_registrada:=old.forma_registrada;new.conta_registrada:=old.conta_registrada;return new;
 end if;
 if new.mes!~'^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Mês inválido';end if;
 select * into c from public.contas where id=new.conta_id;if not found then raise exception 'Conta indisponível';end if;
 new.valor_pago:=public.finance_valor_conta_mes(c,new.mes);new.descricao_paga:=c.descricao;new.classe_paga:=c.classe;new.categoria_gasto_paga:=c.categoria_gasto;new.pagamento_registrado:=c.conta_pagamento;new.banco_registrado:=c.banco;new.split_user_id_pago:=c.split_user_id;new.split_pct_pago:=c.split_pct;new.forma_registrada:=c.forma_pagamento;new.conta_registrada:=c.conta_pagamento;return new;
end $function$

