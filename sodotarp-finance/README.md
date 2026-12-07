# Sodotarp Finance

Aplicativo web para organizar entradas, gastos, despesas recorrentes, contas a pagar e metas. A versão em uso está em [finance.sodotarp.com.br](https://finance.sodotarp.com.br/).

## Espaços e acesso

- **Pessoal:** cada conta tem seu próprio espaço privado.
- **Casal:** dois usuários com contas separadas podem compartilhar um espaço por convite. O convite não dá acesso aos lançamentos pessoais.
- **Suporte:** solicitações são privadas entre quem abriu o atendimento e a equipe responsável.
- **Administração:** permissões administrativas são verificadas no servidor. A presença de um botão na interface não concede acesso.

## Desenvolvimento e privacidade

- O site usa HTML, CSS e JavaScript. A autenticação, as permissões por registro e a sincronização ficam no Supabase.
- Use dados fictícios em exemplos, documentação e testes. Não publique extratos, valores reais, convites, senhas, chaves privadas ou arquivos de backup neste repositório.
- Para testar sem afetar produção, use uma cópia local e contas fictícias. Não use o banco do aplicativo, o Telegram real nem o serviço de e-mail real para simular ações.
- A configuração pública do site usa a chave publicável do Supabase, que não substitui as permissões do banco. Segredos de funções ficam apenas na configuração do servidor.
- Consulte [SUPABASE_SETUP.md](SUPABASE_SETUP.md) para entender a configuração histórica e `sql/` para as revisões de banco versionadas. Não execute instruções de criação ou migração diretamente em produção sem homologação.
