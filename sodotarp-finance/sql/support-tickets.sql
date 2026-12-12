
create table public.finance_support_tickets (
 id uuid primary key default gen_random_uuid(), number bigint generated always as identity unique,
 user_id uuid not null references auth.users(id) on delete cascade, request_id uuid not null,
 user_email text not null, kind text not null check(kind in ('melhoria','problema','duvida')),
 screen text not null check(screen in ('dashboard','lancamentos','relatorio','metas','fixas','contas','cartoes','lancar','bot','ajuda','outro')),
 scope text not null check(scope in ('tela','visual')), visual text,
 title text not null check(length(trim(title)) between 3 and 120),
 description text not null check(length(trim(description)) between 10 and 5000),
 status text not null default 'aberta' check(status in ('aberta','em_analise','planejada','em_execucao','aguardando_validacao','resolvida','encerrada')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 user_updated_at timestamptz not null default now(), admin_updated_at timestamptz,
 user_read_at timestamptz not null default now(), admin_read_at timestamptz,
 unique(user_id,request_id), check(scope<>'visual' or (visual is not null and length(trim(visual)) between 2 and 120))
);
create table public.finance_support_messages (
 id uuid primary key default gen_random_uuid(), ticket_id uuid not null references public.finance_support_tickets(id) on delete cascade,
 author_id uuid not null references auth.users(id) on delete cascade,
 from_admin boolean not null, body text not null check(length(trim(body)) between 1 and 5000),
 request_id uuid not null, created_at timestamptz not null default now(), unique(author_id,request_id)
);
create table public.finance_support_improvements (
 id uuid primary key default gen_random_uuid(),ticket_id uuid unique references public.finance_support_tickets(id) on delete set null,
 title text not null, description text not null,
 priority text not null default 'normal' check(priority in ('baixa','normal','alta')),
 status text not null default 'planejada' check(status in ('planejada','em_execucao','concluida','descartada')),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
alter table public.finance_support_tickets enable row level security;
alter table public.finance_support_messages enable row level security;
alter table public.finance_support_improvements enable row level security;
revoke all on public.finance_support_tickets,public.finance_support_messages,public.finance_support_improvements from anon,authenticated;
grant select on public.finance_support_tickets,public.finance_support_messages,public.finance_support_improvements to authenticated;
create policy support_own_ticket on public.finance_support_tickets for select to authenticated using(user_id=auth.uid() or public.is_owner());
create policy support_own_messages on public.finance_support_messages for select to authenticated using(exists(select 1 from public.finance_support_tickets t where t.id=ticket_id and (t.user_id=auth.uid() or public.is_owner())));
create policy support_admin_improvements on public.finance_support_improvements for select to authenticated using(public.is_owner());
create index support_user_date on public.finance_support_tickets(user_id,updated_at desc);
create index support_messages_ticket_date on public.finance_support_messages(ticket_id,created_at);
create or replace function public.support_create(p_request uuid,p_kind text,p_screen text,p_scope text,p_visual text,p_title text,p_description text)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; contact text;
begin
 if auth.uid() is null then raise exception 'Faça login para enviar.'; end if;
 select email into contact from auth.users where id=auth.uid();
 if contact is null then raise exception 'Conta não encontrada.';end if;
 if (select count(*) from public.finance_support_tickets where user_id=auth.uid() and created_at>now()-interval '1 hour')>=20
 and not exists(select 1 from public.finance_support_tickets where user_id=auth.uid() and request_id=p_request) then raise exception 'Limite de solicitações atingido. Aguarde para enviar outra.';end if;
 insert into public.finance_support_tickets(user_id,request_id,user_email,kind,screen,scope,visual,title,description)
 values(auth.uid(),p_request,contact,p_kind,p_screen,p_scope,case when p_scope='visual' then trim(p_visual) else null end,trim(p_title),trim(p_description))
 on conflict(user_id,request_id) do update set request_id=excluded.request_id returning id into result;
 return result;
end $$;
create or replace function public.support_reply(p_ticket uuid,p_request uuid,p_body text)
returns void language plpgsql security definer set search_path='' as $$
declare isadmin boolean:=public.is_owner(); t public.finance_support_tickets; inserted uuid;
begin
 if auth.uid() is null then raise exception 'Faça login.';end if;
 select * into t from public.finance_support_tickets where id=p_ticket for update;
 if not found or (t.user_id<>auth.uid() and not isadmin) then raise exception 'Solicitação não disponível.';end if;
 if (select count(*) from public.finance_support_messages where author_id=auth.uid() and created_at>now()-interval '1 hour')>=100 then raise exception 'Aguarde antes de enviar novas mensagens.';end if;
 insert into public.finance_support_messages(ticket_id,author_id,from_admin,body,request_id)
 values(p_ticket,auth.uid(),isadmin,trim(p_body),p_request) on conflict(author_id,request_id) do nothing returning id into inserted;
 if inserted is not null then
 update public.finance_support_tickets set updated_at=now(),
 admin_updated_at=case when isadmin then now() else admin_updated_at end,
 user_updated_at=case when isadmin then user_updated_at else now() end,
 admin_read_at=case when isadmin then now() else admin_read_at end,
 user_read_at=case when isadmin then user_read_at else now() end,
 status=status where id=p_ticket;
 end if;
end $$;
create or replace function public.support_read(p_ticket uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Faça login.';end if;
 update public.finance_support_tickets set
 admin_read_at=case when public.is_owner() then now() else admin_read_at end,
 user_read_at=case when not public.is_owner() then now() else user_read_at end
 where id=p_ticket and (user_id=auth.uid() or public.is_owner());
 if not found then raise exception 'Solicitação não disponível.';end if;
end $$;
create or replace function public.support_status(p_ticket uuid,p_status text) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Apenas administrador.';end if;
 update public.finance_support_tickets set status=p_status,updated_at=now(),admin_updated_at=now(),admin_read_at=now() where id=p_ticket;
 if not found then raise exception 'Solicitação não encontrada.';end if;
end $$;
create or replace function public.support_make_improvement(p_ticket uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Apenas administrador.';end if;
 perform 1 from public.finance_support_tickets where id=p_ticket for update;
 if not found then raise exception 'Solicitação não encontrada.';end if;
 insert into public.finance_support_improvements(ticket_id,title,description)
 select id,title,description from public.finance_support_tickets where id=p_ticket
 on conflict(ticket_id) do update set ticket_id=excluded.ticket_id returning id into result;
 update public.finance_support_tickets set status='planejada',updated_at=now(),admin_updated_at=now(),admin_read_at=now()
 where id=p_ticket and status not in('planejada','em_execucao','resolvida');
 return result;
end $$;
create or replace function public.support_update_improvement(p_id uuid,p_status text,p_priority text) returns void language plpgsql security definer set search_path='' as $$
declare ticket uuid;
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Apenas administrador.';end if;
 update public.finance_support_improvements set status=p_status,priority=p_priority,updated_at=now() where id=p_id returning ticket_id into ticket;
 if not found then raise exception 'Apontamento não encontrado.';end if;
 if ticket is not null then update public.finance_support_tickets set
 status=case p_status when 'planejada' then 'planejada' when 'em_execucao' then 'em_execucao' when 'concluida' then 'aguardando_validacao' else 'encerrada' end,
 updated_at=now(),admin_updated_at=now() where id=ticket;end if;
end $$;
revoke all on function public.support_create(uuid,text,text,text,text,text,text),public.support_reply(uuid,uuid,text),public.support_read(uuid),public.support_status(uuid,text),public.support_make_improvement(uuid),public.support_update_improvement(uuid,text,text) from public,anon;
grant execute on function public.support_create(uuid,text,text,text,text,text,text),public.support_reply(uuid,uuid,text),public.support_read(uuid),public.support_status(uuid,text),public.support_make_improvement(uuid),public.support_update_improvement(uuid,text,text) to authenticated;

create or replace function public.support_user_resolution(p_ticket uuid,p_request uuid,p_action text,p_reason text default null)
returns void language plpgsql security definer set search_path='' as $$
declare t public.finance_support_tickets; message text;
begin
 if auth.uid() is null then raise exception 'Faça login.';end if;
 select * into t from public.finance_support_tickets where id=p_ticket and user_id=auth.uid() for update;
 if not found then raise exception 'Solicitação não disponível.';end if;
 if exists(select 1 from public.finance_support_messages where author_id=auth.uid() and request_id=p_request) then return;end if;
 if p_action='validar' then
 if t.status<>'aguardando_validacao' then raise exception 'Esta solicitação não está aguardando validação.';end if;
 message:='Solução validada pelo usuário.';
 elsif p_action='reabrir' then
 if t.status not in('aguardando_validacao','resolvida','encerrada') then raise exception 'A solicitação já está em andamento.';end if;
 if p_reason is null or length(trim(p_reason))<5 or length(trim(p_reason))>4800 then raise exception 'Explique o ajuste necessário (5 a 4800 caracteres).';end if;
 message:='Solicitação reaberta pelo usuário: '||trim(p_reason);
 else raise exception 'Ação inválida.';end if;
 insert into public.finance_support_messages(ticket_id,author_id,from_admin,body,request_id) values(p_ticket,auth.uid(),false,message,p_request);
 update public.finance_support_tickets set status=case when p_action='validar' then 'resolvida' else 'aberta' end,updated_at=now(),user_updated_at=now(),user_read_at=now() where id=p_ticket;
 if p_action='reabrir' then update public.finance_support_improvements set status='em_execucao',updated_at=now() where ticket_id=p_ticket and status in('concluida','descartada');end if;
end $$;
revoke all on function public.support_user_resolution(uuid,uuid,text,text) from public,anon;
grant execute on function public.support_user_resolution(uuid,uuid,text,text) to authenticated;
