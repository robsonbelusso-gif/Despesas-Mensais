const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict"),path=require("node:path");
const src=fs.readFileSync(path.join(__dirname,"..","app.js"),"utf8");
const c=vm.createContext({contasPag:[],currentMonth:()=>"2026-12",arredondar:x=>Math.round(x*100)/100,
 normDesc:s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim(),
 daysInMonth:ym=>new Date(+ym.slice(0,4),+ym.slice(5),0).getDate(),
 CATEGORIAS_VEICULARES:[]});
for(const [start,end] of [
 ['const FORMAS_PAGAMENTO','function syncPaymentBank'],
 ['function monthDiff','// Parcelado'],
 ['function categoriaEfetiva','// Minha parte (%)'],
 ['function resolveExplicitPaidAmounts','function realizedLedger'],
 ['function validEntradaMonth','function entradaMesConsultado'],
 ['function projectionInvoiceCycle','let overviewBudgetSequence']
])vm.runInContext(src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start))),c);
const cycle=c.projectionInvoiceCycle;
const c6={nome:"Cartão exemplo",pessoa:"Pessoa A",fechamento_dia:13,vencimento_dia:20};
const other={nome:"Cartão para virar dois meses",fechamento_dia:25,vencimento_dia:5};
const short={nome:"Fim do mês",fechamento_dia:29,vencimento_dia:31};
assert.equal(cycle("2026-12-13",c6).dueDate,"2026-12-20");
assert(cycle("2026-12-13",c6).atCutoff);
assert.equal(cycle("2026-12-14",c6).dueMonth,"2027-01");
assert.equal(cycle("2026-12-26",other).dueDate,"2027-02-05");
assert.equal(cycle("2027-02-28",short).dueDate,"2027-03-31");
assert.equal(cycle("2028-02-29",short).dueDate,"2028-03-31");
assert.equal(cycle("2027-02-29",short),null);
assert.equal(cycle("2026-12-13",{...c6,vencimento_dia:0}),null);
assert.equal(c.projectionCardFor({cartao:c6.nome,pessoa:"Pessoa A"},[c6,{...c6,pessoa:"Pessoa B"}]).pessoa,"Pessoa A");
assert.equal(c.projectionCardFor({cartao:c6.nome},[c6,{...c6,pessoa:"Pessoa B"}]),null);

const recurring={id:"internet",descricao:"Internet",classe:"Fixa",categoria:"Única",ativa:true,inicio_mes:"2026-12",valor_parcela:100,parcelas_total:1};
const coveredBill={...recurring,id:"same",descricao:"Aluguel",classe:"Extra",valor_parcela:80};
const installments={...recurring,id:"installments",classe:"Extra",categoria:"Parcelado",inicio_mes:"2027-01",valor_total:100,valor_parcela:33.33,parcelas_total:3,compra_lancamento_id:"entirePurchase"};
const paid=[{conta_id:"internet",mes:"2026-12",valor_pago:125}];
const accounts=[recurring,coveredBill,installments];
const paired={accounts:[
 {...coveredBill,id:"split-paid",valor_parcela:30.01,split_user_id:"memberB",split_pct:50},
 {...coveredBill,id:"split-future",inicio_mes:"2027-01",valor_parcela:100,split_user_id:"memberA",split_pct:33.33}
],payments:[{conta_id:"split-paid",mes:"2026-12",valor_pago:30.01,split_user_id_pago:"memberA",split_pct_pago:80}]};
const tx=(id,data,valor,extra={})=>({id,data,valor,local:id,kind:"expense",pagamento:"Pix",...extra});
const raw=[
 tx("avulso","2026-12-04",50),
 tx("anterior","2026-11-14",70,{pagamento:"Crédito",cartao:c6.nome}),
 tx("noDiaDoCorte","2026-12-13",22,{pagamento:"Crédito",cartao:c6.nome}),
 tx("faturaJaneiro","2026-12-14",65,{pagamento:"Cartão",cartao:c6.nome}),
 tx("faturaFevereiro","2026-12-26",88,{pagamento:"Crédito",cartao:other.nome}),
 tx("semCiclo","2026-12-13",999,{pagamento:"Crédito",cartao:"Indefinido"}),
 tx("internetTx","2026-12-10",125,{local:"Internet",pagamento:"Crédito",cartao:c6.nome}),
 tx("despesaJaNaConta","2026-12-08",80,{local:"Aluguel"}),
 tx("entirePurchase","2026-12-16",100,{pagamento:"Crédito",cartao:c6.nome}),
 tx("transferencia","2026-12-10",1000,{kind:"internal_transfer"})
];
const ledger=c.buildRealizedExpenses(raw,accounts,paid,{valueForMonth:c.valorContaNoMes});
assert(ledger.transactions.find(t=>t.id==="internetTx")._reconciledPayment);
assert(ledger.transactions.find(t=>t.id==="entirePurchase")._purchaseAccount);
const input={period:"2026-12",baseMonth:"2026-12",bundle:{accounts,payments:paid},shared:paired,uid:"memberA",memberIds:["memberA","memberB"],ledger,covered:ledger.transactions.filter(t=>t.id==="despesaJaNaConta"),cards:[c6,other]};
const before=JSON.stringify({raw,accounts,paid,paired}),jan=c.buildDashboardProjection(input);
assert.equal(jan.month.cents,37101);
assert.equal(jan.month.unknownCount,1);
assert.equal(jan.month.cutoffCount,1);
assert.equal(jan.nextMonth,"2027-01");
assert.equal(jan.next.cents,23166);
assert.equal(jan.next.unknownCount,1);
assert.equal(jan.next.cutoffCount,0);
assert.equal(c.buildDashboardProjection({...input,shared:null}).month.cents,34700);
assert.equal(c.buildDashboardProjection({...input,shared:null}).next.cents,19833);
assert.equal(c.buildDashboardProjection({...input,uid:"memberB"}).month.cents,35300);
assert.equal(c.buildDashboardProjection({...input,period:"2027-02",shared:null}).month.cents,22133);
assert.equal(JSON.stringify({raw,accounts,paid,paired}),before);
const odd={accounts:[{...coveredBill,id:"odd",valor_parcela:0.03}],payments:[]};
assert.equal(c.projectionAccountCents(odd,'2026-12','2026-12',{share:true,uid:'memberA',memberIds:['memberB','memberA']}).cents,2);
assert.equal(c.projectionAccountCents(odd,'2026-12','2026-12',{share:true,uid:'memberB',memberIds:['memberB','memberA']}).cents,1);
const oldDefault={accounts:[{...odd.accounts[0],split_user_id:'memberB',split_pct:100}],payments:[{conta_id:'odd',mes:'2026-12',valor_pago:0.03,split_user_id_pago:null,split_pct_pago:50}]};
assert.equal(c.projectionAccountCents(oldDefault,'2026-12','2026-12',{share:true,uid:'memberA',memberIds:['memberB','memberA']}).cents,2);
assert.equal(c.projectionAccountCents(oldDefault,'2026-12','2026-12',{share:true,uid:'memberB',memberIds:['memberB','memberA']}).cents,1);
const imported={...installments,id:"imported",parcelas_total:null,parcelas:1,valor_total:20.01,valor_parcela:10,compra_lancamento_id:null};
assert.equal(c.projectionAccountCents({accounts:[imported],payments:[{conta_id:"imported",mes:"2027-01",valor_pago:10}]},'2027-02','2026-12').cents,1001);

 // Baixa histórica imutável, valor apurado só se o vínculo for explícito e inequívoco.
 const ws="casal-ficticio";
 const tv={...recurring,id:"tv",workspace_id:ws,descricao:"TV recorrente",valor_parcela:64.90,split_user_id:"a",split_pct:65};
 const audit={conta_id:"tv",mes:"2026-12",valor_pago:64.90,split_user_id_pago:"a",split_pct_pago:37.5};
 const movement={...tx("tv-real","2026-12-04",65.40,{local:"TV recorrente",pagamento:"Crédito",cartao:"Sem ciclo"}),workspace_id:ws};
 const otherMonth={...movement,data:"2027-01-04"};
 const decision={conta_id:"tv",mes:"2026-12",lancamento_id:"tv-real",workspace_id:ws,manter_separado:false,gastos_diferentes:[]};
 const ledgerFor=(transactions=[movement],bills=[tv],payments=[audit],decisions=[decision])=>c.buildRealizedExpenses(transactions,bills,payments,{decisions,valueForMonth:c.valorContaNoMes});
 const actual=ledgerFor();
 assert.equal(actual.transactions.length,1);
 assert.equal(actual.transactions[0].valor,65.40);
 assert.equal(actual.transactions[0]._reconciledPayment,"tv:2026-12");
 assert.equal(actual.paymentAdjustments.get("tv:2026-12").snapshot,6490);
 assert.equal(actual.paymentAdjustments.get("tv:2026-12").actual,6540);
 assert.equal(ledgerFor([movement],[tv],[audit],[]).transactions.length,2);
 assert.equal(ledgerFor([movement],[tv],[audit],[{...decision,gastos_diferentes:["tv-real"]}]).transactions.length,2);
 assert.equal(ledgerFor([movement],[tv],[audit],[{...decision,manter_separado:true}]).transactions.length,2);
 assert.equal(ledgerFor([otherMonth]).paymentAdjustments.size,0);
 assert.equal(ledgerFor([{...movement,workspace_id:"outro"}]).paymentAdjustments.size,0);
 assert.equal(ledgerFor([movement],[tv],[audit],[{...decision,workspace_id:"outro"}]).paymentAdjustments.size,0);
 assert.equal(ledgerFor([movement],[{...tv,categoria:"Parcelado"}]).paymentAdjustments.size,0);
 const second={...tv,id:"tv-other",descricao:"TV segunda"};
 const matches=ledgerFor([movement],[tv,second],[audit,{...audit,conta_id:second.id}],[decision,{...decision,conta_id:second.id}]);
 assert.equal(matches.paymentAdjustments.size,0);
 assert.equal(matches.transactions.length,3);
 const projection=c.buildDashboardProjection({...input,bundle:{accounts:[tv],payments:[audit]},ledger:actual,cards:[],shared:null,covered:[]});
 assert.equal(projection.month.cents,6540);assert.equal(projection.month.unknownCount,0);
 assert.equal(projection.next.cents,6490); // manter previsão futura da assinatura
 const splitShare={accounts:[tv],payments:[audit],adjustments:actual.paymentAdjustments};
 assert.equal(c.projectionAccountCents(splitShare,"2026-12","2026-12",{share:true,uid:"a",memberIds:["a","b"]}).cents,2453);
 assert.equal(c.projectionAccountCents(splitShare,"2026-12","2026-12",{share:true,uid:"b",memberIds:["a","b"]}).cents,4087);
 assert.equal(audit.valor_pago,64.90);
 const amazon={...installments,id:"amazon",workspace_id:ws,valor_total:137.40,valor_parcela:34.35,parcelas_total:4,compra_lancamento_id:"amazon-real"};
 const amazonTx={...tx("amazon-real","2026-12-05",137.40,{pagamento:"Crédito"}),workspace_id:ws};
 const aPago={conta_id:"amazon",mes:"2027-01",valor_pago:34.35};
 const ledAmazon=ledgerFor([amazonTx],[amazon],[aPago],[{conta_id:"amazon",mes:"2027-01",lancamento_id:"amazon-real",workspace_id:ws}]);
 const projectedAmazon=c.buildDashboardProjection({...input,bundle:{accounts:[amazon],payments:[aPago]},ledger:ledAmazon,cards:[],shared:null,covered:[]});
 assert.equal(ledAmazon.transactions[0].valor,137.40);
 assert.equal(projectedAmazon.month.cents,0);
 assert.equal(projectedAmazon.next.cents,3435);
 assert.equal(ledAmazon.paymentAdjustments.size,0);

console.log("PASS: caixa por vencimento, conciliação, parcelas, créditos sem ciclo, fechamento, mudança de ano, rateio histórico e nenhum dado alterado.");

const cashBill={...recurring,id:"cash-bill",descricao:"Conta paga por Pix",valor_parcela:20};
const pendingBill={...recurring,id:"pending-cash",descricao:"Ainda não pago",valor_parcela:180,forma_pagamento:"Pix"};
const cashBundle={accounts:[cashBill,pendingBill],payments:[
 {conta_id:cashBill.id,mes:"2027-01",forma_registrada:"Pix",pago_em:"2026-12-19T01:00:00Z",valor_pago:20},
 {conta_id:cashBill.id,mes:"2026-10",forma_registrada:"Crédito",pago_em:"2026-12-16T12:00:00Z",valor_pago:500}
]};
const paidCashLedger=c.buildRealizedExpenses([
 tx("pix","2026-12-13",11),tx("dinheiro","2026-12-12",9,{pagamento:"Dinheiro"}),
 tx("debito","2026-12-01",13,{pagamento:"Débito"}),tx("future","2026-12-23",178),
 tx("card","2026-12-01",150,{pagamento:"Crédito"}),tx("unknown","2026-12-12",82,{pagamento:"Cartão"}),
 tx("transfer","2026-12-03",380,{kind:"internal_transfer"}),
 tx("match","2026-12-12",20,{local:cashBill.descricao})
],cashBundle.accounts,cashBundle.payments,{valueForMonth:c.valorContaNoMes,decisions:[{conta_id:cashBill.id,mes:"2027-01",lancamento_id:"match"}]});
assert.equal(c.dashboardPaidWithoutCredit("2026-12","2026-12-18",cashBundle,paidCashLedger),5300);
assert.equal(c.dashboardPaidWithoutCredit("2027-01","2026-12-18",cashBundle,paidCashLedger),0);
assert.equal(jan.month.sharedCents,2401);
assert.equal(jan.next.sharedCents,3333);
console.log("PASS: saídas pagas sem crédito, baixa na data local, nenhuma duplicação e rateio separado.");

const confirmedCharge=tx("confirmed","2026-12-13",100.50,{pagamento:"Crédito",cartao:c6.nome,fatura_confirmada_mes:"2027-01"});
const externalCard=tx("external","2026-12-08",55,{pagamento:"Crédito",cartao:"Cartão de outro espaço",fatura_confirmada_mes:"2026-12"});
const confirmInput={...input,bundle:{accounts:[],payments:[]},shared:null,covered:[]};
const confirmedLedger=c.buildRealizedExpenses([confirmedCharge,externalCard],[],[]);
const confirmedProjection=c.buildDashboardProjection({...confirmInput,ledger:confirmedLedger});
assert.equal(confirmedProjection.month.credit,5500);
assert.equal(confirmedProjection.month.unknownCount,0);
assert.equal(confirmedProjection.month.cutoffCount,0);
assert.equal(confirmedProjection.next.credit,10050);
assert.equal(confirmedProjection.next.invoiceReview.length,0);
assert.equal(confirmedLedger.transactions[0].data,"2026-12-13");
assert.equal(c.effectiveInvoiceCycle({...confirmedCharge,fatura_confirmada_mes:"2027-03"},c6).dueMonth,"2026-12");
assert.equal(c.confirmedInvoiceMonth({...confirmedCharge,pagamento:"Pix"}),null);
const forecastConfirmed=c.buildCardInvoiceForecast({cards:[c6],accounts:[],payments:[],ledger:confirmedLedger,baseMonth:"2026-12"});
assert.equal(forecastConfirmed.cards[0].months.get("2027-01").cents,10050);
assert.equal(forecastConfirmed.cards[0].months.get("2026-12"),undefined);
console.log("PASS: mês confirmado corrige o corte sem alterar a compra nem criar duplicata.");

const billsStart=src.indexOf('function percentualParteCasal(');
vm.runInContext(src.slice(billsStart,src.indexOf('function purchaseTimeline(',billsStart)),c);
const sharedAccount={...recurring,id:"shared-exact",valor_parcela:80,split_user_id:"memberB",split_pct:100};
const privateAccount={...recurring,id:"pessoal-only",valor_parcela:25};
const sharedPayment={conta_id:sharedAccount.id,mes:"2026-12",valor_pago:64.90,split_user_id_pago:null,split_pct_pago:50};
const correction=new Map([["shared-exact:2026-12",{actual:6540,snapshot:6490}]]);
c.Store={uid:"memberA"};c.membrosCasal=[{user_id:"memberA"},{user_id:"memberB"}];c.spaceTipo="pessoal";
c.contas=[privateAccount];c.contasPag=[];c.entradas=[];c.contasOutro={contas:[sharedAccount],pagamentos:[sharedPayment],entradas:[]};
const pessoal=c.resumoContas("2026-12",{currentAdjustments:null,sharedAdjustments:correction});
assert.equal(pessoal.parteEu,32.70);assert.equal(pessoal.despPessoal,25);
assert.equal(pessoal.totalCasal,65.40);assert.equal(pessoal.pagasCasal,1);
assert.equal(pessoal.partes.memberA+pessoal.partes.memberB,pessoal.totalCasal);
c.contas=[sharedAccount];c.contasPag=[sharedPayment];c.contasOutro={contas:[privateAccount],pagamentos:[],entradas:[]};c.spaceTipo="casal";
const casal=c.resumoContas("2026-12",{currentAdjustments:correction});
assert.equal(casal.totalCasal,65.40);assert.equal(casal.parteEu,pessoal.parteEu);
const receipt=c.billForPeriod(sharedAccount,sharedPayment,"2026-12",[sharedPayment],correction);
assert.equal(receipt.valor_parcela,65.40);assert.equal(receipt.split_user_id,null);assert.equal(sharedPayment.valor_pago,64.90);
const original=c.buildRealizedExpenses([],[sharedAccount],[sharedPayment],{space:"casal",uid:"memberA",memberIds:["memberA","memberB"]});
assert.equal(original.transactions.find(t=>t.id.endsWith(':me')).valor,32.45);
assert.equal(c.resumoContas("2027-01",{currentAdjustments:null}).parteEu,0);
console.log("PASS: rateio do Casal bate no Pessoal, baixa histórica preservada e nenhum gasto pessoal levado ao Casal.");

const namedStart=src.indexOf('function reportNamedPurchases(');
vm.runInContext(src.slice(namedStart,src.indexOf('function totaisPorPessoa(',namedStart)),c);
const named=c.reportNamedPurchases([
 {pessoa:" Pessoa A ",valor:100},{pessoa:"Pessoa A",valor:20,_paymentVirtual:true},
 {pessoa:"Pessoa B",valor:40,_reconciledPayment:"confirmed:2026-12"},{pessoa:"Importado",valor:15}
],["Pessoa A","Pessoa B"]);
assert.equal(named.length,2);
assert.equal(named.reduce((sum,item)=>sum+item.valor,0),140);
assert.equal(named[1]._reconciledPayment,"confirmed:2026-12");
console.log("PASS: resumo por pessoa usa lançamentos com nome, sem atribuir despesas pela baixa.");
