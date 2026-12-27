const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname,'..','voice.js'),'utf8');
const ctx = {window:{}}; vm.createContext(ctx); vm.runInContext(source,ctx);
const draft=ctx.window.FinanceVoice.draft;
const invalid=['1.2,03 mercado','2.50,00 mercado','1,234 mercado','1.234.56 mercado','45, mercado','45. mercado','12,03 e 5 centavos mercado','12.03 e cinco centavos mercado','12,03 e cinco centavos, mercado','12,03 reais e cinco centavos. mercado','12,03 e cinco centavos','12,03 reais; e 5 centavos: mercado','12,03 reais e 05 centavos! mercado','45 reais e cinco centavos','45 reais e cinco centavos e um centavo mercado','-50 mercado','0 mercado','45 reais'];
for(const text of invalid) assert.equal(draft(text),null,text);
const valid=[['38,94 66 Burger',38.94,'66 Burger',''],['45,90 mercado',45.9,'mercado',''],['1.234,56 compras',1234.56,'compras',''],['1.234 compras',1234,'compras',''],['6.50 café',6.5,'café',''],['45 reais, mercado',45,'mercado',''],['45 reais e 5 centavos, mercado',45.05,'mercado',''],['45 reais e noventa centavos no mercado',45.9,'mercado',''],['gastei quarenta e cinco reais e noventa centavos no mercado',45.9,'mercado',''],['dois mil e quinhentos reais no aluguel',2500,'aluguel',''],['38,94 66 Burger via dinheiro',38.94,'66 Burger','Dinheiro']];
for(const [text,amount,description,payment]of valid){const r=draft(text);assert(r,text);assert.equal(r.amount,amount,text);assert.equal(r.description,description,text);assert.equal(r.payment,payment,text);}
console.log('PASS: malformed and double cents rejected; valid spoken/digit amounts and descriptions preserved.');
