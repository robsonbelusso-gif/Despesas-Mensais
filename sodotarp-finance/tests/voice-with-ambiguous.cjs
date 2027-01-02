const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'..','voice.js'),'utf8');
const parse=vm.runInNewContext(src.slice(src.indexOf('const KEYS'),src.indexOf('const METHOD_LABEL'))+'\nparseQuickExpense');
const opts={people:[{id:'person',label:'25 Reais'}],currentSpace:'pessoal',allowAccountSelection:true,categories:[{id:'cat',label:'Mercado'},{id:'currency',label:'Reais'}],accounts:[{id:'c6c',label:'C6 Teste',space:'pessoal',method:'credito',aliases:['C6','C6 Bank']},{id:'odd',label:'25 Reais',space:'pessoal',method:'credito'}]};
for(const q of ['25 reais com cinquenta no Bonno','25 reais com 50 no Bonno','foi um real com cinco no Bonno','gastei vinte e cinco reais com cinquenta no Bonno','25 reais com quinhentos no Bonno','despesa de 25 reais com cinquenta e um na Loja Azul']) {
 for(const tail of ['',', crédito C6 categoria Mercado']){
 const t=q+tail,r=parse(t,opts);assert(Object.values(r.fields).every(x=>x===null),t);assert(r.issues.some(i=>i.field==='amountCents'&&i.code==='invalid_value'),t);
 }
}
for(const [t,cents,merchant] of [['25 com 50, Bonno',2550,'Bonno'],['vinte e cinco com cinquenta, Bonno',2550,'Bonno'],['um real e 66 Bonno',166,'Bonno'],['25 reais na Loja Com Cinquenta No Bonno',2500,'Loja Com Cinquenta No Bonno']]){
 const r=parse(t,opts);assert.equal(r.fields.amountCents,cents,t);assert.equal(r.fields.merchant,merchant,t);
}
for(const t of ['25 reais com 50 centavos no Bonno','25 reais com 50 centavos de desconto','25 reais com 50 centavos de troco']){
 const r=parse(t,opts);assert.equal(r.fields.amountCents,null,t);
}
console.log('PASS 19 ambiguity and control cases');
