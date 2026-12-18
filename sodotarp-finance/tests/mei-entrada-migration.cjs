
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const read=p=>fs.readFileSync(path.join(__dirname,'..','sql',p),'utf8');
(async()=>{
 const db=new PGlite();
 try{
  const uid='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222';
  await db.exec("create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key);");
  await db.exec("create function auth.uid() returns uuid language sql stable as $$select current_setting('test.uid',true)::uuid$$; grant usage on schema auth to authenticated; create function public.finance_access_allowed() returns boolean language sql stable as $$select current_setting('test.allowed',true)='yes'$$;");
  await db.query('insert into auth.users values ($1),($2)',[uid,other]);
  await db.exec(read('mei-mensal.sql'));
  await db.query("insert into public.finance_mei_mensal(user_id,mes,entrada_cent,das_cent,assinaturas_cent,reserva_cent,percentual_bp,das_pago_em) values($1,'2027-01-01',800000,8000,0,0,3200,'2027-01-10'),($2,'2027-01-01',900000,8000,0,0,3200,null)",[uid,other]);
  await db.exec(read('mei-entrada-recorrente.sql'));
  await db.exec(read('mei-entrada-recorrente.sql'));
  await db.exec("set role authenticated; set test.uid='"+uid+"'; set test.allowed='yes'");
  let {rows}=await db.query('select * from public.finance_mei_mensal');
  assert.equal(rows.length,1);assert.equal(rows[0].entrada_cent,800000);assert.equal(rows[0].entrada_estado,'salva');
  const rev=rows[0].entrada_revisao;
  assert.equal((await db.query("update public.finance_mei_mensal set entrada_revisao=null,entrada_cent=0,entrada_estado='excluida',entrada_regra=true,entrada_repetir_cent=800000 where entrada_revisao=$1 returning entrada_revisao",[rev])).rows.length,1);
  assert.equal((await db.query("update public.finance_mei_mensal set entrada_cent=2 where entrada_revisao=$1 returning entrada_cent",[rev])).rows.length,0);
  await assert.rejects(db.exec("update public.finance_mei_mensal set entrada_cent=55"), e=>e.code==='40001');
  await assert.rejects(db.exec("update public.finance_mei_mensal set das_cent=1"), e=>e.code==='23514');
  ({rows}=await db.query('select entrada_cent,das_pago_em from public.finance_mei_mensal'));
  assert.equal(rows[0].entrada_cent,0);assert(rows[0].das_pago_em);
  await db.exec("set test.allowed='no'");
  assert.equal((await db.query('select * from public.finance_mei_mensal')).rows.length,0);
  assert.equal((await db.query("update public.finance_mei_mensal set entrada_cent=50 returning entrada_cent")).rows.length,0);
  await db.exec("reset role; set role anon");
  await assert.rejects(db.query('select * from public.finance_mei_mensal'),e=>e.code==='42501');
  console.log('PASS: migração aditiva/idempotente, versão concorrente, RLS por usuário, status de acesso e despesas pagas');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
