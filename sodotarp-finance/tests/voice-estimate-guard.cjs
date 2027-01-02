const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'..','voice.js'),'utf8');
const start=src.indexOf('const KEYS'),end=src.indexOf('const METHOD_LABEL');
assert(start>=0&&end>start);
const parse=vm.runInNewContext(src.slice(start,end)+'\nparseQuickExpense');
const opts={people:[],currentSpace:'pessoal',allowAccountSelection:true,categories:[],accounts:[]};
const invalid=[
'paguei uns dez reais no Mercado Bonno','paguei pouco mais de dez reais no Mercado Bonno','gastei menos de dez reais no Mercado Bonno','gastei dez reais e pouco no Mercado Bonno',
'gastei aproximadamente R$ 10,50 no Mercado Bonno, pix, pessoal','gastei cerca de 20 reais no Bonno, pix, pessoal','gastei uns 10 reais no Bonno, pix, pessoal','gastei quase 10 reais no Bonno, pix, pessoal','gastei 10 reais e pouco no Bonno, pix, pessoal',
'paguei cerca de R$ 10,50 no Mercado Bonno','gastei 10 reais e alguma coisa no Mercado Bonno','no Bonno gastei uns 10 reais no pix, pessoal','comprei no Bonno quase 10 reais','Bonno aproximadamente 10 reais','gastei no Bonno por volta de 10 reais','R$ 10,50 aproximadamente','10 reais mais ou menos','Mercado Uns 10 reais','uns 50 centavos','umas 5 reais','mais de R$ 10,00 no Mercado','10 reais e uns quebrados no Mercado'];
for(const t of invalid){const r=parse(t,opts);assert.equal(r.fields.amountCents,null,t);assert(r.issues.some(i=>i.field==='amountCents'&&i.code==='invalid_value'),t);}
const valid=[
['gastei 10 reais no Bonno, pix, pessoal',1000,'Bonno'],['10 reais, Loja Mais ou Menos, pix, pessoal',1000,'Loja Mais ou Menos'],['10 reais, Mercado Uns, pix, pessoal',1000,'Mercado Uns'],['10 reais, E Pouco Café',1000,'E Pouco Café'],['paguei dez reais e cinquenta centavos no Mercado Bonno',1050,'Mercado Bonno'],['gastei dez reais no Mercado Mais ou Menos',1000,'Mercado Mais ou Menos'],['10 reais no Mercado Uns',1000,'Mercado Uns'],['Mercado Quase, 10 reais',1000,'Mercado Quase'],['gastei cinquenta centavos no Mercado Bonno',50,'Mercado Bonno'],['38,94 66 Burger',3894,'66 Burger'],['79 com 81 Bonno',7981,'Bonno']];
for(const [t,n,merchant] of valid){const r=parse(t,opts);assert.equal(r.fields.amountCents,n,t);assert.equal(r.fields.merchant,merchant,t);assert(!r.issues.some(i=>i.field==='amountCents'),t);}
for(const t of ['recebi uns 10 reais','fiz duas compras de 10 reais','10 reais, 20 reais']){const r=parse(t,opts);assert.equal(r.fields.amountCents,null,t);assert(r.issues.length,t);}
console.log('PASS: '+(invalid.length+valid.length+3)+' native estimate/precise/intent groups');
