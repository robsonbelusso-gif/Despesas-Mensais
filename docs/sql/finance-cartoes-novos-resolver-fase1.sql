-- Registro versionado do SQL de instalação; não é migration automática.
-- Em projetos que já instalaram o resolvedor, não reexecute este arquivo.
-- Release candidate: read-only resolver with opt-in policy per user and destination.
-- No seed rows, no change to lancamentos, no triggers and no Auth modifications.
-- Do not apply until schemas and all role tests are verified in disposable staging.
begin;
create schema finance_card_selection_private;
revoke all on schema finance_card_selection_private from public,anon,authenticated,service_role;
grant usage on schema finance_card_selection_private to authenticated,service_role;
create table finance_card_selection_private.expense_card_policy(
  user_id uuid not null,
  destination_id uuid not null,
  card_ids uuid[] not null check(pg_catalog.cardinality(card_ids)<=32 and pg_catalog.array_position(card_ids,null::uuid) is null),
  primary key(user_id,destination_id)
);
alter table finance_card_selection_private.expense_card_policy enable row level security;
revoke all on finance_card_selection_private.expense_card_policy from public,anon,authenticated,service_role;
grant usage on schema finance_card_selection_private to authenticated,service_role;

-- Internal helper is in a non-exposed schema; callers have no direct policy-table read.
-- Only the helper owner can read base relations in this fixture.
create function finance_card_selection_private.expense_card_options(p_actor uuid,p_destination uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare permitted uuid[];
begin
  if p_actor is null or p_destination is null or not (
     p_actor=p_destination or
     exists(select 1 from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
       where m.user_id=p_actor and w.id=p_destination and w.tipo='casal')
  ) then raise exception 'Sem acesso ao espaço' using errcode='42501'; end if;
  select policy.card_ids into permitted from finance_card_selection_private.expense_card_policy policy
    where policy.destination_id=p_destination and policy.user_id=p_actor;
  if not found then return pg_catalog.jsonb_build_object('mode','legacy');end if;
  return pg_catalog.jsonb_build_object('mode','restricted','cards',
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',c.id,'nome',c.nome) order by c.nome,c.id)
       from public.cartoes c
      where c.id=any(permitted) and c.workspace_id=p_destination),'[]'::jsonb));
end $$;
revoke all on function finance_card_selection_private.expense_card_options(uuid,uuid) from public,anon,authenticated,service_role;

-- Keep privileged definitions out of the Data API schema. Wrappers carry deliberately different signatures.
create function finance_card_selection_private.browser_expense_cards(p_destination uuid) returns jsonb
language sql security definer set search_path to '' as
$$ select finance_card_selection_private.expense_card_options(auth.uid(),p_destination) $$;
create function finance_card_selection_private.bot_expense_cards(p_actor uuid,p_destination uuid) returns jsonb
language sql security definer set search_path to '' as
$$ select finance_card_selection_private.expense_card_options(p_actor,p_destination) $$;
revoke all on function finance_card_selection_private.browser_expense_cards(uuid) from public,anon,authenticated,service_role;
revoke all on function finance_card_selection_private.bot_expense_cards(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function finance_card_selection_private.browser_expense_cards(uuid) to authenticated;
grant execute on function finance_card_selection_private.bot_expense_cards(uuid,uuid) to service_role;
create function public.finance_expense_cards(p_destination uuid) returns jsonb
language sql security invoker set search_path to '' as
$$ select finance_card_selection_private.browser_expense_cards(p_destination) $$;
create function public.finance_bot_expense_cards(p_actor uuid,p_destination uuid) returns jsonb
language sql security invoker set search_path to '' as
$$ select finance_card_selection_private.bot_expense_cards(p_actor,p_destination) $$;
revoke all on function public.finance_expense_cards(uuid) from public,anon,authenticated,service_role;
revoke all on function public.finance_bot_expense_cards(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.finance_expense_cards(uuid) to authenticated;
grant execute on function public.finance_bot_expense_cards(uuid,uuid) to service_role;

commit;
