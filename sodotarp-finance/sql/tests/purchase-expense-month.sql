-- Run inside BEGIN/ROLLBACK as authenticated with an existing test session.
-- Only synthetic records are created, and all writes must be rolled back.
do $$
declare
  account_id uuid := gen_random_uuid();
  expense_id uuid;
  before_count bigint;
  after_count bigint;
  m text;
begin
  if auth.uid() is null then raise exception 'Authenticated test session required'; end if;
  select count(*) into before_count from public.lancamentos;
  insert into public.contas(id,workspace_id,user_id,descricao,classe,categoria,
    dia_vencimento,valor_total,parcelas,parcelas_total,valor_parcela,inicio_mes,data_gasto,categoria_gasto)
  values(account_id,auth.uid(),auth.uid(),'__Teste compra mensal__','Extra','Parcelado',10,
    180,3,3,60,'2027-01','2026-12-13','Outros')
  returning compra_lancamento_id into expense_id;
  if expense_id is null then raise exception 'Missing linked expense'; end if;
  if not exists(select 1 from public.lancamentos where id=expense_id and data='2026-12-13'
    and valor=180 and workspace_id=auth.uid() and user_id=auth.uid()) then
    raise exception 'Wrong expense date, amount or owner';
  end if;
  -- An unrelated edit must not create a second purchase.
  update public.contas set banco='Banco de teste' where id=account_id;
  select count(*) into after_count from public.lancamentos;
  if after_count <> before_count+1 then raise exception 'Duplicate expense'; end if;
  foreach m in array array['2027-01','2027-02','2027-03'] loop
    perform public.finance_baixa_conta(account_id,m,false);
  end loop;
  if (select count(*) from public.contas_pagamentos where conta_id=account_id)<>3 then
    raise exception 'Wrong installment payments';
  end if;
  select count(*) into after_count from public.lancamentos;
  if after_count <> before_count+1 then raise exception 'Payments created duplicate expenses'; end if;
  -- Payment undo does not remove the purchase.
  perform public.finance_baixa_conta(account_id,'2027-03',true);
  if not exists(select 1 from public.lancamentos where id=expense_id) then
    raise exception 'Undo removed purchase';
  end if;
  -- A failed account save must not leave an orphan purchase.
  begin
    insert into public.contas(workspace_id,user_id,descricao,classe,categoria,
      dia_vencimento,valor_total,parcelas,parcelas_total,valor_parcela,inicio_mes,data_gasto)
    values(auth.uid(),auth.uid(),'__Teste falha atomica__','Extra','Parcelado',99,
      180,3,3,60,'2027-01','2026-12-13');
    raise exception 'Invalid due day accepted';
  exception when check_violation then null;
  end;
  if exists(select 1 from public.lancamentos where local='__Teste falha atomica__') then
    raise exception 'Orphan expense after failed save';
  end if;
  -- A linked expense cannot be removed before its schedule.
  begin
    delete from public.lancamentos where id=expense_id;
    raise exception 'Linked purchase was deleted';
  exception when foreign_key_violation then null;
  end;
  delete from public.contas where id=account_id;
  if not exists(select 1 from public.lancamentos where id=expense_id) then
    raise exception 'Deleting schedule removed original expense';
  end if;
  -- Recreating a schedule can explicitly reuse the preserved purchase.
  insert into public.contas(id,workspace_id,user_id,descricao,classe,categoria,
    dia_vencimento,valor_total,parcelas,parcelas_total,valor_parcela,inicio_mes,data_gasto,compra_lancamento_id)
  values(account_id,auth.uid(),auth.uid(),'__Teste compra mensal__','Extra','Parcelado',10,
    180,3,3,60,'2027-01','2026-12-13',expense_id);
  select count(*) into after_count from public.lancamentos;
  if after_count <> before_count+1 then raise exception 'Recreated schedule duplicated purchase'; end if;
end;
$$;
