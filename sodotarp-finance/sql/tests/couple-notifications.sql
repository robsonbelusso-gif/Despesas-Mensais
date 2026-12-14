-- Fixture settings: finance_test.actor, finance_test.peer, finance_test.workspace.
-- Run in BEGIN/ROLLBACK with an existing consenting Casal. No test data persists.
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('finance_test.actor'),'role','authenticated')::text,true);
do $$
declare
  actor uuid:=auth.uid();
  workspace uuid:=current_setting('finance_test.workspace')::uuid;
  expense uuid:=gen_random_uuid();
  account uuid:=gen_random_uuid();
  start_month text:=to_char(timezone('America/Sao_Paulo',now())+interval '1 month','YYYY-MM');
begin
  insert into public.lancamentos(id,workspace_id,user_id,data,hora,pessoa,origem,pagamento,local,valor,cartao,categoria,kind,historico)
  values(expense,workspace,actor,current_date,'','Teste','App','Pix','__Aviso teste despesa__',10,'Não se aplica','Outros','expense',false);
  perform set_config('finance_test.expense',expense::text,true);
  -- Private records and historical imports never notify the partner.
  insert into public.lancamentos(workspace_id,user_id,data,hora,pessoa,origem,pagamento,local,valor,cartao,categoria,kind,historico)
  values(actor,actor,current_date,'','Teste','App','Pix','__Aviso teste pessoal__',10,'Não se aplica','Outros','expense',false),
    (workspace,actor,current_date,'','Teste','Importação','Pix','__Aviso teste histórico__',10,'Não se aplica','Outros','expense',true);
  insert into public.contas(id,workspace_id,user_id,descricao,classe,categoria,dia_vencimento,valor_total,parcelas,parcelas_total,valor_parcela,inicio_mes,data_gasto,categoria_gasto)
  values(account,workspace,actor,'__Aviso teste compra__','Extra','Parcelado',10,30,3,3,10,start_month,current_date,'Outros');
  perform set_config('finance_test.account',account::text,true);
  if exists(select 1 from public.finance_notifications where entity_id in (expense,account)) then
    raise exception 'Author can read partner notifications';
  end if;
  if has_table_privilege('authenticated','public.finance_notifications','insert')
    or has_column_privilege('authenticated','public.finance_notifications','record_label','update') then
    raise exception 'Inbox exposes unauthorized writes';
  end if;
end $$;

select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('finance_test.peer'),'role','authenticated')::text,true);
do $$
declare
  expense uuid:=current_setting('finance_test.expense')::uuid;
  account uuid:=current_setting('finance_test.account')::uuid;
  reverse_expense uuid:=gen_random_uuid();
begin
  if (select count(*) from public.finance_notifications where entity_id=expense and read_at is null)<>1 then
    raise exception 'Partner did not receive exactly one unread expense';
  end if;
  if (select count(*) from public.finance_notifications where record_label='__Aviso teste compra__')<>1 then
    raise exception 'Purchase and schedule generated duplicate notifications';
  end if;
  if exists(select 1 from public.finance_notifications where record_label in ('__Aviso teste pessoal__','__Aviso teste histórico__')) then
    raise exception 'Private/history notification leaked';
  end if;
  update public.finance_notifications set read_at=now() where entity_id=expense;
  if exists(select 1 from public.finance_notifications where entity_id=expense and read_at is null) then
    raise exception 'Read state was not saved';
  end if;
  insert into public.lancamentos(id,workspace_id,user_id,data,hora,pessoa,origem,pagamento,local,valor,cartao,categoria,kind,historico)
  values(reverse_expense,current_setting('finance_test.workspace')::uuid,auth.uid(),current_date,'','Teste','App','Pix','__Aviso teste sentido inverso__',10,'Não se aplica','Outros','expense',false);
  perform set_config('finance_test.reverse_expense',reverse_expense::text,true);
end $$;

select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('finance_test.actor'),'role','authenticated')::text,true);
do $$ begin
  if (select count(*) from public.finance_notifications where entity_id=current_setting('finance_test.reverse_expense')::uuid)<>1 then
    raise exception 'Reverse-direction notification failed';
  end if;
end $$;

-- The Telegram Bot uses service_role, so its explicit user_id/created_by is the author.
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare
  actor uuid:=current_setting('finance_test.actor')::uuid;
  workspace uuid:=current_setting('finance_test.workspace')::uuid;
  expense uuid:=gen_random_uuid();
  account uuid;
begin
  insert into public.lancamentos(id,workspace_id,user_id,data,hora,pessoa,origem,pagamento,local,valor,cartao,categoria,kind,historico)
  values(expense,workspace,actor,current_date,'','Teste','Telegram','Pix','__Aviso teste Bot__',10,'Não se aplica','Outros','expense',false);
  if (select count(*) from public.finance_notifications where entity_id=expense and recipient_id=current_setting('finance_test.peer')::uuid)<>1 then
    raise exception 'Bot expense notification failed';
  end if;
  insert into public.despesas_fixas(id,workspace_id,created_by,descricao,valor,categoria,dia,tipo)
  values(gen_random_uuid(),workspace,actor,'__Aviso teste conta Bot__',10,'Outros',10,'fixa') returning conta_id into account;
  if (select count(*) from public.finance_notifications where entity_id=account and recipient_id=current_setting('finance_test.peer')::uuid)<>1 then
    raise exception 'Bot account author was not preserved';
  end if;
  if exists(select 1 from public.finance_notifications where record_label like '__Aviso teste%' and recipient_id=actor and actor_id=actor) then
    raise exception 'Author received own notification';
  end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
do $$ begin
  if exists(select 1 from public.finance_notifications) then raise exception 'Unrelated user saw inbox'; end if;
end $$;
