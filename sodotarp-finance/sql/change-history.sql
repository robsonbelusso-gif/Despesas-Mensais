-- Histórico de alterações futuras, limitado a 180 dias, sem serviço externo.
create schema if not exists finance_audit_private;
revoke all on schema finance_audit_private from public,anon,authenticated;
create table public.finance_change_history (
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null,
 personal_owner_id uuid references auth.users(id) on delete cascade,
 couple_workspace_id uuid references public.workspaces(id) on delete cascade,
 actor_id uuid references auth.users(id) on delete set null,actor_name text not null,
 entity_type text not null check(entity_type in ('expense','account','card','payment')),
 entity_id uuid not null,entity_month text,record_label text not null,
 operation text not null check(operation in ('create','update','delete')),
 before_data jsonb,after_data jsonb,created_at timestamptz not null default now(),
 check ((personal_owner_id is not null and personal_owner_id=workspace_id and couple_workspace_id is null) or (couple_workspace_id is not null and couple_workspace_id=workspace_id and personal_owner_id is null))
);
alter table public.finance_change_history enable row level security;
create index finance_change_history_workspace_time on public.finance_change_history(workspace_id,created_at desc,id desc);
create index finance_change_history_entity on public.finance_change_history(workspace_id,entity_type,entity_id,created_at desc);
revoke all on public.finance_change_history from public,anon,authenticated;
grant select on public.finance_change_history to authenticated;
create policy finance_history_read on public.finance_change_history for select to authenticated
 using (created_at>=now()-interval '180 days' and (select public.finance_access_allowed()) and ((personal_owner_id=(select auth.uid()) and workspace_id=(select auth.uid())) or (couple_workspace_id=workspace_id and public.is_workspace_member(workspace_id))));

create function finance_audit_private.capture_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare old_row jsonb;new_row jsonb;r jsonb;ws uuid;actor uuid:=auth.uid();personal uuid;couple uuid;kind text;entity uuid;month text;label text;fields text[];before_values jsonb;after_values jsonb;actor_label text;account_user uuid;
begin
 if tg_op<>'INSERT' then old_row:=to_jsonb(old);end if;
 if tg_op<>'DELETE' then new_row:=to_jsonb(new);end if;
 r:=coalesce(new_row,old_row);
 if tg_table_name='contas_pagamentos' then
  kind:='payment';entity:=(r->>'conta_id')::uuid;month:=r->>'mes';
  select workspace_id,descricao,user_id into ws,label,account_user from public.contas where id=entity;
  fields:=array['mes','valor_pago','descricao_paga','forma_registrada','conta_registrada'];
 else
  ws:=(r->>'workspace_id')::uuid;entity:=(r->>'id')::uuid;
  if tg_table_name='contas' then kind:='account';label:=r->>'descricao';fields:=array['descricao','classe','categoria','categoria_gasto','conta_pagamento','banco','forma_pagamento','dia_vencimento','valor_total','valor_parcela','parcelas_total','parcelas','inicio_mes','data_gasto','ativa','split_pct'];
  elsif tg_table_name='cartoes' then kind:='card';label:=r->>'nome';fields:=array['nome','banco','pessoa','fechamento_dia','vencimento_dia'];
  else kind:='expense';label:=r->>'local';fields:=array['local','valor','data','pessoa','categoria','pagamento','cartao','kind'];end if;
 end if;
 if ws is null then return coalesce(new,old);end if;
 select id into personal from auth.users where id=ws;
 if personal is null then select id into couple from public.workspaces where id=ws;end if;
 if personal is null and couple is null then return coalesce(new,old);end if;
 if actor is null and auth.jwt()->>'role'='service_role' then
  actor:=nullif(current_setting('finance.audit_actor',true),'')::uuid;
  if actor is null and kind<>'payment' then actor:=(r->>'user_id')::uuid;end if;
 end if;
 if actor is not null and not exists(select 1 from auth.users where id=actor) then actor:=null;end if;
 if actor is not null then
  select nullif(btrim(nome),'') into actor_label from public.workspace_members where workspace_id=ws and user_id=actor;
  if actor_label is null then select coalesce(nullif(raw_user_meta_data->>'nome',''),split_part(email,'@',1)) into actor_label from auth.users where id=actor;end if;
 end if;
 select jsonb_object_agg(key,value) into before_values from jsonb_each(coalesce(old_row,'{}'::jsonb)) where key=any(fields);
 select jsonb_object_agg(key,value) into after_values from jsonb_each(coalesce(new_row,'{}'::jsonb)) where key=any(fields);
 if tg_op='UPDATE' then
  select jsonb_object_agg(key,value) into before_values from jsonb_each(coalesce(before_values,'{}')) where value is distinct from after_values->key;
  select jsonb_object_agg(key,value) into after_values from jsonb_each(coalesce(after_values,'{}')) where key in(select jsonb_object_keys(coalesce(before_values,'{}')));
  if before_values is null and after_values is null then return new;end if;
 end if;
 insert into public.finance_change_history(workspace_id,personal_owner_id,couple_workspace_id,actor_id,actor_name,entity_type,entity_id,entity_month,record_label,operation,before_data,after_data)
 values(ws,personal,couple,actor,coalesce(actor_label,'Sistema / Bot'),kind,entity,month,left(coalesce(label,'Registro'),200),case tg_op when 'INSERT' then 'create' when 'DELETE' then 'delete' else 'update' end,before_values,after_values);
 delete from public.finance_change_history where workspace_id=ws and created_at<now()-interval '180 days';
 return coalesce(new,old);
end $$;
revoke all on function finance_audit_private.capture_change() from public,anon,authenticated;
create trigger finance_history_expense after insert or update or delete on public.lancamentos for each row execute function finance_audit_private.capture_change();
create trigger finance_history_account after insert or update or delete on public.contas for each row execute function finance_audit_private.capture_change();
create trigger finance_history_card after insert or update or delete on public.cartoes for each row execute function finance_audit_private.capture_change();
create trigger finance_history_payment after insert or update or delete on public.contas_pagamentos for each row execute function finance_audit_private.capture_change();
-- Service-role do Bot informa o autor validado no RPC de baixa.
create or replace function public.finance_baixa_conta(p_conta uuid,p_mes text,p_desfazer boolean default false,p_user uuid default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.contas%rowtype;u uuid:=auth.uid();n integer;left_n integer;end_month text;
begin
 if current_user='service_role' then u:=p_user;if u is null or not public.finance_service_access(u) then raise exception 'Sem acesso';end if;
 elsif u is null or not public.finance_access_allowed() then raise exception 'Sem acesso';end if;
 if p_mes is null or p_mes!~'^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Mês inválido';end if;
 select * into c from public.contas where id=p_conta for update;
 if not found or not(c.workspace_id=u or exists(select 1 from public.workspace_members m where m.workspace_id=c.workspace_id and m.user_id=u)) then raise exception 'Conta indisponível';end if;
 perform set_config('finance.audit_actor',u::text,true);
 if p_desfazer then
  delete from public.contas_pagamentos where conta_id=p_conta and mes=p_mes;
  if not found then return jsonb_build_object('conta',to_jsonb(c),'alterou',false);end if;
 else
  if exists(select 1 from public.contas_pagamentos where conta_id=p_conta and mes=p_mes) then return jsonb_build_object('conta',to_jsonb(c),'alterou',false);end if;
  if c.ativa=false or p_mes<c.inicio_mes then raise exception 'Conta fora do período';end if;
  if c.categoria='Parcelado' then
   end_month:=to_char(to_date(c.inicio_mes||'-01','YYYY-MM-DD')+make_interval(months=>greatest(1,c.parcelas_total)-1),'YYYY-MM');
   if p_mes>end_month then raise exception 'Mês fora do parcelamento';end if;
  elsif c.classe<>'Fixa' and p_mes<>c.inicio_mes then raise exception 'Conta de pagamento único: confira o mês';end if;
  insert into public.contas_pagamentos(conta_id,mes) values(p_conta,p_mes);
 end if;
 if c.categoria='Parcelado' then
  select count(*)::int into n from public.contas_pagamentos where conta_id=p_conta;
  left_n:=greatest(0,c.parcelas_total-n);
  update public.contas set parcelas=greatest(1,left_n),ativa=(left_n>0) where id=p_conta returning * into c;
 elsif c.classe<>'Fixa' then update public.contas set ativa=p_desfazer where id=p_conta returning * into c;end if;
 return jsonb_build_object('conta',to_jsonb(c),'alterou',true);
end $$;
