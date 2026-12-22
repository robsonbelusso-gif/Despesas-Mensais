const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const code=name=>fs.readFileSync(path.join(root,name),'utf8');
const mock={window:{},document:{addEventListener(){}},CATEGORIAS:['Outros','Mercado'],PAGAMENTOS:['Pix','Débito','Crédito','Cartão','Dinheiro','Pix/Dinheiro'],todayISO:()=>'2026-12-22',
  entryCardPolicyScope:()=>({workspace:'fictitious',key:'fake:scope'}),normDesc:s=>String(s||'').toLowerCase(),entryCardByLabel:label=>label.toLowerCase()==='cartão teste'?{id:'a',nome:'Cartão teste'}:null,
  readEntryCardPolicy:async()=>({mode:'restricted',ids:new Map([['a','Cartão teste']])}),entryCardForPolicy:(policy,card)=>policy.mode==='legacy'||policy.ids.get(card.id)===card.nome,
  Store:{_isRemote:()=>true,_ensureClient:async()=>({from:()=>({select:()=>({eq:async()=>({data:[{id:'a',nome:'Cartão teste'}]})})})})},
  Auth:{client:async()=>({rpc:async()=>({data:{' =1+1':[{desc:'"; texto\ncontinua'}]}})})},console};
const c=vm.createContext(mock);
vm.runInContext(code('trust.js')+';globalThis.cell=financeCSVCell;globalThis.row=financeCSVRow;',c);
vm.runInContext(code('csv-import.js'),c);
const {cell,row}=mock,{parse,validateCards}=mock.window.FinanceCSV;
(async()=>{
 assert.equal(cell(' +1'),"' +1");assert.equal(cell('＝1+1'),"'＝1+1");assert.equal(cell(' -1'),"' -1");assert.equal(cell('-10,00',true),'-10,00');assert.equal(cell('a"b\nc;d'),'"a""b\nc;d"');assert.equal(cell(null),'');assert.equal(row(['2026-12-22','-1','42,50'],[2]),"2026-12-22;'-1;42,50");
 const output=await vm.runInContext('(async()=>{let result;financeDownload=(text,type,name)=>{result={text,type,name}};await financeDownloadData("csv");return result;})()',c);
 assert.match(output.text,/' =1\+1;/);assert.match(output.text,/registro_json/);
 assert.ok(output.text.includes('""desc""'));
 const header='data;descricao;valor;categoria;pagamento;cartao\n';
 const parsed=parse(header+'22/12/2026;Teste;12,50;Mercado;Crédito;cartão teste\n2026-02-30;Data inválida;10;Mercado;Pix;\n2026-12-23;Futuro;10;Mercado;Pix;\n2026-12-22;Sem cartão;10;Mercado;Crédito;\n2026-12-22;Antigo;10;;;\n2026-12-22;Não autorizado;10;Mercado;Crédito;Não existe');
 assert.equal(parsed[0].error,'');assert.match(parsed[1].error,/inválida/);assert.match(parsed[2].error,/futura/);assert.match(parsed[3].error,/cartão/);
 const result=await validateCards(parsed);
 assert.equal(result[0].tx.cartao,'Cartão teste');assert.equal(result[0].error,'');assert.equal(result[4].tx.pagamento,'Não informado');assert.equal(result[4].tx.categoria,'Outros');assert.match(result[5].error,/autorizado/);
 const fresh=await validateCards([parsed[0]],{requireFresh:true});assert.equal(fresh[0].error,'');
 mock.Store._ensureClient=async()=>({from:()=>({select:()=>({eq:async()=>({data:[]})})})});
 assert.match((await validateCards([parsed[0]],{requireFresh:true}))[0].error,/autorizado/);
 mock.readEntryCardPolicy=async()=>{throw Error('offline')};assert.match((await validateCards([parsed[0]]))[0].error,/conferir/);
 console.log('PASS CSV: todas as células, exportação de dados, datas, crédito obrigatório, histórico opcional, política e cartão removido antes de gravar');
})().catch(e=>{console.error(e);process.exitCode=1;});
