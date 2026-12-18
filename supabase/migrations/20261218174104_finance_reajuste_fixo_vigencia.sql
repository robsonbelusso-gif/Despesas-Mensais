-- O preço original permanece como base; cada reajuste vale até o seguinte.
alter table public.contas add column valores_fixos_vigencias jsonb not null default '{}'::jsonb,
 add constraint contas_valores_fixos_objeto check (
  jsonb_typeof(valores_fixos_vigencias)='object' and octet_length(valores_fixos_vigencias::text)<=100000
  and (valores_fixos_vigencias='{}'::jsonb or (categoria='Única' and classe='Fixa'))
 );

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
 if p_conta.categoria='Única' and p_conta.classe='Fixa' then
  select (j.value::text)::numeric into v
  from jsonb_each(p_conta.valores_fixos_vigencias) j
  where j.key~'^[0-9]{4}-(0[1-9]|1[0-2])$' and j.key>=p_conta.inicio_mes and j.key<=p_mes
   and case when jsonb_typeof(j.value)='number' then (j.value::text)::numeric>0 and (j.value::text)::numeric<=999999999.99 and (j.value::text)::numeric=round((j.value::text)::numeric,2) else false end
  order by j.key desc limit 1;
  return coalesce(v,p_conta.valor_parcela);
 end if;
 if p_conta.categoria<>'Parcelado' or p_conta.inicio_mes is null then return v;end if;
 i:=(substring(p_mes,1,4)::int-substring(p_conta.inicio_mes,1,4)::int)*12+substring(p_mes,6,2)::int-substring(p_conta.inicio_mes,6,2)::int;
 if i=n-1 and abs(p_conta.valor_total-v*n)<=n*0.01 then return p_conta.valor_total-v*(n-1);end if;
 return v;
end $function$;

