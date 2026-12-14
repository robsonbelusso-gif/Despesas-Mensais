const fs=require('fs'),path=require('path'),assert=require('assert');
(async()=>{
 const {Window}=await import(process.env.FINANCE_DOM_MODULE||'happy-dom');
 const w=new Window({url:'https://test.invalid/'}),doc=w.document;
 doc.body.innerHTML='<header><h1>Sodotarp Finance</h1></header><main></main>';
 let uid='recipient',deleted=false;
 const rows=[
  {id:'n1',recipient_id:uid,workspace_id:'shared',actor_name:'Pessoa B',entity_type:'expense',entity_id:'expense',record_label:'<img src=x onerror=alert(1)>',created_at:'2026-12-14T00:00:00Z',read_at:null},
  {id:'n2',recipient_id:uid,workspace_id:'shared',actor_name:'Pessoa B',entity_type:'account',entity_id:'account',record_label:'Compra de exemplo',created_at:'2026-12-14T00:00:00Z',read_at:null}
 ];
 const expense={id:'expense',workspace_id:'shared',local:'Despesa exemplo',valor:2500,data:'2026-12-13',categoria:'Outros',pagamento:'Pix',cartao:'Não se aplica'};
 const account={id:'account',workspace_id:'shared',descricao:'Compra de exemplo',valor_total:180,valor_parcela:60,parcelas_total:3,inicio_mes:'2027-01',dia_vencimento:10,classe:'Extra'};
 class Query{
  constructor(table){this.table=table;this.filters=[];}
  select(_,opts){this.head=opts?.head;return this;}
  eq(k,v){this.filters.push(r=>r[k]===v);return this;}
  is(k,v){return this.eq(k,v);}
  in(k,values){this.filters.push(r=>values.includes(r[k]));return this;}
  order(){return this;}limit(){return this;}maybeSingle(){this.single=true;return this;}
  update(value){this.patch=value;return this;}
  then(ok,fail){
   if(this.table==='finance_notifications'){
    const selected=rows.filter(r=>this.filters.every(f=>f(r)));
    if(this.patch)selected.forEach(r=>Object.assign(r,this.patch));
    return Promise.resolve(this.head?{count:selected.length}:{data:selected.map(r=>({...r}))}).then(ok,fail);
   }
   const row=this.table==='lancamentos'?expense:deleted?null:account;
   assert(this.filters.length>=2,'Details must constrain record and workspace');
   return Promise.resolve({data:row&&this.filters.every(f=>f(row))?row:null}).then(ok,fail);
  }
 }
 w.Auth={isEnabled:()=>true,getUserId:()=>uid,client:async()=>({from:t=>new Query(t)})};
 w.eval(fs.readFileSync(path.join(__dirname,'..','notifications.js'),'utf8'));
 const settle=()=>new Promise(r=>setImmediate(r));
 try{
  w.FinanceNotifications.init();w.FinanceNotifications.init();await w.FinanceNotifications.refresh();
  assert.equal(doc.querySelectorAll('.finance-notification-bell').length,1);
  const bell=doc.querySelector('.finance-notification-bell'),badge=doc.querySelector('.finance-notification-count');
  assert.equal(badge.textContent,'2');assert(!badge.hidden);bell.click();
  assert(doc.querySelector('dialog').open);assert.equal(doc.querySelectorAll('img').length,0,'Notification label must be text');
  const body=doc.querySelector('.finance-notifications-body');
  body.querySelector('button').click();await settle();await w.FinanceNotifications.refresh();
  assert(body.textContent.includes('2.500,00'));assert(body.textContent.includes('Detalhes da despesa'));
  assert.equal(badge.textContent,'1');assert(rows[0].read_at);
  body.querySelector('button').click();
  const accountButton=[...body.querySelectorAll('button')].find(b=>b.textContent==='Ver conta');
  accountButton.click();await settle();await w.FinanceNotifications.refresh();
  assert(body.textContent.includes('60,00'));assert(body.textContent.includes('01/2027'));assert(badge.hidden);
  body.querySelector('button').click();deleted=true;
  [...body.querySelectorAll('button')].find(b=>b.textContent==='Ver conta').click();await settle();
  assert(body.textContent.includes('não está mais disponível'));
  body.querySelector('button').click();
  rows.forEach(r=>r.read_at=null);await w.FinanceNotifications.refresh();
  [...doc.querySelectorAll('.finance-notifications-actions button')].find(b=>b.textContent.includes('Marcar todas')).click();await settle();await w.FinanceNotifications.refresh();
  assert(badge.hidden);assert(rows.every(r=>r.read_at));
  uid='another-user';await w.FinanceNotifications.refresh();assert(bell.disabled);assert.equal(body.textContent,'');
  console.log('PASS: sino único, contador, detalhe seguro, leitura persistida, conta removida, ler todos e troca de sessão.');
 }finally{await w.happyDOM.abort();w.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
