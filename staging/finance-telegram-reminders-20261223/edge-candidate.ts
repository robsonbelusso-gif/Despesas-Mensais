// New independent candidate. Never deploy or enable until isolated DB and
// webhook homologation. Does not change subscription/trial email notices.
import {serve} from "https://deno.land/std@0.224.0/http/server.ts";
import {runReminderRound} from "./runtime.mjs";
const enabled=Deno.env.get("FINANCE_BILL_REMINDER_ENABLED")==="1";
const secret=Deno.env.get("FINANCE_BILL_REMINDER_SECRET")||"",telegram=Deno.env.get("TELEGRAM_BOT_TOKEN")||"",
 url=Deno.env.get("SUPABASE_URL")||"",key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
function equal(a:string,b:string){const x=new TextEncoder().encode(a),y=new TextEncoder().encode(b);let diff=x.length^y.length;for(let i=0;i<Math.max(x.length,y.length);i++)diff|=(x[i]||0)^(y[i]||0);return diff===0}
async function rpc(name:string,payload:Record<string,unknown>){
 const r=await fetch(url+"/rest/v1/rpc/finance_bill_reminder_"+name,{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"content-type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(5000)});
 if(!r.ok)throw Error("RPC unavailable");return await r.json();
}
const repo={candidates:()=>rpc("candidates",{}),claim:async(u:string)=>{const rows=await rpc("claim",{p_user:u});return Array.isArray(rows)&&rows.length===1?rows[0]:null},payload:(token:string)=>rpc("payload",{p_claim:token}),finish:(token:string,state:string)=>rpc("finish",{p_claim:token,p_state:state})};
async function sender(message:{chat_id:number,text:string}){
 const r=await fetch("https://api.telegram.org/bot"+telegram+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...message,protect_content:true,link_preview_options:{is_disabled:true}}),signal:AbortSignal.timeout(5000)});
 return await r.json();
}
serve(async req=>{
 if(req.method!=="POST")return new Response("method not allowed",{status:405});
 if(!enabled||secret.length<32||!telegram||!url||!key)return new Response("disabled",{status:503});
 if(!equal(req.headers.get("x-finance-bill-reminder-secret")||"",secret))return new Response("unauthorized",{status:401});
 // Never accept recipient, date, amount, scope or content from caller. SQL
 // defaults use database clock and service-only RPCs.
 return Response.json(await runReminderRound(repo,sender));
});
