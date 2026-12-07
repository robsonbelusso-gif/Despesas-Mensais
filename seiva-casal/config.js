/* Sodotarp Finance — configuração (Supabase, plano grátis)
 *
 * COMO ATIVAR (passo a passo em SUPABASE_SETUP.md):
 *   1. Crie um projeto NOVO e separado no Supabase (nunca o do Seiva original).
 *   2. Rode o SQL de SUPABASE_SETUP.md para criar as tabelas
 *      (workspaces, workspace_members, lancamentos, metas, despesas_fixas).
 *   3. Em Authentication → Providers, ative o provedor Email.
 *   4. Copie a Project URL e a chave `anon public` em Project Settings → API.
 *   5. Cole os valores abaixo, ponha AUTH_ENABLED: true, salve e suba o
 *      app novamente.
 *
 * Enquanto os campos estiverem vazios (ou AUTH_ENABLED: false), o app
 * funciona normalmente SEM login: os lançamentos novos ficam só neste
 * navegador (localStorage) e o espaço Casal mostra a base histórica de
 * lançamentos históricos. O login só passa a valer quando o Supabase estiver
 * configurado E AUTH_ENABLED for true.
 *
 * CASAL_WORKSPACE_ID: id (uuid) do espaço Casal de Robson+Yanca, criado
 * dentro do app depois do login (o app mostra o id do espaço na página
 * do Dashboard quando o espaço Casal está selecionado). A base histórica
 * de lançamentos históricos ([total privado]) só aparece no espaço Casal quando o
 * id do espaço for igual a este — assim ela nunca vaza para o espaço
 * Pessoal nem para outros usuários/casais. Enquanto estiver vazio, a
 * base NÃO aparece para nenhum usuário logado (padrão seguro).
 *
 * NUNCA cole aqui a `service_role` key nem nenhuma senha: a chave `anon`
 * é a chave pública do projeto e é a única que o navegador pode usar.
 * Nenhum usuário é criado por aqui — cada pessoa cria o próprio acesso
 * na página login.html ("Criar acesso").
 */
window.SEIVA_CONFIG = {
  SUPABASE_URL: "https://oirzrkyyvmjkvpcrdzfn.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_8P8-i4BnT_lbBR5vc3XVdg_n_C1AidV",
  AUTH_ENABLED: true,
  CASAL_WORKSPACE_ID: "2f0f2e2b-7f88-4aec-b95c-075f5db66568",
  // Assinaturas: R$ 19,99/mês por usuário, no Pix, com 30 dias grátis.
  // OWNER_USER_IDS: Robson e Yanca — acesso vitalício, sem cobrança, e
  // só o Robson vê a aba Admin. A Admin mostra SÓ e-mail, status e datas
  // de pagamento — nenhum gasto ou dado financeiro dos usuários aparece lá.
  OWNER_USER_IDS: ["ab051e38-9541-4f3e-9db4-fa05ed403e84", "c58e8427-1bf7-4bc8-b84b-89f82ed5304a"],
  PRECO_MENSAL: 19.99,
  PRECO_CASAL: 29.90,
  TRIAL_DIAS: 30,
  // Chave Pix do Robson, para gerar o QR/copia e cola na tela de pagamento.
  // Preencher com a chave (CPF, e-mail, telefone ou aleatória) e a cidade.
  PIX_CHAVE: "66063219000148",
  PIX_NOME: "Robson Belusso",
  PIX_CIDADE: "Maravilha",
};
