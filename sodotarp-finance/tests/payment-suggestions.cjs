const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert');
const src=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
const calls=[],client={from:table=>({select:()=>({eq:async(_,id)=>{calls.push(id);return {data:table==='contas'?[{banco:'Banco Exemplo',conta_pagamento:'Conta Pessoa A'}]:[{nome:'Cartão Pessoa B',banco:'Banco Exemplo'}]};}})})};
const c=vm.createContext({HAS_STORE:true,document:{querySelector:()=>true},Store:{uid:'a',spaces:[{workspaceId:'a'},{workspaceId:'couple'}],_isRemote:()=>true,_ensureClient:async()=>client}});
vm.runInContext(src.slice(src.indexOf('const CONTAS_PAGAMENTO_OPCOES'),src.indexOf('function monthDiff(')),c);
vm.runInContext('renderPaymentSuggestions=()=>{}',c);
(async()=>{
 const defaults=c.buildPaymentSuggestions([],[]);assert(!defaults.payments.some(n=>/Robson|Yanca|Pessoa/.test(n)));
 const separate=c.buildPaymentSuggestions([{banco:'Pix',conta_pagamento:'Conta teste',forma_pagamento:'Pix'}],[]);assert(!separate.banks.includes('Pix'));assert(!separate.payments.includes('Crédito'));assert(separate.payments.includes('Conta teste'));
 const options=c.buildPaymentSuggestions([{banco:'Banco Exemplo',conta_pagamento:'Conta Pessoa A'}],[{nome:'Cartão Pessoa B',banco:'Banco Exemplo'}]);assert(options.payments.includes('Conta Pessoa A'));assert(options.payments.includes('Cartão Pessoa B'));assert.equal(options.banks.filter(b=>b==='Banco Exemplo').length,1);

 const sicoob={nome:"Sicoob Conjunta",banco:"Sicoob"},alias={nome:"Conta Conjunta",banco:"Banco Exemplo"};
 const canonicalAccount={conta_pagamento:"Sicoob Conjunta",banco:"Sicoob",forma_pagamento:"Pix"};
 const local=(type,accounts,cards)=>({type,accounts,cards});
 // Canonical current Casal: the synthetic fallback disappears.
 assert.deepEqual(Array.from(c.buildPaymentSuggestions([], [sicoob],local("casal",[],[sicoob])).payments),["Outro","Sicoob Conjunta"]);
 assert(!c.buildPaymentSuggestions([canonicalAccount],[],local("casal",[canonicalAccount],[])).payments.includes("Conta Conjunta"));
 // Another allowed workspace may suggest the name but cannot suppress a local default.
 assert(c.buildPaymentSuggestions([], [sicoob],local("casal",[],[])).payments.includes("Conta Conjunta"));
 // Keep the default for Pessoal, other Casal workspaces and a name at another bank.
 assert(c.buildPaymentSuggestions([], [sicoob],local("pessoal",[],[sicoob])).payments.includes("Conta Conjunta"));
 const wrongBank={...sicoob,banco:"Banco Exemplo"};
 assert(c.buildPaymentSuggestions([], [wrongBank],local("casal",[],[wrongBank])).payments.includes("Conta Conjunta"));
 // A real account named Conta Conjunta is not the synthetic fallback.
 assert(c.buildPaymentSuggestions([], [sicoob,alias],local("casal",[],[sicoob,alias])).payments.includes("Conta Conjunta"));
 await c.refreshPaymentSuggestions();assert.deepEqual([...new Set(calls)].sort(),['a','couple']);assert(!calls.includes('b'));
 const releases=[];client.from=()=>({select:()=>({eq:()=>new Promise(r=>releases.push(r))})});
 // Same-user data must not be installed after a session changes.
 const old=c.refreshPaymentSuggestions();await new Promise(r=>setImmediate(r));c.Store.uid='new-user';c.Store.spaces=[{workspaceId:'new-user'}];
 for(const release of releases)release({data:[{banco:'Stale private',conta_pagamento:'Stale account',nome:'Stale card'}]});
 await old;
 assert.equal(vm.runInContext('paymentSuggestionAccounts.length',c),0);
 assert.equal(vm.runInContext('paymentSuggestionCards.length',c),0);
 console.log('PASS: opções gerais sem nomes; sugestões somente do próprio usuário e Casal autorizado; deduplicação e limpeza ao recarregar.');
})().catch(e=>{console.error(e);process.exitCode=1});
