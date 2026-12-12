-- Admin actions are authorized on the server; no service key in the browser.
alter table public.assinaturas drop constraint if exists assinaturas_status_check;
alter table public.assinaturas add constraint assinaturas_status_check check(status in ('trial','ativa','vencida','bloqueada','cancelada'));
create table if not exists public.finance_admin_audit (
 id bigint generated always as identity primary key,
 actor_id uuid not null, target_id uuid not null, action text not null,
 days integer, created_at timestamptz not null default now()
);
alter table public.finance_admin_audit enable row level security;
revoke all on public.finance_admin_audit from anon,authenticated;
grant select on public.finance_admin_audit to authenticated;
create policy owner_read on public.finance_admin_audit for select to authenticated using (public.is_owner());

create or replace function public.admin_gerenciar_usuario(p_user_id uuid,p_acao text,p_dias integer default null)
returns void language plpgsql security definer set search_path='' as $$
declare v_ws uuid; v_uid uuid := auth.uid();
begin
 if v_uid is null or not public.is_owner() then raise exception 'Ação exclusiva do administrador.'; end if;
 if p_user_id = v_uid then raise exception 'A conta do administrador não pode ser alterada por este menu.'; end if;
 if p_acao not in ('bloquear','liberar','cancelar','estender','excluir') or p_acao is null then raise exception 'Ação inválida.'; end if;
 if p_acao in ('liberar','estender') and (p_dias is null or p_dias < 1 or p_dias > 365) then raise exception 'Informe entre 1 e 365 dias.'; end if;
 perform 1 from public.assinaturas where user_id=p_user_id for update;
 if not found then raise exception 'Usuário não encontrado. Atualize a lista.'; end if;
 if p_acao='bloquear' then
  update public.assinaturas set status='bloqueada',updated_at=now() where user_id=p_user_id;
 elsif p_acao='cancelar' then
  update public.assinaturas set status='cancelada',acesso_ate=now(),pagamento_pendente=false,pagamento_pendente_em=null,plano_solicitado=null,updated_at=now() where user_id=p_user_id;
 elsif p_acao='liberar' then
  update public.assinaturas set status='ativa',acesso_ate=greatest(coalesce(acesso_ate,now()),now())+make_interval(days=>p_dias),updated_at=now() where user_id=p_user_id;
 elsif p_acao='estender' then
  update public.assinaturas set status='trial',trial_fim=greatest(coalesce(trial_fim,now()),now())+make_interval(days=>p_dias),aviso_trial_em=null,updated_at=now() where user_id=p_user_id;
 elsif p_acao='excluir' then
  perform 1 from auth.users where id=p_user_id for update;
  perform 1 from public.workspaces where created_by=p_user_id or id in (select workspace_id from public.workspace_members where user_id=p_user_id) for update;
  -- Never remove or reassign another person's shared history.
  if exists(select 1 from public.workspace_members me join public.workspace_members other on other.workspace_id=me.workspace_id and other.user_id<>p_user_id where me.user_id=p_user_id)
   or exists(select 1 from public.workspaces w join public.workspace_members other on other.workspace_id=w.id and other.user_id<>p_user_id where w.created_by=p_user_id) then
   raise exception 'Este usuário possui espaço compartilhado. Use Cancelar ou Bloquear para preservar os dados do casal. A exclusão exige resolver o vínculo primeiro.';
  end if;
  for v_ws in select p_user_id union select id from public.workspaces where created_by=p_user_id union select workspace_id from public.workspace_members where user_id=p_user_id loop
   delete from public.contas_pagamentos where conta_id in(select id from public.contas where workspace_id=v_ws);
   delete from public.finance_preferencias where workspace_id=v_ws;
   delete from public.lancamentos where workspace_id=v_ws;
   delete from public.contas where workspace_id=v_ws;
   delete from public.entradas where workspace_id=v_ws;
   delete from public.metas where workspace_id=v_ws;
   delete from public.despesas_fixas where workspace_id=v_ws;
   delete from public.cartoes where workspace_id=v_ws;
   delete from public.workspace_members where workspace_id=v_ws;
   delete from public.workspaces where id=v_ws;
  end loop;
  -- Remaining foreign keys intentionally prevent deleting cross-workspace data.
  delete from auth.sessions where user_id=p_user_id;
  delete from auth.users where id=p_user_id;
 end if;
 insert into public.finance_admin_audit(actor_id,target_id,action,days) values(v_uid,p_user_id,p_acao,p_dias);
end $$;
revoke all on function public.admin_gerenciar_usuario(uuid,text,integer) from public,anon;
grant execute on function public.admin_gerenciar_usuario(uuid,text,integer) to authenticated;

-- Cancellation and blocking must also apply to API and Telegram access.
create or replace function public.finance_access_allowed()
returns boolean language sql stable security definer set search_path='' as $$
select auth.uid() is not null and (public.is_owner() or exists (
 select 1 from public.assinaturas a where a.user_id=auth.uid() and a.status not in ('bloqueada','cancelada') and (
 (a.status='trial' and a.trial_fim>now()) or (a.status='ativa' and a.acesso_ate>now()) or exists (
 select 1 from public.workspace_members me join public.workspace_members partner on partner.workspace_id=me.workspace_id and partner.user_id<>me.user_id join public.assinaturas paid on paid.user_id=partner.user_id where me.user_id=auth.uid() and paid.plano='casal' and paid.status='ativa' and paid.acesso_ate>now())))
 or (not exists(select 1 from public.assinaturas where user_id=auth.uid()) and exists(select 1 from auth.users where id=auth.uid() and created_at+interval '30 days'>now())));
$$;
create or replace function public.finance_service_access(p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
select p_user is not null and (p_user='ab051e38-9541-4f3e-9db4-fa05ed403e84'::uuid or exists (
 select 1 from public.assinaturas a where a.user_id=p_user and a.status not in ('bloqueada','cancelada') and (
 (a.status='trial' and a.trial_fim>now()) or (a.status='ativa' and a.acesso_ate>now()) or exists (
 select 1 from public.workspace_members me join public.workspace_members partner on partner.workspace_id=me.workspace_id and partner.user_id<>me.user_id join public.assinaturas paid on paid.user_id=partner.user_id where me.user_id=p_user and paid.plano='casal' and paid.status='ativa' and paid.acesso_ate>now())))
 or (not exists(select 1 from public.assinaturas where user_id=p_user) and exists(select 1 from auth.users where id=p_user and created_at+interval '30 days'>now())));
$$;
