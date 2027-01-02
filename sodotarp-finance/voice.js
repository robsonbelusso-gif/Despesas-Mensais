/* Ditado do navegador: sem API de transcrição contratada e sem salvar áudio. */
(function(root){
 'use strict';
 const units={zero:0,um:1,uma:1,dois:2,duas:2,tres:3,quatro:4,cinco:5,seis:6,sete:7,oito:8,nove:9,dez:10,onze:11,doze:12,treze:13,catorze:14,quatorze:14,quinze:15,dezesseis:16,dezessete:17,dezoito:18,dezenove:19,vinte:20,trinta:30,quarenta:40,cinquenta:50,sessenta:60,setenta:70,oitenta:80,noventa:90,cem:100,cento:100,duzentos:200,trezentos:300,quatrocentos:400,quinhentos:500,seiscentos:600,setecentos:700,oitocentos:800,novecentos:900};
 function wordsNumber(text){
  let total=0,part=0,found=false,last=Infinity,scaled=false;
  for(const token of text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().split(/\s+/)){
   if(token==='e')continue;
   if(token==='mil'){if(scaled||(found&&part===0))return null;total+=(part||1)*1000;part=0;last=Infinity;scaled=true;found=true;}
   else if(Object.hasOwn(units,token)){const value=units[token];if(last!==Infinity&&(value>=last||(last>=100&&value>=100)||(last<100&&value>=10)))return null;part+=value;last=value;found=true;}
   else return null;
  }
  return found?total+part:null;
 }
 // Recognize an additive cents clause even when dictation ends or inserts punctuation.
 function leadingCents(text){
  return String(text||'').match(/^[\s,.;:!?/–—-]*e\s+(.+?)\s+centavos?(?=$|[\s\p{P}])[\s,.;:!?/–—-]*(.*)$/iu);
 }
 function draft(text){
  let raw=String(text||'').trim().replace(/^(?:eu\s+)?(?:gastei|paguei|valor(?: de)?|foi)\s+/i,'');let amount,rest,hasDecimal=false;
  const numeric=raw.match(/^(?:r\$\s*)?(\d[\d.,]*)(?:\s*(?:reais|real))?\s*(.*)$/i);
  if(numeric){const token=numeric[1];if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(token)&&!/^\d+\.\d{1,2}$/.test(token))return null;hasDecimal=token.includes(',')||/^\d+\.\d{1,2}$/.test(token);amount=token.includes(',')?Number(token.replace(/\./g,'').replace(',','.')):/^\d{1,3}(\.\d{3})+$/.test(token)?Number(token.replace(/\./g,'')):Number(token);rest=numeric[2];}
  else{
   const verbal=raw.match(/^(.+?)\s+reais?\s+(.*)$/i);if(!verbal)return null;
   amount=wordsNumber(verbal[1]);if(amount==null)return null;rest=verbal[2];
  }
  const addition=leadingCents(rest);
  if(addition){
   if(hasDecimal)return null;
   const phrase=addition[1].trim(),cents=/^\d{1,2}$/.test(phrase)?Number(phrase):wordsNumber(phrase);
   if(cents==null||cents>99||leadingCents(addition[2]))return null;
   amount+=cents/100;rest=addition[2];
  }
  if(!Number.isFinite(amount)||amount<=0||amount>999999999)return null;
  rest=String(rest||'').replace(/^[\s,;:]+/,'').replace(/^(?:em|no|na|nos|nas)\s+/i,'').trim();let payment='';
  const method=rest.match(/\s+(?:via|por|em|no)\s+(pix|dinheiro|crédito|débito)[.!]?$/i);if(method){payment={pix:'Pix',dinheiro:'Dinheiro','crédito':'Crédito','débito':'Débito'}[method[1].toLowerCase()];rest=rest.slice(0,method.index).trim();}
  if(!rest||rest.length>200)return null;return {amount:Math.round(amount*100)/100,description:rest,payment};
 }
 function init(){
  root.FinanceQuickEntry?.init();
  const form=document.getElementById('gasto-form');if(!form||document.getElementById('finance-voice'))return;
  const panel=document.createElement('details');panel.id='finance-voice';panel.className='voice-panel';panel.innerHTML='<summary>Lançar por voz</summary><p class="muted">Diga, por exemplo: “gastei 45 reais no mercado”. O reconhecimento é fornecido pelo navegador, pode exigir internet e depender do provedor do aparelho. O Finance não salva o áudio. Confira o texto antes de preencher.</p><div class="actions"><button type="button" class="btn-ghost" data-dictate>Ditar gasto</button><button type="button" class="btn-ghost" data-stop hidden>Parar</button></div><label for="finance-voice-text">Texto entendido — você pode corrigir</label><textarea id="finance-voice-text" maxlength="600" rows="3" placeholder="45,90 mercado"></textarea><button type="button" class="btn-ghost" data-apply>Preencher lançamento</button><p role="status" class="muted"></p>';
  const slot=document.getElementById('launch-voice-slot');if(slot)slot.replaceWith(panel);else form.before(panel);const text=panel.querySelector('textarea'),status=panel.querySelector('[role=status]'),start=panel.querySelector('[data-dictate]'),stop=panel.querySelector('[data-stop]');
  const Speech=root.SpeechRecognition||root.webkitSpeechRecognition;let recognition,active=false;
  const finish=()=>{active=false;start.disabled=!Speech;stop.hidden=true;};
  if(!Speech){start.disabled=true;status.textContent='Este navegador não oferece ditado. Use o microfone do teclado do celular neste campo ou no Telegram.';}
  start.onclick=()=>{
   if(typeof appPronto!=='undefined'&&!appPronto){status.textContent='Aguarde o carregamento do app.';return;}
   if(active||!Speech)return;
   try{recognition=new Speech();recognition.lang='pt-BR';recognition.continuous=false;recognition.interimResults=false;recognition.maxAlternatives=1;
    recognition.onresult=e=>{text.value=e.results[0][0].transcript;status.textContent='Confira o texto. Preencher lançamento não salva a despesa.';};
    recognition.onerror=e=>{status.textContent=e.error==='not-allowed'?'Microfone não autorizado. Você pode usar o ditado do teclado ou digitar o texto.':'O ditado não ficou disponível. Use o microfone do teclado ou tente novamente.';finish();};
    recognition.onend=finish;recognition.start();active=true;start.disabled=true;stop.hidden=false;status.textContent='Ouvindo… toque em Parar para encerrar.';
   }catch{finish();status.textContent='Não foi possível iniciar o microfone. Use o ditado do teclado.';}
  };
  stop.onclick=()=>recognition?.stop();panel.addEventListener('toggle',()=>{if(!panel.open&&active)recognition?.stop();});root.addEventListener('pagehide',()=>recognition?.abort());document.addEventListener('visibilitychange',()=>{if(document.hidden&&active)recognition?.abort();});
  panel.querySelector('[data-apply]').onclick=()=>{
   if(typeof appPronto!=='undefined'&&!appPronto){status.textContent='Aguarde o carregamento do app.';return;}
   if(form._readOnlyManualExpense||document.querySelector('#gasto-form button[type=submit]')?.textContent.includes('edição')){status.textContent='O ditado é para novos lançamentos. Para esta edição, ajuste os campos diretamente.';return;}
   const result=draft(text.value);if(!result){status.textContent='Confira o valor e a descrição. Use “45,90 mercado” ou “1.234,56 mercado”, ou preencha manualmente.';return;}
   document.getElementById('f-valor').value=result.amount.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});document.getElementById('f-local').value=result.description;
   if(result.payment){const payment=document.getElementById('f-pagamento');payment.value=result.payment;payment.dispatchEvent(new Event('change',{bubbles:true}));}
   status.textContent='Formulário preenchido. Confira valor, descrição, data, categoria, pagamento e espaço antes de salvar.';
   document.getElementById('f-valor').dispatchEvent(new Event('input',{bubbles:true}));panel.open=false;document.getElementById('f-valor').focus();
  };
 }
 root.FinanceVoice={init,draft,wordsNumber};
})(window);

// Native launch assistant: only fills and reviews the existing editable expense form.
(function(root){
 'use strict';

// Review-only candidate: local input interpretation, no write path.
const KEYS = ['amountCents','merchant','categoryId','space','method','accountId'];
const SPACE = {pessoal:['pessoal','meu espaco pessoal'],casal:['casal','conjunto']};
const METHOD = {credito:['credito','cartao de credito'],debito:['debito','cartao de debito'],pix:['pix'],dinheiro:['dinheiro'],boleto:['boleto']};
const MAX_CENTS = 9999999999;
function norm(s) {
  return s.normalize('NFC').replace(/[^\u0000-\uFFFF]/gu,ch=>'\uFFFD'.repeat(ch.length)).replace(/[\uD800-\uDFFF]/g,'\uFFFD').split('').map(ch=>ch.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()).map(ch=>ch.length===1?ch:' ').join('');
}
const word = c => c !== undefined && /[\p{L}\p{N}_]/u.test(c);
function scans(text, phrase) {
  const a=norm(phrase).trim().split(/\s+/).filter(Boolean).map(x=>x.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&'));
  if(!a.length) return [];
  const pattern=new RegExp(a.join('\\s+'),'g');
  return Array.from(text.matchAll(pattern)).map(m=>({start:m.index,end:m.index+m[0].length})).filter(m=>!word(text[m.start-1])&&!word(text[m.end]));
}
function overlaps(a,b) { return a.start<b.end && b.start<a.end; }
function chooseNonNested(list) {
  return list.filter(a=>!list.some(b=>(b.start<=a.start&&b.end>=a.end)&&(b.end-b.start>a.end-a.start)));
}
function onlyUnique(list, key='value') {
  return [...new Set(list.map(x=>x[key]))];
}
function numeric(value) {
  const clean=value.replace(/\./g,'').replace(',','.');
  if(!/^\d+(?:\.\d{1,2})?$/.test(clean)) return null;
  const [w,f='']=clean.split('.');
  const cents=Number(w)*100+Number(f.padEnd(2,'0'));
  return Number.isSafeInteger(cents)&&cents>0&&cents<=MAX_CENTS?cents:null;
}
function amountMatches(t) {
  const out=[];
  const add=(re,convert) => {
    for(const m of t.matchAll(re)) {
      const start=m.index,end=start+m[0].length;
      if(word(t[start-1])||word(t[end])||t[start-1]==='.'||/\d/.test(t[end]??'')||t[end]==='.'&&/\d/.test(t[end+1]??'')||t[end]===','&&/\d/.test(t[end+1]??'')) continue;
      const signed=/[+-]\s*(?:r\$\s*)?$/u.test(t.slice(0,start));
      out.push({start,end,value:signed?null:convert(m)});
    }
  };
  add(/(?:r\$\s*)?(\d{1,9})\s*(?:(?:real|reais)\s+e\s+|com\s+)(\d+)(?:\s*centavos?)?/g,m=>/^\d{1,2}$/.test(m[2])?numeric(m[1]+','+m[2].padStart(2,'0')):null);
  add(/r\$\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)/g,m=>numeric(m[1]));
  add(/(\d{1,3}(?:\.\d{3})+,\d{1,2}|\d+,\d{1,2})(?:\s*(?:real|reais))?/g,m=>numeric(m[1]));
  add(/(\d+)\s*(?:real|reais)/g,m=>numeric(m[1]));
  add(/\d+,\d{3,}/g,()=>null);
  // An explicit currency marker must not disappear if another valid amount follows.
  // A malformed marked token is a conflicting value, even with a valid unmarked amount.
  for(const m of t.matchAll(/r\$/g)) {
    if(word(t[m.index-1]))continue;
    if(!out.some(x=>x.start===m.index&&x.end>m.index+2)) {
      const tail=t.slice(m.index+2).match(/^\s*[+-]?\s*[\d.,]*/)?.[0]??'';
      out.push({start:m.index,end:m.index+2+tail.length,value:null});
    }
  }
  if(/^\s*\d+\s*$/.test(t)) { const m=t.match(/\d+/); out.push({start:m.index,end:m.index+m[0].length,value:numeric(m[0])}); }
  return chooseNonNested(out);
}
function choiceMatches(t, choices) {
  const out=[];
  if(!Array.isArray(choices)) return out;
  for(const c of choices.slice(0,250)) {
    if(!c||typeof c.id!=='string'||!c.id||typeof c.label!=='string') continue;
    for(const label of [c.label,...(Array.isArray(c.aliases)?c.aliases.slice(0,20):[])]) {
      if(typeof label!=='string'||!label.trim()||label.length>80) continue;
      for(const m of scans(t,label))out.push({...m,value:c.id,choice:c});
    }
  }
  return chooseNonNested(out);
}
const fixedMatches=(t, map)=>chooseNonNested(Object.entries(map).flatMap(([value,p])=>p.flatMap(v=>scans(t,v).map(m=>({...m,value})))));
function extendCue(t,m,words) {
  const prefix=t.slice(Math.max(0,m.start-35),m.start);
  const match=prefix.match(new RegExp('(?:^|[^\\p{L}\\p{N}_])('+words+')(?:\\s*:\\s*|\\s+)','gu'));
  if(!match) return m;
  const re=new RegExp('(?:^|[^\\p{L}\\p{N}_])('+words+')(?:\\s*:\\s*|\\s+)$','u');
  const x=prefix.match(re);
  if(!x) return m;
  return {...m,start:m.start-x[0].length+(x[0].startsWith(x[1])?0:1)};
}
function isolatedSegment(t,m) {
  const left=t.slice(0,m.start),right=t.slice(m.end);
  return /(?:^|[,;\n])\s*$/.test(left)&&/^\s*(?:$|[,;\n])/.test(right);
}
function isExplicitField(t,m,cue) {
  return extendCue(t,m,cue).start!==m.start || isolatedSegment(t,m);
}
function parseQuickExpense(input,options={}) {
  const {categories=[],accounts=[],spaceLabels=[]}=options&&typeof options==='object'?options:{};
  const fields=Object.fromEntries(KEYS.map(k=>[k,null])), provenance={},issues=[], used=[];
  const result=()=>({fields,unresolved:KEYS.filter(k=>fields[k]===null),issues,provenance});
  if(typeof input!=='string'||input.length>500) {issues.push({field:'input',code:'invalid_input'});return result();}
  const raw=input.normalize('NFC'),t=norm(raw);
  const issue=(field,code)=>{if(!issues.some(x=>x.field===field&&x.code===code))issues.push({field,code});};
  // This module supports ordinary expense drafts only. Route timing/recurrence/installments to a separate native form.
  const recurrenceSegment=/(?:^|[,;\n])\s*(?:mensal|semanal|anual|diari[oa]|quinzenal|bimestral|trimestral|semestral)\s*(?=$|[,;\n])/u.test(t);
  const recurrencePhrase=/\b(?:tod[oa]\s+(?:mes|dia|semana|ano)|a cada\s+(?:mes|dia|semana|ano)|(?:recorrencia|periodicidade|repetir)\s*:?\s*(?:mensal|semanal|anual|diari[oa]|quinzenal|bimestral|trimestral|semestral))\b/u.test(t);
  if(recurrenceSegment||recurrencePhrase||/\b(?:parcelad[oa]s?|parcelas?|parcelamento|parcelar|\d+\s*x|\d+\s*vezes|(?:dia|data)\s*\d+|amanha|ontem|hoje|agendad[oa]s?|agendar|programad[oa]s?|programar|recorrentes?|mensalmente|semanalmente|vencimento|competencia|fatura|\d{1,2}\s+de\s+(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)|despesa\s+(?:fixa|variavel))\b|\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/u.test(t)) {
    issue('input','unsupported_conditional_data');return result();
  }
  function set(k,m,confidence='explicit',contiguous=true) { 
    fields[k]=m.value;provenance[k]={text:raw.slice(m.start,m.end),start:m.start,end:m.end,confidence};
    if(contiguous) used.push(m);
  }
  function available(list) {return list.filter(m=>!used.some(x=>overlaps(x,m)));}
  function resolve(k, list, confidence='explicit') {
    const choices=available(list);
    if(!choices.length) return;
    if(choices.some(m=>m.value===null)) {issue(k,'invalid_value');return;}
    if(choices.length!==1&&onlyUnique(choices).length!==1) {issue(k,'ambiguous');return;}
    if(k==='amountCents'&&chooseNonNested(choices).filter((m,i,a)=>a.findIndex(x=>x.start===m.start&&x.end===m.end)===i).length>1) {issue(k,'ambiguous');return;}
    set(k,choices[0],confidence); 
    for(const m of choices.slice(1)) used.push(m);
  }
  // Amounts with explicit monetary punctuation or words only; bare numbers embedded in phrases are intentionally unresolved.
  resolve('amountCents',amountMatches(t));
  // Account strings may themselves contain a payment/space word; shield recognized multiword names against accidental inference.
  const matchedAccounts=available(choiceMatches(t,accounts));
  const accountShield=matchedAccounts.filter(m=>t.slice(m.start,m.end).includes(' '));
  const notWithinAccount=m=>!accountShield.some(a=>a.start<=m.start&&a.end>=m.end);
  const explicitSpaceLabels=Array.isArray(spaceLabels)?choiceMatches(t,spaceLabels.filter(x=>x&&['pessoal','casal'].includes(x.id))):[];
  const spaceRaw=chooseNonNested([...fixedMatches(t,SPACE),...explicitSpaceLabels]).filter(notWithinAccount);
  const methodRaw=fixedMatches(t,METHOD).filter(notWithinAccount);
  const spaceCue='no espaco|na area|espaco|destino|lancamento';
  const methodCue='pagamento|forma de pagamento|forma|paguei no|paguei com|no cartao';
  const genitive=m=>/\b(?:do|da|dos|das|de)\s+$/u.test(t.slice(0,m.start));
  const adjacent=(m,n)=>{
    if(overlaps(m,n))return false;
    const gap=m.end<=n.start?t.slice(m.end,n.start):t.slice(n.end,m.start);
    return /^\s+$/u.test(gap);
  };
  function negative(m) {
    const lead=t.slice(0,m.start).match(/\b(?:nao|sem)(?:\s+(?:e|foi|no|na|em|com|de|do|da|sera|seria|use|usar|escolha|para|espaco|pagamento))*\s+$/u);
    return lead?{...m,start:m.start-lead[0].length}:null;
  }
  function collectField(key,rawMatches,otherMatches,cue) {
    const negatives=rawMatches.map(m=>negative(m)).filter(Boolean);
    const accepted=rawMatches.filter(m=>{
      if(negative(m))return false;
      const explicit=extendCue(t,m,cue).start!==m.start;
      if(explicit)return true;
      if(genitive(m))return false;
      if(key==='space'&&t.slice(m.start,m.end)==='conjunto')return false;
      if(isolatedSegment(t,m))return true;
      // In continuous dictation, accept only when adjacent to another known field or account.
      // Exclude genitive usages and generic "conjunto" from neighboring evidence, too.
      const neighbor=[...otherMatches,...rawMatches].find(n=>!genitive(n)&&(!negative(n)||otherMatches.includes(n))&&!(t.slice(n.start,n.end)==='conjunto')&&adjacent(m,n));
      if(neighbor)return true;
      return matchedAccounts.some(n=>adjacent(m,n));
    }).map(m=>extendCue(t,m,cue));
    if(negatives.length) {
      issue(key,'negated_mention');
      [...negatives,...accepted].forEach(m=>used.push(m));
      return [];
    }
    return accepted;
  }
  const spaces=collectField('space',spaceRaw,methodRaw,spaceCue);
  const methods=collectField('method',methodRaw,spaceRaw,methodCue);
  resolve('space',spaces);
  resolve('method',methods);
  // Choice lists are supplied by the caller, not learned from utterances. This function cannot validate entitlement.
  const availAccounts=available(matchedAccounts).filter(m=>typeof m.choice.space==='string'&&typeof m.choice.method==='string');
  const compatible=availAccounts.filter(m=>(!fields.space||m.choice.space===fields.space)&&(!fields.method||m.choice.method===fields.method));
  // Identical exact spans are alternative interpretations of one mention (e.g. one bank label on two cards).
  // A separate mention cannot disappear just because a different one is compatible.
  const mentionSpans=[...new Set(available(matchedAccounts).map(m=>m.start+':'+m.end))];
  if(mentionSpans.some(span=>!compatible.some(m=>m.start+':'+m.end===span)))issue('accountId','incompatible_choice');
  else if(compatible.length&&(!fields.space||!fields.method)) {
    // Retain the label as a candidate but never assign an account ID without explicit workspace and method.
    issue('accountId','needs_space_and_method');
    provenance.accountId={confidence:'candidate',text:raw.slice(compatible[0].start,compatible[0].end),start:compatible[0].start,end:compatible[0].end,candidateIds:onlyUnique(compatible).slice(0,10)};
    compatible.forEach(m=>used.push(m));
  } else resolve('accountId',compatible.map(m=>extendCue(t,m,'banco|conta|cartao')));
  // Category words may also be part of a merchant. Require an explicit label or an isolated phrase segment.
  const catMatches=available(choiceMatches(t,categories));
  const explicitCats=catMatches.filter(m=>isExplicitField(t,m,'categoria|tipo de gasto')).map(m=>extendCue(t,m,'categoria|tipo de gasto'));
  resolve('categoryId',explicitCats);
  if(!fields.categoryId&&catMatches.length&&!explicitCats.length) {
    issue('categoryId','unconfirmed_merchant_overlap');
    const m=catMatches[0];provenance.categoryId={confidence:'candidate',text:raw.slice(m.start,m.end),start:m.start,end:m.end,candidateIds:onlyUnique(catMatches).slice(0,10)};
  }
  // Check unresolved explicit metadata even if a known choice was already selected.
  // An unknown second mention invalidates the affected field rather than becoming merchant text.
  const chars=raw.split('');
  for(const m of used)for(let i=m.start;i<m.end;i++)chars[i]=' ';
  let merchant=chars.join('').replace(/^[\s,;:.-]+|[\s,;:.-]+$/g,'').replace(/\s+/g,' ');
  merchant=merchant.replace(/^(?:estabelecimento|local|loja)\s*:\s*/i,'').trim();
  merchant=merchant.replace(/^(?:no|na|em|gastei em)\s+/i,'').trim();
  const leftover=norm(merchant);
  const unknown=(field,re)=>{
    if(re.test(leftover)&&!issues.some(x=>x.field===field&&['ambiguous','incompatible_choice'].includes(x.code))) {
      fields[field]=null;delete provenance[field];issue(field,'unknown_choice');
    }
  };
  unknown('categoryId',/\b(?:categoria|tipo de gasto)\b/i);
  unknown('accountId',/\b(?:cartao|conta|banco)\b/i);
  unknown('space',/\b(?:espaco|destino)\b/i);
  unknown('method',/\b(?:pagamento|forma de pagamento)\b/i);
  if(fields.accountId&&(!fields.space||!fields.method)){fields.accountId=null;delete provenance.accountId;issue('accountId','needs_space_and_method');}
  const conflict=issues.some(i=>['ambiguous','incompatible_choice','invalid_value','unknown_choice'].includes(i.code));
  if(merchant&&merchant.length<=120&&!/^\d+$/.test(merchant)&&/[\p{L}]/u.test(merchant)&&!conflict) {
    fields.merchant=merchant;provenance.merchant={confidence:'candidate',text:merchant,start:null,end:null};
  }
  if(!fields.amountCents&&!issues.some(i=>i.field==='amountCents'))issue('amountCents','needs_explicit_amount');
  return result();
}

 const METHOD_LABEL={credito:'Crédito',debito:'Débito',pix:'Pix',dinheiro:'Dinheiro'};
 const SPACE_LABEL={pessoal:'Pessoal',casal:'Casal'};
 const FIELD_LABEL={amountCents:'valor',merchant:'local',categoryId:'categoria',space:'espaço',method:'forma de pagamento',accountId:'cartão/conta'};
 const BLOCK=new Set(['ambiguous','invalid_value','incompatible_choice','unknown_choice','negated_mention']);
 const $=id=>document.getElementById(id);
 const choices=select=>Array.from(select?.options||[]).filter(o=>o.value&&!o.disabled).map(o=>o.value);
 function scope(){
  if(typeof appPronto==='undefined'||!appPronto||typeof atualizando==='undefined'||atualizando||typeof HAS_STORE==='undefined'||!HAS_STORE||typeof Store==='undefined')return null;
  const type=Store.space?.tipo,workspace=Store.space?.workspaceId;
  if(!SPACE_LABEL[type]||type!==spaceTipo||!workspace)return null;
  if(typeof Auth!=='undefined'&&Auth.isEnabled()&&(!Store.uid||!Store._isRemote()))return null;
  return {type,workspace,uid:Store.uid||null};
 }
 const sameScope=(a,b)=>Boolean(a&&b&&a.type===b.type&&a.workspace===b.workspace&&a.uid===b.uid);
 function init(){
  const form=$('gasto-form'),panel=$('lancamento-rapido'),phrase=$('quick-native-phrase'),apply=$('quick-native-apply'),review=$('quick-native-review'),status=$('quick-native-status');
  if(!form||!panel||!phrase||!apply||!review||!status||panel.dataset.wired)return;
  panel.dataset.wired='1';
  const params=new URLSearchParams(location.search);
  // Do not alter the original edit or repeat draft; existing features remain unchanged.
  if(params.has('edit')||params.has('repetir'))return;
  panel.hidden=false;
  const goHash=()=>{if(location.hash==='#lancamento-rapido')panel.open=true;};goHash();root.addEventListener('hashchange',goHash);
  const method=$('f-pagamento'),card=$('f-cartao'),cat=$('f-categoria'),amount=$('f-valor'),merchant=$('f-local');
  const submit=form.querySelector('button[type=submit]');
  if(!method||!card||!cat||!amount||!merchant||!submit){panel.hidden=true;return;}
  const lockedBase=()=>form._readOnlyManualExpense||form._manualExpenseEdit||form.dataset.repeatSource||submit.disabled;
  const locked=()=>lockedBase()||$('f-interna')?.checked;
  let draftScope=null,reviewRequired=false,scopeEpoch=0,guardMessage='';
  const mustReview=()=>Boolean(draftScope&&(reviewRequired||!sameScope(draftScope,scope())));
  const guardText=()=>{
   const current=scope();
   return current
    ?'O espaço foi trocado desde que o rascunho rápido foi preparado no '+SPACE_LABEL[draftScope.type]+'. Confira valor, local, categoria, pessoa, pagamento e cartão no destino atual ('+SPACE_LABEL[current.type]+'). Para lançar neste espaço, confirme o destino abaixo ou reaplique uma frase que o indique explicitamente.'
    :'O espaço está sendo alterado. Aguarde e confira o destino antes de lançar.';
  };
  const refreshReview=(updateStatus=true)=>{
   const current=scope(),pending=mustReview();
   review.hidden=!pending;review.disabled=!current||Boolean(lockedBase())||apply.disabled;
   if(!pending)return;
   review.textContent=current?'Confirmar destino '+SPACE_LABEL[current.type]:'Aguardar espaço';
   if(updateStatus)status.textContent=guardText();panel.open=true;
  };
  const tell=message=>{if(mustReview()){refreshReview(false);status.textContent=message+' '+guardText();}else status.textContent=message;};
  const clearGuardMessage=()=>{const output=$('form-msg');if(output&&guardMessage&&output.textContent===guardMessage)output.textContent='';guardMessage='';};
  const acceptCurrentScope=current=>{draftScope=current;reviewRequired=false;clearGuardMessage();review.hidden=true;review.disabled=false;};
  form.addEventListener('reset',()=>{draftScope=null;reviewRequired=false;scopeEpoch++;clearGuardMessage();review.hidden=true;review.disabled=false;phrase.value='';status.textContent='';panel.open=false;});
  // Native header and native expense-space selector both use this existing button.
  // Detect every accepted switch attempt, even a switch out and back while an async parse is waiting.
  document.addEventListener('click',event=>{
   const target=event.target instanceof Element?event.target.closest('button[data-espaco]'):null;
   const current=scope();
   if(!target||target.disabled||target.hidden||!current||!SPACE_LABEL[target.dataset.espaco]||target.dataset.espaco===current.type)return;
   scopeEpoch++;
   if(draftScope){reviewRequired=true;refreshReview();review.disabled=true;}
  },true);
  const main=document.querySelector('main');
  if(main)new MutationObserver(()=>{
   const current=scope();
   if(draftScope&&current&&!sameScope(draftScope,current))reviewRequired=true;
   if(draftScope)refreshReview();
  }).observe(main,{attributes:true,attributeFilter:['aria-busy']});
  // Guard the existing native submit before its writer callback. Manual-only drafts are unaffected.
  form.addEventListener('submit',event=>{
   if(!mustReview())return;
   event.preventDefault();event.stopImmediatePropagation();
   refreshReview();
   guardMessage='O destino do lançamento rápido mudou. Confirme o espaço atual no Lançamento rápido antes de lançar.';
   const output=$('form-msg');if(output)output.textContent=guardMessage;
   if(!review.disabled)review.focus();
  },true);
  review.addEventListener('click',()=>{
   const current=scope();
   if(!mustReview()||!current||lockedBase()||apply.disabled){refreshReview();return;}
   acceptCurrentScope(current);
   status.textContent='Destino revisado: '+SPACE_LABEL[current.type]+'. Confira todos os campos no formulário (inclusive pessoa, cartão e fatura) e use Lançar gasto para confirmar. A frase anterior não será reaplicada. Ainda não foi salvo.';
  });
  phrase.addEventListener('input',()=>{if(!apply.disabled)tell('Frase alterada. Pressione Preencher para conferir.');});
  const markEdited=()=>{if(mustReview())refreshReview();else if(!apply.disabled&&phrase.value.trim())tell('Formulário alterado após a frase. Confira os dados antes de lançar.');};
  form.addEventListener('input',markEdited);form.addEventListener('change',markEdited);
  const originalValues=()=>[amount.value,merchant.value,cat.value,method.value,card.value,$('f-data')?.value,$('f-pessoa')?.value,$('f-fatura-confirmada')?.value].join('\u0000');
  apply.addEventListener('click',async()=>{
   const initial=scope(),raw=phrase.value,initialFields=originalValues(),initialEpoch=scopeEpoch;
   if(!initial||locked()){tell('O lançamento rápido está indisponível agora. Aguarde o Finance carregar ou use o formulário normal.');return;}
   if(!raw.trim()||raw.length>500){tell('Digite ou dite uma frase de até 500 caracteres.');return;}
   if(/\b(?:boleto|transfer[eê]ncias?|transferir)\b/iu.test(raw)){
    tell('Boleto ou menção a transferência precisa de conferência no formulário próprio. Nenhum campo foi preenchido.');return;
   }
   apply.disabled=true;
   try{
    const stable=()=>initialEpoch===scopeEpoch&&sameScope(initial,scope())&&!locked()&&raw===phrase.value&&initialFields===originalValues();
    // Only the native current-space policy and native list may supply account labels.
    // No alternate read path, new writer, workspace guess or account lookup by free text.
    let policy=entryCardPolicySnapshot();
    const deadline=Date.now()+3500;
    if(policy.mode==='pending')tell('Conferindo as opções do espaço atual…');
    while(policy.mode==='pending'&&Date.now()<deadline){await new Promise(settle=>setTimeout(settle,30));if(!stable()){tell('O formulário mudou. Confira e pressione Preencher novamente.');return;}policy=entryCardPolicySnapshot();}
    if(!stable()){tell('O formulário mudou. Confira e pressione Preencher novamente.');return;}
    if(!['legacy','restricted'].includes(policy.mode)){tell('Ainda não consegui conferir os cartões deste espaço. Tente novamente pela forma de pagamento do formulário normal. Nenhum campo foi preenchido.');return;}
    const nativeCards=entryCardsInCurrentSpace().filter(c=>entryCardByLabel(c.nome)===c&&entryCardForPolicy(policy,c));
    const accounts=nativeCards.flatMap(c=>['credito','debito'].map(m=>({id:m+'|'+String(c.id||c.nome),label:c.nome,space:initial.type,method:m,aliases:typeof c.banco==='string'&&c.banco.trim()?[c.banco,...(/\s+bank$/i.test(c.banco)?[c.banco.replace(/\s+bank$/i,'')]:[])]:[]})));
    const categories=choices(cat).map(label=>({id:label,label,aliases:label.includes('/')?label.split('/').map(x=>x.trim()).filter(Boolean):[]}));
    const personOptions=choices($('f-pessoa'));
    const spaceLabels=initial.type==='pessoal'&&personOptions.length===1
     ?[{id:'pessoal',label:'Pessoal '+personOptions[0]}]:[];
    const result=parseQuickExpense(raw,{categories,accounts,spaceLabels});const f=result.fields;
    if(result.issues.some(i=>i.field==='input')||f.method==='boleto'){
     tell('Datas, parcelas, despesas programadas e boleto precisam do formulário próprio. Nenhum campo foi preenchido.');return;
    }
    // Explicitly requested different destination: require the native space switch and reparse there.
    // This avoids looking up other-space accounts or carrying suggestions across a scope switch.
    if(f.space&&f.space!==initial.type){tell('A frase indica '+SPACE_LABEL[f.space]+'. Troque para esse espaço no seletor do Finance, se disponível, e pressione Preencher novamente. Nenhum campo foi preenchido.');return;}
    const conflicts=result.issues.filter(i=>BLOCK.has(i.code));
    if(conflicts.length){tell('Revise na frase: '+[...new Set(conflicts.map(i=>FIELD_LABEL[i.field]||'informações'))].join(', ')+'. Nenhum campo foi preenchido.');return;}
    if(mustReview()&&f.space!==initial.type){tell('Indique explicitamente o espaço atual na frase ou confirme o destino pelo botão. Nenhum campo foi preenchido.');return;}
    const saved=[],existing=[];
    // Bind before the first possible mutation, not at successful completion.
    // If native synchronization throws midway, partially applied fields remain scope-bound.
    // Keep an earlier stale binding/latch in place until explicit successful review.
    const bindBeforeMutation=()=>{if(!draftScope)draftScope=initial;};
    const set=(node,val,label,change=false)=>{
     if(val==null||val==='')return false;
     if(node.value&&node.value!==val){existing.push(label);return false;}
     if(node.value===val)return true;
     if(node.disabled)return false;
     bindBeforeMutation();
     node.value=val;
     if(node.value!==val)return false;
     if(change)node.dispatchEvent(new Event('change',{bubbles:true}));
     else node.dispatchEvent(new Event('input',{bubbles:true}));
     saved.push(label);return true;
    };
    if(Number.isSafeInteger(f.amountCents)&&f.amountCents>0)set(amount,Math.floor(f.amountCents/100)+','+String(f.amountCents%100).padStart(2,'0'),'valor');
    if(typeof f.merchant==='string'&&f.merchant.trim().length<=80)set(merchant,f.merchant.trim(),'local');
    if(choices(cat).includes(f.categoryId))set(cat,f.categoryId,'categoria',true);
    if(choices(method).includes(METHOD_LABEL[f.method])){
     // Call the same native option synchronization, without triggering a redundant policy read.
     if(!method.value||method.value===METHOD_LABEL[f.method]){
      bindBeforeMutation();
      if(!method.value){method.value=METHOD_LABEL[f.method];saved.push('forma de pagamento');}
      syncManualExpenseChoices();
     }else existing.push('forma de pagamento');
    }
    const a=accounts.find(x=>x.id===f.accountId&&x.space===initial.type&&METHOD_LABEL[x.method]===method.value);
    if(a&&choices(card).includes(a.label)&&!card.disabled)set(card,a.label,'cartão/conta',true);
    const missing=[];
    if(!amount.value)missing.push('valor');if(!merchant.value.trim())missing.push('local');if(!cat.value)missing.push('categoria');if(!method.value)missing.push('forma de pagamento');
    if(method.value==='Crédito'&&!card.value)missing.push('cartão');
    if(result.issues.some(i=>i.field==='accountId')&&!card.value&&!missing.includes('cartão'))missing.push('cartão/conta (se aplicável)');
    if(saved.length||draftScope)acceptCurrentScope(initial);
    const segments=[];if(saved.length)segments.push('Preenchi '+saved.join(', ')+'.');else segments.push('Nenhum novo campo preenchido.');
    if(existing.length)segments.push('Mantive os campos já preenchidos; revise '+[...new Set(existing)].join(', ')+'.');
    if(missing.length)segments.push('Falta conferir: '+missing.join(', ')+'.');
    segments.push('Destino atual: '+SPACE_LABEL[initial.type]+'. Confira todos os dados (incluindo data, pessoa e fatura) e use Lançar gasto para confirmar. Ainda não foi salvo.');
    tell(segments.join(' '));
   }catch{tell('Não consegui preparar a frase. Confira os dados do formulário; o lançamento rápido não salva nenhuma despesa.');}
   finally{apply.disabled=false;if(mustReview())refreshReview(false);}
  });
 }
 root.FinanceQuickEntry={init};
})(window);
