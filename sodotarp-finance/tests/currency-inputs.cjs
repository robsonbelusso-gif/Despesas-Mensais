const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert');
const {stripTypeScriptTypes}=require('node:module');
const root=path.join(__dirname,'..'),web=vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(root,'money.js'),'utf8'),web);
const src=fs.readFileSync(path.join(root,'..','supabase','functions','telegram-bot','index.ts'),'utf8');
const bot=vm.createContext({});
vm.runInContext(stripTypeScriptTypes(src.slice(src.indexOf('function brToNum('),src.indexOf('function escHtml('))),bot);
vm.runInContext(stripTypeScriptTypes(src.slice(src.indexOf('function dataValida('),src.indexOf('async function ocrFoto('))),bot);
vm.runInContext(stripTypeScriptTypes(src.slice(src.indexOf('const SINONIMOS'),src.indexOf('async function nomeUsuario('))),bot);
for(const [text,value] of [['2500',2500],['2500,00',2500],['2.500',2500],['2.500,00',2500],['R$ 2.500,00',2500],['2500.50',2500.5],['2.500,5',2500.5],['0,01',.01],['1.234.567,89',1234567.89]]){
 assert.equal(web.FinanceMoney.parse(text),value,text);assert.equal(bot.brToNum(text),value,text);
 const tx=bot.parseTexto(text+' aluguel');assert.equal(tx.valor,value,text);assert(!tx.semDescricao);
 assert.equal(bot.numeroSolto(text),value,text);
}
for(const text of ['','abc','2500xyz','2.50,00','2,,50','1,234','2.500,001','Infinity']){
 assert(Number.isNaN(web.FinanceMoney.parse(text)),text);assert(Number.isNaN(bot.brToNum(text)),text);
}
for(const text of ['2500','2500,00','2.500','2.500,00'])assert.equal(web.FinanceMoney.format(text),'2.500,00');
assert.equal(web.FinanceMoney.draft('2500'),'2.500');
assert.equal(web.FinanceMoney.draft('2500,5'),'2.500,5');
assert.equal(web.FinanceMoney.draft('2500.50',true),'2.500,50');
assert.equal(bot.parseTexto('2500').semDescricao,true);
assert.equal(bot.extrair('LOJA EXEMPLO\nVALOR A PAGAR 2500,00').valor,2500);
assert.equal(bot.extrair('LOJA EXEMPLO\nVALOR A PAGAR 2.500,00').valor,2500);
assert.equal(bot.parseTexto('2500,5 almoço').valor,2500.5);
assert.equal(bot.parseTexto('2500,001 aluguel'),null);
assert(src.includes('const correctedValue = numeroSolto(msg.text)'));
console.log('PASS: app/Bot agree on plain reais, thousands, cents, currency prefix and invalid values; integer corrections and missing description covered.');
