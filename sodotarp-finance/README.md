# Seiva Casal — Robson & Yanca (versão simples)

App web próprio e separado, só para os dois. **Não mexe** no repositório
`robsonbelusso-gif/seiva-finance-agent` (branch `develop`, onde o GPT está
trabalhando) nem no painel `Despesas-Mensais` do GitHub Pages.

## Páginas

| Página | O que tem |
|---|---|
| `index.html` | **Dashboard** — total, por pessoa (com %), ticket médio, lançamentos novos; evolução mensal, por categoria, por pagamento, por cartão e evolução diária do mês (empilhada Robson/Yanca); **metas do mês** e **despesas fixas** |
| `lancamentos.html` | **Lançamentos** — lista detalhada com filtros por mês, pessoa, categoria, pagamento, cartão e busca por local; exportação CSV; apagar lançamentos novos |
| `lancar.html` | **Lançar gasto** — formulário rápido + últimos lançamentos novos |
| `relatorio.html` | **Relatório mensal** — total do mês, por pessoa, por categoria, maiores gastos e comparação com o mês anterior |
| `login.html` | **Entrar / Criar acesso** — login com e-mail e senha (Supabase Auth); só vale quando o Auth estiver ligado (ver abaixo) |

Navegação por botões grandes no topo de todas as páginas, com destaque
forte na página atual, seletor de espaço (Pessoal / Casal) e selo de
sincronização visível. Site 100% estático, sem framework — abre no
Safari sem login enquanto o Auth estiver desligado.

## Arquivos

| Arquivo | Conteúdo |
|---|---|
| `index.html` / `lancamentos.html` / `lancar.html` / `relatorio.html` / `login.html` | As páginas (assets com `?v=3` para quebrar o cache — ver “Cache” abaixo) |
| `styles.css` | Visual próprio (verde, sem dependência externa) |
| `config.js` | Configuração: URL + chave anon do Supabase (vazias por padrão), `AUTH_ENABLED: false`, `CASAL_WORKSPACE_ID: ""` |
| `store.js` | Camada de dados por espaço: Supabase quando configurado, localStorage quando não |
| `auth.js` | Login/cadastro (Supabase Auth), guarda de sessão, espaços Pessoal/Casal, código de convite |
| `app.js` | Regras de finanças, agregações, filtros, formulário rápido, metas, fixas, relatório, exportação CSV |
| `data.js` | Arquivo vazio (mantido só para não quebrar o carregamento); o histórico migrado vive na tabela `lancamentos` do Supabase |
| `SUPABASE_SETUP.md` | Passo a passo para ativar sincronização + login (gratuito) |

Base: **259 lançamentos, R$ 34.591,34, 12/09/2026 a 06/12/2026**
(Robson 118 · Yanca 141). Sem nenhum lançamento de teste
(R$ 5,00 / R$ 0,10 / R$ 0,15 / R$ 1,00 de 06/12/2026).

## Espaços: Pessoal / Casal (modelo do Seiva original)

Depois do login, cada pessoa escolhe o espaço no seletor do topo:

- **Pessoal** — só ela vê: dashboard e lançamentos só dela. O espaço
  pessoal é o próprio `user_id` (`workspace_id = auth.uid()`).
- **Casal** — Robson + Yanca veem os mesmos dados. Os dois logins
  compartilham UM `workspace_id` (ver “Como o casal se vincula” abaixo).

A **base histórica de 259 lançamentos pertence ao espaço Casal de
Robson+Yanca**: vive na tabela `lancamentos` do Supabase, com
`historico = true`, e só os membros desse espaço a veem (RLS) — nunca
no Pessoal e nunca para outros usuários. Linhas históricas não mostram
o botão "excluir" e a policy de delete do banco também impede apagá-las.

- Sem login (modo atual): a base aparece no Casal, como hoje.
- Com login: a base só aparece se o espaço Casal atual for o workspace
  configurado em `CASAL_WORKSPACE_ID`. Enquanto esse campo estiver vazio,
  **nenhum usuário logado vê a base** (padrão seguro).

### Como o casal se vincula

1. Um dos dois cria o espaço Casal no Dashboard (cartão “Espaço Casal”,
   só aparece com login e Supabase configurado) — o app gera um código
   de convite de 6 letras (ex.: `K7M2QX`) e grava o casal em
   `workspaces` + `workspace_members`.
2. A outra pessoa entra no app, vai ao Dashboard e usa o mesmo código no
   campo “Entrar com o código”. Pronto: os dois passam a ter o mesmo
   `workspace_id` e veem os mesmos lançamentos, metas e fixas do casal.
3. O `CASAL_WORKSPACE_ID` é o `id` desse workspace — ele aparece no
   Dashboard (cartão “Espaço Casal”) para copiar e colar em `config.js`.

## Login (Supabase Auth) — pronto no código, desligado por padrão

- `login.html` tem as duas abas: **Entrar** (e-mail + senha) e
  **Criar acesso** (cadastro com e-mail e senha, via Supabase Auth
  `signUp`). Cada pessoa cria o próprio acesso — ninguém precisa do
  e-mail da outra pessoa. **Nenhum usuário foi criado e nenhuma senha
  está no código.**
- As 3 páginas principais + o relatório têm guarda de sessão: com o
  Auth ligado e sem sessão, redirecionam para `login.html`. Com o Auth
  desligado (padrão atual), tudo funciona como antes, sem login.
- O login **só passa a valer** quando o Supabase estiver configurado E
  `AUTH_ENABLED: true` em `config.js` (ver `SUPABASE_SETUP.md`). Até lá,
  `login.html` mostra um aviso de que o login ainda não está ativado.
- Botão **Sair** aparece no topo quando há sessão.
- Se o e-mail precisar de confirmação (padrão do Supabase), a pessoa
  recebe o e-mail de confirmação e depois entra normalmente.

## Funcionalidades

1. **Dashboard** — total, por pessoa (com %), ticket médio, lançamentos
   novos; evolução mensal, por categoria, por pagamento, por cartão e
   evolução diária do mês (empilhada Robson/Yanca).
2. **Lançar gasto (rápido)** — quem gastou, valor (aceita `45,90`), local,
   data, pagamento, cartão, categoria. Data de hoje e quem gastou já vêm
   preenchidos; pagamento, cartão e categoria lembram o último uso.
   Atualiza os totais na hora. Aplica as regras do Seiva: avisa possível
   duplicata e pede confirmação; transferência interna marcada não entra
   no total. Pix/Dinheiro força cartão "Não se aplica", como nos atalhos.
3. **Lista detalhada** — filtros por mês, pessoa, categoria, pagamento,
   cartão e busca por local. Lançamentos novos têm selo "novo" e podem
   ser excluídos; a base histórica não pode ser alterada por aqui.
4. **Sincronização (pronta no código, aguardando ativação)** — ver
   `SUPABASE_SETUP.md`. Com o Supabase configurado, os lançamentos novos
   ficam na tabela `lancamentos` e aparecem nos dois celulares; o selo no
   topo mostra "Sincronizado ✓". Sem configurar, ficam no `localStorage`
   (chaves por espaço: `seiva-casal-novos-v1` para Casal,
   `seiva-casal-pessoal-v1` para Pessoal), só neste navegador, e o selo
   mostra "Só neste aparelho". Sem internet, o app salva localmente e o
   selo mostra "Sem conexão — salvo só aqui".
5. **Metas mensais por categoria** — no Dashboard, defina um teto por
   categoria para o mês. O app mostra quanto já gastou vs. a meta, com
   barra de progresso e alerta visual quando estourar (≥ 100% em
   vermelho, ≥ 80% em laranja). Metas editáveis e salvas por espaço
   (localStorage `seiva-casal-metas-v1` / tabela `metas` no Supabase).
6. **Despesas fixas** — cadastro simples (descrição, valor, categoria,
   dia do mês). No mês, cada fixa aparece com o estado: paga (quando já
   existe um lançamento no mês com o mesmo valor e descrição) ou a pagar,
   com botão “Lançar agora” que cria o gasto do mês num toque. Salvas
   por espaço (localStorage `seiva-casal-fixas-v1` / tabela
   `despesas_fixas` no Supabase).
7. **Contas — fixas, parceladas e entradas (v65)** — página
   `contas.html`, separada de Despesas fixas: cadastre contas fixas
   (mesmo valor todo mês) e parceladas (valor total em N parcelas
   RESTANTES — o número da planilha é o que falta; a baixa diminui o
   restante sozinha e, zerando, a conta vira Quitada), cada linha
   editável, com dia de vencimento, onde paga e banco. “Dar baixa” marca a conta como paga no mês — não cria
   lançamento, para não duplicar com os gastos. No Casal, a divisão é
   editável por conta (padrão 50/50). Entradas (salários) por pessoa. O
   resumo do mês mostra entradas, despesas (pessoais + parte do casal) e
   caixa final. Tabelas `contas`, `contas_pagamentos` e `entradas` no
   Supabase (SQL em `sql/contas-v65.sql`); sem elas, a aba funciona só
   localmente. A aba é genérica — todo usuário novo abre vazia; os dados
   semeados ficam só nos espaços do Robson (Pessoal dele e Casal).
8. **Relatório mensal** — página `relatorio.html`: escolha o mês e veja
   total, por pessoa, por categoria, os 5 maiores gastos e a comparação
   com o mês anterior (diferença em R$ e %).
8. **Exportação CSV** — "Exportar lançamentos novos" gera CSV no mesmo
   formato dos arquivos limpos
   (`data;hora;pessoa;origem;pagamento;local;valor;cartao;categoria`,
   valor com vírgula), pronto para juntar no fim do mês. "Exportar tudo"
   inclui a base.

Sem agente, sem Open Finance, sem WhatsApp — por decisão de escopo
desta versão simples. **Acerto do casal não está no escopo** (excluído
pelo Robson).

## Cache — por que o Dashboard já apareceu em branco uma vez

Em 06/12/2026 o Dashboard apareceu com os valores em "—" e gráficos
vazios numa sessão fresca, depois de a versão de 3 páginas ter entrado
no ar. Causa diagnosticada (verificada no histórico do GitHub): o
GitHub Pages serviu um **conjunto misto de arquivos** — HTML novo (v2)
com o `app.js` antigo (v1) em cache. O `app.js` da v1 chamava
`initFilters()` sem checar se o elemento existia; na v2 o Dashboard não
tem os filtros (eles ficam só em `lancamentos.html`), então o código
quebrava com `TypeError` antes de `render()` e os KPIs ficavam em "—".
O inverso também é fatal (HTML v1 + `app.js` v2 quebra em `Store`
indefinido).

Correções aplicadas nesta versão (v3):

- **Versionamento dos assets** em todas as páginas:
  `styles.css?v=3`, `config.js?v=3`, `data.js?v=3`, `store.js?v=3`,
  `auth.js?v=3`, `app.js?v=3`. **A cada publicação com mudança,
  incremente o número em todas as páginas** (v3 → v4…).
- **Inicialização blindada** em `app.js`: cada passo de init e cada
  renderizador roda dentro de `safe()` (try/catch); a base é protegida
  por `BASE_OK`; `Store`/`Auth` ausentes não travam o app; qualquer
  falha mostra um banner de erro visível (`#error-banner`) em vez de
  página em branco.

## O que foi copiado do Seiva (develop, só leitura via GitHub)

- `src/lib/finance/movement-semantics.ts` → `app.js: classifyMovement()`
  e `affectsExpenseTotal()`: Pix recebido = entrada, Pix enviado = saída,
  transferência interna entre contas/membros do mesmo espaço = movimento
  interno e **não entra no total de despesas**; direção desconhecida =
  "A revisar".
- `src/lib/finance/duplicate-candidate.ts` → `app.js: isPotentialDuplicate()`:
  mesmo valor + mesma data + mesma descrição + mesma pessoa = duplicata
  candidata. Adaptado ao nosso modelo (sem `accountId`/`workspaceId`).
  Uma candidata **nunca é mesclada sozinha**: o app avisa e pede confirmação.
- `src/lib/lancamentos.ts` → helpers de data/mês (`todayISO`,
  `monthOfDate`, `formatISODate`, `monthName`) e mês de competência YYYY-MM.
- `src/routes/_authenticated/dashboard.tsx` → estrutura do dashboard:
  cartões de indicadores + visão por mês.
- `src/components/lancamentos/transaction-dialog.tsx` → campos do
  formulário de lançamento (tipo, descrição, valor, conta/cartão,
  categoria, data).
- **Não copiado:** `.env`, segredos, nada do Supabase original, login,
  agente, Open Finance, WhatsApp.

## Como abrir / testar localmente

```bash
cd ~/workspace/financasbi/seiva-casal
python3 -m http.server 8765
# abrir http://localhost:8765/ no navegador
```

Ou abrir `index.html` direto no navegador (funciona, pois não há fetch;
os dados vêm do Supabase quando configurado, ou do localStorage).

Testes feitos em 07/12/2026 (v3 — correção de cache/botões + login +
espaços + metas + fixas + relatório): `node --check` em todos os JS;
servidor local + jsdom — (resultados no relatório de entrega; nenhum
dado de teste ficou no app).

Para testar o formulário: lançar um gasto de teste (ex.: R$ 0,10,
Teste, Dinheiro, Outros), conferir o total no Dashboard, exportar o CSV
e depois apagar o lançamento na lista.

## Publicação (GitHub Pages)

Subir **todos** os arquivos desta pasta para o GitHub Pages (mesmo
processo usado antes — pasta `seiva-casal/` no repo `Despesas-Mensais`
ou repo novo). Arquivos obrigatórios: `index.html`, `lancamentos.html`,
`lancar.html`, `relatorio.html`, `login.html`, `config.js`, `store.js`,
`auth.js`, `app.js`, `data.js`, `styles.css`. Sem eles o app não abre
ou não sincroniza. **Lembre de incrementar o `?v=` dos assets a cada
publicação com mudança.**

## O que ainda falta (pendente — não está pronto)

1. **Ativar o Supabase no app publicado**: rodar o SQL novo
   (`SUPABASE_SETUP.md` — workspaces, membros, lançamentos com
   `workspace_id`/`user_id`, metas, fixas + RLS), ligar o provedor
   E-mail no Auth, preencher `config.js` (URL + anon key +
   `AUTH_ENABLED: true`) e republicar. Até lá, login e sync continuam
   desligados e o app funciona só localmente, como hoje.
2. **Criar o espaço Casal no app** (um dos dois, com login) e colar o
   `id` do workspace em `CASAL_WORKSPACE_ID` no `config.js`. O histórico
   de 259 lançamentos pertence a esse workspace (via RLS).
3. **Testar nos dois celulares**: cadastro/login dos dois, entrar no
   Casal com o código de convite, lançar um gasto de teste (R$ 0,10) e
   conferir que aparece no outro celular, depois apagar o teste.
4. **Espaço Família**: não implementado — hoje só Pessoal e Casal
   existem. O modelo do Seiva prevê Família, mas fica para depois.
5. **Migração da base histórica para o Supabase**: FEITA (07/12/2026) —
   os 259 lançamentos estão na tabela `lancamentos` (historico=true);
   SQL em `migracao-historico/` (chunks 1–4) e `data.js` ficou vazio.

## Depois, se quiserem

Trazer de volta do Seiva develop o agente / Open Finance / WhatsApp —
nessa ordem, um de cada vez, sem mexer na `develop` do GPT enquanto ele
trabalha lá.
