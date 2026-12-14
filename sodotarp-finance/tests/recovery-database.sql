-- Executar em transação com finance.test_actor e finance.test_other definidos pelo operador.
-- Todos os registros de teste são removidos pelo ROLLBACK.
begin;
select set_config('request.jwt.claim.sub',current_setting('finance.test_actor'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('finance.test_actor'),'role','authenticated')::text,true);
create temporary table recovery_fixture(kind text,id uuid,data jsonb);
grant all on recovery_fixture to authenticated;
insert into recovery_fixture values('account',gen_random_uuid(),null),('expense',gen_random_uuid(),null),('card',gen_random_uuid(),null);
set local role authenticated;
insert into public.lancamentos(id,workspace_id,user_id,data,pessoa,origem,pagamento,local,valor,cartao,categoria,kind,historico)
select id,auth.uid(),auth.uid(),'2026-12-14','Teste','App','Pix','__RECOVERY_TEST_EXPENSE__',12,'','Outros','expense',false from recovery_fixture where kind='expense';
insert into public.cartoes(id,workspace_id,user_id,nome,banco,pessoa) select id,auth.uid(),auth.uid(),'__RECOVERY_TEST_CARD__','Teste','Teste' from recovery_fixture where kind='card';
insert into public.contas(id,workspace_id,user_id,descricao,classe,categoria,dia_vencimento,valor_total,parcelas,parcelas_total,valor_parcela,inicio_mes,ativa,forma_pagamento,banco,conta_pagamento)
select id,auth.uid(),auth.uid(),'__RECOVERY_TEST_ACCOUNT__','Extra','Parcelado',31,100,3,3,33.33,'2027-01',true,'Pix','Banco original','Conta original' from recovery_fixture where kind='account';
insert into public.contas_pagamentos(conta_id,mes) select id,'2027-01' from recovery_fixture where kind='account';
update recovery_fixture set data=(select to_jsonb(p) from public.contas_pagamentos p where p.conta_id=recovery_fixture.id) where kind='account';
update public.contas set descricao='__RECOVERY_TEST_ACCOUNT_CHANGED__',banco='Banco novo' where id=(select id from recovery_fixture where kind='account');
delete from public.contas where id=(select id from recovery_fixture where kind='account');
delete from public.lancamentos where id=(select id from recovery_fixture where kind='expense');
delete from public.cartoes where id=(select id from recovery_fixture where kind='card');
insert into recovery_fixture select 'trash-'||entity_type,id,null from public.finance_lixeira(auth.uid()) where label like '__RECOVERY_TEST_%';
reset role;
select set_config('request.jwt.claim.sub',current_setting('finance.test_other'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('finance.test_other'),'role','authenticated')::text,true);
set local role authenticated;
do $$begin
 if exists(select 1 from public.finance_lixeira(current_setting('finance.test_actor')::uuid)) then raise exception 'ISOLATION FAILED';end if;
 begin
  perform public.finance_recuperar_exclusao((select id from recovery_fixture where kind='trash-cartoes'));
  raise exception 'UNAUTHORIZED RESTORE SUCCEEDED';
 exception when raise_exception then
  if sqlerrm='UNAUTHORIZED RESTORE SUCCEEDED' then raise;end if;
 end;
 begin
  perform 1 from finance_recovery_private.items;
  raise exception 'SNAPSHOT ACCESS SUCCEEDED';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
select set_config('request.jwt.claim.sub',current_setting('finance.test_actor'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('finance.test_actor'),'role','authenticated')::text,true);
set local role authenticated;
select public.finance_recuperar_exclusao(id) from recovery_fixture where kind like 'trash-%';
do $$begin
 if not exists(select 1 from public.contas_pagamentos p join recovery_fixture f on f.id=p.conta_id where f.kind='account' and to_jsonb(p)=f.data) then raise exception 'PAYMENT SNAPSHOT CHANGED';end if;
 if not exists(select 1 from public.lancamentos where id=(select id from recovery_fixture where kind='expense')) then raise exception 'EXPENSE NOT RESTORED';end if;
 if not exists(select 1 from public.cartoes where id=(select id from recovery_fixture where kind='card')) then raise exception 'CARD NOT RESTORED';end if;
 begin
  perform public.finance_recuperar_exclusao((select id from recovery_fixture where kind='trash-cartoes'));
  raise exception 'DOUBLE RESTORE SUCCEEDED';
 exception when raise_exception then if sqlerrm='DOUBLE RESTORE SUCCEEDED' then raise;end if;end;
end $$;
reset role;
do $$begin
 if exists(select 1 from finance_recovery_private.context) then raise exception 'RESTORE CONTEXT LEAK';end if;
end $$;

-- Espaço Casal isolado; a revogação não toca nenhuma participação real.
insert into recovery_fixture values('workspace',gen_random_uuid(),null),('shared-card',gen_random_uuid(),null),('expired-card',gen_random_uuid(),null);
insert into public.workspaces(id,nome,tipo,codigo_convite,created_by) select id,'__RECOVERY_TEST_WORKSPACE__','casal',replace(gen_random_uuid()::text,'-',''),current_setting('finance.test_actor')::uuid from recovery_fixture where kind='workspace';
insert into public.workspace_members(workspace_id,user_id,papel,nome) select id,current_setting('finance.test_actor')::uuid,'membro','A' from recovery_fixture where kind='workspace';
insert into public.workspace_members(workspace_id,user_id,papel,nome) select id,current_setting('finance.test_other')::uuid,'membro','B' from recovery_fixture where kind='workspace';
set local role authenticated;
insert into public.cartoes(id,workspace_id,user_id,nome,banco,pessoa) select id,(select id from recovery_fixture where kind='workspace'),auth.uid(),'__RECOVERY_TEST_SHARED_CARD__','Teste','A' from recovery_fixture where kind='shared-card';
delete from public.cartoes where id=(select id from recovery_fixture where kind='shared-card');
insert into recovery_fixture select 'trash-shared',id,null from public.finance_lixeira((select id from recovery_fixture where kind='workspace')) where label='__RECOVERY_TEST_SHARED_CARD__';
reset role;
delete from public.workspace_members where workspace_id=(select id from recovery_fixture where kind='workspace') and user_id=current_setting('finance.test_other')::uuid;
select set_config('request.jwt.claim.sub',current_setting('finance.test_other'),true);
set local role authenticated;
do $$begin
 if exists(select 1 from public.finance_lixeira((select id from recovery_fixture where kind='workspace'))) then raise exception 'REVOKED MEMBER CAN LIST';end if;
 begin
  perform public.finance_recuperar_exclusao((select id from recovery_fixture where kind='trash-shared'));
  raise exception 'REVOKED MEMBER RESTORED';
 exception when raise_exception then if sqlerrm='REVOKED MEMBER RESTORED' then raise;end if;end;
end $$;
reset role;
select set_config('request.jwt.claim.sub',current_setting('finance.test_actor'),true);
set local role authenticated;
select public.finance_recuperar_exclusao(id) from recovery_fixture where kind='trash-shared';
insert into public.cartoes(id,workspace_id,user_id,nome,banco,pessoa) select id,auth.uid(),auth.uid(),'__RECOVERY_TEST_EXPIRED__','Teste','A' from recovery_fixture where kind='expired-card';
delete from public.cartoes where id=(select id from recovery_fixture where kind='expired-card');
insert into recovery_fixture select 'trash-expired',id,null from public.finance_lixeira(auth.uid()) where label='__RECOVERY_TEST_EXPIRED__';
reset role;
update finance_recovery_private.items set deleted_at=now()-interval '31 days' where id=(select id from recovery_fixture where kind='trash-expired');
set local role authenticated;
do $$begin
 if exists(select 1 from public.finance_lixeira(auth.uid()) where id=(select id from recovery_fixture where kind='trash-expired')) then raise exception 'EXPIRED ITEM VISIBLE';end if;
 begin
  perform public.finance_recuperar_exclusao((select id from recovery_fixture where kind='trash-expired'));
  raise exception 'EXPIRED RESTORE SUCCEEDED';
 exception when raise_exception then if sqlerrm='EXPIRED RESTORE SUCCEEDED' then raise;end if;end;
end $$;
reset role;
select 'PASS: recuperação atômica, snapshots exatos, isolamento Pessoal/Casal, membro revogado, prazo de 30 dias e recuperação única' as result;
rollback;
