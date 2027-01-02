const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'..','voice.js'),'utf8');
const parse=vm.runInNewContext(src.slice(src.indexOf('const KEYS'),src.indexOf('const METHOD_LABEL'))+'\nparseQuickExpense');
const accounts=[{id:'c6c',label:'C6 Teste',space:'pessoal',method:'credito',aliases:['C6','C6 Bank']},{id:'c6d',label:'C6 Teste',space:'pessoal',method:'debito',aliases:['C6','C6 Bank']}];
const opts={people:[],currentSpace:'pessoal',allowAccountSelection:true,categories:[{id:'cat',label:'Mercado'}],accounts};
const uncertain=['talvez crédito C6','acho que foi crédito C6','não sei se foi crédito C6','não foi o cartão de crédito C6','não utilizei o cartão de crédito C6','crédito C6 talvez','crédito C6?','nunca crédito C6','provavelmente crédito C6','pode ter sido crédito C6'];
for(const q of uncertain){const t='10 reais Bonno, '+q+' categoria Mercado',r=parse(t,opts);assert.equal(r.fields.categoryId,'cat',t);assert.equal(r.fields.amountCents,1000,t);assert.equal(r.fields.method,null,t);assert.equal(r.fields.accountId,null,t);assert(r.issues.some(i=>i.field==='method'&&i.code==='ambiguous'),t);assert(r.issues.some(i=>i.field==='accountId'&&i.code==='ambiguous'),t);}
const valid=[['10 reais, Loja Talvez, crédito C6','Loja Talvez','credito','c6c'],['10 reais, Talvez Crédito Café, pix','Talvez Crédito Café','pix',null],['10 reais, Loja Não Sei, crédito C6','Loja Não Sei','credito','c6c'],['10 reais Bonno, crédito C6','Bonno','credito','c6c'],['10 reais Bonno, débito C6','Bonno','debito','c6d']];
for(const [t,merchant,method,accountId] of valid){const r=parse(t,opts);assert.equal(r.fields.amountCents,1000,t);assert.equal(r.fields.merchant,merchant,t);assert.equal(r.fields.method,method,t);assert.equal(r.fields.accountId,accountId,t);assert.equal(r.issues.length,0,t);}
console.log('PASS '+(uncertain.length+valid.length)+' category-delimited payment cases');
