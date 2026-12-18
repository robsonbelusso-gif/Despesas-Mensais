const fs=require("fs"),vm=require("vm"),assert=require("assert"),path=require("path");
const src=fs.readFileSync(path.join(__dirname,"..","app.js"),"utf8");
const c=vm.createContext({contasPag:[],currentMonth:()=>"2026-12",arredondar:x=>Math.round(x*100)/100,monthDiff:(a,b)=>(+b.slice(0,4)-+a.slice(0,4))*12+(+b.slice(5)-+a.slice(5)),addMonths:(m,n)=>{const d=new Date(+m.slice(0,4),+m.slice(5)-1+n,1);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");}});
vm.runInContext(src.slice(src.indexOf('const FORMAS_PAGAMENTO'),src.indexOf('function syncPaymentBank')),c);
vm.runInContext(src.slice(src.indexOf("function categoriaEfetiva"),src.indexOf("// Minha parte (%)")),c);
vm.runInContext(src.slice(src.indexOf("function resolveExplicitPaidAmounts"),src.indexOf("function realizedLedger")),c);
const bill={id:"b",descricao:"Conta",categoria:"Parcelado",classe:"Fixa",inicio_mes:"2027-01",parcelas:3,parcelas_total:3,valor_total:100,valor_parcela:33.33,ativa:true};
assert(c.contaNoMes(bill,"2027-03",[],"2026-12").visivel);
assert(!c.contaNoMes(bill,"2027-04",[],"2027-04").visivel);
assert.equal(c.valorContaNoMes(bill,"2027-03"),33.34);
assert.equal(c.categoriaEfetiva({...bill,parcelas:1}),"Parcelado");
for(let n=1;n<=60;n++){const cents=10000+n,b={...bill,parcelas:n,parcelas_total:n,valor_total:cents/100,valor_parcela:Math.floor(cents/n)/100};let sum=0;for(let i=0;i<n;i++)sum+=Math.round(c.valorContaNoMes(b,c.addMonths("2027-01",i))*100);assert.equal(sum,cents);}
const account={id:"b",descricao:"Conta",classe:"Fixa",valor_parcela:100};
const paid={conta_id:"b",mes:"2026-12",valor_pago:100};
const tx=[{id:"one",local:"Conta",valor:100,data:"2026-12-01"},{id:"two",local:"Conta",valor:100,data:"2026-12-12"}];
const snapshot=c.buildRealizedExpenses([],[account],[{...paid,forma_registrada:'Pix',conta_registrada:'Conta teste'}]).transactions[0];assert.equal(snapshot.pagamento,'Pix');assert.equal(snapshot.cartao,'Conta teste');
const result=c.buildRealizedExpenses(tx,[account],[paid],{decisions:[{conta_id:"b",mes:"2026-12",manter_separado:true,lancamento_id:"one",gastos_diferentes:["two"]}]});
assert.equal(result.added.length,0);assert.equal(result.transactions.reduce((s,t)=>s+t.valor,0),200);
for(let cents=1;cents<200;cents++){const account={id:"b",descricao:"Conta",valor_parcela:cents/100,classe:"Fixa"},payment={conta_id:"b",mes:"2026-12",valor_pago:cents/100};const myShare=uid=>c.buildRealizedExpenses([],[account],[payment],{space:"casal",uid,memberIds:["a","b"]}).transactions.find(t=>t.id.endsWith(":me"))?.valor||0;assert.equal(Math.round((myShare("a")+myShare("b"))*100),cents);}
console.log("PASS: fixed schedule, installment cents, last fixed installment, per-transaction reconciliation, 199 shared cent allocations.");

// Purchase date and installment schedule are independent, including year rollover.
const purchase={id:"purchase",local:"Compra exemplo",data:"2026-12-13",valor:180,kind:"expense"};
const schedule={...bill,id:"schedule",descricao:purchase.local,classe:"Extra",valor_total:180,valor_parcela:60,compra_lancamento_id:purchase.id,data_gasto:purchase.data};
assert(!c.contaNoMes(schedule,"2026-12",[],"2026-12").visivel);
for(const month of ["2027-01","2027-02","2027-03"])assert(c.contaNoMes(schedule,month,[],"2026-12").visivel);
assert(!c.contaNoMes(schedule,"2027-04",[],"2026-12").visivel);
for(let paid=0;paid<=3;paid++){
 const payments=["2027-01","2027-02","2027-03"].slice(0,paid).map(mes=>({conta_id:schedule.id,mes,valor_pago:60}));
 const ledger=c.buildRealizedExpenses([purchase],[schedule],payments);
 assert.equal(ledger.transactions.reduce((sum,t)=>sum+t.valor,0),180);
 assert.equal(ledger.added.length,0);
 assert.equal(ledger.transactions[0]._expenseClass,"Extra");
 assert.equal(ledger.transactions.filter(t=>t.data.startsWith("2027-")).length,0);
}
const withoutOption=c.buildRealizedExpenses([],[{...schedule,compra_lancamento_id:null}],[{conta_id:schedule.id,mes:"2027-01",valor_pago:60}]);
assert.equal(withoutOption.transactions.reduce((sum,t)=>sum+t.valor,0),60);
console.log("PASS: purchase recognized in December once; January–March installments and legacy behavior preserved.");
