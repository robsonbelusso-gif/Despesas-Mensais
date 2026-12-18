-- Configuração independente da classe e dos valores históricos da conta.
alter table public.contas
 add column recorrencia_variavel_desde text,
 add column valores_mensais jsonb not null default '{}'::jsonb,
 add constraint contas_vigencia_variavel_valida check (
  recorrencia_variavel_desde is null or (categoria='Única' and classe<>'Fixa' and recorrencia_variavel_desde ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
   and inicio_mes is not null and recorrencia_variavel_desde>=inicio_mes)
 ),
 add constraint contas_valores_mensais_objeto check (jsonb_typeof(valores_mensais)='object' and octet_length(valores_mensais::text)<=100000);

CREATE OR REPLACE FUNCTION public.finance_valor_conta_mes(p_conta contas, p_mes text)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare n integer:=greatest(1,coalesce(p_conta.parcelas_total,p_conta.parcelas));i integer;v numeric:=p_conta.valor_parcela;
begin
 if p_conta.recorrencia_variavel_desde is not null and p_mes>=p_conta.recorrencia_variavel_desde then
  if jsonb_typeof(p_conta.valores_mensais->p_mes)<>'number' or not (p_conta.valores_mensais ? p_mes) then return null;end if;
  v:=(p_conta.valores_mensais->>p_mes)::numeric;
  if v<=0 or v>999999999.99 or v<>round(v,2) then return null;end if;
  return v;
 end if;
 if p_conta.categoria<>'Parcelado' or p_conta.inicio_mes is null then return v;end if;
 i:=(substring(p_mes,1,4)::int-substring(p_conta.inicio_mes,1,4)::int)*12+substring(p_mes,6,2)::int-substring(p_conta.inicio_mes,6,2)::int;
 if i=n-1 and abs(p_conta.valor_total-v*n)<=n*0.01 then return p_conta.valor_total-v*(n-1);end if;
 return v;
end $function$;


CREATE OR REPLACE FUNCTION public.finance_total_contas_mes(p_workspace uuid, p_mes text)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select coalesce(sum(coalesce(p.valor_pago,public.finance_valor_conta_mes(c,p_mes))),0)
from public.contas c left join public.contas_pagamentos p on p.conta_id=c.id and p.mes=p_mes
where c.workspace_id=p_workspace and (p.conta_id is not null or
 (c.ativa is distinct from false and p_mes>=c.inicio_mes and
  (case when c.categoria='Parcelado' then p_mes<=to_char(to_date(c.inicio_mes||'-01','YYYY-MM-DD')+make_interval(months=>greatest(1,c.parcelas_total)-1),'YYYY-MM')
        when c.recorrencia_variavel_desde is not null and p_mes>=c.recorrencia_variavel_desde then true
        when c.classe='Fixa' then true else p_mes=c.inicio_mes end)));
$function$;


CREATE OR REPLACE FUNCTION public.finance_baixa_conta(p_conta uuid, p_mes text, p_desfazer boolean DEFAULT false, p_user uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  elsif c.classe<>'Fixa' and p_mes<>c.inicio_mes and (c.recorrencia_variavel_desde is null or p_mes<c.recorrencia_variavel_desde) then raise exception 'Conta de pagamento único: confira o mês';end if;
  if public.finance_valor_conta_mes(c,p_mes) is null then raise exception 'Confirme o valor do mês antes de dar baixa.';end if;
  insert into public.contas_pagamentos(conta_id,mes) values(p_conta,p_mes);
 end if;
 if c.categoria='Parcelado' then
  select count(*)::int into n from public.contas_pagamentos where conta_id=p_conta;
  left_n:=greatest(0,c.parcelas_total-n);
  update public.contas set parcelas=greatest(1,left_n),ativa=(left_n>0) where id=p_conta returning * into c;
 elsif c.classe<>'Fixa' and c.recorrencia_variavel_desde is null then update public.contas set ativa=p_desfazer where id=p_conta returning * into c;end if;
 return jsonb_build_object('conta',to_jsonb(c),'alterou',true);
end $function$;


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
 new.valor_pago:=public.finance_valor_conta_mes(c,new.mes);if new.valor_pago is null then raise exception 'Confirme o valor do mês antes de dar baixa.';end if;new.descricao_paga:=c.descricao;new.classe_paga:=c.classe;new.categoria_gasto_paga:=c.categoria_gasto;new.pagamento_registrado:=c.conta_pagamento;new.banco_registrado:=c.banco;new.split_user_id_pago:=c.split_user_id;new.split_pct_pago:=c.split_pct;new.forma_registrada:=c.forma_pagamento;new.conta_registrada:=c.conta_pagamento;return new;
end $function$;


-- Invoker: usa RLS da conta, confirma pertencimento e sincroniza com a baixa
-- pelo mesmo bloqueio de linha usado no fluxo existente.
create function public.finance_definir_valor_conta_mes(p_conta uuid,p_mes text,p_valor numeric)
returns numeric
language plpgsql security invoker set search_path=''
as $$
declare u uuid:=auth.uid(); c public.contas%rowtype;
begin
 if u is null or not public.finance_access_allowed() then raise exception 'Sem acesso';end if;
 if p_mes is null or p_mes!~'^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Mês inválido';end if;
 if p_valor is null or p_valor<=0 or p_valor>999999999.99 or p_valor<>round(p_valor,2) then raise exception 'Informe um valor válido com até duas casas decimais.';end if;
 select * into c from public.contas where id=p_conta for update;
 if not found or not(c.workspace_id=u or public.is_workspace_member(c.workspace_id)) then raise exception 'Conta indisponível';end if;
 if c.ativa is distinct from true or c.recorrencia_variavel_desde is null or p_mes<c.recorrencia_variavel_desde then raise exception 'Competência não configurada para valor mensal.';end if;
 if exists(select 1 from public.contas_pagamentos where conta_id=p_conta and mes=p_mes) then raise exception 'Este mês já foi pago. Desfaça a baixa para corrigir.';end if;
 perform set_config('finance.audit_actor',u::text,true);
 update public.contas set valores_mensais=jsonb_set(c.valores_mensais,array[p_mes],to_jsonb(p_valor),true) where id=p_conta;
 if not found then raise exception 'Valor não confirmado';end if;
 return p_valor;
end
$$;
revoke execute on function public.finance_definir_valor_conta_mes(uuid,text,numeric) from public,anon;
grant execute on function public.finance_definir_valor_conta_mes(uuid,text,numeric) to authenticated;
