-- Mês verificado no banco para um gasto de crédito avulso. A data original,
-- o cartão, o valor, a autoria, as baixas e as políticas continuam intactos.
alter table public.lancamentos add column if not exists fatura_confirmada_mes text;
alter table public.lancamentos add constraint lancamentos_fatura_confirmada_mes_check
  check(fatura_confirmada_mes is null or fatura_confirmada_mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
