/* Seiva Casal — configuração da sincronização (Supabase, plano grátis)
 *
 * COMO ATIVAR (passo a passo em SUPABASE_SETUP.md):
 *   1. Crie um projeto NOVO e separado no Supabase (nunca o do Seiva original).
 *   2. Rode o SQL de SUPABASE_SETUP.md para criar a tabela `lancamentos`.
 *   3. Copie a Project URL e a chave `anon public` em Project Settings → API.
 *   4. Cole os dois valores abaixo, salve e suba o app novamente.
 *
 * Enquanto os campos estiverem vazios, o app funciona normalmente e os
 * lançamentos novos ficam só neste navegador (localStorage).
 *
 * NUNCA cole aqui a `service_role` key nem nenhuma senha: a chave `anon`
 * é a chave pública do projeto e é a única que o navegador pode usar.
 */
window.SEIVA_CONFIG = {
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
};
