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
 ['function buildRealizedExpenses','function realizedLedger'],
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
assert.equal(c.projectionAccountCents(odd,'2026-12','2026-12',{share:true,uid:'memberA',memberIds:['memberB','memberA']}),2);
assert.equal(c.projectionAccountCents(odd,'2026-12','2026-12',{share:true,uid:'memberB',memberIds:['memberB','memberA']}),1);
const oldDefault={accounts:[{...odd.accounts[0],split_user_id:'memberB',split_pct:100}],payments:[{conta_id:'odd',mes:'2026-12',valor_pago:0.03,split_user_id_pago:null,split_pct_pago:50}]};
assert.equal(c.projectionAccountCents(oldDefault,'2026-12','2026-12',{share:true,uid:'memberA',memberIds:['memberB','memberA']}),2);
assert.equal(c.projectionAccountCents(oldDefault,'2026-12','2026-12',{share:true,uid:'memberB',memberIds:['memberB','memberA']}),1);
const imported={...installments,id:"imported",parcelas_total:null,parcelas:1,valor_total:20.01,valor_parcela:10,compra_lancamento_id:null};
assert.equal(c.projectionAccountCents({accounts:[imported],payments:[{conta_id:"imported",mes:"2027-01",valor_pago:10}]},'2027-02','2026-12'),1001);
console.log("PASS: caixa por vencimento, conciliação, parcelas, créditos sem ciclo, fechamento, mudança de ano, rateio histórico e nenhum dado alterado.");
