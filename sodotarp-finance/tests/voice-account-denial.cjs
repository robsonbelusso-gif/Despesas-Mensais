const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'..','voice.js'),'utf8');
const parse=vm.runInNewContext(src.slice(src.indexOf('const KEYS'),src.indexOf('const METHOD_LABEL'))+'\nparseQuickExpense');
const opts={people:[],currentSpace:'pessoal',allowAccountSelection:true,categories:[{id:'cat',label:'Mercado'}],accounts:[{id:'c6c',label:'C6 Teste',space:'pessoal',method:'credito',aliases:['C6','C6 Bank']}]};
for(const q of ['não foi o cartão C6','não era o cartão C6','não usei o cartão C6','não utilizei a conta C6','não é o banco C6']){
 for(const tail of ['',', crédito',' categoria Mercado']){
 const t='10 reais Bonno, '+q+tail,r=parse(t,opts);
 assert.equal(r.fields.amountCents,1000,t);assert.equal(r.fields.merchant,null,t);assert.equal(r.fields.accountId,null,t);
 assert(r.issues.some(i=>i.field==='accountId'&&i.code==='negated_mention'),t);
 assert(r.issues.some(i=>i.field==='accountId'&&i.code==='ambiguous'),t);
 assert.equal(r.fields.method,tail===', crédito'?'credito':null,t);
 assert.equal(r.fields.categoryId,tail===' categoria Mercado'?'cat':null,t);
 }
}
for(const [t,merchant] of [['10 reais Bonno, cartão C6, crédito','Bonno'],['10 reais, Loja Não Sei, crédito C6','Loja Não Sei']]){
 const r=parse(t,opts);assert.equal(r.fields.merchant,merchant,t);assert.equal(r.fields.method,'credito',t);assert.equal(r.fields.accountId,'c6c',t);assert.equal(r.issues.length,0,t);
}
console.log('PASS 17 separated account denial cases');
