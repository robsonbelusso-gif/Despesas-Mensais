
create table public.finance_casal_partilhas (
 user_id uuid not null references auth.users(id) on delete cascade,
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 compartilhar_entradas boolean not null default false,
 updated_at timestamptz not null default now(),
 primary key(user_id,workspace_id)
);
alter table public.finance_casal_partilhas enable row level security;
revoke all on public.finance_casal_partilhas from anon,authenticated;
grant select on public.finance_casal_partilhas to authenticated;
create policy partilha_propria on public.finance_casal_partilhas for select to authenticated using(user_id=auth.uid());
create or replace function public.finance_partilhar_entradas(p_workspace uuid,p_compartilhar boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_workspace_member(p_workspace) or not public.finance_access_allowed() then raise exception 'Sem acesso a este Casal.';end if;
 if not exists(select 1 from public.workspaces where id=p_workspace and tipo='casal') then raise exception 'Espaço Casal não encontrado.';end if;
 insert into public.finance_casal_partilhas(user_id,workspace_id,compartilhar_entradas) values(auth.uid(),p_workspace,p_compartilhar)
 on conflict(user_id,workspace_id) do update set compartilhar_entradas=excluded.compartilhar_entradas,updated_at=now();
end $$;
create or replace function public.finance_entradas_casal(p_workspace uuid)
returns table(user_id uuid,nome text,compartilhado boolean,entradas_mensais numeric)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_workspace_member(p_workspace) or not public.finance_access_allowed() then raise exception 'Sem acesso a este Casal.';end if;
 if not exists(select 1 from public.workspaces where id=p_workspace and tipo='casal') then raise exception 'Espaço Casal não encontrado.';end if;
 return query
 select m.user_id,coalesce(nullif(trim(m.nome),''),'Integrante'),coalesce(c.compartilhar_entradas,false),
 case when coalesce(c.compartilhar_entradas,false) then (select coalesce(sum(e.valor),0) from public.entradas e where e.workspace_id=m.user_id and e.user_id=m.user_id) else null end
 from public.workspace_members m left join public.finance_casal_partilhas c on c.user_id=m.user_id and c.workspace_id=m.workspace_id
 where m.workspace_id=p_workspace order by m.user_id;
end $$;
create or replace function public.finance_revogar_partilha_ao_sair() returns trigger language plpgsql security definer set search_path='' as $$
begin delete from public.finance_casal_partilhas where user_id=old.user_id and workspace_id=old.workspace_id;return old;end $$;
revoke all on function public.finance_revogar_partilha_ao_sair() from public,anon,authenticated;
create trigger finance_revogar_partilha after delete on public.workspace_members for each row execute function public.finance_revogar_partilha_ao_sair();
revoke all on function public.finance_partilhar_entradas(uuid,boolean),public.finance_entradas_casal(uuid) from public,anon;
grant execute on function public.finance_partilhar_entradas(uuid,boolean),public.finance_entradas_casal(uuid) to authenticated;


alter table public.finance_casal_partilhas add column compartilhar_contas boolean not null default false;
create or replace function public.finance_total_contas_mes(p_workspace uuid,p_mes text) returns numeric language sql stable security definer set search_path='' as $$
with base as (
 select c.*,to_char(now() at time zone 'America/Sao_Paulo','YYYY-MM') as atual,
 case when c.categoria='Parcelado' and (c.classe<>'Fixa' or c.parcelas>1)
 then to_char(date_trunc('month',now() at time zone 'America/Sao_Paulo')+make_interval(months=>greatest(0,c.parcelas-1)),'YYYY-MM')
 when c.classe='Fixa' then null else coalesce(c.inicio_mes,to_char(now() at time zone 'America/Sao_Paulo','YYYY-MM')) end as ultimo
 from public.contas c where c.workspace_id=p_workspace
)
select coalesce(sum(coalesce(c.valor_parcela,c.valor_total/greatest(c.parcelas,1),0)),0) from base c
where exists(select 1 from public.contas_pagamentos p where p.conta_id=c.id and p.mes=p_mes)
or (p_mes>=coalesce(c.inicio_mes,p_mes) and c.ativa is distinct from false and not(c.categoria='Parcelado' and c.parcelas<=0)
and (c.ultimo is null or p_mes<=c.ultimo or (p_mes=c.atual and not exists(select 1 from public.contas_pagamentos p where p.conta_id=c.id and p.mes=c.ultimo))));
$$;
revoke all on function public.finance_total_contas_mes(uuid,text) from public,anon,authenticated;
create or replace function public.finance_partilhar_orcamento(p_workspace uuid,p_entradas boolean,p_contas boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_workspace_member(p_workspace) or not public.finance_access_allowed() then raise exception 'Sem acesso a este Casal.';end if;
 if not exists(select 1 from public.workspaces where id=p_workspace and tipo='casal') then raise exception 'Espaço Casal não encontrado.';end if;
 insert into public.finance_casal_partilhas(user_id,workspace_id,compartilhar_entradas,compartilhar_contas) values(auth.uid(),p_workspace,p_entradas,p_contas)
 on conflict(user_id,workspace_id) do update set compartilhar_entradas=excluded.compartilhar_entradas,compartilhar_contas=excluded.compartilhar_contas,updated_at=now();
end $$;
create or replace function public.finance_orcamento_casal(p_workspace uuid,p_mes text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare members jsonb;
begin
 if auth.uid() is null or not public.is_workspace_member(p_workspace) or not public.finance_access_allowed() then raise exception 'Sem acesso a este Casal.';end if;
 if not exists(select 1 from public.workspaces where id=p_workspace and tipo='casal') then raise exception 'Espaço Casal não encontrado.';end if;
 if p_mes is null or p_mes!~'^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Mês inválido.';end if;
 select coalesce(jsonb_agg(jsonb_build_object(
 'user_id',m.user_id,'nome',coalesce(nullif(trim(m.nome),''),'Integrante'),
 'compartilha_entradas',coalesce(c.compartilhar_entradas,false),'compartilha_contas',coalesce(c.compartilhar_contas,false),
 'entradas',case when c.compartilhar_entradas then (select coalesce(sum(e.valor),0) from public.entradas e where e.workspace_id=m.user_id and e.user_id=m.user_id) else null end,
 'contas_pessoais',case when c.compartilhar_contas then public.finance_total_contas_mes(m.user_id,p_mes) else null end
 ) order by m.user_id),'[]'::jsonb) into members from public.workspace_members m left join public.finance_casal_partilhas c on c.user_id=m.user_id and c.workspace_id=m.workspace_id where m.workspace_id=p_workspace;
 return jsonb_build_object('mes',p_mes,'membros',members,'contas_compartilhadas',public.finance_total_contas_mes(p_workspace,p_mes));
end $$;
revoke all on function public.finance_partilhar_orcamento(uuid,boolean,boolean),public.finance_orcamento_casal(uuid,text) from public,anon;
grant execute on function public.finance_partilhar_orcamento(uuid,boolean,boolean),public.finance_orcamento_casal(uuid,text) to authenticated;

create trigger finance_revogar_partilha_update after update on public.workspace_members for each row when (old.user_id is distinct from new.user_id or old.workspace_id is distinct from new.workspace_id) execute function public.finance_revogar_partilha_ao_sair();