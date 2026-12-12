
create table public.finance_termos_documentos(version text primary key,conteudo text not null,created_at timestamptz not null default now(),vigente boolean not null default false);
create unique index finance_termos_um_vigente on public.finance_termos_documentos(vigente) where vigente;
alter table public.finance_termos_documentos enable row level security;
grant select on public.finance_termos_documentos to anon,authenticated;
create policy termos_publicos on public.finance_termos_documentos for select to anon,authenticated using(true);
insert into public.finance_termos_documentos(version,conteudo,vigente) values('2026-12-12.1','SODOTARP FINANCE — TERMOS DE USO E PRIVACIDADE
Versão 2026-12-12.1 — atualizada em 12/12/2026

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
Contato: suporte@sodotarp.com.br. Serviço Sodotarp Finance, Maravilha/SC.',true);
create table public.finance_termos_aceites(user_id uuid not null references auth.users(id) on delete cascade,version text not null references public.finance_termos_documentos(version),accepted_at timestamptz not null default now(),primary key(user_id,version));
alter table public.finance_termos_aceites enable row level security;
revoke all on public.finance_termos_aceites from anon,authenticated;
grant select on public.finance_termos_aceites to authenticated;
create policy aceite_proprio_ou_admin on public.finance_termos_aceites for select to authenticated using(user_id=auth.uid() or public.is_owner());
create or replace function public.finance_termos_status() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare d public.finance_termos_documentos; a timestamptz;
begin if auth.uid() is null then raise exception 'Faça login.'; end if;
 select * into strict d from public.finance_termos_documentos where vigente;
 select accepted_at into a from public.finance_termos_aceites where user_id=auth.uid() and version=d.version;
 return jsonb_build_object('version',d.version,'conteudo',d.conteudo,'accepted_at',a); end $$;
create or replace function public.finance_aceitar_termos(p_version text) returns void language plpgsql security definer set search_path='' as $$
begin if auth.uid() is null then raise exception 'Faça login.'; end if;
 perform 1 from public.finance_termos_documentos where version=p_version and vigente for share;
 if not found then raise exception 'Os Termos mudaram. Atualize a página.'; end if;
 insert into public.finance_termos_aceites(user_id,version) values(auth.uid(),p_version) on conflict do nothing; end $$;
create or replace function public.admin_aceites_termos() returns table(user_id uuid,version text,accepted_at timestamptz) language plpgsql stable security definer set search_path='' as $$
begin if auth.uid() is null or not public.is_owner() then raise exception 'Apenas administrador.'; end if;
 return query select a.user_id,a.version,a.accepted_at from public.finance_termos_aceites a join public.finance_termos_documentos d on d.version=a.version where d.vigente; end $$;
revoke all on function public.finance_termos_status(),public.finance_aceitar_termos(text),public.admin_aceites_termos() from public,anon;
grant execute on function public.finance_termos_status(),public.finance_aceitar_termos(text),public.admin_aceites_termos() to authenticated;

create or replace function public.finance_exportar_dados() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb:=jsonb_build_object('format','sodotarp-finance-export-v1','exported_at',now()); tab text; rows jsonb;
begin
 if auth.uid() is null then raise exception 'Faça login.'; end if;
 foreach tab in array array['lancamentos','contas','cartoes','entradas','despesas_fixas','metas'] loop
 execute format('select coalesce(jsonb_agg(to_jsonb(t)),''[]''::jsonb) from public.%I t where workspace_id=$1 or exists(select 1 from public.workspace_members m where m.workspace_id=t.workspace_id and m.user_id=$1)',tab) into rows using auth.uid();
 result:=result||jsonb_build_object(tab,rows);
 end loop;
 select coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) into rows from public.contas_pagamentos p join public.contas c on c.id=p.conta_id where c.workspace_id=auth.uid() or public.is_workspace_member(c.workspace_id);
 result:=result||jsonb_build_object('contas_pagamentos',rows);
 select coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) into rows from public.finance_preferencias p where p.user_id=auth.uid();
 return result||jsonb_build_object('preferencias',rows);
end $$;
revoke all on function public.finance_exportar_dados() from public,anon;
grant execute on function public.finance_exportar_dados() to authenticated;
create or replace function public.finance_criar_assinatura_cadastro() returns trigger language plpgsql security definer set search_path='' as $$
begin insert into public.assinaturas(user_id,email) values(new.id,coalesce(new.email,'')) on conflict(user_id) do nothing; return new; end $$;
revoke all on function public.finance_criar_assinatura_cadastro() from public,anon,authenticated;
create trigger finance_assinatura_cadastro after insert on auth.users for each row execute function public.finance_criar_assinatura_cadastro();
insert into public.assinaturas(user_id,email) select id,coalesce(email,'') from auth.users on conflict(user_id) do nothing;