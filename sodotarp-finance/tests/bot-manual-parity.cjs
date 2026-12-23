const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert');
const {stripTypeScriptTypes}=require('node:module');
const source=fs.readFileSync(path.join(__dirname,'..','..','supabase','functions','telegram-bot','index.ts'),'utf8');
const frozen=Date.parse('2026-12-14T01:00:00Z');
class Clock extends Date{constructor(...args){super(...(args.length?args:[frozen]));}static now(){return frozen;}}
function fixture(){
 let handler,counter=0,failAccount=false,failExpense=false,cardPolicy={mode:"legacy"};
 const db={entradas:[],finance_account_reconciliation:[],despesas_fixas:[],telegram_pendentes:[],contas:[],lancamentos:[],contas_pagamentos:[],cartoes:[{id:'own-card',workspace_id:'actor',nome:'Conta exemplo',banco:'Banco teste',fechamento_dia:13,vencimento_dia:20},{id:'shared-card',workspace_id:'couple',nome:'Conta exemplo',banco:'Banco teste',fechamento_dia:8,vencimento_dia:15}],telegram_links:[{chat_id:7,user_id:'actor'}],workspace_members:[{user_id:'actor',workspace_id:'couple',nome:'Pessoa A'},{user_id:'partner',workspace_id:'couple',nome:'Pessoa B'}]};
 const messages=[],calls=[];
 const response=(data,status=200)=>new Response(JSON.stringify(data),{status});
 const fetch=async(url,opts={})=>{
  const u=new URL(url),body=opts.body?JSON.parse(opts.body):null,method=opts.method||'GET';
  if(u.hostname==='api.telegram.org'){
   messages.push({method:u.pathname.split('/').pop(),...body});
   return response({ok:true,result:u.pathname.endsWith('getMyCommands')?[{command:'novo'}]:{message_id:messages.length}});
  }
  if(u.hostname==='db.test'&&u.pathname==='/auth/v1/admin/users/actor')return response({user_metadata:{nome:'Pessoa A'}});
  assert.equal(u.hostname,'db.test');const table=u.pathname.replace('/rest/v1/','');calls.push({table,method,query:u.search,body});
  if(table==='rpc/finance_service_access')return response(true);
  if(table==="rpc/finance_revisar_vinculo"){
   assert.equal(method,"POST");assert.equal(body.p_user,"actor");assert.equal(body.p_mes,"2026-12");
   assert(db.contas.some(c=>c.id===body.p_conta));assert(db.lancamentos.some(c=>c.id===body.p_lancamento));
   db.finance_account_reconciliation.push({conta_id:body.p_conta,mes:body.p_mes,lancamento_id:body.p_lancamento,manter_separado:body.p_separado});
   return response(true);
  }
  if(table==="rpc/finance_baixa_conta"){
   assert.equal(method,"POST");assert.equal(body.p_user,"actor");assert.equal(body.p_desfazer,false);assert.equal(body.p_mes,"2026-12");
   assert(db.contas.some(c=>c.id===body.p_conta));
   const exists=db.contas_pagamentos.some(p=>p.conta_id===body.p_conta&&p.mes===body.p_mes);
   if(!exists)db.contas_pagamentos.push({conta_id:body.p_conta,mes:body.p_mes});
   return response({alterou:!exists});
  }
  if(table==='rpc/finance_bot_expense_cards'){assert.equal(method,'POST');assert.equal(body.p_actor,'actor');assert(['actor','couple'].includes(body.p_destination));return cardPolicy===null?response({error:'unavailable'},503):response(cardPolicy);}
  if(!db[table])throw Error('Unexpected API '+table);
  let rows=db[table].filter(r=>[...u.searchParams].every(([key,cond])=>{
   if(['select','order','limit','offset','on_conflict'].includes(key))return true;
   if(key==='contas.workspace_id')return db.contas.some(c=>c.id===r.conta_id&&c.workspace_id===cond.slice(3));
   if(cond==='is.null'&&key.startsWith('dados->>'))return r.dados?.[key.substring(8)]==null;
   if(cond.startsWith('eq.')){const actual=key.startsWith('dados->>')?r.dados?.[key.substring(8)]:r[key];return String(actual)===cond.slice(3);}
   if(cond.startsWith('neq.'))return String(r[key])!==cond.slice(4);
   if(cond.startsWith('in.(')&&cond.endsWith(')'))return cond.slice(4,-1).split(',').includes(String(r[key]));
   return true;
  }));
  if(u.searchParams.get('order')?.includes('created_at.desc'))rows=rows.slice().sort((a,b)=>b._sequence-a._sequence);
  if(u.searchParams.get('offset'))rows=rows.slice(+u.searchParams.get('offset'));
  if(u.searchParams.get('limit'))rows=rows.slice(0,+u.searchParams.get('limit'));
  if(method==='POST'){
   if(table==='contas'&&failAccount){failAccount=false;return response({error:'temporary'},500);}
   if(table==='lancamentos'&&failExpense){failExpense=false;return response({error:'temporary'},500);}
   const saved=[];
   for(const raw of Array.isArray(body)?body:[body]){
    if(raw.id&&db[table].some(r=>r.id===raw.id))return response({code:'23505'},409);
    const r={id:crypto.randomUUID(),expira:new Date(frozen+3600000).toISOString(),created_at:new Date(frozen+(++counter)).toISOString(),_sequence:counter,...raw};
    if(table==='contas'&&r.data_gasto&&!r.compra_lancamento_id){
     const tx={id:crypto.randomUUID(),workspace_id:r.workspace_id,user_id:r.user_id,local:r.descricao,data:r.data_gasto,valor:r.valor_total,kind:'expense',origem:'Compra parcelada'};
     db.lancamentos.push(tx);r.compra_lancamento_id=tx.id;
    }
    db[table].push(r);saved.push(r);
   }
   return response(saved,201);
  }
  if(method==='PATCH'){for(const row of rows)Object.assign(row,body);return response(rows);}
  if(method==='DELETE'){db[table]=db[table].filter(r=>!rows.includes(r));return response(rows);}
  return response(rows);
 };
 const env={SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_ROLE_KEY:'test-key',TELEGRAM_BOT_TOKEN:'test-token',TELEGRAM_SECRET:'secret'};
 const c=vm.createContext({Deno:{env:{get:k=>env[k]}},serve:fn=>handler=fn,fetch,Request,Response,URL,crypto,Date:Clock,TextEncoder,console:{log(){},error:console.error}});
 const code=stripTypeScriptTypes(source.replace(/^import .*?;\s*$/m,''));vm.runInContext(code,c);c.testToday=vm.runInContext("botToday",c);
 const latest=()=>db.telegram_pendentes.slice().sort((a,b)=>b._sequence-a._sequence)[0];
 return {db,messages,calls,c,latest,async say(text){await c.fixedWizard(7,'actor',text);return latest();},
  async webhook(update){return handler(new Request('https://bot.test',{method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':'secret'},body:JSON.stringify(update)}));},
  seed(data,id=crypto.randomUUID()){const row={id,user_id:'actor',chat_id:7,dados:data,expira:new Date(frozen+3600000).toISOString(),_sequence:++counter};db.telegram_pendentes.push(row);return row;},
  failAccount(){failAccount=true;},failExpense(){failExpense=true;},setCardPolicy(value){cardPolicy=value;}};
}
async function advance(f,{register='sim',space='pessoal',payment='Conta exemplo',method='Pix'}={}){
 for(let n=0;n<15;n++){
  const row=f.latest();assert(row);const step=row.dados.step;
  if(step==='confirmar')return row;
  const answers={descricao:'Compra exemplo',valor:'180',parcelas:'3',inicio:'10/01/2027',dia:'10',espaco:space,registrar:register,pagamento:payment,forma:method,categoria:'Outros'};
  assert(answers[step],'Unexpected step '+step);await f.say(answers[step]);
 }
 throw Error('Wizard loop');
}
(async()=>{
 const readMessage=f=>f.messages.filter(m=>m.method==='sendMessage'||m.method==='editMessageText').at(-1);
 const wrote=(f,t)=>f.calls.filter(c=>c.table===t&&c.method==='POST').length;
 const noWrites=f=>{assert.equal(wrote(f,'lancamentos'),0);assert.equal(wrote(f,'contas'),0);assert.equal(wrote(f,'contas_pagamentos'),0);};
 const type=(f,text,n=1,uid=7)=>f.webhook({update_id:n,message:{message_id:n,chat:{id:uid,type:'private'},text}});
 const tap=(f,data,id='tap',chat=7)=>f.webhook({callback_query:{id,data,message:{chat:{id:chat,type:'private'},message_id:42}}});
 const button=(f,text)=>readMessage(f).reply_markup?.inline_keyboard?.flat().find(b=>b.text===text)?.callback_data;
 const pick=async(f,text)=>{const b=button(f,text);assert(b,'missing button '+text);await tap(f,b,text);};
 for(const [text,shop,space] of [
  ['120 mercado crédito casal','mercado','Casal'],
  ['gastei 120 no mercado, no crédito, pro casal','mercado','Casal'],
  ['PAGUEI 120 NO MERCADO CREDITO CASAL!','mercado','Casal'],
  ['120 mercado no cartão de crédito pro casal','mercado','Casal'],
  ['120 mercado, crédito; pessoal','mercado','Pessoal'],
 ]){
  const f=fixture();
  await type(f,text);assert.match(readMessage(f).text,/Qual cartão\/conta/);
  assert.equal(f.latest().dados.loja.toLowerCase(),shop);
  assert.equal(f.latest().dados.pagamento,'Crédito');
  assert.equal(f.latest().dados.fastSpace,space.toLowerCase());
  assert(!f.messages.some(m=>/Como foi o pagamento|Em qual espaço/.test(m.text||'')));noWrites(f);
  await pick(f,'Conta exemplo');
  assert.match(readMessage(f).text,/Confira antes de salvar/);
  assert(readMessage(f).text.includes('Pagamento: Crédito · Conta exemplo'));
  assert(readMessage(f).text.includes('Espaço: '+space));noWrites(f);
  // Production v65 intentionally uses only the estimated due date, which
  // stays in the message after recording a credit-card expense.
  const due=space==="Casal"?"15/01/2027":"20/12/2026";
  assert(readMessage(f).text.includes("Fatura estimada: vence em "+due));
  assert.doesNotMatch(readMessage(f).text,/Rateio de compras avulsas|Para corrigir o valor/);

  await pick(f,'Confirmar lançamento');
  assert(readMessage(f).text.includes('Fatura estimada: vence em '+due));
  assert.equal(f.db.lancamentos.length,1);
  assert.equal(f.db.lancamentos[0].workspace_id,space==='Casal'?'couple':'actor');
 }
 for(const [text,payment,space] of [['120 mercado pix pessoal','Pix','Pessoal'],['120 mercado DINHEIRO CASAL','Dinheiro','Casal']]){
  const f=fixture();await type(f,text);
  assert.match(readMessage(f).text,/Confira antes de salvar/);
  assert(readMessage(f).text.includes('Pagamento: '+payment));
  assert(readMessage(f).text.includes('Espaço: '+space));
  assert(!f.messages.some(m=>/Qual cartão|Como foi o pagamento|Em qual espaço/.test(m.text||'')));noWrites(f);
 }
 for(const shop of ['Mercado Crédito','Mercado Casal','Mercado Pix','Seguro Veicular Pessoal']){
  const f=fixture();await type(f,'120 '+shop);
  assert.match(readMessage(f).text,/Como foi o pagamento/);
  assert.equal(f.latest().dados.loja,shop);
  assert.equal(f.latest().dados.fastSpace,null);noWrites(f);
 }
 // Live-only confirmation copy must also survive linking or separating a
 // card expense from a pre-existing scheduled bill; never duplicate it.
 for(const choose of ["É o pagamento de Mercado","É outro gasto"]){
  const f=fixture();
  f.db.contas.push({id:"account-test",workspace_id:"actor",descricao:"Mercado",categoria:"Única",classe:"Fixa",valor_parcela:120,inicio_mes:"2026-12",ativa:true,dia_vencimento:15});
  await type(f,"120 mercado crédito pessoal",600);await pick(f,"Conta exemplo");await pick(f,"Confirmar lançamento");
  const msg=readMessage(f).text;assert.match(msg,/Gasto já salvo[\s\S]*Fatura estimada: vence em 20\/12\/2026[\s\S]*Encontrei conta/);
  assert.equal(f.db.lancamentos.length,1);assert.equal(f.db.contas_pagamentos.length,0);
  await pick(f,choose);
  assert.match(readMessage(f).text,/Confirmado:[\s\S]*Fatura estimada: vence em 20\/12\/2026/);
  assert.equal(f.db.lancamentos.length,1);
  assert.equal(f.db.contas_pagamentos.length,choose==="É outro gasto"?0:1);
  assert.equal(f.db.finance_account_reconciliation.length,1);
  assert.equal(f.db.finance_account_reconciliation[0].manter_separado,choose==="É outro gasto");
 }
 let flow=fixture();
 await type(flow,'45,90 mercado'); assert.match(readMessage(flow).text,/Como foi o pagamento/);const firstDraft=flow.latest();
 await type(flow,'45,90 mercado');assert.equal(flow.db.telegram_pendentes.length,1);assert.equal(flow.latest().id,firstDraft.id);
 assert(!flow.messages.some(m=>/O nome está correto|Como deseja registrar/.test(m.text||'')));
 noWrites(flow);
 await pick(flow,'📱 Pix');assert.match(readMessage(flow).text,/Em qual espaço/);noWrites(flow);
 await pick(flow,'Casal');assert.match(readMessage(flow).text,/Confira antes de salvar/);assert.match(readMessage(flow).text,/Mercado[\s\S]*Pix[\s\S]*Casal/);noWrites(flow);
 const originalConfirm=button(flow,'Confirmar lançamento');
 await pick(flow,'Categoria');await tap(flow,originalConfirm);noWrites(flow);
 const choices=flow.messages.findLast(m=>m.reply_markup?.inline_keyboard?.flat().some(b=>b.text==='Outros'));
 const other=choices.reply_markup?.inline_keyboard?.flat().find(b=>b.text==='Outros');
 await tap(flow,other.callback_data);assert.match(readMessage(flow).text,/Categoria: Outros/);noWrites(flow);
 await pick(flow,'Descrição');await type(flow,'Feira do bairro',2);assert.match(readMessage(flow).text,/Confira antes de salvar[\s\S]*Feira do bairro/);
 const updated=button(flow,'Confirmar lançamento');
 await tap(flow,updated,'other-chat',8);noWrites(flow);
 await tap(flow,updated);assert.match(readMessage(flow).text,/Pode enviar o próximo gasto/);assert(!button(flow,'Criar conta mensal'));assert(!button(flow,'Criar parcelas desta compra'));await tap(flow,updated,'replay');
 assert.equal(flow.db.lancamentos.length,1);assert.equal(flow.db.lancamentos[0].workspace_id,'couple');assert.equal(flow.db.lancamentos[0].categoria,'Outros');assert.equal(flow.db.lancamentos[0].local,'Feira do bairro');
 flow=fixture();await type(flow,'75 no Pix');assert.match(readMessage(flow).text,/qual foi o gasto/);noWrites(flow);
 await type(flow,'Dom Cléo',2);assert.match(readMessage(flow).text,/Categoria de/);await pick(flow,'Restaurante/Delivery');await pick(flow,'Pessoal');noWrites(flow);
 await pick(flow,'Cancelar');noWrites(flow);assert.equal(flow.latest().dados.cancelled,true);
 flow=fixture();flow.db.workspace_members=[];await type(flow,'35 farmácia no Pix');assert.match(readMessage(flow).text,/Espaço: Pessoal/);noWrites(flow);await pick(flow,'Confirmar lançamento');assert.equal(flow.db.lancamentos[0].workspace_id,'actor');
 flow=fixture();await type(flow,'35 farmácia no Pix, Casal');const queued=button(flow,'Confirmar lançamento');flow.db.workspace_members=[];await tap(flow,queued);noWrites(flow);assert.match(readMessage(flow).text,/Casal não está disponível/);
 flow=fixture();await type(flow,'50 mercado no Débito, Pessoal');assert.match(readMessage(flow).text,/Qual cartão\/conta/);noWrites(flow);await pick(flow,'Conta exemplo');assert.match(readMessage(flow).text,/Débito · Conta exemplo/);noWrites(flow);await pick(flow,'Confirmar lançamento');assert.equal(flow.db.lancamentos[0].cartao,'Conta exemplo');
 flow=fixture();await type(flow,'20 mercado no Pix, Pessoal');const keep=button(flow,'Confirmar lançamento');flow.failExpense();await tap(flow,keep);assert.equal(flow.db.lancamentos.length,0);await pick(flow,'Confirmar lançamento');assert.equal(flow.db.lancamentos.length,1);
 flow=fixture();await type(flow,'80 seguro veicular no Pix, Pessoal');assert.match(readMessage(flow).text,/Categoria: Seguro Veicular/);
 const concurrent=button(flow,'Confirmar lançamento');await Promise.all([tap(flow,concurrent,'parallel-a'),tap(flow,concurrent,'parallel-b')]);assert.equal(wrote(flow,'lancamentos'),1);
 await type(flow,'/cancelar',2);assert.equal(flow.db.lancamentos.length,1,'Cancelar encerra a conversa e nunca remove gasto já confirmado');
 flow=fixture();await flow.webhook({update_id:1,message:{message_id:1,chat:{id:7,type:'group'},text:'100 Mercado no Pix, Casal'}});noWrites(flow);assert.equal(flow.db.telegram_pendentes.length,0);assert.match(readMessage(flow).text,/conversa privada/);
 let quickExpense=fixture();
 const hint=quickExpense.c.expenseHints('45,90 mercado no Pix, Casal');assert.equal(hint.text,'45,90 mercado');assert.equal(hint.payment,'Pix');assert.equal(hint.space,'casal');
 await quickExpense.webhook({message:{chat:{id:7},text:'45,90 mercado no Pix, Casal'}});let fastRow=quickExpense.latest();assert(fastRow.dados.fastReady);assert.equal(fastRow.dados.fastSpace,'casal');assert.equal(quickExpense.db.lancamentos.length,0);
 const fastToken='fst:'+fastRow.id+':'+fastRow.dados.fastRevision;
 await quickExpense.webhook({callback_query:{id:'fast-confirm',data:fastToken,message:{chat:{id:7},message_id:1}}});assert.equal(quickExpense.db.lancamentos.length,1);assert.equal(quickExpense.db.lancamentos[0].workspace_id,'couple');assert.equal(quickExpense.db.lancamentos[0].valor,45.9);assert.equal(quickExpense.db.lancamentos[0].local,'mercado');
 await quickExpense.webhook({callback_query:{id:'fast-replay',data:fastToken,message:{chat:{id:7},message_id:1}}});assert.equal(quickExpense.db.lancamentos.length,1,'Fast replay is idempotent');
 quickExpense=fixture();await quickExpense.webhook({message:{chat:{id:7},text:'45 mercado no Pix, Pessoal'}});fastRow=quickExpense.latest();const staleFast='fst:'+fastRow.id+':'+fastRow.dados.fastRevision;await quickExpense.webhook({message:{chat:{id:7},text:'60'}});assert(quickExpense.latest().dados.fastReady);await quickExpense.webhook({callback_query:{id:'stale-fast',data:staleFast,message:{chat:{id:7},message_id:1}}});assert.equal(quickExpense.db.lancamentos.length,0,'Old summary cannot save corrected value');
 quickExpense=fixture();await quickExpense.webhook({message:{chat:{id:7},text:'45 no Pix, Casal'}});assert(quickExpense.latest().dados.aguardandoDescricao);await quickExpense.webhook({message:{chat:{id:7},text:'mercado'}});assert.equal(quickExpense.latest().dados.fastSpace,'casal');assert.equal(quickExpense.latest().dados.pagamento,'Pix');assert(quickExpense.latest().dados.fastReady);
 const voiceOnly=fixture();await voiceOnly.webhook({message:{chat:{id:7},voice:{file_id:'audio-test'}}});assert.equal(voiceOnly.db.lancamentos.length,0);assert.equal(voiceOnly.db.contas.length,0);assert(voiceOnly.messages.some(m=>m.text?.includes('não transcreve áudios')));assert(!voiceOnly.messages.some(m=>m.method==='getFile'),'No audio download or paid transcription');
 let fast=fixture();
 const quick=fast.c.parseQuickAccount('180 C&A Jeans, 3x, começa em janeiro');
 assert.equal(quick.total,180);assert.equal(quick.descricao,'C&A Jeans');assert.equal(quick.parcelas,3);assert.equal(quick.inicio,'2027-01');
 assert.equal(fast.c.parseQuickAccount('3x de 60'),null,'Per-installment text must not become total');
 await fast.webhook({message:{chat:{id:7,type:'private'},text:'180 C&A Jeans, 3x, começa em janeiro'}});assert.match(readMessage(fast).text,/Despesas programadas/);noWrites(fast);assert.equal(fast.db.telegram_pendentes.length,0);
 const complete=fast.c.parseQuickAccount('/parcelada 180 C&A Jeans, 3x, começa em 10/01/2027');assert.equal(complete.dia,10);
 let f=fixture();assert.equal(f.c.testToday(),'2026-12-13');assert.equal(f.c.parseTexto('180 Compra').data,'2026-12-13');
 assert.equal(f.c.botMonth('janeiro'),'2027-01');assert.equal(f.c.botMonth('próximo mês'),'2027-01');assert.equal(f.c.botMonth('02/2027'),'2027-02');assert.equal(f.c.botExpenseDate('31/02/2026'),null);
 await f.say('/parcelada 180 C&A Jeans');assert.equal(f.latest().dados.step,'parcelas','Do not ask total/name twice');
 const first=f.latest(),oldToken=first.dados.wizardRevision+'.0';assert(f.c.wizardChoice(first.dados,oldToken));
 await advance(f);assert.equal(f.c.wizardChoice(f.latest().dados,oldToken),null,'Old button cannot confirm another step');
 const id=f.latest().id;await f.say('confirmar');
 assert.equal(f.db.contas.length,1);const a=f.db.contas[0];assert.equal(a.id,id);assert.equal(a.valor_total,180);assert.equal(a.valor_parcela,60);assert.equal(a.parcelas_total,3);assert.equal(a.inicio_mes,'2027-01');assert.equal(a.dia_vencimento,10);assert.equal(a.data_gasto,'2026-12-13');assert.equal(a.banco,'Banco teste');assert.equal(f.db.lancamentos.length,1);assert.equal(f.db.lancamentos[0].valor,180);assert.equal(f.db.contas_pagamentos.length,0);assert(!f.calls.some(c=>c.table==='despesas_fixas'));
 const payload=f.c.wizardAccount({id:'x',user_id:'actor'},{...a,total:100,parcelada:true,parcelas:3,workspace:'actor',espaco:'pessoal',descricao:'Centavos',categoria:'Outros',dia:10,inicio:'2027-01'});assert.equal(payload.valor_parcela,33.33);assert.equal(payload.valor_total-2*payload.valor_parcela,33.34);
 f=fixture();await f.say('/parcelada 180 Compra');await advance(f,{register:'não'});await f.say('confirmar');assert.equal(f.db.lancamentos.length,0);assert.equal(f.db.contas[0].data_gasto,null);
 f=fixture();await f.say('/fixa 2500 aluguel');await advance(f);await f.say('confirmar');assert.equal(f.db.contas[0].valor_parcela,2500);assert.equal(f.db.contas[0].classe,'Fixa');assert.equal(f.db.contas[0].categoria,'Única');assert.equal(f.db.lancamentos.length,0);
 f=fixture();await f.say('/parcelada 180 Compra');await advance(f,{register:'não'});f.failAccount();const draft=f.latest();await f.say('confirmar');assert.equal(f.latest().id,draft.id);assert.equal(f.db.contas.length,0);await f.say('confirmar');assert.equal(f.db.contas.length,1);
 f=fixture();f.db.contas.push({id:'old',workspace_id:'actor',descricao:'Compra',classe:'Extra',categoria:'Parcelado',valor_total:180,valor_parcela:60,dia_vencimento:10});await f.say('/parcelada 180 Compra');await advance(f,{register:'não'});await f.say('confirmar');assert.equal(f.latest().dados.step,'duplicate');assert.equal(f.db.contas.length,1);await f.say('confirmar duplicação');assert.equal(f.db.contas.length,2);
 f=fixture();f.db.lancamentos.push({id:'existing',workspace_id:'actor',user_id:'actor',local:'Compra',data:'2026-12-13',valor:180,kind:'expense'});await f.say('/parcelada 180 Compra');await advance(f);await f.say('confirmar');assert.equal(f.latest().dados.step,'link');await f.say('vincular');assert.equal(f.db.contas[0].compra_lancamento_id,'existing');assert.equal(f.db.lancamentos.length,1);
 f=fixture();const expenseId=crypto.randomUUID();f.db.lancamentos.push({id:expenseId,workspace_id:'couple',user_id:'actor',local:'Compra',data:'2026-12-13',valor:180,kind:'expense'});const saved=f.seed({loja:'Compra',valor:180,data:'2026-12-13',categoria:'Outros',pagamento:'Pix',lancadoEm:'couple',lancamentoId:expenseId,savedExpense:true,user_id:'actor'},expenseId);await f.c.startAccountFromExpense(7,saved,true);await advance(f);await f.say('confirmar');assert.equal(f.db.contas[0].workspace_id,'couple');assert.equal(f.db.contas[0].valor_total,180);assert.equal(f.db.contas[0].compra_lancamento_id,expenseId);assert.equal(f.db.lancamentos.length,1);
 f=fixture();await f.say('/parcelada 180 Compra');await advance(f,{space:'casal'});f.db.workspace_members=[];await f.say('confirmar');assert.equal(f.db.contas.length,0);assert(f.latest(),'Keep draft if membership is revoked');
 f=fixture();const posted=f.seed({valor:25,loja:'Já salvo',data:'2026-12-13',categoria:'Outros',lancadoEm:'actor',lancamentoId:'saved',savedExpense:true,levarContas:true});await f.webhook({message:{chat:{id:7},text:'2500'}});assert.equal(posted.dados.valor,25);assert.equal(f.latest().dados.valorPendente,2500);
 f=fixture();const stale=await f.say('/parcelada 180 Antiga');const token=stale.dados.wizardRevision+'.0';await f.say('/parcelada 300 Nova');const active=f.latest();await f.webhook({callback_query:{id:'cb',data:'wiz:'+stale.id+':'+token,message:{chat:{id:7},message_id:1}}});assert.equal(f.latest().id,active.id);assert.equal(f.latest().dados.step,'parcelas');assert.equal(f.db.contas.length,0);
 f=fixture();const daily=f.seed({valor:25,loja:'Mercado',data:'2026-12-13',categoria:'Outros',nameConfirmed:true,expenseIntent:true,pagamento:'Pix',pagamentoCerto:true});f.failExpense();await f.webhook({callback_query:{id:'save',data:'esp:'+daily.id+':pessoal',message:{chat:{id:7},message_id:1}}});assert(f.db.telegram_pendentes.some(r=>r.id===daily.id));assert.equal(f.db.lancamentos.length,0);

 f=fixture();
 for(const [text,space,month,category]of [['quanto gastamos no mercado este mês?','casal','2026-12','Mercado'],['/gastos mercado pessoal 01/2027','pessoal','2027-01','Mercado'],['/resumo casal mês passado','casal','2026-11',null],['quanto gastei em Restaurante/Delivery em janeiro de 2026?','pessoal','2026-01','Restaurante/Delivery']]){const q=f.c.consultationRequest(text);assert.equal(q.space,space,text);assert.equal(q.month,month,text);assert.equal(q.category,category,text);}
 assert(f.c.consultationRequest('/resumo 13/2027').error);assert(f.c.consultationRequest('quanto gastamos no bazar este mês').error);assert.equal(f.c.consultationRequest('45,90 mercado no Pix, Casal'),null);
 const savedDraft=f.seed({valor:99,loja:'Rascunho',data:'2026-12-13'}),draftJSON=JSON.stringify(savedDraft);
 f.db.lancamentos.push({id:'couple-expense',workspace_id:'couple',data:'2026-12-13',local:'Mercado',valor:45,categoria:'Mercado',kind:'expense'},{id:'secret',workspace_id:'partner',data:'2026-12-13',local:'Segredo',valor:999,categoria:'Mercado',kind:'expense'});
 await f.webhook({message:{text:'quanto gastamos no mercado este mês?',chat:{id:7,type:'private'}}});assert.match(f.messages.at(-1).text,/45,00/);assert(!f.messages.at(-1).text.includes('999'));assert.equal(JSON.stringify(f.latest()),draftJSON);assert(!f.calls.some(c=>c.method!=='GET'&&!c.table.startsWith('rpc/')),'Queries cannot mutate finance or drafts');
 f.db.contas.push({id:'schedule',workspace_id:'couple',descricao:'Mercado',categoria_gasto:'Mercado',categoria:'Parcelado',classe:'Extra',valor_total:45,valor_parcela:15,parcelas_total:3,parcelas:2,inicio_mes:'2027-01',compra_lancamento_id:'couple-expense',ativa:true,dia_vencimento:31});f.db.contas_pagamentos.push({conta_id:'schedule',mes:'2027-01',valor_pago:15});
 await f.webhook({message:{text:'/gastos mercado casal 01/2027',chat:{id:7,type:'private'}}});assert.match(f.messages.at(-1).text,/Total: <b>R\$\s*0,00/,'Installment cannot repeat December purchase');
 await f.webhook({message:{text:'/pendentes casal 02/2027',chat:{id:7,type:'private'}}});assert.match(f.messages.at(-1).text,/15,00/);assert.match(f.messages.at(-1).text,/28\/02/);
 f.db.workspace_members=[];await f.webhook({message:{text:'/resumo casal',chat:{id:7,type:'private'}}});assert(!f.messages.at(-1).text.includes('45,00'));
 await f.webhook({message:{text:'/resumo pessoal',chat:{id:7,type:'group'}}});assert.match(f.messages.at(-1).text,/conversa privada/);

 f=fixture();f.db.lancamentos.push({id:'one',workspace_id:'couple',data:'2026-12-13',local:'Mercado',valor:45,categoria:'Mercado',kind:'expense'});
 const readRows=f.c.consultationRows;f.c.consultationRows=async path=>{const rows=await readRows(path);if(path.startsWith('lancamentos?'))f.db.workspace_members=[];return rows;};
 await f.webhook({message:{text:'/resumo casal',chat:{id:7,type:'private'}}});assert(!f.messages.at(-1).text.includes('45,00'),'Membership must be revalidated after fetching data');
 f=fixture();for(let n=0;n<501;n++)f.db.lancamentos.push({id:'e'+n,workspace_id:'actor',data:'2026-12-13',local:'Mercado',valor:1,categoria:'Mercado',kind:'expense'});await f.webhook({message:{text:'/resumo pessoal',chat:{id:7,type:'private'}}});assert.match(f.messages.at(-1).text,/501,00/,'Paginate beyond a single result page');
 assert.equal(f.c.consultationRequest('quais contas faltam pagar?').kind,'pending');assert.equal(f.c.consultationRequest('/resumo 2027-01').month,'2027-01');
 f=fixture();
 const preserved=f.seed({valorPendente:80,aguardandoDescricao:true,fastEntry:true});
 const before=JSON.stringify(preserved);
 f.db.lancamentos.push(
  {id:'mine',workspace_id:'actor',data:'2026-12-13',local:'Mercado pessoal',valor:23,categoria:'Mercado',kind:'expense'},
  {id:'shared',workspace_id:'couple',data:'2026-12-13',local:'Farmácia exemplo',valor:64,categoria:'Saúde',kind:'expense'},
  {id:'other',workspace_id:'partner',data:'2026-12-13',local:'Externo',valor:499,categoria:'Mercado',kind:'expense'});
 for(const [id,workspace_id,descricao,valor] of [['mydue','actor','Água exemplo',31],['sharedue','couple','Energia exemplo',72],['otherdue','partner','Fora do espaço',499]]){
  f.db.contas.push({id,workspace_id,descricao,valor_parcela:valor,classe:'Fixa',categoria:'Única',inicio_mes:'2026-10',ativa:true,dia_vencimento:15});
 }
 await type(f,'Quanto o casal gastou este mês?',11);
 assert.match(readMessage(f).text,/Gasto realizado · Casal[\s\S]*64,00/);
 assert.doesNotMatch(readMessage(f).text,/23,00|499,00/);
 await type(f,'Quanto o casal gastou este mês?',11);
 assert.match(readMessage(f).text,/Gasto realizado · Casal[\s\S]*64,00/); // reply may repeat, no mutation
 await type(f,'Quanto gastei no mercado neste mês?',12);
 assert.match(readMessage(f).text,/Gasto realizado · Pessoal[\s\S]*23,00/);
 await type(f,'Quanto a gente gastou no mercado pessoal deste mês?',13);
 assert.match(readMessage(f).text,/Gasto realizado · Pessoal[\s\S]*23,00/);
 await type(f,'QUAIS CONTAS FALTAM PAGAR ESTE MES?',14);
 assert.match(readMessage(f).text,/Contas pendentes · Pessoal[\s\S]*Água exemplo[\s\S]*31,00/);
 assert.doesNotMatch(readMessage(f).text,/Energia exemplo|Fora do espaço/);
 await type(f,'Quais contas do casal ainda faltam pagar neste mês?',15);
 assert.match(readMessage(f).text,/Contas pendentes · Casal[\s\S]*Energia exemplo[\s\S]*72,00/);
 await type(f,'Quanto o casal gastou na categoria pessoal este mês?',16);
 assert.match(readMessage(f).text,/Gasto realizado · Casal[\s\S]*· Pessoal/);
 await type(f,'Quanto o casal gastou no pessoal este mês?',17);
 assert.match(readMessage(f).text,/Pessoal ou Casal/);
 await type(f,'Quanto o casal gastou no bazar este mês?',18);
 assert.match(readMessage(f).text,/Não reconheci a categoria ou o período/);
 f.db.workspace_members=[];
 await type(f,'Quanto o casal gastou este mês?',19);
 assert.doesNotMatch(readMessage(f).text,/64,00/);assert.match(readMessage(f).text,/Casal autorizado/);
 assert.deepEqual(f.db.telegram_pendentes.map(x=>JSON.stringify(x)),[before]);
 assert(!f.calls.some(c=>c.method!=='GET'&&!c.table.startsWith('rpc/')),'Natural language queries cannot mutate the draft or finance');
 const appEngine=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');assert.equal(source.slice(source.indexOf('function resolveExplicitPaidAmounts('),source.indexOf('// Consultas somente de leitura')).trim(),appEngine.slice(appEngine.indexOf('function resolveExplicitPaidAmounts('),appEngine.indexOf('function realizedLedger()')).trim(),'Bot and app must share the same consolidation algorithm');
 // Snapshot with null anchor and a recorded 50/50 must never pick a later account split.
 const c={id:'historical',workspace_id:'couple',descricao:'Conta histórica',classe:'Fixa',categoria_gasto:'Casa',split_user_id:'partner',split_pct:80,valor_parcela:100};
 const opts={space:'casal',uid:'actor',personalName:'A',partnerName:'B',memberIds:['actor','partner']};
 const snapshot={conta_id:c.id,mes:'2026-12',valor_pago:100,forma_registrada:'Pix',split_user_id_pago:null,split_pct_pago:50};
 const allocation=payment=>Array.from(f.c.buildRealizedExpenses([], [c],[payment],opts).transactions, t=>[t.pessoa,t.valor]);
 assert.deepEqual(allocation(snapshot),[['A',50],['B',50]]);
 assert.deepEqual(allocation({...snapshot,split_pct_pago:null}),[['A',20],['B',80]],'only genuinely old missing snapshot inherits current split');
  assert.equal(f.c.parseTexto('500 financiamento veicular').categoria,'Financiamento Veicular');

 for(const cmd of ['cancelar',' CANCELAR! ','/cancelar','/cancelar@SodotarpBot']){
  const f=fixture(),previous=f.seed({fastEntry:true,fastReady:true,valor:18});
  f.db.lancamentos.push({id:'posted'});
  await type(f,'120 mercado crédito casal',1);
  const seen=f.latest(),stale=button(f,'❌ Cancelar');
  await type(f,cmd,2);
  assert.match(readMessage(f).text,/Rascunho cancelado/);assert(f.latest().dados.cancelled);assert.equal(f.latest().id,seen.id);
  await type(f,cmd,3);
  assert.match(readMessage(f).text,/Não há um rascunho/);assert(!previous.dados.cancelled);
  await tap(f,stale);assert.equal(f.db.lancamentos.length,1);noWrites(f);
 }
 {
  const f=fixture();await type(f,'paguei 120 no mercado pro casal no crédito',1);
  assert.match(readMessage(f).text,/Qual cartão\/conta/);
  assert.equal(f.latest().dados.fastSpace,'casal');assert.equal(f.latest().dados.pagamento,'Crédito');
  const stale=button(f,'❌ Cancelar');
  await type(f,'paguei 30 no mercado via pix, casal',2);
  const current=f.latest();
  await tap(f,stale);assert.match(readMessage(f).text,/conversa anterior/);
  assert.equal(f.latest().id,current.id);assert(!f.latest().dados.cancelled);
  const newer=new Date(frozen+1000).toISOString();current.created_at=newer;
  await f.webhook({update_id:400,message:{message_id:400,chat:{id:7,type:'private'},text:'cancelar',date:frozen/1000}});
  assert(!f.latest().dados.cancelled);noWrites(f);
 }
 {
  const f=fixture();
  for(const d of [{awaitingName:true},{awaitingIntent:true},{levarContas:true,aguardandoDia:true},{fixedWizard:true},{askSavedName:true}]){
   const item=f.seed(d);
   await type(f,'cancelar',Math.random()*1000|0);
   assert.equal(item.dados.cancelled,true);
  }
  noWrites(f);
 }

 const entryCases=[
  ['ontem gastei R$ 1.234,56 no mercado pelo Pix do casal',1234.56,'2026-12-12','mercado','Pix','casal'],
  ['45,90 padaria em 10/12/2026, no Pix, pessoal',45.90,'2026-12-10','padaria','Pix','pessoal'],
  ['dia 11 paguei 30 reais na padaria em dinheiro, pessoal',30,'2026-12-11','padaria','Dinheiro','pessoal'],
  ['paguei 70 de gasolina na sexta no Pix, pessoal',70,'2026-12-11','de gasolina','Pix','pessoal'],
  ['120, mercado crédito casal',120,'2026-12-13','mercado','Crédito','casal'],
 ];
 for(const [text,value,date,description,payment,scope] of entryCases){
  const f=fixture();await type(f,text);
  assert(f.latest(),text);const d=f.latest().dados;
  assert.equal(d.valor,value,text);assert.equal(d.data,date,text);assert.equal(d.loja,description,text);
  assert.equal(d.pagamento,payment,text);assert.equal(d.fastSpace,scope,text);noWrites(f);
  if(payment==='Crédito')await pick(f,'Conta exemplo');
  assert.match(readMessage(f).text,/Confira antes de salvar/);
  await pick(f,'Confirmar lançamento');
  const [entry]=f.db.lancamentos;assert.equal(entry.data,date,text);
  assert.equal(entry.valor,value,text);assert.equal(entry.workspace_id,scope==='casal'?'couple':'actor',text);
 }
 for(const [text,warning] of [
  ['recebi 850 do freela na sexta no pessoal',/entrada/],
  ['paguei 3x de 80',/parcelad/],
  ['3x de 80',/parcelad/],
  ['/parcelada mercado, 3x de R$ 80',/parcela/],
  ['paguei 30 no mercado e 25 na farmácia',/Não consegui separar o valor do nome/],
  ['paguei 45 na padaria dia 31/11/2026',/data do gasto/],
  ['12/12/2026 no mercado',/Não achei um valor/],
  ['quanto separei no dia 12?',/Não encontrei uma consulta/],
  ['paguei 55 no mercado amanhã',/ainda não chegou/],
  ['transferi 250 para a minha conta',/transferência/],
 ]){
  const f=fixture(),prior=f.seed({fastEntry:true,fastReady:true,valor:18});
  await type(f,text);assert.match(readMessage(f).text,warning,text);
  assert.equal(f.db.telegram_pendentes.length,1,text);assert.equal(f.latest().id,prior.id,text);
  assert.equal(f.latest().dados.valor,18,text);noWrites(f);
 }
 {
  const f=fixture();
  await type(f,'ontem 75 no Pix',510);assert.match(readMessage(f).text,/qual foi o gasto/);
  await type(f,'Mercado pro casal',511);
  assert.match(readMessage(f).text,/12\/12\/2026/);assert.match(readMessage(f).text,/Espaço: Casal/);noWrites(f);
 }

 // Natural read-only queries compared to the same consolidated app ledger.
 {
  const f=fixture();
  const draft=f.seed({fastEntry:true,fastReady:true,valor:18});
  f.db.lancamentos.push(
   {id:'a',workspace_id:'couple',valor:83.02,data:'2026-12-10',local:'Mercado A',categoria:'Mercado',kind:'expense'},
   {id:'b',workspace_id:'couple',valor:70.09,data:'2026-12-11',local:'Corrida',categoria:'Lazer',kind:'expense'},
   {id:'c',workspace_id:'couple',valor:9999,data:'2026-11-11',local:'Outro mês',categoria:'Mercado',kind:'expense'},
   {id:'d',workspace_id:'actor',valor:100.11,data:'2026-11-19',local:'Mercado passado',categoria:'Mercado',kind:'expense'},
   {id:'e',workspace_id:'actor',valor:151.13,data:'2026-12-10',local:'Mercado atual',categoria:'Mercado',kind:'expense'},
   {id:'future',workspace_id:'actor',valor:872.88,data:'2026-12-20',local:'Previsão futura',categoria:'Mercado',kind:'expense'},
   {id:'other',workspace_id:'partner',valor:9050,data:'2026-12-10',local:'Privado de outra pessoa',categoria:'Mercado',kind:'expense'}
  );
  const common={classe:'Fixa',categoria:'Única',ativa:true,inicio_mes:'2026-12',parcelas_total:1};
  f.db.contas.push(
   {...common,id:'unique',workspace_id:'couple',descricao:'Uma conta já realizada',valor_parcela:83.02,dia_vencimento:11,categoria_gasto:'Mercado'},
   {...common,id:'pendingbill',workspace_id:'actor',descricao:'Água prevista',valor_parcela:50.01,dia_vencimento:13},
   {...common,id:'due19',workspace_id:'actor',descricao:'Telefone previsto',valor_parcela:31,dia_vencimento:19},
   {...common,id:'due20',workspace_id:'actor',descricao:'Externo ao intervalo',valor_parcela:51,dia_vencimento:20},
   {...common,id:'late',workspace_id:'actor',descricao:'Antiga em atraso',valor_parcela:70,dia_vencimento:12},
   {...common,id:'paid',workspace_id:'actor',descricao:'Já baixada',valor_parcela:12,dia_vencimento:15},
   {...common,id:'partner',workspace_id:'partner',descricao:'Conta de outra pessoa',valor_parcela:111,dia_vencimento:14}
  );
  f.db.contas_pagamentos.push({conta_id:'paid',mes:'2026-12',valor_pago:12},{conta_id:'unique',mes:'2026-12',valor_pago:83.02,descricao_paga:'Mercado A'});
  await type(f,'quanto gastei no mercado mês passado?',610);assert.match(readMessage(f).text,/11\/2026 · Mercado[\s\S]*100,11/);
  await type(f,'maiores gastos do casal este mês?',611);let text=readMessage(f).text;
  assert.match(text,/Maiores gastos realizados · Casal[\s\S]*83,02[\s\S]*Mercado A[\s\S]*70,09[\s\S]*153,11/);
  assert.doesNotMatch(text,/Privado|Outro mês|Uma conta já realizada|9\.999,00/);
  await type(f,'comparar este mês com o anterior',612);text=readMessage(f).text;
  assert.match(text,/Comparação de gastos · Pessoal[\s\S]*163,13[\s\S]*100,11[\s\S]*63,02/);
  assert.doesNotMatch(text,/872,88|9\.050,00/);
  await type(f,'quais contas vencem nos próximos 7 dias?',613);text=readMessage(f).text;
  assert.match(text,/13\/12\/2026 a 19\/12\/2026[\s\S]*81,01[\s\S]*Água prevista[\s\S]*Telefone previsto/);
  assert.doesNotMatch(text,/Externo|Antiga|Já baixada|outra pessoa/);
  await type(f,'quais contas vencem nos próximos 30 dias?',614);assert.match(readMessage(f).text,/13\/12\/2026 a 11\/01\/2027/);
  assert.equal(f.c.botShiftDay('2026-12-31',2),'2027-01-02');
  await type(f,'quais contas vencem nos próximos 40 dias?',615);assert.match(readMessage(f).text,/1 a 31 dias/);
  await type(f,'comparar dezembro com março',616);assert.match(readMessage(f).text,/Por enquanto comparo/);
  assert.equal(f.latest().id,draft.id);assert.equal(draft.dados.valor,18);
  assert(!f.calls.some(c=>c.table!=='rpc/finance_service_access'&&c.method!=='GET'));
  f.db.workspace_members=[];
  await type(f,'maiores gastos do casal este mês?',617);assert.match(readMessage(f).text,/Casal autorizado/);assert.doesNotMatch(readMessage(f).text,/83,02/);
 }

 for(const [msg,info] of [
  ['não lança 120 no mercado via Pix, Casal',/não é para registrar/],
  ['Me diz se os 120 no mercado foram pro casal?',/Não encontrei uma consulta/],
  ['me diz se os R$ 120 do mercado entraram no casal',/Não encontrei uma consulta/],
  ['Você consegue consultar a compra de 120?',/Não encontrei uma consulta/],
  ['120 mercado via Pix, Casal?',/Não encontrei uma consulta/],
  ['não quero que registre 120 mercado no Pix',/não é para registrar/],
  ['NÃO SALVA 120 mercado no Pix',/não é para registrar/],
  ['não cancelar 120 ainda',/não é para registrar/],
  ['Se eu lançar 120 vai para o Casal',/Não encontrei uma consulta/],
  ['E no mês passado?',/diga a consulta completa/],
  ['e quanto no Casal',/diga a consulta completa/],
  ['/fixa 120 mercado?',/Não encontrei uma consulta/],
 ]){
  // Try with an empty chat and with drafts waiting on description/name/wizard.
  for(const draftShape of [null,{aguardandoDescricao:true,valorPendente:3},{awaitingName:true},{fixedWizard:true,step:'valor'}]){
   const f=fixture(),draft=draftShape?f.seed(draftShape):null;
   const before=JSON.stringify(f.db.telegram_pendentes);
   await type(f,msg,809);
   assert.match(readMessage(f).text,info,msg);assert.equal(JSON.stringify(f.db.telegram_pendentes),before,msg);
   if(draft)assert.equal(f.latest().id,draft.id,msg);
   assert(!f.calls.some(c=>c.table!=='rpc/finance_service_access'&&c.method!=='GET'),msg);
   noWrites(f);
  }
 }
 {
  const f=fixture();
  const q=t=>f.c.consultationRequest(t);
  assert.match(q('Quanto gastei no mercado em janeiro?').error,/01\/2026 ou 01\/2027/);
  assert.equal(q('Quanto gastei no mercado no próximo janeiro?').month,'2027-01');
  assert.equal(q('Quanto gastei no mercado em janeiro passado?').month,'2026-01');
  assert.equal(q('Quanto gastei no mercado em janeiro de 2025?').month,'2025-01');
  assert.equal(q('Quanto gastei no mercado em janeiro deste ano?').month,'2026-01');
  assert.equal(q('Quanto gastei no mercado no último dezembro?').month,'2025-12');
  assert.equal(q('Quanto gastei no mercado em dezembro?').month,'2026-12');
  assert.match(q('Quanto gastei no mercado no próximo janeiro de 2025?').error,/dois períodos/);
  const draft=f.seed({fastEntry:true,fastReady:true,valor:18});
  await type(f,'Quanto gastei no mercado no Casal este mês?',890);
  assert.match(readMessage(f).text,/Gasto realizado · Casal/);
  const calls=f.calls.length;
  await type(f,'E no mês passado?',891);
  assert.match(readMessage(f).text,/diga a consulta completa/);
  assert(!f.calls.slice(calls).some(c=>c.table==='lancamentos'));
  assert.equal(f.latest().id,draft.id);
 }


 // Assessor gratuito: novas consultas são somente leitura no webhook completo,
 // não criam rascunho ou receita, não confundem a data da baixa e não mostram
 // valor histórico ausente como dinheiro recebido.
 {
  const f=fixture(),draft=f.seed({fastEntry:true,fastReady:true,valor:18});
  const q=t=>f.c.consultationRequest(t);
  assert.equal(q("Quais contas estão em atraso no Casal?").kind,"overdue");
  assert.equal(q("Quais contas já paguei no Pessoal?").kind,"paid");
  assert.equal(q("Quanto falta pagar no Casal?").kind,"pending");
  assert.equal(q("Quais foram meus últimos gastos?").mode,"latest");
  assert.equal(q("Quanto recebi no mês passado?").kind,"income");
  assert.equal(q("Me diz quanto gastei ontem no Casal?").startDay,"2026-12-12");
  assert.equal(q("Por favor, quanto gastei nos últimos 15 dias?").startDay,"2026-11-29");
  assert(q("Quanto gastei hoje este mês?").error);
  assert(q("Quanto gastei nos últimos 50 dias?").error);
  assert.equal(q("Minhas entradas previstas").kind,"income"); // previsão, não dinheiro recebido
  assert(q("/entradas casal").error);
  assert(q("/entradas pessoal casal").error);
  assert(q("/baixas pessoal 12/2026 01/2027").error);
  assert(q("Quais contas atrasadas ou pagas?").error);
  const account=(id,name,day,amount,space="actor",extra={})=>({id,workspace_id:space,descricao:name,dia_vencimento:day,valor_parcela:amount,categoria:"Única",classe:"Fixa",inicio_mes:"2026-11",ativa:true,categoria_gasto:"Casa",...extra});
  f.db.contas.push(account("a","Luz antiga",1,60),account("b","Mercado previsto",3,40),account("c","Vence hoje",13,25),account("d","Vence amanhã",14,25),
   account("e","Variável desconhecida",2,91,"actor",{classe:"Variável",recorrencia_variavel_desde:"2026-12",valores_mensais:{}}),
   account("f","Pago histórico",5,99,"actor",{ativa:false}),account("g","Pago sem valor",5,99,"actor"),account("h","Externa secreta",1,987.65,"partner"));
  f.db.contas_pagamentos.push({conta_id:"a",mes:"2026-12",valor_pago:55.01,descricao_paga:"Luz antiga",pago_em:"2027-01-02T02:00:00Z"},
   {conta_id:"f",mes:"2026-12",valor_pago:12.01,descricao_paga:"Nome & original"}, {conta_id:"g",mes:"2026-12",valor_pago:null},
   {conta_id:"h",mes:"2026-12",valor_pago:987.65});
  f.db.lancamentos.push({id:"one",workspace_id:"actor",data:"2026-12-11",hora:"08:00",local:"Compra antiga",categoria:"Mercado",valor:20.03,kind:"expense"},
   {id:"two",workspace_id:"actor",data:"2026-12-12",hora:"08:00",local:"Compra <nova>",categoria:"Casa",valor:33.05,kind:"expense"},
   {id:"future",workspace_id:"actor",data:"2026-12-20",local:"Futuro invisível",valor:20.03,kind:"expense"},
   {id:"private",workspace_id:"partner",data:"2026-12-13",local:"Segredo",categoria:"Casa",valor:333.33,kind:"expense"});
  f.db.entradas.push(
   {id:"old",workspace_id:"actor",user_id:"actor",descricao:"Salário & antigo",valor:1000,inicio_mes:"2026-11",vigencias:{"2026-12":{valor:1200.01,descricao:"Salário reajustado"},"2027-01":{valor:1300}}},
   {id:"next",workspace_id:"actor",user_id:"actor",descricao:"Entrada futura",valor:500,inicio_mes:"2027-01"},
   {id:"current",workspace_id:"actor",user_id:"actor",descricao:"Complemento",valor:15.02,inicio_mes:null},
   {id:"foreign",workspace_id:"partner",user_id:"partner",descricao:"Entrada privada",valor:2222.22},
   {id:"foreign-ws",workspace_id:"actor",user_id:"partner",descricao:"Titular errado",valor:4444.44});
  const before=JSON.stringify(f.db),callCount=f.calls.length;
  await type(f,"Quais contas estão atrasadas?",1001);
  let text=readMessage(f).text;assert.match(text,/Contas em atraso · Pessoal[\s\S]*40,00[\s\S]*1 a confirmar[\s\S]*Variável desconhecida[\s\S]*Mercado previsto/);
  assert.doesNotMatch(text,/Luz antiga|Vence hoje|Vence amanhã|Pago histórico|Externa secreta/);
  await type(f,"Quanto falta pagar?",1002);assert.match(readMessage(f).text,/90,00[\s\S]*1 a confirmar/);
  await type(f,"Quais contas já paguei?",1003);text=readMessage(f).text;assert.match(text,/Baixas confirmadas[\s\S]*67,02[\s\S]*1 a confirmar[\s\S]*Nome &amp; original/);
  assert.match(text,/baixa antiga sem valor registrado/);assert.doesNotMatch(text,/987,65|99,00|Mercado previsto/);
  assert.match(text,/mês da conta baixada, não a data em que saiu dinheiro/);
  await type(f,"Meus últimos gastos",1004);text=readMessage(f).text;assert.match(text,/Últimos gastos lançados[\s\S]*Compra &lt;nova&gt;[\s\S]*Compra antiga/);
  assert.doesNotMatch(text,/Luz antiga|Segredo|Futuro invisível/);
  await type(f,"Quanto gastei ontem?",1011);text=readMessage(f).text;assert.match(text,/data da compra[\s\S]*12\/12\/2026[\s\S]*33,05/);assert.match(text,/não informa necessariamente a data real de pagamento/);assert.doesNotMatch(text,/20,03|67,02/);
  await type(f,"Quanto gastei nos últimos 7 dias?",1012);assert.match(readMessage(f).text,/07\/12\/2026 a 13\/12\/2026[\s\S]*53,08/);
  await type(f,"/ultimos nos últimos 7 dias",1014);assert.match(readMessage(f).text,/Últimos gastos lançados[\s\S]*Compra &lt;nova&gt;[\s\S]*Compra antiga/);
  await type(f,"Me diz quanto gastei hoje?",1013);assert.match(readMessage(f).text,/13\/12\/2026[\s\S]*0,00/);
  await type(f,"Quanto recebi este mês?",1005);text=readMessage(f).text;assert.match(text,/Entradas previstas · Pessoal[\s\S]*1\.215,03[\s\S]*Salário reajustado/);
  assert.match(text,/não confirma dinheiro recebido/);assert.doesNotMatch(text,/Entrada futura|Salário &amp; antigo|Titular errado|Entrada privada/);
  await type(f,"/entradas pessoal 11/2026",1006);assert.match(readMessage(f).text,/1\.015,02[\s\S]*Salário &amp; antigo/);
  await type(f,"/entradas pessoal 01/2027",1007);assert.match(readMessage(f).text,/1\.815,02[\s\S]*Entrada futura/);
  const after=f.calls.length;await type(f,"/entradas casal",1008);assert.match(readMessage(f).text,/somente com autorização de ambos/);
  assert(!f.calls.slice(after).some(c=>c.table==="entradas"));
  for(const input of ["me lembre de pagar 150 dia 15","agendar luz 150 todo dia 15","dar baixa na conta de 125","marque como pago R$ 50","corrigir o valor para 85","apague o último gasto de 55","não me lembre de pagar 25","recebi 500 do cliente","por favor registre uma entrada de 500","ganhei 200","pagar luz 125","por favor transferir 150","quanto sobrou dos 300?"]){
   await type(f,input,1100+f.messages.length);
   assert(!f.messages.at(-1).text.includes("Confira antes de salvar"),input);
  }
  assert.equal(JSON.stringify(f.db),before);assert.equal(f.latest().id,draft.id);
  assert(!f.calls.slice(callCount).some(c=>c.table!=="rpc/finance_service_access"&&c.method!=="GET"));
  assert(f.calls.filter(c=>c.table==="entradas").every(c=>c.query.includes("workspace_id=eq.actor")&&c.query.includes("user_id=eq.actor")));
  await f.webhook({message:{text:"/entradas pessoal",chat:{id:7,type:"group"}}});assert.match(readMessage(f).text,/conversa privada/);
  const multiple=f.calls.length;f.db.workspace_members.push({user_id:"actor",workspace_id:"other-couple"});
  await type(f,"/atrasadas casal",1200);assert.match(readMessage(f).text,/Não encontrei um espaço Casal autorizado/);
  assert(!f.calls.slice(multiple).some(c=>c.table==="contas"));
  f.db.workspace_members.pop();
  const rows=f.c.consultationRows;f.c.consultationRows=async path=>{const data=await rows(path);if(path.startsWith("entradas?"))f.db.telegram_links=[];return data;};
  await type(f,"/entradas pessoal",1201);assert.match(readMessage(f).text,/Não consegui concluir a consulta com segurança/);
  assert.doesNotMatch(readMessage(f).text,/Salário|1\.215/);
 }
 // The current card-policy RPC is authoritative; restricted users cannot
 // infer another label or save after revocation, and unavailable policy fails closed.
 {
  const f=fixture(),allowed="10000000-0000-4000-8000-000000000001",denied="10000000-0000-4000-8000-000000000002";
  f.db.cartoes=[{id:allowed,workspace_id:"couple",nome:"Permitido"},{id:denied,workspace_id:"couple",nome:"Restrito"}];
  f.setCardPolicy({mode:"restricted",cards:[{id:allowed,nome:"Permitido"}]});
  await type(f,"120 mercado crédito casal",901);
  assert(button(f,"Permitido"));assert(!button(f,"Restrito"));assert.doesNotMatch(readMessage(f).text,/Restrito/);noWrites(f);
  assert(f.calls.some(c=>c.table==="cartoes"&&decodeURIComponent(c.query).includes("id=in.("+allowed+")")));
  await pick(f,"Permitido");const confirm=button(f,"Confirmar lançamento");
  f.setCardPolicy({mode:"restricted",cards:[]});await tap(f,confirm);
  assert.match(readMessage(f).text,/Nenhum cartão|cartão não está mais disponível/i);noWrites(f);
 }
 {
  const f=fixture();f.setCardPolicy(null);await type(f,"120 mercado crédito casal",902);
  assert.match(readMessage(f).text,/Não consegui conferir os cartões/);assert(!button(f,"Confirmar lançamento"));
  assert(!f.calls.some(c=>c.table==="cartoes"));noWrites(f);
 }

 // Strict entry: no guessed payment/card, names only in the already chosen space,
 // rechecked at confirmation, with a distinct explicit no-account debit path.
 {
  const f=fixture();
  f.db.cartoes=[
   {id:'personal',workspace_id:'actor',nome:'Cartão particular A',banco:'Banco test'},
   {id:'shared',workspace_id:'couple',nome:'Cartão do grupo',banco:'Banco test'},
   {id:'other',workspace_id:'partner',nome:'Privado de outro membro',banco:'Banco test'}
  ];
  await type(f,'45 mercado no cartão, Casal',910);
  assert.match(readMessage(f).text,/Foi Crédito ou Débito/);
  assert.equal(button(f,'📱 Pix'),undefined);
  assert.equal(f.latest().dados.pagamento,null);
  await tap(f,'pag:'+f.latest().id+':Pix');assert(f.latest().dados.awaitingPayment);noWrites(f);
  await pick(f,'💳 Crédito');
  assert(button(f,'Cartão do grupo'));
  assert.equal(button(f,'Cartão particular A'),undefined);
  assert.equal(button(f,'Privado de outro membro'),undefined);
  assert(!f.calls.some(c=>c.table==='cartoes'&&/[?&]workspace_id=eq\.(actor|partner)/.test(c.query)));
  await tap(f,'car:'+f.latest().id+':999.0');assert(f.latest().dados.awaitingCard);noWrites(f);
  await pick(f,'Cartão do grupo');
  assert.match(readMessage(f).text,/Crédito · Cartão do grupo[\s\S]*Casal[\s\S]*sem previsão \(ciclo do cartão incompleto\)/);
  const saved=button(f,'Confirmar lançamento');noWrites(f);
  f.db.cartoes=f.db.cartoes.filter(c=>c.id!=='shared');
  await tap(f,saved,'stale-card');
  assert.match(readMessage(f).text,/Nenhum cartão.*neste espaço/);noWrites(f);
  assert(f.messages.some(m=>/cartão não está mais disponível/i.test(m.text||'')));
 }
 {
  const f=fixture();
  f.db.cartoes.push({id:'other',workspace_id:'partner',nome:'Outra base'});
  await type(f,'120 mercado via crédito',911);
  assert.match(readMessage(f).text,/Em qual espaço/);assert(!f.calls.some(c=>c.table==='cartoes'));
  await pick(f,'Pessoal');await pick(f,'Conta exemplo');await pick(f,'Confirmar lançamento');
  assert.equal(f.db.lancamentos.length,1);assert.equal(f.db.lancamentos[0].workspace_id,'actor');
  const requests=f.calls.filter(c=>c.table==='cartoes');
  assert(requests.length>=2);assert(requests.every(r=>r.query.includes('workspace_id=eq.actor')));
 }
 {
  const f=fixture();
  f.db.cartoes.push({id:'shared-duplicate',workspace_id:'couple',nome:'Conta Exemplo'});
  await type(f,'120 mercado crédito casal',912);
  assert.match(readMessage(f).text,/Nenhum cartão com nome único/);noWrites(f);
  assert.equal(button(f,'Confirmar lançamento'),undefined);
 }
 {
  const f=fixture();f.db.cartoes=[];
  await type(f,'120 mercado cartão',908);assert.match(readMessage(f).text,/Foi Crédito ou Débito/);
  await type(f,'cancelar',909);
  await type(f,'120 mercado no débito, Pessoal',913);
  assert.match(readMessage(f).text,/Débito · sem conta informada/);noWrites(f);
  await pick(f,'Confirmar lançamento');
  assert.equal(f.db.lancamentos[0].pagamento,'Débito');
  assert.equal(f.db.lancamentos[0].cartao,'Não informado');
 }
 for(const [text,expected] of [
  ['35 farmácia no boleto, Pessoal','Boleto'],
  ['50 mercado no débito automático, Pessoal','Débito automático'],
  ['15 mercado em dinheiro, Pessoal','Dinheiro'],
 ]){
  const f=fixture();await type(f,text,914);
  assert.match(readMessage(f).text,/Confira antes de salvar/);assert(readMessage(f).text.includes(expected));noWrites(f);
  await pick(f,'Confirmar lançamento');assert.equal(f.db.lancamentos[0].pagamento,expected);assert.equal(f.db.lancamentos[0].cartao,'Não se aplica');
 }
 for(const [text,error] of [
  ['18 mercado no Pix ou crédito, Pessoal',/mais de uma forma/],
  ['18 mercado no crédito e no débito, Pessoal',/mais de uma forma/],
  ['18 mercado no cartão e no Pix, Pessoal',/mais de uma forma/],
  ['18 mercado via Pix pessoal casal',/Pessoal e Casal/],
  ['18 mercado via Pix pro Casal ou Pessoal',/Pessoal e Casal/],
  ['18 mercado pro Casal no Pix no Pessoal',/Pessoal e Casal/],
  ['1.000.000.000 mercado no Pix, Pessoal',/valor precisa/],
  ['0 mercado no Pix, Casal',/Não achei um valor/]
 ]){
  const f=fixture();await type(f,text,915);assert.match(readMessage(f).text,error,text);assert.equal(f.db.telegram_pendentes.length,0,text);noWrites(f);
 }
 {
  const f=fixture();await type(f,'18 no Pix, Pessoal',916);
  await type(f,'mercado no crédito, Casal',917);assert.match(readMessage(f).text,/mais de uma forma/);
  assert(f.latest().dados.aguardandoDescricao);assert.equal(f.latest().dados.pagamento,'Pix');noWrites(f);
 }
 {
  const f=fixture();await f.say('/parcelada 180 Compra');
  await advance(f,{register:'sim',method:'Crédito'});
  f.db.cartoes=f.db.cartoes.filter(c=>c.workspace_id!=='actor');
  await f.say('confirmar');
  assert.equal(f.db.contas.length,0);assert.equal(f.db.lancamentos.length,0);
  assert.match(f.messages.findLast(m=>/não está mais disponível/i.test(m.text||'')).text,/cartão/i);
 }
 console.log('PASS: assessor gratuito: datas, últimos lançamentos, contas em atraso, baixas, entradas previstas pessoais, escopo, revogação e bloqueio de comandos sem escrita.');
 console.log('PASS: validação de valor/método/espaço, cartão escolhido e revalidado; '+' perguntas e negativas, meses inequívocos; '+' consultas naturais compatíveis com o app; '+' interpretação de valor/dia e negativas; '+' cancelamento contextual, pistas em ordem invertida, texto rápido, repetição concorrente, cancelamento, edição no resumo, categorias; consultas por categoria/mês/espaço, leitura paginada sem alterar rascunhos, autorização revalidada, total/parcelas, dezembro/janeiro, 1x/centavos, previsão sem gasto, conta mensal, vínculos, duplicação confirmada, falha sem perder rascunho, Casal revogado, botões antigos e novo valor após gasto salvo.');
})().catch(e=>{console.error(e);process.exitCode=1});
