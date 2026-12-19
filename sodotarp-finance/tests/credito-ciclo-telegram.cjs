const assert=require("node:assert/strict"), vm=require("node:vm"), fs=require("node:fs"),
    path=require("node:path"), {stripTypeScriptTypes}=require("node:module");
const read=name=>globalThis.__fixtureFiles?.[name]??fs.readFileSync(path.join(__dirname,"..","..",name),"utf8");
const source=read("supabase/functions/telegram-bot/index.ts");
const web=read("sodotarp-finance/app.js");
const html=read("sodotarp-finance/lancar.html");
let entry;
const clock=new Date("2027-04-01T12:00:00Z").valueOf();
const DateFixture=class extends Date{constructor(...a){super(...(a.length?a:[clock]))}static now(){return clock}};
const ctx=vm.createContext({Date:DateFixture,crypto,Request,Response,Deno:{env:{get:k=>({TELEGRAM_SECRET:"fixture-secret",SUPABASE_URL:"https://example.invalid"}[k])}},
 serve:fn=>entry=fn,fetch:()=>{throw Error("Network disabled")},console,URL,TextEncoder});
vm.runInContext(stripTypeScriptTypes(source.replace(/^import \{ serve \} .*;$/m,""),{mode:"transform"}),ctx);
const card={id:"joint-card",nome:"Cartão Conjunto",workspace_id:"grupo-teste",fechamento_dia:11,vencimento_dia:16,rateio_avulsos_inicio_mes:"2027-01"};
const webCycleSource=web.slice(web.indexOf("function projectionInvoiceCycle("),web.indexOf("function confirmedInvoiceMonth("));
const reference=vm.runInNewContext(
 webCycleSource+"\nprojectionInvoiceCycle",
 {daysInMonth:ym=>{const [y,m]=ym.split("-").map(Number);return new Date(Date.UTC(y,m,0)).getUTCDate()},
 addMonths:(ym,n)=>{const [y,m]=ym.split("-").map(Number);return new Date(Date.UTC(y,m+n-1,1)).toISOString().slice(0,7)}});
const plan=(date,c)=>{ctx.dateCase=date;ctx.cardCase=c;return vm.runInContext("quickInvoicePlan(dateCase,cardCase)",ctx)};
for(const [date,expected,c] of [
 ["2026-12-10","2026-12-16",card],["2026-12-11","2026-12-16",card],
 ["2026-12-12","2027-01-16",card],["2027-01-11","2027-01-16",card],["2027-01-12","2027-02-16",card],
 ["2027-02-28","2027-03-15",{...card,fechamento_dia:31,vencimento_dia:15}],
 ["2028-02-29","2028-03-15",{...card,fechamento_dia:31,vencimento_dia:15}],
 ["2027-02-29",null,card],["2027-01-11",null,{...card,fechamento_dia:null}],
 ["2027-01-11",null,{...card,vencimento_dia:32}],
]){
 assert.equal(plan(date,c)?.dateISO??null,expected,date);
 assert.equal(reference(date,c)?.dueDate??null,expected,date);
}
assert.doesNotMatch(web,/f-gasto-confirma-corte/);
assert.doesNotMatch(html,/f-gasto-confirma-corte/);
assert.match(web,/Fatura estimada: .*monthName\(dateCycle\.dueMonth\)/);

const cards=[card,{...card,id:"personal-card",nome:"Cartão Pessoal",workspace_id:"pessoa-teste",rateio_avulsos_inicio_mes:null}];
const drafts=new Map(), posts=[], output=[];
const ok=data=>({ok:true,status:200,data});
ctx.fakeSb=async(url,method="GET",body)=>{
 if(url.startsWith("telegram_links?"))return ok([{user_id:"pessoa-teste"}]);
 if(url==="rpc/finance_service_access")return ok(true);
 if(url==="rpc/finance_bot_expense_cards")return ok({mode:"legacy"});
 if(url.startsWith("workspace_members?"))return ok([{workspace_id:"grupo-teste",user_id:"pessoa-teste",nome:"Pessoa Teste"}]);
 if(url.startsWith("cartoes?"))return ok(cards.filter(c=>url.includes("workspace_id=eq."+c.workspace_id)));
 if(url.startsWith("contas?")||url.startsWith("contas_pagamentos?"))return ok([]);
 if(url.startsWith("lancamentos?"))return ok(posts.filter(p=>url.includes("id=eq."+p.id)));
 if(url==="lancamentos"&&method==="POST"){posts.push(...body);return ok(body)}
 if(url.startsWith("telegram_pendentes")){
  if(method==="POST"){
   const row={...body[0],id:body[0].id||crypto.randomUUID(),expira:"2027-04-10T00:00:00Z"};
   drafts.set(row.id,row);return ok([row]);
  }
  const id=url.match(/(?:\?|&)id=eq\.([^&]+)/)?.[1], row=drafts.get(id);
  if(id&&!row)return ok([]);
  if(method==="PATCH"){
   for(const match of url.matchAll(/dados->>([a-zA-Z]+)=eq\.([^&]+)/g))if(String(row.dados[match[1]])!==match[2])return ok([]);
   drafts.set(id,{...row,dados:body.dados});return ok([drafts.get(id)]);
  }
  return ok(id?[{...row,dados:{...row.dados}}]:[]);
 }
 throw Error("Fixture missing: "+url);
};
ctx.fakeTg=async(method,body)=>{if(body.text)output.push(body);return true};
vm.runInContext("sb=fakeSb;tg=fakeTg",ctx);
const send=async update=>{
 const response=await entry(new Request("https://example.invalid",{method:"POST",headers:{"x-telegram-bot-api-secret-token":"fixture-secret"},body:JSON.stringify(update)}));
 assert.equal(response.status,200);
};
let turn=10;
const say=async text=>{const id=++turn;await send({update_id:id,message:{message_id:id,text,chat:{id:123,type:"private"}}});return output.at(-1)};
const click=async data=>{await send({callback_query:{id:String(++turn),data,message:{message_id:10,chat:{id:123,type:"private"}}}});return output.at(-1)};
const button=(m,name)=>{const b=m.reply_markup?.inline_keyboard?.flat().find(b=>b.text===name);assert.ok(b,"Missing "+name+" in "+JSON.stringify(m));assert.ok(Buffer.byteLength(b.callback_data)<=64);return b.callback_data};
(async()=>{
 let view=await say("120 mercado em 11/01/2027 no crédito pro casal");
 view=await click(button(view,"Cartão Conjunto"));
 assert.match(view.text,/Fatura estimada: 01\/2027 · vence em 16\/01\/2027/);
 assert.match(view.text,/50\/50/);assert.match(view.text,/Espaço: Casal/);
 assert.equal(posts.length,0);
 const stale=button(view,"Confirmar lançamento");
 view=await click(button(view,"Trocar cartão / conta"));
 await click(stale);assert.equal(posts.length,0);
 view=await click(button(view,"Cartão Conjunto"));
 view=await click(button(view,"Trocar espaço"));
 view=await click(button(view,"Pessoal"));
 view=await click(button(view,"Cartão Pessoal"));
 assert.doesNotMatch(view.text,/50\/50/);assert.match(view.text,/Espaço: Pessoal/);
 cards[1].vencimento_dia=17;
 view=await click(button(view,"Confirmar lançamento"));
 assert.equal(posts.length,0);assert.match(view.text,/17\/01\/2027/);
 const fresh=button(view,"Confirmar lançamento");
 await click(fresh);await click(fresh);
 assert.equal(posts.length,1);
 assert.ok(output.some(m=>m.text.includes("Pode enviar o próximo gasto") && (m.reply_markup?.inline_keyboard??[]).length===0));
 assert.equal(posts[0].workspace_id,"pessoa-teste");assert.equal(posts[0].data,"2027-01-11");
 assert.equal(Object.hasOwn(posts[0],"fatura_confirmada_mes"),false);
 view=await say("120 mercado em 12/01/2027 no crédito pro casal");
 view=await click(button(view,"Cartão Conjunto"));
 assert.match(view.text,/Fatura estimada: 02\/2027/);assert.equal(posts.length,1);
 cards[0].fechamento_dia=null;
 view=await say("120 mercado em 12/01/2027 no crédito pro casal");
 view=await click(button(view,"Cartão Conjunto"));
 assert.match(view.text,/sem previsão/);assert.doesNotMatch(view.text,/50\/50/);assert.equal(posts.length,1);
 console.log("10 boundary cases shared with web; Telegram webhook checkout, card and space correction, stale-cycle safety, idempotency and no confirmed bank statement on write. All offline.");
})().catch(error=>{console.error(error);process.exitCode=1});
