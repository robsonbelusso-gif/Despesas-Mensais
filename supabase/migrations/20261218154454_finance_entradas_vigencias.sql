-- Dá vigência aos cadastros de entradas sem atualizar linhas existentes.
alter table public.entradas
 add column inicio_mes text constraint entradas_inicio_mes_valido check (inicio_mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 add column vigencias jsonb not null default '{}'::jsonb constraint entradas_vigencias_objeto check (jsonb_typeof(vigencias)='object' and octet_length(vigencias::text)<=200000);

-- Mesma autorização e contrato do agregado do Casal; só muda a escolha do mês.
CREATE OR REPLACE FUNCTION public.finance_orcamento_casal(p_workspace uuid, p_mes text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare members jsonb;
begin
 if auth.uid() is null or not public.is_workspace_member(p_workspace) or not public.finance_access_allowed() then raise exception 'Sem acesso a este Casal.';end if;
 if not exists(select 1 from public.workspaces where id=p_workspace and tipo='casal') then raise exception 'Espaço Casal não encontrado.';end if;
 if p_mes is null or p_mes!~'^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Mês inválido.';end if;
 select coalesce(jsonb_agg(jsonb_build_object(
 'user_id',m.user_id,'nome',coalesce(nullif(trim(m.nome),''),'Integrante'),
 'compartilha_entradas',coalesce(c.compartilhar_entradas,false),'compartilha_contas',coalesce(c.compartilhar_contas,false),
 'entradas',case when c.compartilhar_entradas then (select coalesce(sum(coalesce(v.valor,e.valor)),0)
 from public.entradas e
 left join lateral (
  select (x.value->>'valor')::numeric as valor
  from jsonb_each(e.vigencias) x
  where x.key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and x.key<=p_mes
   and jsonb_typeof(x.value->'valor')='number'
  order by x.key desc limit 1
 ) v on true
 where e.workspace_id=m.user_id and e.user_id=m.user_id and (e.inicio_mes is null or e.inicio_mes<=p_mes)) else null end,
 'contas_pessoais',case when c.compartilhar_contas then public.finance_total_contas_mes(m.user_id,p_mes) else null end
 ) order by m.user_id),'[]'::jsonb) into members from public.workspace_members m left join public.finance_casal_partilhas c on c.user_id=m.user_id and c.workspace_id=m.workspace_id where m.workspace_id=p_workspace;
 return jsonb_build_object('mes',p_mes,'membros',members,'contas_compartilhadas',public.finance_total_contas_mes(p_workspace,p_mes));
end $function$;
