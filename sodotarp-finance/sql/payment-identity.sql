-- Conta/cartão, banco e forma separados. Compatível com clientes anteriores.
alter table public.contas add column if not exists forma_pagamento text not null default '';
alter table public.contas add column if not exists pagamento_legado jsonb;
alter table public.contas_pagamentos add column if not exists forma_registrada text;
alter table public.contas_pagamentos add column if not exists conta_registrada text;

create or replace function public.finance_forma_pagamento(v text) returns text
language sql immutable set search_path='' as $$
 select case lower(btrim(coalesce(v,''))) when 'pix' then 'Pix' when 'pix conjunto' then 'Pix' when 'boleto' then 'Boleto' when 'crédito' then 'Crédito' when 'cartão' then 'Crédito' when 'débito' then 'Débito' when 'débito automático' then 'Débito automático' when 'dinheiro' then 'Dinheiro' else '' end;
$$;

-- Mantém a origem, sem escolher o banco quando ele não é conhecido.
update public.contas set pagamento_legado=jsonb_build_object('conta',conta_pagamento,'banco',banco),
 forma_pagamento=coalesce(nullif(public.finance_forma_pagamento(banco),''),public.finance_forma_pagamento(conta_pagamento)),
 banco=case when public.finance_forma_pagamento(banco)<>'' then '' else banco end,
 conta_pagamento=case when public.finance_forma_pagamento(conta_pagamento)<>'' then '' else conta_pagamento end
where pagamento_legado is null and (public.finance_forma_pagamento(banco)<>'' or public.finance_forma_pagamento(conta_pagamento)<>'');

create or replace function public.finance_normalizar_pagamento_conta() returns trigger
language plpgsql set search_path='' as $$
declare legacy_bank text:=public.finance_forma_pagamento(new.banco);legacy_account text:=public.finance_forma_pagamento(new.conta_pagamento);
begin
 if legacy_bank<>'' or legacy_account<>'' then
  new.pagamento_legado:=coalesce(new.pagamento_legado,jsonb_build_object('conta',new.conta_pagamento,'banco',new.banco));
  if coalesce(new.forma_pagamento,'')='' then new.forma_pagamento:=coalesce(nullif(legacy_bank,''),legacy_account);end if;
  if legacy_bank<>'' then new.banco:='';end if;
  if legacy_account<>'' then new.conta_pagamento:='';end if;
 end if;
 if coalesce(new.forma_pagamento,'')<>'' and new.forma_pagamento not in ('Pix','Boleto','Crédito','Débito','Débito automático','Dinheiro','Outro') then raise exception 'Forma de pagamento inválida';end if;
 return new;
end $$;
create trigger finance_normalizar_pagamento_conta before insert or update of banco,conta_pagamento,forma_pagamento on public.contas for each row execute function public.finance_normalizar_pagamento_conta();

-- Preserva o snapshot financeiro das baixas e separa os novos pagamentos.
create or replace function public.finance_snapshot_conta_paga() returns trigger
language plpgsql set search_path='' as $$
declare c public.contas%rowtype;
begin
 if tg_op='UPDATE' then
  new.valor_pago:=old.valor_pago;new.descricao_paga:=old.descricao_paga;new.classe_paga:=old.classe_paga;new.categoria_gasto_paga:=old.categoria_gasto_paga;new.pagamento_registrado:=old.pagamento_registrado;new.banco_registrado:=old.banco_registrado;new.split_user_id_pago:=old.split_user_id_pago;new.split_pct_pago:=old.split_pct_pago;new.forma_registrada:=old.forma_registrada;new.conta_registrada:=old.conta_registrada;return new;
 end if;
 if new.mes!~'^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Mês inválido';end if;
 select * into c from public.contas where id=new.conta_id;if not found then raise exception 'Conta indisponível';end if;
 new.valor_pago:=public.finance_valor_conta_mes(c,new.mes);new.descricao_paga:=c.descricao;new.classe_paga:=c.classe;new.categoria_gasto_paga:=c.categoria_gasto;new.pagamento_registrado:=c.conta_pagamento;new.banco_registrado:=c.banco;new.split_user_id_pago:=c.split_user_id;new.split_pct_pago:=c.split_pct;new.forma_registrada:=c.forma_pagamento;new.conta_registrada:=c.conta_pagamento;return new;
end $$;

-- Invoker: mantém as permissões de edição existentes (incluindo os gastos pessoais).
create or replace function public.finance_editar_cartao(p_id uuid,p_nome text,p_banco text,p_pessoa text,p_fechamento integer,p_vencimento integer,p_atualizar boolean default false,p_original text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare original public.cartoes%rowtype; n text:=btrim(p_nome);b text:=btrim(p_banco);updated_accounts integer:=0;updated_expenses integer:=0;
begin
 if auth.uid() is null or not public.finance_access_allowed() then raise exception 'Entre na sua conta para editar';end if;
 select * into original from public.cartoes where id=p_id for update;
 if not found then raise exception 'Cartão indisponível neste acesso';end if;
 if p_original is not null and p_original is distinct from original.nome then raise exception 'O cadastro mudou. Atualize a tela e abra a edição novamente';end if;
 if coalesce(n,'')='' or length(n)>120 or coalesce(b,'')='' or length(b)>120 or coalesce(btrim(p_pessoa),'')='' then raise exception 'Confira nome, banco e titular';end if;
 if public.finance_forma_pagamento(b)<>'' then raise exception 'Informe o banco, separado da forma de pagamento';end if;
 if (p_fechamento is null)<>(p_vencimento is null) or p_fechamento not between 1 and 31 or p_vencimento not between 1 and 31 then raise exception 'Confira fechamento e vencimento';end if;
 if exists(select 1 from public.cartoes where id<>p_id and workspace_id=original.workspace_id and lower(btrim(nome))=lower(n)) then raise exception 'Já existe um cartão com esse nome neste espaço';end if;
 if p_atualizar and exists(select 1 from public.cartoes where id<>p_id and lower(btrim(nome))=lower(btrim(original.nome)) and banco is distinct from original.banco) then raise exception 'Há cartões de bancos diferentes com este nome. Edite só o cadastro ou diferencie os nomes primeiro';end if;
 update public.cartoes set nome=n,banco=b,pessoa=btrim(p_pessoa),fechamento_dia=p_fechamento,vencimento_dia=p_vencimento where id=p_id;
 if p_atualizar then
  update public.contas set conta_pagamento=n,banco=case when banco=original.banco then b else banco end
   where (workspace_id=auth.uid() or public.is_workspace_member(workspace_id)) and lower(btrim(conta_pagamento))=lower(btrim(original.nome)) and (coalesce(banco,'')='' or banco=original.banco);
  get diagnostics updated_accounts=row_count;
  update public.lancamentos set cartao=n
   where user_id=auth.uid() and not coalesce(historico,false) and (workspace_id=auth.uid() or public.is_workspace_member(workspace_id)) and lower(btrim(cartao))=lower(btrim(original.nome));
  get diagnostics updated_expenses=row_count;
 end if;
 return jsonb_build_object('contas',updated_accounts,'gastos',updated_expenses);
end $$;
revoke all on function public.finance_editar_cartao(uuid,text,text,text,integer,integer,boolean,text) from public,anon;
grant execute on function public.finance_editar_cartao(uuid,text,text,text,integer,integer,boolean,text) to authenticated;
revoke all on function public.finance_normalizar_pagamento_conta(),public.finance_snapshot_conta_paga() from public,anon,authenticated;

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
  if actor is null and auth.jwt()->>'role'='service_role' then
    actor:=new.user_id;
    if actor is null or not public.finance_service_access(actor) or not (new.workspace_id=actor or exists(select 1 from public.workspace_members m where m.workspace_id=new.workspace_id and m.user_id=actor)) then raise exception 'Acesso inválido para registrar a compra';end if;
  end if;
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
    'Compra parcelada',coalesce(nullif(new.forma_pagamento,''),'Crédito'),new.descricao,new.valor_total,
    coalesce(nullif(new.conta_pagamento,''),nullif(new.banco,''),''),new.categoria_gasto,'expense',false)
  returning id into new.compra_lancamento_id;
  return new;
end;
$$;
