const ORIGIN='https://finance.sodotarp.com.br', FIN_AUTH='https://oirzrkyyvmjkvpcrdzfn.supabase.co';
const APPS=['finance','futebol','personal','supply'];
const INTAKE_HTTPS_ORIGIN='https://sodotarp.com.br';
const NOTICE=new Set(['budget_wait','retry_window_closed','provider_rejected','redirect_rejected','temporary','unconfirmed','in_progress','accepted']);
const present=(v,allowed)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===allowed.length&&allowed.every(k=>Object.hasOwn(v,k));
const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
async function limitedText(req,limit=512){
 const r=req.body?.getReader();if(!r)return '';
 const d=new TextDecoder();let s='',size=0;
 while(true){const {done,value}=await r.read();if(done)return s+d.decode();size+=value.byteLength;
  if(size>limit){await r.cancel();return null;}s+=d.decode(value,{stream:true});}
}
export function createBridge(env,fastFetch=fetch){
 const cors={'access-control-allow-origin':ORIGIN,'access-control-allow-methods':'POST, OPTIONS',
   'access-control-allow-headers':'authorization, apikey, content-type, x-client-info'};
 const secure={'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','vary':'Origin'};
 const json=(body,status,corsOK=true)=>Response.json(body,{status,headers:corsOK?{...secure,...cors}:secure});
 return async function handle(req){
  if(req.headers.get('origin')!==ORIGIN)return json({error:'not_found'},404,false);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...secure,...cors}});
  if(req.method!=='POST'||env.INTAKE_ADMIN_BRIDGE_ENABLED!=='1'||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('Content-Type')??''))return json({error:'not_found'},404);
  try{
   const owner=env.FINANCE_OWNER_ID,matchEmail=(env.FINANCE_OWNER_VERIFIED_EMAIL??'').toLowerCase();
   const secret=env.INTAKE_OWNER_PROXY_KEY, base=new URL(env.INTAKE_ORIGIN??'');
   if(!ID.test(owner??'')||!matchEmail.includes('@')||!env.SUPABASE_ANON_KEY||
       !/^[0-9a-f]{64}$/.test(secret??'')||base.origin!==INTAKE_HTTPS_ORIGIN||env.INTAKE_ORIGIN!==INTAKE_HTTPS_ORIGIN)return json({error:'unavailable'},503);
   const token=req.headers.get('authorization')??'';
   if(token.length>4200||!/^Bearer [-\w]+\.[-\w]+\.[-\w]+$/.test(token))return json({error:'not_found'},404);
   const scored=await fastFetch(FIN_AUTH+'/auth/v1/user',{method:'GET',headers:{authorization:token,apikey:env.SUPABASE_ANON_KEY},redirect:'manual',signal:AbortSignal.timeout(4000)});
   if(!scored.ok)return json({error:'not_found'},404);
   const u=await scored.json();
   if(u.id!==owner||u.aud!=='authenticated'||u.role!=='authenticated'||!Number.isFinite(Date.parse(u.email_confirmed_at??''))||u.email?.toLowerCase()!==matchEmail)
     return json({error:'not_found'},404);
   const s=await limitedText(req);if(s===null)return json({error:'invalid'},400);
   let payload;try{payload=JSON.parse(s)}catch{return json({error:'invalid'},400)}
   const mode=payload?.action, id=payload?.request_id;
   if(!['list','approve','reject'].includes(mode)||!present(payload,mode==='list'?['action']:['action','request_id'])||mode!=='list'&&!ID.test(id??''))return json({error:'invalid'},400);
   const configured=new Set((env.INTAKE_APPROVAL_READY_APPS??'').split(',').map(x=>x.trim()).filter(x=>APPS.includes(x)));
   async function fromWorker(path,method){
    return fastFetch(base.origin+path,{method,headers:{authorization:'Bearer '+secret},redirect:'manual',signal:AbortSignal.timeout(4000)})
   }
   // Workers are never called by anonymous users; only server checks authorization.
   const q=await fromWorker('/internal/admin/queue','GET');if(!q.ok)return json({error:'unavailable'},503);
   const records=(await q.json())?.requests;if(!Array.isArray(records))return json({error:'unavailable'},503);
   if(mode==='list')return json({requests:records.map(r=>({
    id:r.id,app:r.app,email:r.email,status:r.status,
    full_name:typeof r.full_name==='string'?r.full_name:null,phone:typeof r.phone==='string'?r.phone:null,
    created_at:r.created_at,decided_at:r.decided_at,trial_ends_at:r.trial_ends_at,
    notice_pending:r.notice_pending===true,
    notice_last_outcome:NOTICE.has(r.notice_last_outcome)?r.notice_last_outcome:null,
    notice_attempts:Number.isInteger(r.notice_attempts)&&r.notice_attempts>=0&&r.notice_attempts<=4?r.notice_attempts:null,
    ready:r.status==='pendente'&&r.ready===true&&configured.has(r.app)
   }))},200);
   const selected=records.find(r=>r.id===id&&r.status==='pendente');
   if(!selected||mode==='approve'&&(selected.ready!==true||!configured.has(selected.app)))return json({error:'not_ready_or_already_handled'},409);
   const decision=await fromWorker('/internal/admin/requests/'+id+'/'+mode,'POST');
   if(decision.status===409)return json({error:'not_ready_or_already_handled'},409);
   if(!decision.ok)return json({error:'unavailable'},503);
   const done=await decision.json();
   return json({id:done.id,app:done.app,status:done.status,decided_at:done.decided_at,trial_ends_at:done.trial_ends_at},200);
  }catch{return json({error:'unavailable'},503);}
 };
}
