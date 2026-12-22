const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const app=read('app.js'),help=read('ajuda.html'),index=read('index.html');
const tour=app.slice(app.indexOf('const TOUR_STEPS'),app.indexOf('let tourIdx'));
assert.equal((tour.match(/"titulo"\s*:/g)||[]).length,32);
assert.match(tour,/Escolha uma categoria no topo para filtrar os gastos, pagamentos sem crédito, pendências e gráficos/);
assert.match(help,/O filtro de categoria altera os cartões de gastos registrados, pagamentos sem crédito, pendências e gráficos/);
assert.match(tour,/Contas fixas, variáveis e parceladas devem ser cadastradas no app/);
assert.match(help,/O Bot é destinado a gastos avulsos e consultas/);
assert.doesNotMatch(tour,/filtro de categoria não muda os cartões|Para parcelas: 180/);
assert.doesNotMatch(help,/filtro de categoria vale para a análise, não para os cartões|\/fixa 150 Academia|\/parcelada 180|Criar parcelas desta compra/);
assert.match(help,/index\.html#primeiros-passos/);
assert.match(index,/onboarding\.js\?v=1/);
for(const page of fs.readdirSync(path.join(__dirname,'..')).filter(x=>x.endsWith('.html'))){
 const text=read(page);
 if(/src="(?:\.\/)?app\.js\?v=/.test(text))assert.match(text,/src="(?:\.\/)?app\.js\?v=[^"]+-onboard1"/,page);
}
console.log('PASS tour 32 explicit-only, guide/help links and updated category, Bot, versioned app references.');
