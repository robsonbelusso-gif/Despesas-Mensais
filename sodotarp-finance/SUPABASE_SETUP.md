# Sincronização + login gratuitos — Supabase (plano grátis)

O app já vem com o código pronto (`store.js` + `auth.js` + `config.js`).
Falta só criar o projeto no Supabase, rodar o SQL, ligar o login por
e-mail e colar 2 valores no app. Leva uns 15 minutos. **Não precisa
pagar nada**: o plano grátis do Supabase (500 MB de banco, 50 mil
logins/mês) é folgado para os gastos do casal.

> **Importante:** crie um projeto **novo e separado**, só para vocês.
> Nunca use o projeto Supabase do Seiva original nem cole aqui nenhuma
> chave dele. E nunca cole a chave `service_role` (chave secreta) no app —
> só a chave `anon public`.

## Passo 1 — Criar o projeto

1. Abra https://supabase.com e crie uma conta grátis (pode entrar com o GitHub).
2. Clique em **New project**.
3. Nome: `seiva-casal`.
4. **Database Password**: crie uma senha forte e anote (é a senha do banco, não vai no app).
5. **Region**: escolha **South America (São Paulo)**.
6. Clique em **Create new project** e aguarde 1–2 minutos até provisionar.

## Passo 2 — Criar as tabelas (workspaces, membros, lançamentos, metas, fixas)

1. No menu lateral, abra **SQL Editor** → **New query**.
2. Cole o SQL abaixo e clique em **Run**.

```sql
-- Espaços: Pessoal (um por usuário) e Casal/Família (compartilhado).
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  tipo text not null check (tipo in ('casal', 'familia')),
  codigo_convite text not null unique,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

-- Quem pertence a cada espaço. O casal Robson+Yanca compartilha UM
-- workspace_id: os dois logins entram na mesma linha de workspace.
create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  papel text not null default 'membro' check (papel in ('membro', 'admin')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

-- Lançamentos (novos E histórico). O histórico de 259 lançamentos do
-- casal (12/09 a 06/12/2026) é migrado para cá com historico=true, no
-- workspace Casal de Robson+Yanca — e só eles o veem, via RLS.
-- Cada lançamento tem dono (user_id) E espaço (workspace_id).
-- Espaço pessoal: workspace_id = auth.uid().
create table if not exists public.lancamentos (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  user_id uuid not null references auth.users(id),
  data date not null,
  hora text not null default '',
  pessoa text not null,
  origem text not null default 'App',
  pagamento text not null,
  local text not null,
  valor numeric(12,2) not null check (valor > 0),
  cartao text not null default 'Não identificado',
  categoria text not null default 'Outros',
  kind text not null default 'expense',
  historico boolean not null default false,
  created_at timestamptz not null default now()
);

-- Metas mensais por categoria (teto por mês, por espaço).
create table if not exists public.metas (
  workspace_id uuid not null,
  categoria text not null,
  teto numeric(12,2) not null check (teto > 0),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, categoria)
);

-- Despesas fixas que se repetem todo mês (por espaço).
create table if not exists public.despesas_fixas (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  descricao text not null,
  valor numeric(12,2) not null check (valor > 0),
  categoria text not null default 'Outros',
  dia integer not null check (dia between 1 and 31),
  created_at timestamptz not null default now()
);

-- Segurança (RLS): só quem é membro do espaço vê/mexe nos dados dele.
-- O espaço pessoal usa workspace_id = auth.uid(), então o próprio
-- usuário sempre é "membro" de si mesmo.
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.lancamentos enable row level security;
alter table public.metas enable row level security;
alter table public.despesas_fixas enable row level security;

create policy "membro ve espaco" on public.workspaces
  for select using (
    created_by = auth.uid()
    or exists (select 1 from public.workspace_members m
               where m.workspace_id = workspaces.id and m.user_id = auth.uid())
  );
create policy "criar espaco" on public.workspaces
  for insert with check (created_by = auth.uid());

create policy "membro ve membros" on public.workspace_members
  for select using (user_id = auth.uid()
    or exists (select 1 from public.workspace_members m
               where m.workspace_id = workspace_members.workspace_id and m.user_id = auth.uid()));
create policy "entrar no espaco" on public.workspace_members
  for insert with check (user_id = auth.uid());

create policy "membro ve lancamentos" on public.lancamentos
  for select using (workspace_id = auth.uid()
    or exists (select 1 from public.workspace_members m
               where m.workspace_id = lancamentos.workspace_id and m.user_id = auth.uid()));
create policy "membro insere lancamentos" on public.lancamentos
  for insert with check (user_id = auth.uid() and (workspace_id = auth.uid()
    or exists (select 1 from public.workspace_members m
               where m.workspace_id = lancamentos.workspace_id and m.user_id = auth.uid())));
create policy "dono apaga lancamento" on public.lancamentos
  for delete using (user_id = auth.uid() and coalesce(historico, false) = false);

create policy "membro ve metas" on public.metas
  for select using (workspace_id = auth.uid()
    or exists (select 1 from public.workspace_members m
               where m.workspace_id = metas.workspace_id and m.user_id = auth.uid()));
create policy "membro grava metas" on public.metas
  for all using (workspace_id = auth.uid()
    or exists (select 1 from public.workspace_members m
               where m.workspace_id = metas.workspace_id and m.user_id = auth.uid()))
  with check (workspace_id = auth.uid()
    or exists (select 1 from public.workspace_members m
               where m.workspace_id = metas.workspace_id and m.user_id = auth.uid()));

create policy "membro ve fixas" on public.despesas_fixas
  for select using (workspace_id = auth.uid()
    or exists (select 1 from public.workspace_members m
               where m.workspace_id = despesas_fixas.workspace_id and m.user_id = auth.uid()));
create policy "membro grava fixas" on public.despesas_fixas
  for all using (workspace_id = auth.uid()
    or exists (select 1 from public.workspace_members m
               where m.workspace_id = despesas_fixas.workspace_id and m.user_id = auth.uid()))
  with check (workspace_id = auth.uid()
    or exists (select 1 from public.workspace_members m
               where m.workspace_id = despesas_fixas.workspace_id and m.user_id = auth.uid()));
```

3. Confirme que apareceu **Success. No rows returned** (ou similar).
4. Para conferir: menu **Table Editor** → as 5 tabelas devem existir, vazias.

## Passo 3 — Ligar o login por e-mail (Auth)

1. Menu lateral → **Authentication** → **Sign In / Providers**.
2. Ligue o provedor **Email** (já vem ligado por padrão na maioria dos
   projetos — confira se está **Enabled**).
3. Deixe a confirmação de e-mail como está (padrão): quem criar o acesso
   recebe um e-mail para confirmar antes de entrar. O app já trata isso
   (avisa na tela de login).

## Passo 4 — Copiar URL e chave anon

1. Menu lateral → **Project Settings** (ícone de engrenagem) → **API**.
2. Copie:
   - **Project URL** (ex.: `https://abcdefghijklm.supabase.co`)
   - **anon public** (chave longa, em **Project API keys**).
3. **Não copie a `service_role` key.** Ela é secreta e nunca vai no app.

## Passo 5 — Colar no app e ligar o Auth

1. Abra o arquivo `config.js` desta pasta.
2. Cole os valores e ligue o Auth:

```js
window.SEIVA_CONFIG = {
  SUPABASE_URL: "https://abcdefghijklm.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOi...",
  AUTH_ENABLED: true,
  CASAL_WORKSPACE_ID: "",
};
```

3. Salve e suba o app novamente para o GitHub Pages (mesmo processo de
   antes — todos os arquivos da pasta, incluindo `config.js`, `store.js`
   e `auth.js`). **Incremente o `?v=` dos scripts nas páginas** (v3 → v4)
   para ninguém ficar com arquivo antigo em cache.

## Passo 6 — Criar o espaço Casal e liberar a base histórica

1. Um dos dois entra no app (tela de login → **Criar acesso** com e-mail
   e senha), confirma o e-mail se o Supabase pedir, e entra.
2. No Dashboard, no cartão **Espaço Casal**, clique em
   **Criar espaço Casal** — o app mostra o código de convite (6 letras).
3. A outra pessoa cria o próprio acesso, entra, e no mesmo cartão usa
   **Entrar com o código** com o código do passo 2. Pronto: os dois
   veem os mesmos dados do casal.
4. O Dashboard mostra o `id` do espaço Casal criado — copie esse valor
   para `CASAL_WORKSPACE_ID` em `config.js` e republique. O histórico
   de 259 lançamentos aparece para os dois porque pertence a esse
   workspace (via RLS) — não pelo campo em si.

## Passo 7 — Testar nos dois celulares

1. Abra o app no celular do Robson e no da Yanca.
2. O selo no topo deve mostrar **"Sincronizado ✓"** nos dois.
3. Lance um gasto de teste num dos celulares (ex.: R$ 0,10, Teste,
   Dinheiro, Outros) no espaço Casal.
4. Atualize a página no outro celular: o gasto deve aparecer no Dashboard
   e na lista, com o selo "novo".
5. Apague o gasto de teste no app (botão "excluir" na lista) e confira que
   some nos dois.
6. Troque para o espaço **Pessoal** no seletor do topo e confira que o
   Dashboard fica zerado (só seus gastos) e que o gasto de teste do casal
   não aparece lá.

## Como funciona por dentro

- **Base histórica (259 lançamentos, R$ 34.591,34):** migrada para a
  tabela `lancamentos` no Supabase, com `historico = true`, no espaço
  Casal de Robson+Yanca. Só os dois a veem (RLS). O arquivo `data.js`
  ficou vazio e não contém mais os dados do casal. Linhas históricas
  não mostram o botão "excluir" no app e a policy de delete do banco
  também impede apagá-las — nem por API direta.
- **Lançamentos novos:** vão para a tabela `lancamentos` no Supabase,
  sempre com `workspace_id` + `user_id`, e são lidos só por quem é
  membro daquele espaço. O `localStorage` passa a ser só um cache para
  uso offline (chaves por espaço).
- **Metas e fixas:** também por espaço (`metas` e `despesas_fixas`),
  com o mesmo isolamento por RLS.
- **Migração automática:** se já houver lançamentos novos salvos só num
  celular (localStorage) quando a sincronização for ligada, eles são
  enviados ao Supabase automaticamente na primeira abertura (por espaço).
- **Sem internet:** o app continua funcionando e salva só no aparelho;
  o selo mostra "Sem conexão — salvo só aqui". Ao voltar a internet,
  recarregue a página para sincronizar.
- **Exportação CSV:** continua funcionando igual (botões na página
  Lançamentos), no formato
  `data;hora;pessoa;origem;pagamento;local;valor;cartao;categoria`.

## Se algo der errado

- Selo "Só neste aparelho": `config.js` ainda está com os campos vazios
  ou o app publicado ainda é a versão antiga — confira se o upload
  incluiu `config.js`, `store.js` e `auth.js`, e se o `?v=` foi
  incrementado.
- Selo "Sem conexão": confira a URL e a chave anon em `config.js`, e se
  o SQL do Passo 2 rodou sem erro (as 5 tabelas existem?).
- Login redireciona sempre para a tela de login: `AUTH_ENABLED` está
  `true` mas a sessão expirou ou o e-mail ainda não foi confirmado —
  entre novamente (ou confirme o e-mail).
- Gasto não aparece no outro celular: confira se os dois estão no mesmo
  espaço (seletor Pessoal/Casal no topo) e se abriram o app **depois**
  da publicação com o `config.js` preenchido; recarregue a página.
- Base histórica sumiu depois do login: confira no Table Editor se a
  tabela `lancamentos` tem as 259 linhas com `historico = true` no
  workspace Casal (`2f0f2e2b-7f88-4aec-b95c-075f5db66568`). Se não tiver,
  rode os 4 arquivos de `migracao-historico/` (chunk-1.sql a chunk-4.sql)
  no SQL Editor, na ordem.
