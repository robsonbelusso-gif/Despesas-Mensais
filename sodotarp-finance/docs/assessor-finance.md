# Assessor do Sodotarp Finance: Telegram sem um app novo

## O que o bot faz hoje

| O que quer fazer | Como pedir |
| --- | --- |
| Ver quanto gastou por período | `/resumo casal` ou “Quanto o casal gastou este mês?” |
| Consultar uma categoria | `/gastos mercado pessoal 01/2027` ou “Quanto gastei no mercado neste mês?” |
| Ver contas sem baixa | `/pendentes casal 01/2027` ou “Quais contas do casal faltam pagar neste mês?” |
| Registrar um gasto | `120 mercado crédito casal`; o bot pergunta o cartão se necessário e sempre mostra o resumo antes de salvar |
| Cadastrar recorrente ou parcelada | `/fixa 150 Academia`; `/parcelada 180 Compra` (valor total); o assistente de cadastro pede os campos faltantes e confirma |
| Começar ou cancelar conversa | `/novo` e `/cancelar` encerram conversas pendentes; não excluem gastos ou contas já salvos |
| Corrigir a descrição | `/corrigir` propõe corrigir o nome do último gasto e pede confirmação |
| Ditado, identificação e ajuda | `/voz` explica o ditado do teclado; `/start` vincula; `/ajuda` mostra exemplos |

Também há leitura de foto de comprovante já existente, separada de consultas por texto. A leitura não muda neste trabalho.

## Limites

- Só conversa privada e conta vinculada. Casal requer vínculo autorizado; sem indicação de espaço, normalmente usa Pessoal. “Gastamos” e possessivos plurais são sugestões de Casal, mas “pessoal” explícito vence; se o texto pede os dois espaços, o bot pede para escolher um.
- As frases entram em um conjunto limitado de intenções, categorias e períodos, sem adivinhar qualquer texto. Se o filtro reconhecido não fechar, pede exemplo claro em vez de gravar ou responder com um total diferente.
- Relatório mostra lançamentos/contas do app, não extrato bancário. “Sem baixa” não garante que a conta não foi paga no banco; o bot não dá baixa em consultas.
- Consultas não alteram o rascunho nem registram despesas. Repetir uma consulta pode repetir a resposta, sem duplicar dado.
- Não transcreve arquivos de áudio enviados ao Telegram. O ditado do teclado converte voz em texto no aparelho/serviço do teclado, conforme os ajustes do dispositivo; este trabalho não adiciona fornecedor, transmissão do áudio pelo bot ou cobrança nova.
- Cancelar um rascunho não estorna transação bancária e não apaga lançamento já salvo. Não há função de desfazer gasto confirmado no Telegram.

## Sequência sugerida de melhorias

1. Ampliar as consultas a partir de exemplos reais e anônimos, mantendo o mesmo cálculo do app. Priorizar consultas já suportadas pela base, como contas pendentes e gastos por categoria, e distinguir “realizado”, “a vencer”, “vencido” e “saldo bancário”, sem equipará-los.
2. Aceitar “cancela” e “pode cancelar” como ação vinculada a um rascunho específico. Proteger contra repetição ou chegada fora de ordem da mensagem, para um cancelamento antigo nunca encerrar um rascunho novo. Manter comando e botão atuais enquanto isso.
3. Reduzir perguntas no lançamento quando cartão, espaço e categoria estiverem inequívocos. Quando ambíguo, perguntar só o campo ausente ou manter o menu. Continuar mostrando o resumo antes de cada gravação.
4. Se necessário, avaliar separadamente desfazer um lançamento confirmado: identificar o item e o espaço, checar vínculos com parcelas/baixas, pedir confirmação e preservar trilha de alteração. Não tratar como simples cancelamento.
5. Continuar com ditado pelo teclado como caminho sem serviço novo. Transcrever um áudio gravado é decisão separada, condicionada à opção de privacidade, ao custo e à autorização explícita antes de integrar qualquer fornecedor.

## Fonte e revisão de releases do Telegram

O artefato da função `telegram-bot` é `supabase/functions/telegram-bot/index.ts`, **a partir da raiz deste repositório**. O caminho sob `sodotarp-finance/supabase/functions/telegram-bot/` é legado e **não deve ser usado em publicação ou rollback**. Não use a pasta do site como raiz do release da função.

Antes de publicar, confirme que o arquivo selecionado é o canônico e execute `node sodotarp-finance/tests/bot-numbered-merchant.cjs` na raiz (Node 24). O teste roda sem rede e não grava lançamentos. Em uma reversão, use o arquivo canônico de uma versão conhecida e identifique explicitamente se a correção de estabelecimento numerado será revertida. Depois do release, confira no painel da função a versão ativa e o conteúdo da origem publicada. Preserve a configuração do webhook.
