-- Only synthetic rows, run in local single-user cluster. No project credentials.
do $$
declare a uuid:='00000000-0000-4000-8000-000000000001'; b uuid:='00000000-0000-4000-8000-000000000002'; w uuid:='00000000-0000-4000-8000-000000000010';
 t bigint:=floor(extract(epoch from clock_timestamp())); daystamp timestamptz:='2027-01-31 11:00:00+00'; token uuid; n integer; v numeric;
begin
 if has_function_privilege('authenticated','public.finance_bill_reminder_claim(uuid,timestamptz)','execute') or has_function_privilege('anon','public.finance_bill_reminder_payload(uuid,timestamptz)','execute') or not has_function_privilege('service_role','public.finance_bill_reminder_claim(uuid,timestamptz)','execute') then raise exception 'RPC grants wrong';end if;
 if has_table_privilege('authenticated','finance_bill_reminders_private.consent','select') or has_table_privilege('service_role','finance_bill_reminders_private.outbox','update') then raise exception 'private grant';end if;
 if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='finance_bill_reminders_private' and c.relrowsecurity and c.relkind='r')<>3 then raise exception 'RLS missing';end if;
 insert into auth.users(id) values(a),(b);
 insert into workspaces values(w,'casal');
 insert into workspace_members values(w,a),(w,b);
 insert into telegram_links values(a,123),(b,456);
 insert into contas(id,workspace_id,descricao,valor_parcela,valor_total,inicio_mes,dia_vencimento) values
 ('00000000-0000-4000-8000-000000000101',a,'Pessoal A',100,100,'2027-01',31),
 ('00000000-0000-4000-8000-000000000102',a,'Paga A',30,30,'2027-01',31),
 ('00000000-0000-4000-8000-000000000103',b,'Pessoal B',500,500,'2027-01',31);
 insert into contas_pagamentos values('00000000-0000-4000-8000-000000000102','2027-01');
 insert into contas(id,workspace_id,descricao,categoria,classe,valor_parcela,valor_total,inicio_mes,dia_vencimento,parcelas_total,parcelas)
 values('00000000-0000-4000-8000-000000000104',w,'Parcela compartilhada','Parcelado','Extra',33.33,100,'2026-11',31,3,1);
 if public.finance_bill_reminder_set(a,b,'pessoal',123,true,true,true,t,10) then raise exception 'wrong scope';end if;
 if not public.finance_bill_reminder_set(a,a,'pessoal',123,true,false,false,t,10) then raise exception 'valid opt-in rejected';end if;
 if not public.finance_bill_reminder_set(a,w,'casal',123,true,false,false,t,11) then raise exception 'valid shared opt-in rejected';end if;
 if public.finance_bill_reminder_set(a,w,'casal',123,true,false,false,t,11) then raise exception 'replay accepted';end if;
 select c.claim_token into token from public.finance_bill_reminder_claim(a,daystamp) c;
 if token is null or exists(select 1 from public.finance_bill_reminder_claim(a,daystamp)) then raise exception 'claim duplicated';end if;
 -- Shared amount correct and own paid row omitted; other user's personal row never included.
 select count(*),max(value) filter(where name='Parcela compartilhada') into n,v from public.finance_bill_reminder_payload(token,daystamp);
 if n<>2 or v<>33.34 then raise exception 'bad payload n=%, v=%',n,v;end if;
 if exists(select 1 from public.finance_bill_reminder_payload(token,daystamp)) then raise exception 'payload duplicated';end if;
 if not public.finance_bill_reminder_finish(token,'uncertain',daystamp) or exists(select 1 from public.finance_bill_reminder_claim(a,daystamp)) then raise exception 'retry after uncertain';end if;
 update workspaces set tipo='familia' where id=w;update workspaces set tipo='casal' where id=w;
 if exists(select 1 from finance_bill_reminders_private.consent where user_id=a and workspace_id=w and enabled) then raise exception 'workspace resurrection';end if;
 update telegram_links set chat_id=789 where user_id=a;update telegram_links set chat_id=123 where user_id=a;
 if exists(select 1 from finance_bill_reminders_private.consent where user_id=a and enabled) then raise exception 'relink resurrected';end if;
 raise notice 'PASS native PostgreSQL 17.12 synthetic: ACL/RLS, actor scope, opt-in, replay, one claim + payload, paid/other person excluded, final cents, no retry, workspace and link revocation';
end;$$;
