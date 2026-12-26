-- CANDIDATO DE REVERSÃO CONSERVADORA, somente após implantação aprovada.
-- Primeiro voltar BANK_RECONCILIATION_ENABLED a false no front.
-- Em seguida bloquear as NOVAS RPCs, preservando todos os registros.
-- Nunca DROP SCHEMA/CASCADE ou restaurar saldo anterior após movimentos reais.
begin;
revoke execute on function public.finance_bank_read(uuid,uuid),public.finance_bank_command(uuid,uuid,bigint,uuid,jsonb)
from public,anon,authenticated,service_role;
commit;
