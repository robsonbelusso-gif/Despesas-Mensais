-- Sodotarp Finance — aba Contas (v63)
-- RODAR UMA ÚNICA VEZ no SQL Editor do projeto seiva-casal
-- (ref oirzrkyyvmjkvpcrdzfn). NUNCA rodar no projeto "Valora".
--
-- O QUE CRIA
--   public.contas            — contas fixas e parceladas, por espaço
--   public.contas_pagamentos — baixa do mês (conta_id + mes + pago_em)
--   public.entradas          — salários / entradas por pessoa, por espaço
--
-- MODELO (genérico, vale para qualquer usuário — nada aqui é específico
-- do Robson; os dados dele entram só no seed, nos espaços dele):
--   - Espaço Pessoal: workspace_id = uid do usuário (só ele vê).
--   - Espaço Casal: workspace_id = id do workspace compartilhado.
--   - Fixas: mesmo valor todo mês (parcelas = 1).
--   - Parceladas: valor_total dividido em N parcelas mensais de
--     valor_parcela; parcela_atual = em qual parcela está no mês atual.
--     A parcela do mês M é derivada de inicio_mes (primeiro mês da
--     conta): parcela(M) = meses entre inicio_mes e M + 1. Dar baixa
--     NÃO cria lançamento (não duplica com os gastos) — só registra
--     o pagamento daquele mês em contas_pagamentos.
--   - Divisão do Casal: split_user_id + split_pct guardam a parte de
--     UM membro (o outro fica com 100 - split_pct). Padrão 50/50.
--     No Pessoal a divisão não se aplica (100% da pessoa).
--   - Entradas: salário de cada um, com dia do recebimento (dia pode
--     ser null quando não há dia fixo).
--
-- IDEMPOTENTE: as tabelas são criadas com IF NOT EXISTS e os seeds
-- usam ON CONFLICT DO NOTHING (índices únicos abaixo), então rodar
-- duas vezes não duplica nada.

-- ================= Contas =================
create table if not exists public.contas (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  user_id uuid references auth.users(id),
  descricao text not null,
  classe text not null default 'Fixa' check (classe in ('Fixa', 'Variável', 'Extra')),
  categoria text not null default 'Única' check (categoria in ('Única', 'Parcelado')),
  conta_pagamento text not null default 'Conta Conjunta',
  banco text not null default '',
  dia_vencimento integer not null check (dia_vencimento between 1 and 31),
  valor_total numeric(12,2) not null check (valor_total > 0),
  parcelas integer not null default 1 check (parcelas >= 1),
  parcela_atual integer not null default 1 check (parcela_atual >= 1),
  valor_parcela numeric(12,2) not null check (valor_parcela > 0),
  split_user_id uuid references auth.users(id),
  split_pct numeric(5,2) not null default 50 check (split_pct between 0 and 100),
  inicio_mes text, -- 'YYYY-MM', primeiro mês em que a conta aparece; null = sempre
  ativa boolean not null default true,
  created_at timestamptz not null default now()
);

-- Uma conta por descrição + dia + classe em cada espaço (evita duplicar
-- o seed; as duas "Ração" do Casal têm dias diferentes, então passam).
create unique index if not exists contas_unicas
  on public.contas (workspace_id, descricao, dia_vencimento, classe);

-- ================= Baixas do mês =================
create table if not exists public.contas_pagamentos (
  conta_id uuid not null references public.contas(id) on delete cascade,
  mes text not null, -- 'YYYY-MM'
  pago_em timestamptz not null default now(),
  primary key (conta_id, mes)
);

-- ================= Entradas (salários) =================
create table if not exists public.entradas (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  user_id uuid references auth.users(id),
  descricao text not null,
  valor numeric(12,2) not null check (valor > 0),
  dia integer check (dia between 1 and 31),
  pessoa text not null default '',
  created_at timestamptz not null default now()
);

create unique index if not exists entradas_unicas
  on public.entradas (workspace_id, descricao);

-- ================= RLS =================
alter table public.contas enable row level security;
alter table public.contas_pagamentos enable row level security;
alter table public.entradas enable row level security;

drop policy if exists "membro ve contas" on public.contas;
create policy "membro ve contas" on public.contas
  for select using (workspace_id = auth.uid()
    or public.is_workspace_member(workspace_id));
drop policy if exists "membro grava contas" on public.contas;
create policy "membro grava contas" on public.contas
  for all using (workspace_id = auth.uid()
    or public.is_workspace_member(workspace_id))
  with check (workspace_id = auth.uid()
    or public.is_workspace_member(workspace_id));

drop policy if exists "membro ve baixas" on public.contas_pagamentos;
create policy "membro ve baixas" on public.contas_pagamentos
  for select using (exists (select 1 from public.contas c
    where c.id = contas_pagamentos.conta_id
    and (c.workspace_id = auth.uid() or public.is_workspace_member(c.workspace_id))));
drop policy if exists "membro grava baixas" on public.contas_pagamentos;
create policy "membro grava baixas" on public.contas_pagamentos
  for all using (exists (select 1 from public.contas c
    where c.id = contas_pagamentos.conta_id
    and (c.workspace_id = auth.uid() or public.is_workspace_member(c.workspace_id))))
  with check (exists (select 1 from public.contas c
    where c.id = contas_pagamentos.conta_id
    and (c.workspace_id = auth.uid() or public.is_workspace_member(c.workspace_id))));

drop policy if exists "membro ve entradas" on public.entradas;
create policy "membro ve entradas" on public.entradas
  for select using (workspace_id = auth.uid()
    or public.is_workspace_member(workspace_id));
drop policy if exists "membro grava entradas" on public.entradas;
create policy "membro grava entradas" on public.entradas
  for all using (workspace_id = auth.uid()
    or public.is_workspace_member(workspace_id))
  with check (workspace_id = auth.uid()
    or public.is_workspace_member(workspace_id));

-- ================= Permissões (mesmo padrão da auditoria de 07/12/2026) =================
grant all on public.contas to anon, authenticated, service_role;
grant all on public.contas_pagamentos to anon, authenticated, service_role;
grant all on public.entradas to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

-- ================= SEED — só nos espaços do Robson =================
-- Pessoal do Robson: workspace_id = uid dele (ab051e38-9541-4f3e-9db4-fa05ed403e84).
-- O Pessoal da Yanca NÃO recebe nada (fica vazio; ela cadastra as dela).
-- Casal: workspace 2f0f2e2b-7f88-4aec-b95c-075f5db66568, divisão 50/50.
-- Salário: só o do Robson (R$ 7.100), no Pessoal dele. Nada para a Yanca.

-- --- Contas Pessoais (Robson) ---
insert into public.contas (workspace_id, user_id, descricao, classe, categoria, conta_pagamento, banco, dia_vencimento, valor_total, parcelas, parcela_atual, valor_parcela, inicio_mes)
values
  ('ab051e38-9541-4f3e-9db4-fa05ed403e84','ab051e38-9541-4f3e-9db4-fa05ed403e84','Academia','Fixa','Única','Conta Conjunta','Sicoob',11,80,1,1,80,'2026-12'),
  ('ab051e38-9541-4f3e-9db4-fa05ed403e84','ab051e38-9541-4f3e-9db4-fa05ed403e84','Vivo Telefonia','Fixa','Única','Débito Automático','Sicoob',29,64,1,1,64,'2026-12'),
  ('ab051e38-9541-4f3e-9db4-fa05ed403e84','ab051e38-9541-4f3e-9db4-fa05ed403e84','Chat GPT Plus','Fixa','Única','Conta Conjunta','Sicoob',11,99.90,1,1,99.90,'2026-12'),
  ('ab051e38-9541-4f3e-9db4-fa05ed403e84','ab051e38-9541-4f3e-9db4-fa05ed403e84','Panela Pressão','Extra','Parcelado','Cartão Robson','Sicoob',19,151.96,4,1,37.99,'2026-12'),
  ('ab051e38-9541-4f3e-9db4-fa05ed403e84','ab051e38-9541-4f3e-9db4-fa05ed403e84','Presente Relógio Amor','Extra','Parcelado','Cartão Robson','ML',16,1515,10,1,151.50,'2026-12'),
  ('ab051e38-9541-4f3e-9db4-fa05ed403e84','ab051e38-9541-4f3e-9db4-fa05ed403e84','Relógio Casio MDV 107','Extra','Parcelado','Cartão Robson','ML',16,550,10,1,55,'2026-12'),
  ('ab051e38-9541-4f3e-9db4-fa05ed403e84','ab051e38-9541-4f3e-9db4-fa05ed403e84','Power Bank Geonav','Extra','Parcelado','Cartão Robson','ML',16,129.60,4,1,32.40,'2026-12'),
  ('ab051e38-9541-4f3e-9db4-fa05ed403e84','ab051e38-9541-4f3e-9db4-fa05ed403e84','Suplemento','Extra','Parcelado','Cartão Robson','Sicoob',19,178.80,4,1,44.70,'2026-12'),
  ('ab051e38-9541-4f3e-9db4-fa05ed403e84','ab051e38-9541-4f3e-9db4-fa05ed403e84','Mecânica Meurer','Extra','Parcelado','Outro','Pix',15,2187,5,1,437.40,'2027-01')
on conflict (workspace_id, descricao, dia_vencimento, classe) do nothing;

-- --- Contas Conjuntas (Casal, 50/50) ---
insert into public.contas (workspace_id, user_id, descricao, classe, categoria, conta_pagamento, banco, dia_vencimento, valor_total, parcelas, parcela_atual, valor_parcela, split_user_id, split_pct, inicio_mes)
values
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Aluguel','Fixa','Única','Conta Conjunta','Pix',10,1300,1,1,1300,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Internet','Fixa','Única','Débito Automático','Sicoob',10,110,1,1,110,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Condomínio','Fixa','Única','Conta Conjunta','Pix',10,200,1,1,200,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Banho Dogs','Fixa','Única','Conta Conjunta','Pix',10,190,1,1,190,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Ração','Fixa','Parcelado','Cartão Yanca','Sicredi',18,93.28,1,1,93.28,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Ração','Fixa','Parcelado','Conta Conjunta','Sicoob',11,296.10,3,1,98.70,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Energia','Fixa','Única','Débito Automático','Sicoob',11,264.06,1,1,264.06,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Petiko','Extra','Parcelado','Cartão Yanca','Sicredi',10,100,1,1,100,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Geladeira','Extra','Parcelado','Cartão Robson','C6 Bank',20,3966,10,1,396.60,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Seguro HDI','Extra','Parcelado','Cartão Robson','C6 Bank',20,1708,7,1,244,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Financiamento Sicoob','Extra','Parcelado','Débito Automático','Sicoob',15,39528,36,1,1098,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Painel TV','Extra','Parcelado','Cartão Robson','Mercado Pago',16,3271.44,24,1,136.31,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Penteadeira','Extra','Parcelado','Cartão Robson','Mercado Pago',16,1233.48,12,1,102.79,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12'),
  ('2f0f2e2b-7f88-4aec-b95c-075f5db66568','ab051e38-9541-4f3e-9db4-fa05ed403e84','Bola Futebol Brayan','Extra','Parcelado','Conta Conjunta','Amazon',19,137.40,4,1,34.35,'ab051e38-9541-4f3e-9db4-fa05ed403e84',50,'2026-12')
on conflict (workspace_id, descricao, dia_vencimento, classe) do nothing;

-- --- Entrada: só o salário do Robson (R$ 7.100), no Pessoal dele ---
insert into public.entradas (workspace_id, user_id, descricao, valor, dia, pessoa)
values ('ab051e38-9541-4f3e-9db4-fa05ed403e84','ab051e38-9541-4f3e-9db4-fa05ed403e84','Salário Robson',7100,null,'Robson')
on conflict (workspace_id, descricao) do nothing;

-- ================= Conferência (rodar depois do seed) =================
-- select 'pessoal_mensal', coalesce(sum(valor_parcela),0) from public.contas
--   where workspace_id='ab051e38-9541-4f3e-9db4-fa05ed403e84'; -- esperado: 1002.89
-- select 'casal_mensal', coalesce(sum(valor_parcela),0) from public.contas
--   where workspace_id='2f0f2e2b-7f88-4aec-b95c-075f5db66568'; -- esperado: 4368.09
-- select 'pessoal_n', count(*) from public.contas
--   where workspace_id='ab051e38-9541-4f3e-9db4-fa05ed403e84'; -- esperado: 9
-- select 'casal_n', count(*) from public.contas
--   where workspace_id='2f0f2e2b-7f88-4aec-b95c-075f5db66568'; -- esperado: 14
-- select 'entradas', descricao, valor from public.entradas; -- esperado: 1 linha, Salário Robson 7100
-- Dezembro/2026 (Mecânica começa em 2027-01, então fora): pessoal de
-- dezembro = 1002.89 - 437.40 = 565.49; casal de dezembro = 4368.09.
