const {readFileSync}=require('node:fs'), {stripTypeScriptTypes}=require('node:module'), vm=require('node:vm'), assert=require('node:assert/strict');
const calls=[], messages=[];let entry;
const ctx=vm.createContext({crypto,Request,Response,fetch:()=>{throw Error('Rede desativada no teste')},Deno:{env:{get:k=>({TELEGRAM_SECRET:'fixture-secret',SUPABASE_URL:'https://fixture.invalid'}[k])}},serve:f=>entry=f,console,URL,TextEncoder});
const path=require('node:path');
// Resolve from the repository root regardless of the working directory.
const raw=readFileSync(path.join(__dirname,'..','..','supabase','functions','telegram-bot','index.ts'),'utf8').replace(/^import \{ serve \} .*;$/m,'');
const j=stripTypeScriptTypes(raw,{mode:'transform'});
vm.runInContext(j,ctx);
const ok=data=>({ok:true,status:200,data});
ctx.fakeSb=async(path,method='GET',body)=>{calls.push({path,method,body});
 if(path.startsWith('telegram_links?'))return ok([{user_id:'dono-ficticio'}]);
 if(path==='rpc/finance_service_access')return ok(true);
 if(path==='rpc/finance_bot_expense_cards')return ok({mode:'legacy'});
 if(path.startsWith('cartoes?'))return ok(['C6 Pessoa A','C6 Pessoa B','Mercado Pago Pessoa A','Mercado Pago Pessoa B','Nubank Pessoa B','Sicoob Conjunta','Sicoob Pessoa A','Sicredi Pessoa B'].map((nome,i)=>({nome,id:'card-'+i,workspace_id:'dono-ficticio'})));
 if(path.startsWith('workspace_members?'))return ok([]);
 if(path.startsWith('telegram_pendentes')){
  if(method==='POST')return ok([{id:'pend-fixture'}]);
  if(method==='PATCH')return ok([{id:'pend-fixture'}]);
  return ok([]);
 }
 throw Error('Caminho não simulado: '+path);
};
ctx.fakeTg=async(method,body)=>{messages.push({method,body});return true;};
vm.runInContext('sb=fakeSb;tg=fakeTg;globalThis.extract=(s)=>{const t=typedExpenseAmount(s);return t.ambiguous?"ambiguous":parseTexto(s,t.amount,t.numberedName);}',ctx);
const typed=[
 ['105,80\n66Burguer\nRestaurante/Delivery',105.8,'66Burguer','Restaurante/Delivery'],
 ['105 reais no local 66 Burger, delivery',105,'66 Burger','Restaurante/Delivery'],
 ['paguei 105 no 66 Burger delivery',105,'66 Burger','Restaurante/Delivery'],
 ['66 Burger delivery R$ 105',105,'66 Burger','Restaurante/Delivery'],
 ['105,80 66Burguer delivery',105.8,'66Burguer','Restaurante/Delivery'],
 ['R$ 105 no "66 Burger 24 horas", delivery',105,'"66 Burger 24 horas"','Restaurante/Delivery'],
 ['1.300,00 aluguel',1300,'aluguel','Casa'],
 ['45.90 mercado',45.9,'mercado','Mercado'],
 ['105 mercado e 66 gasolina','ambiguous'],
 ['105 reais mercado 66 gasolina','ambiguous'],
 ['R$105 mercado e R$ 66 gasolina','ambiguous'],
 ['105 mercado\n66 gasolina','ambiguous'],
 ['105,80 e 66,50 mercado','ambiguous'],
];
for(const [input,amount,desc,cat] of typed){
 const row=ctx.extract(input);
 if(amount==='ambiguous')assert.equal(row,'ambiguous',input);else assert.deepEqual([row.valor,row.loja,row.categoria],[amount,desc,cat],input);
}
(async()=>{
 for(const item of [
  ['105,80\n66Burguer\nRestaurante/Delivery', '66Burguer',105.8,false],
  ['105 reais no local 66 Burger, delivery no crédito pro Pessoal','66 Burger',105,true],
  ['105 mercado e 66 gasolina',null,0,false],
  ['R$ 105 mercado e R$ 66 gasolina',null,0,false],
 ]){
  calls.length=messages.length=0;
  const req=new Request('https://fixture.invalid',{method:'POST',headers:{'x-telegram-bot-api-secret-token':'fixture-secret'},body:JSON.stringify({message:{text:item[0],chat:{id:123,type:'private'}}})});const result=await entry(req);
  assert.equal(result.status,200);
  const posts=calls.filter(c=>c.path==='telegram_pendentes'&&c.method==='POST');
  assert.ok(!calls.some(c=>c.path.startsWith('lancamentos')&&c.method!=='GET'));
  if(!item[1]){assert.equal(posts.length,0);assert.ok(messages.some(t=>t.body.text?.includes('Não consegui separar')));continue;}
  assert.equal(posts.length,1);
  assert.deepEqual([posts[0].body[0].dados.loja,posts[0].body[0].dados.valor,posts[0].body[0].dados.categoria],[item[1],item[2],'Restaurante/Delivery']);
  if(item[3]){
   const keyboard=messages.find(t=>t.body.text?.includes('Qual cartão/conta?')).body.reply_markup.inline_keyboard;
   for(const [i,name] of [[2,'Mercado Pago Pessoa A'],[3,'Mercado Pago Pessoa B']]){
    const line=keyboard.find(l=>l[0].text===name);assert.equal(line.length,1);assert.match(line[0].callback_data,new RegExp('\\.'+i+'$'));
   }
  }
 }
 console.log('13 casos de análise; 4 fluxos completos simulados; botões inteiros e nenhum lançamento.');
})().catch(e=>{console.error(e);process.exitCode=1;});
