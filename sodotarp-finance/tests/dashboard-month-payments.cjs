const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
function slice(from,to){const i=src.indexOf(from),j=src.indexOf(to,i+1);assert.ok(i>=0&&j>i);return src.slice(i,j)}
const period='2027-01', card={nome:'Cartão Teste',fechamento_dia:9,vencimento_dia:19,workspace_id:'a'};
const acc=(id,amount,day,forma='Pix',extra={})=>({id,descricao:id,workspace_id:'a',amount,dia:day,forma_pagamento:forma,ativa:true,inicio_mes:'2026-12',...extra});
const tx=(id,value,pagamento,day,extra={})=>({id,_movement_id:'tx:'+id,workspace_id:'a',valor:value,pagamento,data:period+'-'+day,local:id,...extra});
const paid=(c,value,stamp='2027-01-03T18:00:00Z')=>({conta_id:c.id,mes:period,valor_pago:value,pago_em:stamp,forma_registrada:c.forma_pagamento,conta_registrada:c.conta_pagamento});
const aluguel=acc('Aluguel',100,5),luz=acc('Luz',null,16),agua=acc('Água',15,3),internet=acc('Internet',25,18);
const telefone=acc('Telefone',30,20,'Crédito',{conta_pagamento:card.nome});
const ajuste=acc('Ajuste',11,15), extr=acc('Outro espaço',1000,3,'Pix',{workspace_id:'b'});
const parcelado=acc('Compra parcelada',20,19,'Crédito',{categoria:'Parcelado',compra_lancamento_id:'parcelado',conta_pagamento:card.nome,inicio_mes:period});
const vinculada=tx('lançamento confirmado',100,'Pix','02',{_reconciledPayment:'Aluguel:'+period});
const dupla=tx('Ajuste',11,'Pix','04');
const planoCompra=tx('parcelado',40,'Crédito','02',{_purchaseAccount:'Compra parcelada',cartao:card.nome});
const teleCompra=tx('Telefone',30,'Crédito','02',{cartao:card.nome});
const c=vm.createContext({
 normDesc:v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase(),
 paymentFields:x=>x,daysInMonth:m=>new Date(+m.slice(0,4),+m.slice(5),0).getDate(),
 addMonths:(m,n)=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5)-1+n,1)).toISOString().slice(0,7),
 effectiveInvoiceCycle:(t,card)=>card?{dueMonth:t.data.slice(0,7),atCutoff:false}:null,
 contaNoMes:(x,m,ps)=>({visivel:x.inicio_mes<=m&&(!x.end||x.end>=m)&&x.ativa!==false,paga:ps.some(p=>p.conta_id===x.id&&p.mes===m)}),
 valorContaNoMes:x=>x.amount,billDueDate:(x,m)=>m+'-'+String(x.dia).padStart(2,'0'),totalParcelasConta:()=>2,
});
const calc=vm.runInContext(slice('function projectionCardFor','function projectionAccountCents')+slice('function dashboardPaidWithoutCredit','function renderDashboardDueList')+'dashboardMonthPayments',c);
const input={period,baseMonth:period,workspaceId:'a',today:'2027-01-12',cards:[card],decisions:[],
 bundle:{accounts:[aluguel,luz,agua,internet,telefone,ajuste,extr,parcelado],payments:[paid(aluguel,100),paid(telefone,30)]},
 ledger:{transactions:[vinculada,dupla,planoCompra,teleCompra,tx('Mercado',50,'Débito','01'),tx('Cartão não identificado',270,'Crédito','02'),tx('Outro espaço',2000,'Pix','01',{workspace_id:'b'})],matches:[{key:'Aluguel:'+period,transaction:vinculada,account:aluguel,payment:paid(aluguel,100)}],paymentAdjustments:new Map([['Aluguel:'+period,{actual:9000}]])},
 covered:[{key:'Ajuste:'+period,transaction:dupla,pending:true,account:ajuste}]
};
const out=calc(input);
assert.equal(out.paid,15100); // Valor anterior de Saídas, com o avulso já lançado.
assert.equal(out.open,6000); // 15 atrasada, 25 futura, parcela 20 sem baixa.
assert.ok(!out.rows.some(x=>x.kind==='invoice'||x.label==='Telefone'||x.label==='Aluguel'));
assert.equal(out.forecast.cards[0].months.get(period).cents,5000); // A fatura continua disponível à parte.
assert.equal(out.rows.find(x=>x.label==='Luz').kind,'unknown-value');
assert.equal(out.rows.find(x=>x.label==='Água').kind,'late');
assert.equal(out.rows.find(x=>x.label==='Ajuste').kind,'review');
assert.ok(!out.rows.some(x=>x.label==='Outro espaço'||x.label==='Cartão não identificado'));
const unknown=calc({...input,bundle:{accounts:[],payments:[]},ledger:{matches:[],transactions:[tx('Sem método',12,'','10')]},covered:[]});
assert.equal(unknown.open,0);assert.equal(unknown.rows.length,0);
const zero=calc({...input,bundle:{accounts:[],payments:[]},ledger:{matches:[],transactions:[]},covered:[]});assert.equal(zero.open,0);assert.equal(zero.rows.length,0);

const advance=acc('Antecipada',70,20,'Pix');
const differentPeriod=acc('Competência anterior',35,21,'Pix',{end:'2026-12'});
const lateCredit=acc('Parcela no crédito já baixada',32,4,'Crédito',{conta_pagamento:card.nome});
const edge=calc({...input,bundle:{accounts:[advance,differentPeriod,lateCredit],payments:[
 paid(advance,70,'2026-12-29T18:00:00Z'),{...paid(differentPeriod,35),mes:'2026-12'},
 paid(lateCredit,32)]},ledger:{matches:[],transactions:[]},covered:[]});
assert.equal(edge.paid,3500); // Entra pela data real da saída, não pela competência.
assert.equal(edge.open,0); // Nenhuma das baixas deste mês entra em "Falta pagar".
assert.equal(edge.rows.length,0);
console.log('Resumo: pago, vencido, a vencer, valor a confirmar, cartão estimado, deduplicação, espaço e mês isolados.');

// A baixa de uma conta de janeiro, paga em dezembro sem forma informada,
// aparece apenas na revisão de dezembro; não vira Pix, crédito ou pendência.
const unclassified=acc('Exemplo antecipado',119.90,18,'',{inicio_mes:period});
const unknownAdvance={...input,bundle:{accounts:[unclassified],payments:[paid(unclassified,119.90,'2027-01-01T00:30:00Z')]},ledger:{matches:[],transactions:[]},covered:[]};
const january=calc(unknownAdvance);
assert.equal(january.paid,0);assert.equal(january.open,0);assert.equal(january.withoutMethod.length,0);
const december=calc({...unknownAdvance,period:'2026-12'});
assert.equal(december.paid,0);assert.equal(december.open,0);
assert.deepEqual(JSON.parse(JSON.stringify(december.withoutMethod)),[{label:'Exemplo antecipado',cents:11990,day:'2026-12-31',reference:period}]);
const outside=calc({...unknownAdvance,period:'2026-12',workspaceId:'other'});
assert.equal(outside.withoutMethod.length,0);
console.log('Baixas antecipadas sem forma na data local, sem mudar dinheiro ou pendências.');

// Compras parceladas vinculadas comprovam crédito mesmo se a baixa antiga
// não salvou sua forma. Outros espaços ou vínculos não comprovados não servem.
const legacyCard=acc('Parcela antiga',32,19,'',{compra_lancamento_id:'legacy',conta_pagamento:card.nome});
const creditLink=tx('legacy',64,'Crédito','02',{_purchaseAccount:legacyCard.id,cartao:card.nome});
const unknownLink=acc('Não confirmado',10,19,'',{compra_lancamento_id:'ambiguous'});
const wrongSpace=acc('Espaço diferente',11,19,'',{compra_lancamento_id:'foreign'});
const legacyInput={...input,bundle:{accounts:[legacyCard,unknownLink,wrongSpace],payments:[paid(legacyCard,32),paid(unknownLink,10),paid(wrongSpace,11)]},
 ledger:{matches:[],transactions:[creditLink,tx('ambiguous',10,'Débito','02',{_purchaseAccount:unknownLink.id}),tx('foreign',11,'Crédito','02',{_purchaseAccount:wrongSpace.id,workspace_id:'b'})]},covered:[]};
const legacyResult=calc(legacyInput);
assert.equal(legacyResult.paid,0);assert.equal(legacyResult.open,0);
assert.deepEqual(Array.from(legacyResult.withoutMethod,r=>r.label),['Não confirmado','Espaço diferente']);
const conflicted=calc({...legacyInput,bundle:{accounts:[legacyCard],payments:[{...paid(legacyCard,32),forma_registrada:'Pix'}]},ledger:{matches:[],transactions:[creditLink]}});
assert.equal(conflicted.paid,3200);assert.equal(conflicted.withoutMethod.length,0);
console.log('Baixa antiga vinculada ao crédito não é advertência indevida; pagamento explícito e espaço preservados.');

// Recorte da categoria no painel: usa datas, baixas e conciliação originais.
const catA=acc('Casa a pagar',80,18,'Pix',{categoria_gasto:'Casa'});
const catB=acc('Mercado a pagar',30,18,'Pix',{categoria_gasto:'Mercado'});
const catEarly=acc('Antecipada',35,20,'Pix',{categoria_gasto:'Casa',inicio_mes:'2027-02'});
const catHistory=acc('Mudou categoria',45,12,'Pix',{categoria_gasto:'Outros'});
const catLinked=acc('Conciliada',20,5,'Pix',{categoria_gasto:'Casa'});
const catTx=tx('Conciliada',20,'Pix','05',{categoria:'Mercado',_reconciledPayment:'Conciliada:'+period});
const catPaidLinked=paid(catLinked,20,'2027-01-05T18:00:00Z');
const catInput={...input,bundle:{accounts:[catA,catB,catEarly,catHistory,catLinked],payments:[
 {...paid(catEarly,35,'2027-01-04T18:00:00Z'),mes:'2027-02'},
 {...paid(catHistory,45,'2027-01-08T18:00:00Z'),categoria_gasto_paga:'Casa'},catPaidLinked
]},ledger:{transactions:[{
 ...tx('Mercado avulso',50,'Débito','01'),categoria:'Mercado'
},{...tx('Casa crédito',200,'Crédito','03'),categoria:'Casa',cartao:card.nome},catTx,
 {...tx('Outro espaço',999,'Pix','01'),categoria:'Casa',workspace_id:'b'}],
 matches:[{key:'Conciliada:'+period,transaction:catTx,account:catLinked,payment:catPaidLinked}],paymentAdjustments:new Map()},covered:[]};
const house=calc({...catInput,category:'Casa'}), market=calc({...catInput,category:'Mercado'});
assert.equal(house.paid,8000); // Baixa antecipada (35) e categoria histórica (45); crédito excluído.
assert.equal(house.open,8000);assert.deepEqual(Array.from(house.rows,x=>x.label),['Casa a pagar']);
assert.equal(market.paid,7000); // Compra conciliada 20 + avulso 50, sem duplicar.
assert.equal(market.open,3000);assert.equal(house.forecast,null);
assert.equal(calc({...catInput,category:'Farmácia'}).paid,0);
assert.equal(calc({...catInput,category:''}).paid,house.paid+market.paid);
console.log('PASS categoria: baixa antecipada, categoria histórica e conciliação, aberto e outro espaço preservados; totais gerais mantidos.');
