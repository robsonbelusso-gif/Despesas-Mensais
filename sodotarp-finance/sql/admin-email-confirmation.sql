create or replace function public.admin_confirmacoes_email()
returns table(user_id uuid,email_confirmado_em timestamptz,ultimo_acesso_em timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Acesso exclusivo do administrador.'; end if;
 return query select u.id,u.email_confirmed_at,u.last_sign_in_at from auth.users u join public.assinaturas a on a.user_id=u.id;
end $$;
revoke all on function public.admin_confirmacoes_email() from public,anon;
grant execute on function public.admin_confirmacoes_email() to authenticated;