# Avisos do Casal

O sino no cabeçalho mostra notificações não lidas de novos lançamentos e contas
compartilhadas criados pela outra pessoa. O autor não recebe o próprio aviso.
O painel permite abrir os detalhes atuais do registro, marcar o aviso como lido
ou marcar toda a caixa como lida. Um registro removido informa indisponibilidade.

São avisos dentro do app, consultados ao abrir/retomar a página e a cada 30
segundos enquanto ela estiver visível. Não há permissão de push ou notificação
na tela bloqueada. A contagem inclui todos os avisos não lidos; a lista exibe os
50 mais recentes.

Eventos são gerados no mesmo commit de banco que cria o registro, por triggers
em lançamentos e contas. Não há preenchimento retroativo, avisos do Pessoal ou
de importações históricas. Uma compra que cria gasto e parcelamento juntos gera
somente o aviso da conta. O Bot preserva o autor no fluxo antigo de despesas
fixas, para gerar os mesmos avisos que o app.

O gerador privilegiado fica em schema privado e não pode ser chamado como RPC.
A tabela exige destinatário igual ao usuário autenticado e vínculo atual com o
Casal. Somente `read_at` pode ser atualizado pelo cliente. Nenhum acesso às
contas pessoais do outro integrante é concedido. Alterar ou marcar avisos não
modifica registros financeiros.

Validação: `sql/tests/couple-notifications.sql` dentro de BEGIN/ROLLBACK testa os
dois sentidos, isolamento do destinatário, ausência de avisos pessoais/históricos,
compra sem duplicação, marcação de leitura e registros do Bot. A interface foi
testada com DOM, incluindo texto potencialmente malicioso, contador, detalhes,
registro removido e limpeza ao trocar de sessão. Testes existentes de finanças,
moeda e opções de pagamento também passaram. Nenhum dado de teste foi mantido.

Teste DOM: `FINANCE_DOM_MODULE=/path/to/happy-dom/lib/index.js node sodotarp-finance/tests/notifications.cjs`.
