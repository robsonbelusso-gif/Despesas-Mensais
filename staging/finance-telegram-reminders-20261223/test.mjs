import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {PGlite} from '../backup-prep/node_modules/@electric-sql/pglite/dist/index.js';
import {brDate,runReminderRound,buildDigest} from './runtime.mjs';
const db=new PGlite(),f=p=>fs.readFileSync(p,'utf8');
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002',C='00000000-0000-4000-8000-000000000003',W='00000000-0000-4000-8000-000000000010',X='00000000-0000-4000-8000-000000000011';
const id=n=>'00000000-0000-4000-8000-'+String(100+n).padStart(12,'0');
const q=async(sql,p=[])=> (await db.query(sql,p)).rows;
const fn=(name,p)=>q('select * from public.finance_bill_reminder_'+name+'('+p.map((_,i)=>'$'+(i+1)).join(',')+')',p);
const scalar=async(name,p)=>(await fn(name,p))[0]['finance_bill_reminder_'+name];
const time=new Date('2027-01-31T11:00:00Z'),next=new Date('2027-02-01T11:00:00Z');
const repo={candidates:now=>fn('candidates',[now.toISOString()]),claim:async(u,now)=>(await fn('claim',[u,now.toISOString()]))[0]||null,payload:async(token,now)=>(await fn('payload',[token,now.toISOString()])).map(r=>({...r,due:r.due instanceof Date?r.due.toISOString().slice(0,10):r.due})),finish:(token,state,now)=>scalar('finish',[token,state,now.toISOString()])};
const sent=[],api=[],env={TELEGRAM_BOT_TOKEN:'fake-token',SUPABASE_URL:'https://db.fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'service-fixture',TELEGRAM_SECRET:'secret-fixture',FINANCE_BILL_REMINDER_OPTIN_ENABLED:'1',FINANCE_BILL_REMINDER_CONFIG_ENABLED:'1'};
const fetchStub=async(input,opts={})=>{
 const url=new URL(String(input)),body=opts.body?JSON.parse(opts.body):null;
 if(url.hostname==='api.telegram.org'){
  assert.equal(url.pathname,'/botfake-token/sendMessage');
  sent.push(body);return Response.json({ok:true,result:{message_id:1}});
 }
 assert.equal(url.hostname,'db.fixture.invalid');
 assert.equal(opts.headers.Authorization,'Bearer service-fixture');api.push({path:url.pathname,params:url.search,body});
 if(url.pathname==='/rest/v1/telegram_links'){
  const chat=url.searchParams.get('chat_id');assert.match(chat,/^eq\.\d+$/);
  return Response.json(await q('select user_id from public.telegram_links where chat_id=$1',[chat.slice(3)]));
 }
 if(url.pathname==='/rest/v1/workspace_members'){
  assert.equal(url.searchParams.get('workspaces.tipo'),'eq.casal');assert.equal(url.searchParams.get('limit'),'2');
  const uid=url.searchParams.get('user_id').slice(3);
  return Response.json(await q("select m.workspace_id from public.workspace_members m join public.workspaces w on w.id=m.workspace_id and w.tipo='casal' where m.user_id=$1 limit 2",[uid]));
 }
 if(url.pathname==='/rest/v1/rpc/finance_bill_reminder_set'){
  const value=await scalar('set',['p_user','p_workspace','p_scope','p_chat','p_enabled','p_tomorrow','p_overdue','p_message','p_update'].map(k=>body[k]));
  return Response.json(value);
 }
 assert.fail('Unexpected call: '+url.pathname);
};
function boot(flag='1',config='1'){
 let webhook;
 const c=vm.createContext({Deno:{env:{get:k=>k==='FINANCE_BILL_REMINDER_OPTIN_ENABLED'?flag:k==='FINANCE_BILL_REMINDER_CONFIG_ENABLED'?config:env[k]}},fetch:fetchStub,serve:h=>webhook=h,Request,Response,crypto,TextEncoder,URL,console});
 vm.runInContext(stripTypeScriptTypes(f('bot-v82-candidate.ts').replace(/^import \{ serve \} .*;$/m,''),{mode:'transform'}),c);
 return webhook;
}
let webhook=boot();
const epoch=async()=>Number((await q('select floor(extract(epoch from clock_timestamp()))::bigint as t'))[0].t);
let seq=900;
const update=(chat,text,stamp,extra={})=>({update_id:++seq,message:{text,date:stamp,chat:{id:chat,type:'private'},from:{id:chat,is_bot:false},...extra}});
const invoke=async(payload,secret='secret-fixture')=>webhook(new Request('https://webhook.fixture.invalid',{method:'POST',headers:{'x-telegram-bot-api-secret-token':secret},body:JSON.stringify(payload)}));
const message=()=>sent.at(-1)?.text;
try{
 await db.exec(f('fixture.sql'));await db.exec(f('candidate.sql'));
 await q('insert into auth.users(id) values($1),($2),($3)',[A,B,C]);
 await q("insert into public.workspaces values($1,'casal'),($2,'familia')",[W,X]);
 await q('insert into public.workspace_members values($1,$2),($1,$3),($4,$3)',[W,A,B,X]);
 await q('insert into public.telegram_links values($1,11),($2,22),($3,33)',[A,B,C]);
 const put=async(n,w,name,month,day,e={})=>q(`insert into public.contas(id,workspace_id,descricao,inicio_mes,dia_vencimento,valor_parcela,valor_total,classe,categoria,parcelas,parcelas_total,recorrencia_variavel_desde,valores_mensais,valores_fixos_vigencias,ativa)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,[id(n),w,name,month,day,e.value??10,e.total??10,e.classe??'Extra',e.categoria??'Única',e.parcelas??1,e.totalN??1,e.rec??null,JSON.stringify(e.monthly||{}),JSON.stringify(e.fixed||{}),e.active??true]);
 await put(1,A,'A pessoal hoje','2027-01',31);await put(2,A,'A paga','2027-01',31);await q("insert into contas_pagamentos values($1,'2027-01')",[id(2)]);
 await put(3,A,'A vencida','2027-01',5);await put(4,A,'A antiga','2026-11',5);await put(5,A,'A amanhã','2027-02',1);
 await put(6,W,'W variável','2027-01',31,{classe:'Variável',rec:'2027-01',value:99});await put(7,W,'W reajustada','2027-01',31,{classe:'Fixa',value:10,fixed:{'2027-01':70}});
 await put(8,W,'W parcela final','2026-11',31,{categoria:'Parcelado',value:33.33,total:100,totalN:3,parcelas:1});await put(9,W,'W acabou','2026-10',31,{categoria:'Parcelado',value:33.33,total:100,totalN:3});
 await put(10,B,'B segredo pessoal','2027-01',31);await put(11,X,'X família','2027-01',31);await put(12,A,'A inativa','2027-01',31,{active:false});await put(13,C,'C pessoal','2027-01',31);
 await put(14,B,'B amanhã proibida','2027-02',1);await put(15,B,'B vencida proibida','2027-01',2);
 const t=await epoch();
 await db.exec('set role authenticated');
 await assert.rejects(()=>q('select * from finance_bill_reminders_private.consent'),/permission denied/);
 await assert.rejects(()=>scalar('set',[A,A,'pessoal',11,true,true,true,t,1]),/permission denied/);
 await assert.rejects(()=>repo.candidates(time),/permission denied/);
 await db.exec('reset role');
 assert.equal((await repo.candidates(time)).length,0);
 assert.equal(await scalar('set',[A,B,'pessoal',11,true,false,false,t,1]),false);
 assert.equal(await scalar('set',[A,X,'casal',11,true,false,false,t,1]),false);
 assert.equal(await scalar('set',[B,X,'casal',22,true,false,false,t,1]),false);
 assert.equal((await invoke(update(11,'/avisos autorizar pessoal hoje',t),'bad')).status,401);assert.equal(api.length,0);
 await invoke(update(11,'/avisos',t));assert.match(message(),/prévia/);assert.equal(api.length,0);
 await invoke(update(11,'/avisos autorizar pessoal',t));assert.match(message(),/incompleto/);assert.equal(api.length,0);
 await invoke(update(11,'/avisos autorizar pessoal hoje',t,{forward_origin:{type:'user'}}));assert.match(message(),/escrito por você/);assert.equal(api.length,0);
 await invoke(update(11,'/avisos autorizar pessoal hoje',t,{from:{id:22,is_bot:false}}));assert.match(message(),/escrito por você/);assert.equal(api.length,0);
 webhook=boot('0','0');await invoke(update(11,'/avisos desativar pessoal',t));assert.match(message(),/não estão disponíveis/);assert.equal(api.length,0);webhook=boot('0');await invoke(update(11,'/avisos autorizar pessoal hoje',t));assert.match(message(),/não está disponível/);assert.equal(api.length,0);webhook=boot();
 const old=update(11,'/avisos autorizar pessoal hoje amanha atrasadas',t);
 await invoke(old);assert.match(message(),/Consentimento registrado/);
 await invoke(update(11,'/avisos autorizar casal hoje amanha atrasadas',t));assert.match(message(),/Consentimento registrado/);
 await invoke(update(22,'/avisos autorizar pessoal hoje',t));assert.match(message(),/Consentimento registrado/);
 await invoke(update(33,'/avisos autorizar pessoal hoje',t));assert.match(message(),/Consentimento registrado/);
 // Expired command, wrong link, duplicate replay and opt-out before any daily send.
 await invoke(update(11,'/avisos desativar casal',t-400));assert.match(message(),/Não consegui validar/);
 await invoke(old);assert.match(message(),/Não consegui validar/);
 assert.equal((await repo.candidates(new Date('2027-01-31T10:59:00Z'))).length,0);
 assert.equal((await repo.candidates(time)).length,3);
 assert.equal(brDate(new Date('2027-01-01T00:04:00Z')).day,'2026-12-31');
 await db.exec('set role service_role');
 const claims=await Promise.all([repo.claim(A,time),repo.claim(A,time)]);assert.equal(claims.filter(Boolean).length,1);
 const cl=claims.find(Boolean);
 await db.exec('reset role');
 // Mark paid and revoke/rejoin after claim, before single-use dispatch.
 await q("insert into contas_pagamentos values($1,'2027-01')",[id(1)]);
 await q('delete from workspace_members where workspace_id=$1 and user_id=$2',[W,A]);
 await q('insert into workspace_members values($1,$2)',[W,A]);
 await db.exec('set role service_role');
 const payloads=await Promise.all([repo.payload(cl.claim_token,time),repo.payload(cl.claim_token,time)]);
 assert.equal(payloads.filter(p=>p.length).length,1);
 assert.deepEqual(payloads.find(p=>p.length).map(r=>r.name).sort(),['A amanhã','A vencida']);
 assert.equal((await repo.payload(cl.claim_token,time)).length,0);
 await repo.finish(cl.claim_token,'sent',time);assert.equal(await repo.claim(A,time),null);
 await db.exec('reset role');
 // Independently test shared variable, adjusted and last installment canonical amounts.
 const t2=await epoch();
 assert.equal(await scalar('set',[B,W,'casal',22,true,true,true,t2,++seq]),true);
 const b=await repo.claim(B,time);assert(b);
 const rows=await repo.payload(b.claim_token,time);
 assert.equal(rows.find(r=>r.name==='W variável').value,null);
 assert.equal(Number(rows.find(r=>r.name==='W reajustada').value),70);
 assert.equal(Number(rows.find(r=>r.name==='W parcela final').value),33.34);
 assert.doesNotMatch(buildDigest(rows,time),/A pessoal|X família|W acabou|B amanhã proibida|B vencida proibida/);
 assert.match(buildDigest(rows,time),/Valor a confirmar/);
 await repo.finish(b.claim_token,'uncertain',time);assert.equal(await repo.claim(B,time),null);
 const report=await runReminderRound(repo,async m=>{assert.equal(m.chat_id,33);assert.match(m.text,/C pessoal/);assert.doesNotMatch(m.text,/B segredo|A pessoal/);throw Error('network timeout')},()=>time);
 assert.equal(report.claimed,1);assert.equal(report.uncertain,1);assert.equal((await runReminderRound(repo,async()=>assert.fail('retry'),()=>time)).claimed,0);
 // Opt-out remains usable with expired subscription, no membership needed and disabled flag.
 await q('update auth.users set allowed=false where id=$1',[B]);webhook=boot('0');
 await invoke(update(22,'/avisos desativar casal',await epoch()));assert.match(message(),/desativados/);
 await invoke(update(22,'/avisos desativar pessoal',await epoch()));assert.match(message(),/desativados/);
 webhook=boot();await q('update auth.users set allowed=true where id=$1',[B]);assert.equal(await repo.claim(B,next),null);
 // Relink and link restored disable consent; old direct command cannot revive it.
 await q('update telegram_links set chat_id=111 where user_id=$1',[A]);await q('update telegram_links set chat_id=11 where user_id=$1',[A]);
 assert.equal(await repo.claim(A,next),null);await invoke(old);assert.match(message(),/Não consegui validar/);
 assert.equal((await q('select count(*)::int n from finance_bill_reminders_private.outbox'))[0].n,3);
 assert.equal(api.some(x=>/lancamentos|telegram_pendentes|contas/.test(x.path)),false);
 console.log('PASS signed webhook entry, no external network or drafts, disabled switch, explicit private consent, ACL/replay/freshness, opt-out expired, BR timezone, paid/removed membership recheck, one claim and one payload per day, cross-user/family isolation, amount parity, ambiguous failure no retry and relink invalidation');
}finally{await db.close()}
