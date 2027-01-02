const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'..','voice.js'),'utf8');
const parse=vm.runInNewContext(src.slice(src.indexOf('const KEYS'),src.indexOf('const METHOD_LABEL'))+'\nparseQuickExpense');
const opts={categories:[{id:'m',label:'Mercado'},{id:'p',label:'Padaria'},{id:'c',label:'Compras domésticas'}],accounts:[{id:'a',label:'Cartão Teste',method:'credito',space:'pessoal',aliases:['Banco Teste']}],suggestCategories:true,currentSpace:'pessoal',allowAccountSelection:true};
for(const [q,category] of [['Mercado Loja Azul','m'],['Loja Azul mercado','m'],['Padaria Loja Azul','p'],['Loja Azul padaria','p'],['Compras domésticas Loja Azul','c'],['Loja Azul Compras domésticas','c']]){
 for(const text of ['3,29 '+q+', crédito Banco Teste, pessoal',q+', 3,29, crédito Banco Teste, pessoal','3,29 crédito Banco Teste '+q+', pessoal']){
 const r=parse(text,{...opts,merchantNames:['Loja Azul']});assert.equal(r.fields.amountCents,329,text);assert.equal(r.fields.merchant,'Loja Azul',text);assert.equal(r.fields.categoryId,category,text);assert.equal(r.fields.method,'credito',text);assert.equal(r.fields.accountId,'a',text);assert.equal(r.fields.space,'pessoal',text);
 }
}
for(const [q,names,category] of [['Loja Nova mercado',[],'m'],['Loja Azul mercado',['Loja Azul','Loja Azul  mercado'],null],['Loja Azul mercado',['Loja Azul','Loja Azul mercaddo'],null],['Loja Azul Compras domésticas',[],null],['Loja Azul mercado',null,null]]){
 const r=parse('4,20 '+q+', pix',{...opts,merchantNames:names});assert.equal(r.fields.merchant,q);assert.equal(r.fields.categoryId,category);
}
const explicit=parse('4,20 local: Loja Azul mercado, pix',{...opts,merchantNames:['Loja Azul']});assert.equal(explicit.fields.merchant,'Loja Azul mercado');assert.equal(explicit.fields.categoryId,null);
console.log('PASS both category edges, known names, full/near competitors, explicit local and arbitrary supported order');
