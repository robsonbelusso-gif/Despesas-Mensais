CREATE OR REPLACE FUNCTION public.finance_access_allowed()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select auth.uid() is not null and exists(select 1 from public.finance_termos_aceites ta join public.finance_termos_documentos td on td.version=ta.version and td.vigente where ta.user_id=auth.uid()) and (public.is_owner() or exists (
 select 1 from public.assinaturas a where a.user_id=auth.uid() and a.status not in ('bloqueada','cancelada') and (
 (a.status='trial' and a.trial_fim>now()) or (a.status='ativa' and a.acesso_ate>now()) or exists (
 select 1 from public.workspace_members me join public.workspace_members partner on partner.workspace_id=me.workspace_id and partner.user_id<>me.user_id join public.assinaturas paid on paid.user_id=partner.user_id where me.user_id=auth.uid() and paid.plano='casal' and paid.status='ativa' and paid.acesso_ate>now())))
 or (not exists(select 1 from public.assinaturas where user_id=auth.uid()) and exists(select 1 from auth.users where id=auth.uid() and created_at+interval '30 days'>now())));
$function$;
CREATE OR REPLACE FUNCTION public.finance_service_access(p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select p_user is not null and exists(select 1 from public.finance_termos_aceites ta join public.finance_termos_documentos td on td.version=ta.version and td.vigente where ta.user_id=p_user) and (p_user='ab051e38-9541-4f3e-9db4-fa05ed403e84'::uuid or exists (
 select 1 from public.assinaturas a where a.user_id=p_user and a.status not in ('bloqueada','cancelada') and (
 (a.status='trial' and a.trial_fim>now()) or (a.status='ativa' and a.acesso_ate>now()) or exists (
 select 1 from public.workspace_members me join public.workspace_members partner on partner.workspace_id=me.workspace_id and partner.user_id<>me.user_id join public.assinaturas paid on paid.user_id=partner.user_id where me.user_id=p_user and paid.plano='casal' and paid.status='ativa' and paid.acesso_ate>now())))
 or (not exists(select 1 from public.assinaturas where user_id=p_user) and exists(select 1 from auth.users where id=p_user and created_at+interval '30 days'>now())));
$function$
;