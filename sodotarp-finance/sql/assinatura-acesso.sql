create or replace function public.finance_access_allowed()
returns boolean language sql stable security definer set search_path = '' as $$
select auth.uid() is not null and (
 public.is_owner() or exists (
 select 1 from public.assinaturas a where a.user_id=auth.uid()
 and a.status <> 'bloqueada' and (
 (a.status='trial' and a.trial_fim>now()) or (a.status='ativa' and a.acesso_ate>now())
 or exists (select 1 from public.workspace_members me join public.workspace_members partner on partner.workspace_id=me.workspace_id and partner.user_id<>me.user_id join public.assinaturas paid on paid.user_id=partner.user_id where me.user_id=auth.uid() and paid.plano='casal' and paid.status='ativa' and paid.acesso_ate>now())
 ))
 or (not exists(select 1 from public.assinaturas a where a.user_id=auth.uid()) and exists(select 1 from auth.users u where u.id=auth.uid() and u.created_at + interval '30 days'>now()))
);
$$;
revoke all on function public.finance_access_allowed() from public,anon;
grant execute on function public.finance_access_allowed() to authenticated;
do $$ declare tab text; begin
foreach tab in array array['lancamentos','contas','cartoes','metas','despesas_fixas','entradas','contas_pagamentos'] loop
execute format('create policy assinatura_valida_obrigatoria on public.%I as restrictive for all to authenticated using ((select public.finance_access_allowed())) with check ((select public.finance_access_allowed()))',tab);
end loop; end $$;
create or replace function public.finance_service_access(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
select p_user is not null and (
 p_user = 'ab051e38-9541-4f3e-9db4-fa05ed403e84'::uuid or exists (
 select 1 from public.assinaturas a where a.user_id=p_user
 and a.status <> 'bloqueada' and (
 (a.status='trial' and a.trial_fim>now()) or (a.status='ativa' and a.acesso_ate>now())
 or exists (select 1 from public.workspace_members me join public.workspace_members partner on partner.workspace_id=me.workspace_id and partner.user_id<>me.user_id join public.assinaturas paid on paid.user_id=partner.user_id where me.user_id=p_user and paid.plano='casal' and paid.status='ativa' and paid.acesso_ate>now())
 ))
 or (not exists(select 1 from public.assinaturas a where a.user_id=p_user) and exists(select 1 from auth.users u where u.id=p_user and u.created_at + interval '30 days'>now()))
);
$$;

revoke all on function public.finance_service_access(uuid) from public,anon,authenticated;
grant execute on function public.finance_service_access(uuid) to service_role;
