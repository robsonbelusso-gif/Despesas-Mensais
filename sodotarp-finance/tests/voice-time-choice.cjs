const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'..','voice.js'),'utf8');
const {parse,candidate}=vm.runInNewContext(src.slice(src.indexOf('const KEYS'),src.indexOf('const METHOD_LABEL'))+'\n({parse:parseQuickExpense,candidate:timeCorrectionCandidate})');
for(const text of ['10h55 Mercado Loja Azul, crédito C6','10:55 Loja Azul','10:55 reais Loja Azul','gastei 8h30 na Loja Azul']){
 const r=parse(text);assert(Object.values(r.fields).every(x=>x===null),text);assert(r.issues.some(i=>i.code==='time_like_amount'),text);
}
for(const [text,shown] of [['10h55 Mercado Loja Azul, crédito C6','10,55'],['10:55 Loja Azul','10,55'],['gastei 8h30 na Loja Azul','8,30']]){
 const c=candidate(text);assert.equal(c.shown,shown,text);assert.equal(parse(c.rewritten).fields.amountCents,Number(shown.split(',')[0])*100+Number(shown.split(',')[1]),text);
}
for(const text of ['10h55 da manhã','10h55 Loja Azul, 2 reais','10h55 reais Loja Azul','10h55 Loja Azul 22','10h55 Loja Azul ٢٢','10h55 recebimento estorno','10h55 Loja Azul não paguei','0h00 Loja Azul','10h99 Loja Azul','10h55 11h22 Loja Azul','10h55 Loja Azul cinco','10h55 Loja Azul desconto']){
 assert.equal(candidate(text),null,text);
}
for(const [text,cents] of [['R$ 10,55 Loja 10h55',1055],['Loja 10h55, 10,55',1055],['10h55 Café, 1,23',123]]){
 assert.equal(parse(text).fields.amountCents,cents,text);
}
console.log('PASS time-like ambiguity and explicit choice controls');
