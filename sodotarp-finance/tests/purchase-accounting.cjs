const fs=require('fs'),vm=require('vm'),assert=require('assert');const src=fs.readFileSync(require('path').join(__dirname,'..','app.js'),'utf8');
const purchase={id:'purchase',data:'2026-12-13',valor:180,kind:'expense',local:'Compra exemplo'};
const account={id:'bill',descricao:purchase.local,classe:'Extra',categoria:'Parcelado',inicio_mes:'2027-01',data_gasto:purchase.data,compra_lancamento_id:purchase.id,valor_total:180,parcelas_total:3,parcelas:3,valor_parcela:60,ativa:true};
const c=vm.createContext({contas:[account],contasPag:[],fixas:[],Store:{uid:'user',reconciliacoes:[]},expenseTx:t=>t,allTx:()=>[purchase],spaceTipo:'pessoal',membrosCasal:[],nomesDoEspaco:[],nomeDeMembro:()=>'',nomePessoal:()=> 'Pessoa',currentMonth:()=> '2026-12',arredondar:x=>Math.round(x*100)/100});
vm.runInContext(src.slice(src.indexOf('function monthDiff('),src.indexOf('// Minha parte (%)')),c);
vm.runInContext(src.slice(src.indexOf('function resolveExplicitPaidAmounts('),src.indexOf('async function saveAccountDecision(')),c);
vm.runInContext(src.slice(src.indexOf('function monthlyAccountOverview('),src.indexOf('function renderMonthlyAccountOverview(')),c);
assert.equal(c.realizedMonth('2026-12').total,180);assert.equal(c.cashRealizedMonth('2026-12'),0);
assert.equal(c.monthlyAccountOverview('2026-12').open,0);
for(const month of ['2027-01','2027-02','2027-03']){let summary=c.monthlyAccountOverview(month);assert.equal(summary.open,60);assert.equal(summary.purchaseOpen,60);assert.equal(c.realizedMonth(month).total,0);c.contasPag.push({conta_id:'bill',mes:month,valor_pago:60});summary=c.monthlyAccountOverview(month);assert.equal(summary.paid,60);assert.equal(summary.purchasePaid,60);assert.equal(summary.open,0);assert.equal(c.cashRealizedMonth(month),60);assert.equal(c.realizedMonth(month).total,0);}
console.log('PASS: December expense 180/cash 0; Jan–Mar expense 0, pending or paid 60; cash expense 60 after payment.');
