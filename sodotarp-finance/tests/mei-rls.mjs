// Run with PGLITE_MODULE set to the isolated PGlite package's dist/index.js.
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
const {PGlite}=await import(process.env.PGLITE_MODULE??"@electric-sql/pglite");
const db=new PGlite();
const a="00000000-0000-4000-8000-000000000001", b="00000000-0000-4000-8000-000000000002", c="00000000-0000-4000-8000-000000000003";
await db.exec(`
 create role anon; create role authenticated;
 create schema auth;
 create table auth.users (id uuid primary key);
 insert into auth.users values ('${a}'),('${b}'),('${c}');
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 grant usage on schema auth to authenticated;
 create function public.finance_access_allowed() returns boolean language sql stable as $$ select auth.uid() is not null and auth.uid() <> '${c}'::uuid $$;
`);
await db.exec(await readFile(new URL("../sql/mei-mensal.sql",import.meta.url),"utf8"));
await db.query("insert into public.finance_mei_historico (user_id,mes,conteudo) values ($1,'2026-12-01',$2::jsonb)",[a,JSON.stringify({linhas:[],entrada_cent:500000})]);
await assert.rejects(db.query("insert into public.finance_mei_historico(user_id,mes,conteudo) values ($1,'2027-01-01','{}')",[a]),{code:"23514"});
async function as(who,role="authenticated"){await db.exec("reset role");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[who]);await db.exec("set role "+role);}
const add="insert into public.finance_mei_mensal (user_id,mes,entrada_cent,das_cent,assinaturas_cent,reserva_cent,percentual_bp) values ($1,'2027-01-01',500000,8500,10000,25000,3200)";
await as(a); await db.query(add,[a]); await assert.rejects(db.query(add,[b]),{code:"42501"});
assert.equal((await db.query("select * from public.finance_mei_historico")).rows.length,1);
await assert.rejects(db.query("update public.finance_mei_historico set conteudo='{}'"),{code:"42501"});
await db.query("update public.finance_mei_mensal set das_pago_em='2027-01-20'");
await assert.rejects(db.query("update public.finance_mei_mensal set das_cent=9000"),{code:"23514"});
await db.query("update public.finance_mei_mensal set das_pago_em=null");
await db.query("update public.finance_mei_mensal set das_cent=9000");
await as(b);assert.equal((await db.query("select * from public.finance_mei_mensal")).rows.length,0);
assert.equal((await db.query("select * from public.finance_mei_historico")).rows.length,0);
await db.query(add,[b]);assert.equal((await db.query("select * from public.finance_mei_mensal")).rows.length,1);
await as(c);assert.equal((await db.query("select * from public.finance_mei_mensal")).rows.length,0);
await assert.rejects(db.query(add,[c]),{code:"42501"});
await as("","anon");await assert.rejects(db.query("select * from public.finance_mei_historico"),{code:"42501"});
await db.close();console.log("Postgres isolado: titular, segunda conta, conta bloqueada, anônimo, mês de corte e proteção de despesa paga passaram.");
