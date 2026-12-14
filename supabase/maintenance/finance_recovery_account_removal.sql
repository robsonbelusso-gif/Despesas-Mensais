create or replace function finance_recovery_private.capture_delete() returns trigger language plpgsql security definer set search_path='' as $$
declare r jsonb:=to_jsonb(old);ws uuid:=(r->>'workspace_id')::uuid;who uuid:=auth.uid();p jsonb:='[]';q jsonb:='[]';m jsonb:='[]';
begin
 -- Exclusão definitiva de usuário/espaço não deve recriar seus dados na lixeira.
 if not exists(select 1 from auth.users where id=ws) and not exists(select 1 from public.workspaces where id=ws) then return old;end if;
 if (r->>'user_id') is not null and not exists(select 1 from auth.users where id=(r->>'user_id')::uuid) then return old;end if;
 if who is not null and not exists(select 1 from auth.users where id=who) then return old;end if;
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

