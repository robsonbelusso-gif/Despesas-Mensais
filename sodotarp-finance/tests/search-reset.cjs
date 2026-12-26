const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const file=process.argv[2]||path.join(__dirname,'../finance-tools.js');
const code=fs.readFileSync(file,'utf8');const initial='Busca somente no seu Pessoal e nos espaços Casal aos quais você tem acesso.';
const tick=()=>new Promise(r=>setImmediate(r));
function setup(mobile){
 let active=null,pause=false,release=[],trace=[],closeQueue=[],deferClose=false;const listeners={};
 class Element{constructor(tag){this.tag=tag;this.children=[];this.listeners={};this.attrs={};this.classList={toggle(){}};this.value='';this.textContent='';this.open=false;this.disabled=false;}
  append(...args){for(const a of args){this.children.push(a);a.parent=this;}}prepend(a){this.children.unshift(a);a.parent=this;}replaceChildren(...args){this.children=[];this.append(...args)}setAttribute(k,v){this.attrs[k]=v;}
  querySelector(q){return this.children.find(e=>'#'+e.id===q)||null;}closest(q){return '#'+this.id===q?this:this.parent?.closest(q)||null;}
  addEventListener(n,cb){(this.listeners[n]??=[]).push(cb)}dispatchEvent(e){for(const cb of this.listeners[e.type]||[])cb(e)}
  focus(){active=this.id||this.tag;}showModal(){this.open=true;}close(){this.open=false;if(deferClose){closeQueue.push(()=>this.dispatchEvent({type:'close'}));return;}this.dispatchEvent({type:'close'});}
 }
 const body=new Element('body'),head=new Element('head'),main=new Element('main'),slot=new Element('div'),menu=new Element('button');body.dataset={page:'dashboard'};slot.id='mobile-menu-tools';menu.id='finance-mobile-menu-open';body.append(main,menu,slot);
 const find=(host,id)=>host.id===id?host:host.children.map(c=>find(c,id)).find(Boolean)||null;
 const document={body,head,createElement:t=>new Element(t),querySelector:q=>q==='main'?main:null,getElementById:id=>find(body,id)};
 const window={matchMedia:()=>({matches:mobile,addEventListener(){}}),addEventListener:(n,fn)=>{listeners[n]=fn;}};
 const mock=Object.freeze({id:'mock',workspace_id:'fixture-personal',local:'Mercado Fictício',valor:123.45,data:'2026-12-03',kind:'expense'});
 const client={from(table){let pattern='';const query={then(ok,bad){trace.push(table);const response={data:table==='lancamentos'&&pattern?[pattern.includes('Nova')?{...mock,id:'new',local:'Nova Fictícia'}:mock]:[],error:null};if(pause)return new Promise(r=>release.push(()=>r(response))).then(ok,bad);return Promise.resolve(response).then(ok,bad)}};for(const m of ['select','in','order','limit','eq'])query[m]=()=>query;query.ilike=(_,p)=>{pattern=p;return query};return query;}};
 const context=vm.createContext({window,document,Store:{spaces:[{workspaceId:'fixture-personal',tipo:'pessoal'}]},Auth:{getUserId:()=> 'owner-fixture',client:async()=>client},Event:class{constructor(type){this.type=type}}});vm.runInContext(code,context);window.FinanceTools.init();
 const open=find(body,'finance-search-open'),dlg=find(body,'finance-search'),form=dlg.children.find(c=>c.tag==='form'),input=form.children[0],submit=form.children[1],status=dlg.children.find(c=>c.attrs.role==='status'),results=dlg.children.at(-1),close=dlg.children[0].children[1];
 return {open,dlg,form,input,submit,status,results,close,get count(){return trace.length},get active(){return active},get awaiting(){return release.length},pause(){pause=true},unpause(){pause=false},resume(){pause=false;release.splice(0).forEach(r=>r());},deferClose(){deferClose=true},flushClose(){closeQueue.splice(0).forEach(f=>f());}};
}
(async()=>{const failed=[],passed=[];const check=(name,truth)=>{(truth?passed:failed).push(name)};
 for(const mobile of [false,true])for(const method of ['close-button','native-close','pending']){const f=setup(mobile),label=(mobile?'mobile':'desktop')+'/'+method;f.open.onclick();check(label+' initial status',f.status.textContent===initial);f.input.value='Mercado';if(method==='pending')f.pause();const pending=f.form.onsubmit({preventDefault(){}});if(method==='pending'){await tick();check(label+' query in flight',f.awaiting===2&&f.submit.disabled);}else{await pending;check(label+' record displayed',f.results.children[0].children[1].children[0].textContent==='Mercado Fictício');}if(method==='native-close')f.dlg.close();else f.close.onclick();check(label+' closed',!f.dlg.open);check(label+' focus restored',f.active===(mobile?'finance-mobile-menu-open':'finance-search-open'));if(method==='pending'){f.resume();await pending;}const reads=f.count;f.open.onclick();check(label+' no stale records',f.results.children.length===0);check(label+' no stale input',f.input.value==='');check(label+' no stale status',f.status.textContent===initial);check(label+' ready',!f.submit.disabled);check(label+' no extra read on reopen',reads===f.count);f.input.value='Mercado';await f.form.onsubmit({preventDefault(){}});check(label+' next search works',f.results.children[0].children[1].children[0].textContent==='Mercado Fictício');}
 for(const mobile of [false,true])for(const oldDelivery of ['before-new-results','after-new-results']){
  const f=setup(mobile),label=(mobile?'mobile':'desktop')+'/deferred-close/'+oldDelivery;f.open.onclick();f.input.value='Mercado';f.pause();const old=f.form.onsubmit({preventDefault(){}});await tick();check(label+' old query pending',f.awaiting===2);
  f.deferClose();f.dlg.close();check(label+' old close queued and hidden',!f.dlg.open);f.open.onclick();check(label+' reopened clean',f.input.value===''&&f.status.textContent===initial);
  f.input.value='Nova';f.input.focus();f.unpause();const fresh=f.form.onsubmit({preventDefault(){}});
  if(oldDelivery==='after-new-results')await fresh;
  f.flushClose();check(label+' deferred old close preserves current term',f.input.value==='Nova');check(label+' focus retained',f.active==='input');check(label+' dialog still open',f.dlg.open);
  if(oldDelivery==='before-new-results')await fresh;
  check(label+' new results survive close',f.results.children[0]?.children[1]?.children[0]?.textContent==='Nova Fictícia');f.resume();await old;
  check(label+' old response ignored',f.results.children[0]?.children[1]?.children[0]?.textContent==='Nova Fictícia'&&f.results.children.length===1);check(label+' final status current',f.status.textContent.includes('Nova'));check(label+' submit enabled',!f.submit.disabled);
 }
 console.log(JSON.stringify({passed:passed.length,failed:failed.length,failures:failed},null,2));assert.equal(failed.length,0,'No stale query state on reopening search');
})().catch(e=>{console.error(e);process.exit(1)});
