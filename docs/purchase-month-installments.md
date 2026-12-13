# Compra e primeiro mês de pagamento

A opção facultativa “Registrar o gasto no mês do lançamento”, no cadastro de uma
despesa parcelada, cria um lançamento pelo valor total na data informada. O campo
“Primeiro mês de pagamento” continua controlando exclusivamente as parcelas.

Uma compra fictícia de R$ 180 em dezembro de 2026, com 3 parcelas a partir de
janeiro de 2027, gera um gasto de R$ 180 em dezembro e pagamentos de R$ 60 em
janeiro, fevereiro e março. Registrar o gasto não confirma nenhum pagamento.
As baixas não repetem o valor da compra nos gastos. O saldo previsto acompanha
as parcelas pagas e pendentes, sem descontar o valor inteiro no mês da compra.

A gravação do gasto e do cadastro é atômica, por trigger SECURITY INVOKER,
respeitando as políticas existentes. A referência ao lançamento é criada pelo
servidor, única e protegida contra troca ou exclusão enquanto houver parcelas
vinculadas. Um gasto existente com o mesmo nome, data e valor pode ser vinculado somente após confirmação explícita, inclusive ao recriar um cadastro mensal. Nenhum cadastro anterior é convertido automaticamente. A opção
desmarcada preserva o comportamento anterior.

Editar ou excluir o cadastro mensal preserva o gasto original. Correções nesse
gasto continuam disponíveis em Despesas. Excluir primeiro o cadastro mensal
libera a exclusão do gasto, sem exclusões implícitas em cascata.

SQL: `sodotarp-finance/sql/purchase-expense-month.sql`.

Validação:

- `node sodotarp-finance/tests/financial-engine.cjs`
- `node sodotarp-finance/tests/purchase-accounting.cjs`
- Teste DOM: opção facultativa, prévia de dezembro/janeiro, envio de R$ 180 em
  3 parcelas de R$ 60 e edição sem criar outra compra.
- `sql/tests/purchase-expense-month.sql` em sessão autenticada, dentro de
  BEGIN/ROLLBACK: compra única, três baixas, desfazer, falha atômica e preservação
  do lançamento ao excluir o cadastro. Os testes não deixam dados de exemplo.

Também foi corrigida a validação do mês em `Store._alterarBaixa`, que tratava
`\d` como texto literal e rejeitava um mês válido antes de chamar o servidor.
