import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import {runReminderRound} from './runtime.mjs';
const calls=[],user='00000000-0000-4000-8000-000000000001',token='00000000-0000-4000-8000-000000000002';
const time=new Date('2027-01-31T11:00:00Z'),secret='fixture-only-secret-32-characters!!';
const source=fs.readFileSync('edge-candidate.ts','utf8').replace(/^import .*;$/gm,'');
let sent=0;
async function fakeFetch(input,opts){
 const url=new URL(String(input)),body=JSON.parse(opts.body);calls.push({url,body});
 if(url.hostname==='api.telegram.org'){
  assert.equal(url.pathname,'/botfixture-token/sendMessage');assert.equal(body.chat_id,11);assert.equal(body.protect_content,true);assert.equal(body.link_preview_options.is_disabled,true);assert.equal(body.parse_mode,undefined);assert.match(body.text,/Valor a confirmar/);assert.doesNotMatch(body.text,/forged|secret-body/);sent++;return Response.json({ok:true,result:{message_id:10}});
 }
 assert.equal(url.hostname,'fixture-db.invalid');assert.equal(opts.headers.Authorization,'Bearer fixture-key');
 switch(url.pathname){
  case '/rest/v1/rpc/finance_bill_reminder_candidates':assert.deepEqual(body,{});return Response.json([{user_id:user}]);
  case '/rest/v1/rpc/finance_bill_reminder_claim':assert.deepEqual(body,{p_user:user});return Response.json([{claim_token:token,chat_id:'11'}]);
  case '/rest/v1/rpc/finance_bill_reminder_payload':assert.deepEqual(body,{p_claim:token});return Response.json([{scope:'pessoal',account_id:token,due:'2027-01-31',name:'Fixture',value:null}]);
  case '/rest/v1/rpc/finance_bill_reminder_finish':assert.deepEqual(body,{p_claim:token,p_state:'sent'});return Response.json(true);
  default:assert.fail('Unexpected call');
 }
}
function boot(enabled,override={}){
 let handler;
 const env={FINANCE_BILL_REMINDER_ENABLED:enabled,FINANCE_BILL_REMINDER_SECRET:secret,TELEGRAM_BOT_TOKEN:'fixture-token',SUPABASE_URL:'https://fixture-db.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-key',...override};
 const c=vm.createContext({Deno:{env:{get:k=>env[k]}},fetch:fakeFetch,Response,Request,AbortSignal,TextEncoder,serve:f=>handler=f,runReminderRound:(repo,sender)=>runReminderRound(repo,sender,()=>time)});
 vm.runInContext(stripTypeScriptTypes(source,{mode:'transform'}),c);return handler;
}
const req=(method,provided,body)=>new Request('https://fixture-edge.invalid',{method,headers:{'x-finance-bill-reminder-secret':provided||''},...(body?{body:JSON.stringify(body)}:{})});
assert.equal((await boot('0')(req('POST',secret))).status,503);assert.equal(calls.length,0);
assert.equal((await boot('1',{FINANCE_BILL_REMINDER_SECRET:''})(req('POST',''))).status,503);assert.equal(calls.length,0);
assert.equal((await boot('1')(req('GET',secret))).status,405);assert.equal(calls.length,0);
assert.equal((await boot('1')(req('POST','bad'))).status,401);assert.equal(calls.length,0);
const ok=await boot('1')(req('POST',secret,{user:'forged',text:'secret-body',chat_id:123,now:'anything'}));assert.equal(ok.status,200);
assert.equal((await ok.json()).sent,1);assert.equal(sent,1);assert.equal(calls.length,5);
console.log('PASS Edge entry disabled/default + missing-secret/wrong-secret/method rejected without fetch; no request body override; RPC service scope; fake Telegram send protected/plain and finish verified');
