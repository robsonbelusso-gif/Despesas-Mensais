# Contas, pagamentos e Bot

A despesa mensal agora separa `conta_pagamento`, `banco` e `forma_pagamento`. Clientes anteriores continuam compatíveis: o trigger transfere formas conhecidas do campo Banco e conserva a origem em `pagamento_legado`, exibida na edição para conferência. Não se atribui um banco aos registros sem identificação suficiente.

Cartões podem ser editados pelo cadastro. A opção de propagação usa uma RPC transacional com RLS e controle de versão pelo nome anterior. Só alcança contas acessíveis e gastos editáveis do próprio usuário, com o mesmo nome. Históricos, gastos de outras pessoas e snapshots de pagamentos são preservados. Colisões no mesmo espaço e nomes ambíguos entre bancos são recusados.

O Bot interpreta, por exemplo, `180 Compra exemplo, 3x, começa em janeiro`, reaproveita os dados e pede os campos restantes. `3x de 60` não é interpretado como total. Continua exigindo revisão antes de gravar, usando os mesmos campos do formulário e separando gasto e pagamentos.

A linha do tempo de uma compra aparece em Despesas mensais e Contas a pagar. O Tour foi atualizado e seus destinos foram conferidos. A Ajuda atende usuários já autenticados; orientações de criar acesso foram substituídas por organização dos primeiros dados. Todas as páginas declaram a logo como favicon.

## Verificação

- Regras financeiras, centavos, parcelas dezembro/janeiro, reconhecimento único, duplicidades, moeda, sugestões e Bot: testes Node em `tests/`.
- `payment-flow-dom.cjs`: formulários reais com persistência fictícia, incluindo criar, editar, excluir, confirmar/cancelar duplicidade, alternar Pessoal/Casal e editar cartão. Executar com `FINANCE_DOM_MODULE` apontando para uma instalação de happy-dom.
- Banco: testes transacionais revertidos confirmaram compra e parcelas, RPC com e sem propagação, snapshots, concorrência, rejeição de banco como forma de pagamento e isolamento entre usuários. O caminho service-role do Bot também foi testado com autoria e vínculo preservados.
- Não houve validação visual em aparelhos físicos. O ambiente local não dispõe do executável do Chromium; a sessão de navegador disponível exige login. A revisão de formulário via DOM não mede layout ou comportamento nativo de Safari/Chrome.
