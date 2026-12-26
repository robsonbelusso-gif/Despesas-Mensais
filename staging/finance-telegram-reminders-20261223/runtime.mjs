const isoDate=instant=>{const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(instant);const get=t=>parts.find(p=>p.type===t)?.value;return {day:get("year")+"-"+get("month")+"-"+get("day"),hour:Number(get("hour")),time:get("hour")+":"+get("minute")}};
export {isoDate as brDate};
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const safeChat=v=>typeof v==="string"&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));
const fmt=new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
const formatDate=v=>String(v).slice(0,10).split("-").reverse().join("/");
const safeText=v=>String(v).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").slice(0,100);
export function buildDigest(rows,instant){
 const clock=isoDate(instant),parts=["Sodotarp Finance — avisos de vencimento","Sem baixa na consulta de "+formatDate(clock.day)+" às "+clock.time+" (Brasília)."];
 for(const scope of ["pessoal","casal"]){
  const items=rows.filter(r=>r.scope===scope);
  if(!items.length)continue;
  parts.push("",scope==="pessoal"?"Pessoal":"Casal · contas compartilhadas");
  for(const item of items.slice(0,8)){
   const date=String(item.due).slice(0,10),status=date<clock.day?"Vencida":date===clock.day?"Vence hoje":"Vence amanhã";
   const val=item.value==null?null:Number(item.value),amount=val!==null&&Number.isFinite(val)&&val>0?fmt.format(val):"Valor a confirmar";
   parts.push("• "+status+" "+formatDate(date)+" · "+safeText(item.name)+" · "+amount);
  }
  if(items.length>8)parts.push("Mais "+(items.length-8)+" conta(s). Abra Contas a pagar.");
 }
 parts.push("","Abra: https://finance.sodotarp.com.br/contas.html","Apenas lembrete de contas programadas, não confirma pagamentos. /avisos explica como desativar.");
 return parts.join("\n");
}
export async function runReminderRound(repo,sender,now=()=>new Date()){
 const stats={claimed:0,sent:0,failed:0,uncertain:0,skipped:0,queryErrors:0,finishErrors:0};
 const start=now(),clock=isoDate(start);
 if(clock.hour!==8)return stats;
 let candidates;try{candidates=await repo.candidates(start);}catch{return {...stats,queryErrors:1}}
 if(!Array.isArray(candidates))return {...stats,queryErrors:1};
 for(const {user_id} of candidates.slice(0,100)){
  // Hard runtime bound for Edge executions; no subsequent candidate starts
  // beyond 35 seconds, preserving current claim on timeout.
  const stamp=now();if(stamp-start>35000||isoDate(stamp).hour!==8||isoDate(stamp).day!==clock.day)break;
  if(!uuid(user_id))continue;
  let claim;try{claim=await repo.claim(user_id,stamp);}catch{stats.queryErrors++;continue;}
  if(!claim||!uuid(claim.claim_token)||!safeChat(claim.chat_id))continue;
  stats.claimed++;
  let state="failed";
  try{
   const instant=now(),at=isoDate(instant);
   if(at.hour!==8||at.day!==clock.day)state="skipped";
   else{
    const rows=await repo.payload(claim.claim_token,instant); // single-use CAS just before send
    if(!Array.isArray(rows)||rows.some(r=>!["pessoal","casal"].includes(r.scope)))throw Error("Unavailable");
    if(!rows.length)state="skipped";
    else{
     const text=buildDigest(rows,instant);
     // Telegram text limit 4096 code units; fail closed rather than split multiple sends.
     if(text.length>4096)throw Error("Too long");
     try{const sendResult=await sender({chat_id:Number(claim.chat_id),text});
      state=sendResult?.ok===true&&Number.isInteger(sendResult?.result?.message_id)?"sent":
       sendResult?.ok===false&&Number.isInteger(sendResult?.error_code)?"failed":"uncertain";
     }catch{state="uncertain";}
    }
   }
  }catch{state="failed";}
  stats[state]++;
  try{if(!await repo.finish(claim.claim_token,state,now()))stats.finishErrors++;}catch{stats.finishErrors++;}
 }
 return stats;
}
