-- Optional recognition of a purchase, independent of its installment schedule.
-- No existing account or transaction is backfilled or changed.
alter table public.contas
  add column data_gasto date,
  add column compra_lancamento_id uuid unique references public.lancamentos(id);

create or replace function public.finance_registrar_compra_mensal()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  person text;
begin
  if tg_op = 'UPDATE' and old.compra_lancamento_id is not null then
    if new.compra_lancamento_id is distinct from old.compra_lancamento_id
       or new.data_gasto is distinct from old.data_gasto
       or new.workspace_id is distinct from old.workspace_id
       or new.categoria is distinct from old.categoria then
      raise exception 'Preserve o vínculo da compra. Edite o gasto na aba Despesas e os pagamentos em Despesas mensais.';
    end if;
    return new;
  end if;
  if new.compra_lancamento_id is not null then
    if new.categoria <> 'Parcelado' or new.data_gasto is null or new.inicio_mes is null
       or to_char(new.data_gasto,'YYYY-MM') > new.inicio_mes or not exists(
      select 1 from public.lancamentos t where t.id = new.compra_lancamento_id
        and t.workspace_id = new.workspace_id and t.data = new.data_gasto
        and t.valor = new.valor_total and coalesce(t.kind,'expense') = 'expense'
        and lower(btrim(t.local)) = lower(btrim(new.descricao))) then
      raise exception 'Confira o gasto selecionado: espaço, data, nome e valor devem corresponder à compra.';
    end if;
    return new;
  end if;
  if new.data_gasto is null then return new; end if;
  if actor is null or new.categoria <> 'Parcelado' then
    raise exception 'Entre na sua conta e escolha Parcelado para registrar a compra.';
  end if;
  if new.inicio_mes is null or to_char(new.data_gasto, 'YYYY-MM') > new.inicio_mes then
    raise exception 'O primeiro mês de pagamento não pode ser anterior ao mês do gasto.';
  end if;
  -- Matching by description must never silently merge an existing expense.
  if exists(select 1 from public.lancamentos t
    where t.workspace_id = new.workspace_id and t.data = new.data_gasto
      and lower(btrim(t.local)) = lower(btrim(new.descricao))
      and t.valor = new.valor_total and coalesce(t.kind,'expense') = 'expense') then
    raise exception 'Já existe um gasto com este nome, valor e data. Atualize a página e confirme o vínculo com esse gasto, sem criar outro.';
  end if;
  select nullif(btrim(m.nome), '') into person from public.workspace_members m
    where m.workspace_id = new.workspace_id and m.user_id = actor limit 1;
  person := coalesce(person, nullif(btrim(auth.jwt()->'user_metadata'->>'nome'),''),
    nullif(split_part(auth.jwt()->>'email','@',1),''), 'Você');
  insert into public.lancamentos
    (id,workspace_id,user_id,data,hora,pessoa,origem,pagamento,local,valor,cartao,categoria,kind,historico)
  values (gen_random_uuid(),new.workspace_id,actor,new.data_gasto,'',person,
    'Compra parcelada','Crédito',new.descricao,new.valor_total,
    coalesce(nullif(new.banco,''),'Não identificado'),new.categoria_gasto,'expense',false)
  returning id into new.compra_lancamento_id;
  return new;
end;
$$;
revoke all on function public.finance_registrar_compra_mensal() from public, anon, authenticated;
create trigger finance_registrar_compra_mensal
before insert or update on public.contas
for each row execute function public.finance_registrar_compra_mensal();

-- A linked purchase must remain an expense in the same workspace.
create function public.finance_preservar_compra_mensal()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if (new.workspace_id is distinct from old.workspace_id or new.kind is distinct from old.kind)
     and exists(select 1 from public.contas c where c.compra_lancamento_id = old.id) then
    raise exception 'A compra está vinculada a parcelas. Preserve o espaço e o tipo de gasto.';
  end if;
  return new;
end;
$$;
revoke all on function public.finance_preservar_compra_mensal() from public, anon, authenticated;
create trigger finance_preservar_compra_mensal
before update on public.lancamentos
for each row execute function public.finance_preservar_compra_mensal();
