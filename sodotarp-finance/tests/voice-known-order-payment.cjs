const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'..','voice.js'),'utf8');
const parse=vm.runInNewContext(src.slice(src.indexOf('const KEYS'),src.indexOf('const METHOD_LABEL'))+'\nparseQuickExpense');
const opts={categories:[{id:'p',label:'Padaria'}],accounts:[{id:'a',label:'Cartão Teste',method:'credito',space:'pessoal'}],suggestCategories:true,currentSpace:'pessoal',allowAccountSelection:true,merchantNames:['Loja Azul']};
const permutations=[['crédito','Loja Azul','padaria'],['crédito','padaria','Loja Azul'],['Loja Azul','crédito','padaria'],['Loja Azul','padaria','crédito'],['padaria','crédito','Loja Azul'],['padaria','Loja Azul','crédito']];
for(const words of permutations){
 for(const v of ['credito','debito','pix','dinheiro']){
  const q=words.map(w=>w==='crédito'?v:w).join(' '),r=parse('10,88 '+q,opts);
  assert.equal(r.fields.amountCents,1088,q);assert.equal(r.fields.merchant,'Loja Azul',q);assert.equal(r.fields.categoryId,'p',q);assert.equal(r.fields.method,v,q);assert.equal(r.fields.accountId,null,q);
 }
}
for(const [q,names] of [['crédito Loja Azul padaria',['Loja Azul','Crédito Loja Azul']],['nunca crédito Loja Azul padaria',['Nunca Loja Azul','Loja Azul']],['crédito talvez Loja Azul padaria',['Talvez Loja Azul','Loja Azul']],['crédito Loja Azul padaria',[]],['dinheiro vivo padaria',['Vivo']],['débito automático padaria',['Automático']],['crédito rotativo padaria',['Rotativo']],['pix copia e cola padaria',['Copia e Cola']]]){
 const r=parse('10,88 '+q,{...opts,merchantNames:names});assert.notEqual(r.provenance.method?.confidence,'known-name-context',q);
}
console.log('PASS known payment order, explicit method and ambiguity controls');
