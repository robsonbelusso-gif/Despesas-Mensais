-- Opcional e desligado por padrão. Reutiliza as permissões e a RLS de cartoes.
alter table public.cartoes
 add column rateio_avulsos_inicio_mes text
 constraint cartoes_rateio_avulsos_mes_valido
 check (rateio_avulsos_inicio_mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
comment on column public.cartoes.rateio_avulsos_inicio_mes is
 'Competência inicial da divisão 50/50 de compras avulsas no crédito no dashboard Pessoal do Casal. NULL desliga.';
