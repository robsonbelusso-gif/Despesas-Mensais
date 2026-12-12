insert into public.finance_termos_documentos(version,conteudo,vigente) values('2026-12-12.2','SODOTARP FINANCE — TERMOS DE USO E PRIVACIDADE
Versão 2026-12-12.2 — atualizada em 12/12/2026

1. Finalidade
O Sodotarp Finance permite registrar gastos, receitas, contas mensais, parcelas e metas para acompanhar a organização financeira pessoal ou do casal e entender onde o dinheiro é utilizado a cada mês. Os resultados dependem da qualidade e atualização dos registros. O serviço não é banco, não movimenta dinheiro, não executa pagamentos e não fornece aconselhamento de investimento, contábil ou tributário. A cobrança da assinatura por Pix é separada das contas registradas.

2. Conta e espaço Casal
Cada pessoa deve usar seu próprio e-mail e senha, manter seus dados de acesso protegidos e conferir os registros. O espaço Pessoal é restrito à própria conta. No Casal, as pessoas vinculadas compartilham os registros daquele espaço; o Pessoal permanece separado. Compartilhe códigos de convite apenas com a pessoa desejada. Dados compartilhados exigem cuidado ao encerrar o vínculo ou solicitar exclusão, para preservar os direitos da outra pessoa.

3. Teste e assinatura
O teste gratuito padrão é de 30 dias, salvo prazo expressamente concedido pelo administrador. Após o teste, os planos são Individual por R$ 19,99/mês ou Casal por R$ 29,99/mês para duas pessoas vinculadas. O pagamento é realizado por Pix e conferido pelo administrador. Não há débito automático. O acesso pode expirar sem renovação. O cancelamento da assinatura encerra o acesso conforme informado na ação e não significa exclusão imediata dos dados.

4. Dados e privacidade
Tratamos os dados de cadastro, autenticação, assinatura e os registros financeiros fornecidos para disponibilizar o serviço, proteger contas, prestar suporte e cumprir obrigações legais. O serviço utiliza GitHub/Cloudflare para publicação e Supabase para autenticação e armazenamento; o envio de mensagens utiliza provedores configurados, como iCloud. O uso do bot do Telegram é opcional e envolve esse provedor. Esses fornecedores podem processar dados fora do Brasil.
A interface administrativa apresenta cadastro, cobrança, confirmação de e-mail e aceite dos Termos; ela não exibe os valores dos gastos. Operações técnicas de suporte, segurança e recuperação podem exigir tratamento restrito de dados por pessoas autorizadas. Os dados não são destinados à venda ou publicidade comportamental.
O aceite registra a identificação da conta, a versão dos Termos, o conteúdo correspondente e a data do servidor. Trata-se da aceitação das condições de uso, e não de autorização genérica para qualquer tratamento de dados. Para solicitar informações, correção, exportação ou exclusão, contate suporte@sodotarp.com.br. Solicitações observarão os direitos de terceiros e as hipóteses legais de conservação. Exportações baixadas ficam sob sua guarda.

5. Segurança e disponibilidade
Adotamos controles de acesso e medidas de segurança. Nenhum sistema conectado à internet oferece garantia absoluta de invulnerabilidade ou de funcionamento contínuo. Falhas de software, indisponibilidade de fornecedores, perda ou alteração de dados e incidentes, inclusive ataques de terceiros, podem ocorrer apesar das medidas adotadas. Conferir registros e manter cópias exportadas ajuda na recuperação, sem substituir os deveres do serviço.
Em caso de incidente, serão avaliadas e adotadas medidas de contenção, apuração, recuperação e comunicação quando exigida pela legislação. A existência de ataque não afasta automaticamente eventual responsabilidade. Estes Termos não excluem nem limitam direitos e responsabilidades previstos no Código de Defesa do Consumidor e na LGPD. Não prometemos precisão absoluta, ausência de falhas ou recuperação integral em qualquer circunstância.

6. Uso e encerramento
Não tente acessar contas de terceiros, compartilhar credenciais ou comprometer o serviço. A conta poderá ser bloqueada em caso de abuso, com possibilidade de contato pelo suporte. Não use o app como única fonte de comprovantes ou como substituto de extratos e documentos oficiais.
A exclusão definitiva depende de confirmação e pode exigir resolver vínculos compartilhados. Dados necessários para obrigações legais, segurança e defesa de direitos poderão ser conservados pelo tempo aplicável. Cópias de segurança seguem seu ciclo de retenção e não são destinadas ao uso operacional após exclusão.

7. Atualizações e contato
Mudanças relevantes exigirão novo aceite. Você pode consultar e baixar os Termos, solicitar seus dados ou contatar o suporte antes de decidir. Se não concordar, saia do aplicativo e use suporte@sodotarp.com.br para solicitar seus dados ou o encerramento da conta.
Contato: suporte@sodotarp.com.br. Serviço Sodotarp Finance.',false);
update public.finance_termos_documentos set vigente=false where vigente;
update public.finance_termos_documentos set vigente=true where version='2026-12-12.2';