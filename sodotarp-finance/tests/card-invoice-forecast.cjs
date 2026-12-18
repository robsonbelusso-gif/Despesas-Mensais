const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict"),path=require("node:path");
const src=fs.readFileSync(path.join(__dirname,"..","app.js"),"utf8");
const c=vm.createContext({contasPag:[],currentMonth:()=>"2026-12",arredondar:x=>Math.round(x*100)/100,
 normDesc:s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim(),
 daysInMonth:ym=>new Date(+ym.slice(0,4),+ym.slice(5),0).getDate(),CATEGORIAS_VEICULARES:[]});
for(const [a,b] of [
 ["const FORMAS_PAGAMENTO","function syncPaymentBank"],["function monthDiff","// Parcelado"],
 ["function categoriaEfetiva","// Minha parte (%)"],["function resolveExplicitPaidAmounts","function realizedLedger"],
 ["function projectionInvoiceCycle","function projectionAccountCents"]
])vm.runInContext(src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a))),c);

const ws="casal-fixture",credit="Crédito",c1={id:"c1",nome:"Crédito teste",pessoa:"Primeiro",fechamento_dia:8,vencimento_dia:15,workspace_id:ws},
 c2={id:"c2",nome:"Cartão alternativo",pessoa:"Segundo",fechamento_dia:29,vencimento_dia:31,workspace_id:ws},
 foreign={id:"forbidden",nome:c1.nome,pessoa:"Primeiro",fechamento_dia:5,vencimento_dia:10,workspace_id:"pessoal-alheio"};
const tx=(id,data,valor,pagamento=credit,cartao=c1.nome)=>({id,workspace_id:ws,data,valor,pagamento,cartao,pessoa:"Primeiro",local:id,kind:"expense"});
const template={workspace_id:ws,classe:"Extra",categoria:"Única",valor_parcela:50,ativa:true,parcelas_total:1,inicio_mes:"2026-12"};
const purchases=[
 tx("compra","2026-12-20",137.40),tx("janeiro-fatura-avulsa","2026-12-21",50),
 tx("limite","2026-12-08",10),tx("fevereiro-futuro","2027-01-28",25),
 tx("fevereiro-curto","2027-02-28",42,credit,c2.nome),
 tx("assinatura","2026-12-07",65.40),
 tx("generico","2026-12-21",118,"Cartão"),
 tx("pix","2026-12-29",1000,"Pix"),tx("debito","2026-12-19",900,"Débito"),tx("dinheiro","2026-12-20",800,"Dinheiro"),
 tx("sem-cartao","2026-12-22",55,credit,""),
 {...tx("foreign","2026-12-24",9999),workspace_id:"pessoal-alheio"}
];
const installment={...template,id:"parcelada",categoria:"Parcelado",valor_total:137.40,valor_parcela:34.35,
 inicio_mes:"2027-01",parcelas_total:4,compra_lancamento_id:"compra",conta_pagamento:c1.nome};
const missing={...template,id:"sem-vinculo",categoria:"Parcelado",valor_parcela:98.7,inicio_mes:"2027-01",conta_pagamento:c1.nome};
const supplier={...template,id:"tv",descricao:"assinatura",valor_parcela:64.9,conta_pagamento:c1.nome};
const onlyPayment={...template,id:"pagamento avulso",descricao:"outra conta",valor_parcela:50,conta_pagamento:c1.nome,split_user_id:"a",split_pct:37.5};
const accounts=[installment,missing,supplier,onlyPayment];
const declarations=[
 {conta_id:"tv",mes:"2026-12",lancamento_id:"assinatura",workspace_id:ws,manter_separado:false,gastos_diferentes:[]}
];
const payments=[
 {conta_id:"tv",mes:"2026-12",valor_pago:64.9,forma_registrada:credit,conta_registrada:c1.nome},
 {conta_id:"pagamento avulso",mes:"2026-12",valor_pago:50,forma_registrada:credit,conta_registrada:c1.nome,split_user_id_pago:"a",split_pct_pago:37.5},
 {conta_id:"parcelada",mes:"2027-01",valor_pago:34.35}
];
function forecast({moves=purchases,bills=accounts,got=payments,review=declarations,cards=[c1,c2,foreign]}={}){
 const ledger=c.buildRealizedExpenses(moves,bills,got,{space:"casal",uid:"a",memberIds:["a","b"],decisions:review,valueForMonth:c.valorContaNoMes});
 return {invoice:c.buildCardInvoiceForecast({cards,accounts:bills,payments:got,ledger,decisions:review,baseMonth:"2026-12",workspaceId:ws}),ledger};
}
const before=JSON.stringify({purchases,accounts,declarations,payments});
const out=forecast();
assert.equal(out.invoice.cards.length,2);
assert.equal(out.ledger.transactions.filter(t=>t._paymentConta==="pagamento avulso").length,2,"ledger splits the paid account across the two people");
const [a,b]=out.invoice.cards;
const dec=a.months.get("2026-12"),jan=a.months.get("2027-01"),feb=a.months.get("2027-02");
assert.equal(dec.cents,12540,"confirmed 65.40 + separately paid 50 + 10 on cutoff; no share or duplication");
assert.equal(dec.cutoff,1);
assert.equal(jan.cents,8435,"new invoice contains only 34.35 of linked purchase, plus the unrelated 50");
assert.equal(jan.parts,1);
assert.equal(jan.dueDate,"2027-01-15");
assert.equal(feb.cents,5935,"a future purchase joins its valid due month");
assert.equal(a.months.get("2027-04").cents,3435);
assert.equal(a.months.get("2027-05"),undefined);
assert.equal(b.months.get("2027-03").dueDate,"2027-03-31");
assert(a.omitted.has("generico"));
assert(a.omitted.has("sem-vinculo"));
assert.equal(out.invoice.unassigned,1);
assert.equal(JSON.stringify({purchases,accounts,declarations,payments}),before);

const duplicates=forecast({bills:[...accounts,{...installment,id:"plano-alternativo"}]}).invoice.cards[0];
assert(duplicates.omitted.has("compra"));assert.equal(duplicates.months.get("2027-01").cents,5000);
const unknownCycle=forecast({cards:[{...c1,fechamento_dia:null},c2]}).invoice.cards[0];
assert(unknownCycle.omitted.has("janeiro-fatura-avulsa"));
assert.equal(unknownCycle.months.get("2027-01").cents,3435,"only a known installment survives a missing cycle");
const otherAccount={...onlyPayment,id:"banco-sem-cartao",conta_pagamento:c1.nome};
const of=forecast({moves:[],bills:[otherAccount],got:[{conta_id:otherAccount.id,mes:"2026-12",valor_pago:50,forma_registrada:credit}],review:[]}).invoice;
assert.equal(of.cards[0].months.size,0,"a card cannot be guessed from the current account when the paid snapshot did not name it");
console.log("PASS: faturas por vencimento/cartão/espaço, parcelas vinculadas, baixa, rateio sem duplicação, valores ambíguos e calendário.");
