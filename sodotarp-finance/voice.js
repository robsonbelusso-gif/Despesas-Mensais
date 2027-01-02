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
  if(root.FinanceQuickEntry?.init())return;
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
const SMALL_WORDS={zero:0,um:1,uma:1,dois:2,duas:2,tres:3,quatro:4,cinco:5,seis:6,sete:7,oito:8,nove:9,dez:10,onze:11,doze:12,treze:13,catorze:14,quatorze:14,quinze:15,dezesseis:16,dezasseis:16,dezessete:17,dezassete:17,dezoito:18,dezenove:19,dezanove:19};
const TENS_WORDS={vinte:20,trinta:30,quarenta:40,cinquenta:50,sessenta:60,setenta:70,oitenta:80,noventa:90};
const HUNDRED_WORDS={cem:100,cento:100,duzentos:200,duzentas:200,trezentos:300,trezentas:300,quatrocentos:400,quatrocentas:400,quinhentos:500,quinhentas:500,seiscentos:600,seiscentas:600,setecentos:700,setecentas:700,oitocentos:800,oitocentas:800,novecentos:900,novecentas:900};
const NUMBER_WORD_RE='(?:'+[...Object.keys(SMALL_WORDS),...Object.keys(TENS_WORDS),...Object.keys(HUNDRED_WORDS),'mil','milhao','milhoes','bilhao','bilhoes','e'].sort((a,b)=>b.length-a.length).join('|')+')';
function verbalGroup(parts){
  if(!parts.length)return null;
  const first=parts[0];
  if(Object.hasOwn(HUNDRED_WORDS,first)){
    if(parts.length===1)return first==='cento'?null:HUNDRED_WORDS[first];
    if(first==='cem'||parts[1]!=='e')return null;
    const rest=verbalGroup(parts.slice(2));
    return rest!==null&&rest>0&&rest<100?HUNDRED_WORDS[first]+rest:null;
  }
  if(Object.hasOwn(TENS_WORDS,first)){
    if(parts.length===1)return TENS_WORDS[first];
    const unit=SMALL_WORDS[parts[2]];
    return parts.length===3&&parts[1]==='e'&&Object.hasOwn(SMALL_WORDS,parts[2])&&unit>0&&unit<10?TENS_WORDS[first]+unit:null;
  }
  return parts.length===1&&Object.hasOwn(SMALL_WORDS,first)?SMALL_WORDS[first]:null;
}
function verbalInteger(text){
  if(/^\d{1,9}$/.test(text))return Number(text);
  let tokens=text.trim().split(/\s+/),sum=0,lastScale=Infinity,start=0;
  if(!tokens.length||tokens.length>32||tokens[0]==='e')return null;
  for(let i=0;i<tokens.length;i++){
    const scale=tokens[i]==='mil'?1000:['milhao','milhoes'].includes(tokens[i])?1000000:0;
    if(!scale)continue;
    if(scale>=lastScale)return null;
    const group=tokens.slice(start,i);
    if(start&&group[0]==='e')group.shift();
    const n=group.length?verbalGroup(group):i===0&&scale===1000?1:null;
    if(n===null||n<=0||n>=1000)return null;
    sum+=n*scale;lastScale=scale;start=i+1;
  }
  if(start<tokens.length){
    const group=tokens.slice(start);
    if(start&&group[0]==='e')group.shift();
    const rest=verbalGroup(group);
    if(rest===null||(start&&rest===0))return null;sum+=rest;
  }else if(!sum)return null;
  return Number.isSafeInteger(sum)?sum:null;
}
function verbalCents(reais,centavos=0){
  if(!Number.isSafeInteger(reais)||!Number.isSafeInteger(centavos)||reais<0||centavos<0||centavos>99)return null;
  const result=reais*100+centavos;
  return result>0&&result<=MAX_CENTS?result:null;
}
// A spoken decimal after "vírgula" has one or two decimal digits, not
// an independent amount. Reject longer/unclear forms instead of a suffix.
function spokenDecimalFraction(text){
  if(/^\d+$/.test(text))return /^\d{1,2}$/.test(text)?(text.length===1?Number(text)*10:Number(text)):null;
  const parts=text.trim().split(/\s+/);
  if(parts.length===2&&parts.every(x=>Object.hasOwn(SMALL_WORDS,x)&&SMALL_WORDS[x]<10))
    return SMALL_WORDS[parts[0]]*10+SMALL_WORDS[parts[1]];
  const n=verbalInteger(text);
  return n!==null&&n>=0&&n<=99?(n<10?n*10:n):null;
}
// Money units delimit spelled amounts; bare number words in merchant names stay untouched.
// Explicit cents clauses are consumed with their amount (or rejected as malformed).
// Do not let a match that starts inside a word consume the following real
// price. In "gasto de dez reais", the trailing e in de is not a number word.
// Restart the global search at the next character after rejecting that start.
function* monetaryWordMatches(t,re){
  let m;
  while((m=re.exec(t))!==null){
    if(word(t[m.index-1])){re.lastIndex=m.index+1;continue;}
    yield m;
  }
}
function verbalMoneyMatches(t){
  const out=[];
  const run=NUMBER_WORD_RE+'(?:\\s+'+NUMBER_WORD_RE+')*';
  const token='(?:\\d+|'+run+')';
  const add=(start,end,value)=>{
    if(word(t[start-1])||word(t[end]))return;
    const signed=/(?:[+−-]\s*|\b(?:menos|negativ[oa]|nao(?:\s+foi)?|sem)\s+)(?:r\$\s*)?$/u.test(t.slice(0,start));
    out.push({start,end,value:signed?null:value});
  };
  // "vírgula" expresses decimal digits; "ponto" can denote a different
  // convention and stays unresolved. Consume the *whole* expression either way.
  const decimalRe=new RegExp('(?:r\\$\\s*)?('+token+')\\s+(virgula|ponto)\\s+('+token+')\\s+rea(?:l|is)\\b','gu');
  for(const m of monetaryWordMatches(t,decimalRe)){
    let start=m.index,base=m[1];
    if(base.startsWith('e ')){start+=m[0].indexOf(base)+2;base=base.slice(2);}
    const val=m[2]==='virgula'&&!mixedTailAmbiguous(t.slice(m.index+m[0].length))?verbalCents(verbalInteger(base),spokenDecimalFraction(m[3])):null;
    add(start,m.index+m[0].length,val);
  }
  const baseRe=new RegExp('(?:r\\$\\s*)?('+token+')\\s+rea(?:l|is)\\b','gu');
  for(const m of monetaryWordMatches(t,baseRe)){
    let start=m.index,end=start+m[0].length,base=m[1];
    if(word(t[start-1]))continue;
    // Conjunction before an otherwise complete amount (e.g. "loja e um real").
    if(base.startsWith('e ')){start+=m[0].indexOf(base)+2;base=base.slice(2);}
    const reais=verbalInteger(base),tail=t.slice(end);
    const extra=tail.match(new RegExp('^[\\s,.;:]*e\\s+('+token+')\\s+centavos?\\b','u'));
    if(extra){add(start,end+extra[0].length,mixedTailAmbiguous(tail.slice(extra[0].length))?null:verbalCents(reais,verbalInteger(extra[1])));continue;}
    // Without an explicit centavos unit, "25 reais com cinquenta no
    // mercado" may be a dictated decimal or another meaning. Do not
    // silently use the whole-real prefix or put the number in the merchant.
    const unclearWith=tail.match(new RegExp('^\\s+com\\s+('+token+')(?=\\s+(?:no|na|nos|nas|em)\\s+\\S)','u'));
    const clearAmountStart=/^\s*(?:(?:(?:eu\s+)?(?:gastei|paguei|comprei|foi)|(?:gasto|despesa|compra)\s+de)\s+)?$/u.test(t.slice(0,start));
    if(unclearWith&&clearAmountStart){out.push({start,end:end+unclearWith[0].length,value:null,ambiguousWith:true});continue;}
    const half=tail.match(/^[\s,.;:]*e\s+(?:meio|meia|metade)(?:\s+(?:de\s+)?(?:centavos?|rea(?:l|is)))?\b/u);
    if(half){add(start,end+half[0].length,null);continue;}
    // A cents-looking clause with missing/malformed unit is never a merchant suffix.
    const suspect=tail.match(new RegExp('^[\\s,.;:]*e\\s+('+token+')(?:\\s+centavos?)?','u'));
    if(suspect){if(/^\d+$/.test(base)&&/^\d{1,2}$/.test(suspect[1]))continue;add(start,end+suspect[0].length,/^\d{2}$/.test(suspect[1])&&!mixedTailAmbiguous(tail.slice(suspect[0].length))?verbalCents(reais,Number(suspect[1])):null);continue;}
    // Numeric-only integer reais already covered by the original parser.
    if(!/^\d+$/.test(base))add(start,end,verbalCents(reais));
  }
  const centsRe=new RegExp('(?:r\\$\\s*)?('+token+')\\s+centavos?\\b','gu');
  for(const m of monetaryWordMatches(t,centsRe)){
    let start=m.index,end=start+m[0].length,base=m[1];
    if(base.startsWith('e ')){start+=m[0].indexOf(base)+2;base=base.slice(2);}
    add(start,end,verbalCents(0,verbalInteger(base)));
  }
  // "setenta e nove com oitenta e um" and mixed digits/words. Existing digit-only pattern remains authoritative.
  const comRe=new RegExp('(?:r\\$\\s*)?('+token+')\\s+com\\s+('+token+')(?:\\s+centavos?)?','gu');
  for(const m of monetaryWordMatches(t,comRe)){
    if(/^\d+$/.test(m[1])&&/^\d+$/.test(m[2]))continue;
    let start=m.index,base=m[1];
    if(base.startsWith('e ')){start+=m[0].indexOf(base)+2;base=base.slice(2);}
    add(start,m.index+m[0].length,verbalCents(verbalInteger(base),verbalInteger(m[2])));
  }
  return out;
}

// Guard any remaining valid-looking suffix preceded by a joined number.
// A valid complete monetary expression already containing the suffix is
// authoritative; otherwise do not turn "25 e mais três reais" into R$3.
function joinedAmountGuards(t,matches){
  const bad=[];
  const token='(?:\\d+(?:[.,]\\d+)?|'+NUMBER_WORD_RE+')';
  const joined=new RegExp('(^|[^\\p{L}\\p{N}_])('+token+')\\s+(?:(?:e\\s+)?(?:mais|menos|ou|virgula|ponto|com)|e)\\s*$','u');
  const bareDecimal=/\b(?:virgula|ponto)\s*$/u;
  const adjacentNumber=new RegExp('(^|[^\\p{L}\\p{N}_])('+token+')\\s*$','u');
  for(const m of matches){
    if(matches.some(other=>other!==m&&other.start<=m.start&&other.end>=m.end&&(other.end-other.start>m.end-m.start)))continue;
    const prefix=t.slice(0,m.start);
    const orphanCents=prefix.match(/\b(?:rea(?:l|is)|reis)[\s,.;:]*e\s*$/u);
    if(orphanCents&&/centavos?$/u.test(t.slice(m.start,m.end))){bad.push({start:orphanCents.index,end:m.end,value:null});continue;}
    const j=prefix.match(joined),d=prefix.match(bareDecimal),adjacent=prefix.match(adjacentNumber);
    if(j){
      const start=j.index+j[1].length,tokenEnd=start+j[2].length;
      // Two already complete explicit prices remain the original ambiguous-
      // amounts case, not malformed spoken syntax.
      const otherComplete=matches.some(x=>x!==m&&x.value!==null&&x.start<=start&&x.end>=tokenEnd&&x.end<=m.start);
      if(!otherComplete)bad.push({start,end:m.end,value:null});
    }
    else if(d)bad.push({start:d.index,end:m.end,value:null});
    else if(adjacent&&adjacent[2]!=='e'){
      const start=adjacent.index+adjacent[1].length,tokenEnd=start+adjacent[2].length;
      const otherComplete=matches.some(x=>x!==m&&x.value!==null&&x.start<=start&&x.end>=tokenEnd&&x.end<=m.start);
      if(!otherComplete)bad.push({start,end:m.end,value:null});
    }
    const tail=t.slice(m.end);
    // An explicit but malformed additional cents clause must not leave
    // a valid whole-real prefix behind, even if the unknown word isn't numeric.
    if(/rea(?:l|is)\s*$/u.test(t.slice(m.start,m.end))){
      const extra=tail.match(/^[\s,.;:]*e\s+[^,;.!?]{1,64}\bcentavos?\b/u);
      if(extra)bad.push({start:m.start,end:m.end+extra[0].length,value:null});
    }
  }
  return bad;
}
// Keyboard/browser dictation may mix an amount in words and digits:
// "um e 66" is R$1,66, "1 e sessenta e seis" is R$1,66. Without a
// currency unit, only accept the mixed expression at a clear amount position,
// not a number embedded in an establishment name or an ordinary cardinal.
function mixedTailAmbiguous(tail){
  return /^\s+(?:unidades?|itens?|pacotes?|pecas?|quilos?|kg|gramas?|mg|g|litros?|mililitros?|ml|km|metros?|centimetros?|cm|mm|horas?|minutos?|segundos?|pessoas?|vezes|centavos?|por cento|e\s+(?:mais|menos|meio|meia|\d+))\b/u.test(tail)||
    new RegExp('^\\s+(?:e|mais|menos|ou)\\s+(?:\\d+|'+NUMBER_WORD_RE+')\\b','u').test(tail)||
    new RegExp('^\\s*[+−*/÷×-]\\s*(?:\\d+|'+NUMBER_WORD_RE+')\\b','u').test(tail)||/^\s*%/u.test(tail);
}
function mixedDictationMatches(t){
  const run=NUMBER_WORD_RE+'(?:\\s+'+NUMBER_WORD_RE+')*';
  const wordBase=run;
  const mixed=new RegExp('(?:(?:valor\\s*:?\\s+)?r\\$\\s*|valor\\s*:?\\s+)?(?:('+wordBase+')\\s+e\\s+(\\d+)|(\\d+)\\s+e\\s+('+run+'))(?:\\s+rea(?:l|is)\\b)?','gu');
  const out=[];
  for(const m of monetaryWordMatches(t,mixed)){
    const start=m.index,end=start+m[0].length;
    if(word(t[start-1])||word(t[end])||/[.,]\d/u.test(t.slice(end,end+2)))continue;
    const lead=t.slice(0,start);
    const clearPosition=/^\s*(?:(?:(?:eu\s+)?(?:gastei|paguei|comprei|foi)|(?:gasto|despesa|compra)\s+de)\s+)?$/u.test(lead)||/[,;\n]\s*$/u.test(lead);
    const signed=/(?:[+−-]\s*|\b(?:menos|negativ[oa]|nao(?:\s+foi)?|sem)\s+)$/u.test(lead);
    const explicitUnit=/\brea(?:l|is)$/u.test(m[0])||/^r\$/u.test(m[0]);
    if(!clearPosition&&!explicitUnit&&!signed)continue;
    const reais=verbalInteger(m[1]||m[3]),cents=verbalInteger(m[2]||m[4]);
    // Two actual digit places or unambiguous 10–99 verbal cents. Bare
    // "vinte e 5" can simply be 25; do not guess. More than two digits
    // and units/quantities following a mixed expression are not a price.
    const exactFraction=m[2]?/^\d{2}$/u.test(m[2]):cents!==null&&cents>=10&&cents<=99;
    const tail=t.slice(end);
    const quantity=mixedTailAmbiguous(tail);
    out.push({start,end,value:exactFraction&&!quantity&&!signed?verbalCents(reais,cents):null});
  }
  return out;
}
// A spoken comma is decimal evidence even without the unit "reais", but
// only at a clear monetary position (start, explicit label/marker, or
// separated clause). Whole-spoken cardinal numbers remain unsupported.
function spokenCommaMatches(t){
  const run=NUMBER_WORD_RE+'(?:\\s+'+NUMBER_WORD_RE+')*';
  const token='(?:\\d+|'+run+')';
  const re=new RegExp('(?:(?:valor\\s*:?\\s+)?r\\$\\s*|valor\\s*:?\\s+)?('+token+')\\s+(virgula|ponto)\\s+('+token+')(?:\\s+rea(?:l|is)\\b)?','gu');
  const out=[];
  for(const m of monetaryWordMatches(t,re)){
    const start=m.index,end=start+m[0].length;
    if(word(t[start-1])||word(t[end]))continue;
    // The older explicit-unit grammar already handles these exactly.
    if(/\brea(?:l|is)$/u.test(m[0]))continue;
    const lead=t.slice(0,start);
    const clearPosition=/^\s*(?:(?:(?:eu\s+)?(?:gastei|paguei|comprei|foi)|(?:gasto|despesa|compra)\s+de)\s+)?$/u.test(lead)||/[,;\n]\s*$/u.test(lead)||/^(?:r\$|valor\s*:)/u.test(m[0]);
    const signed=/(?:[+−-]\s*|\b(?:menos|negativ[oa]|nao(?:\s+foi)?|sem)\s+)$/u.test(lead);
    if(!clearPosition&&!signed)continue;
    const tail=t.slice(end);
    const bareOnly=!tail.trim()&&!lead.trim()&&!/^(?:r\$|valor\s*:)/u.test(m[0]);
    const malformed=bareOnly||/^[.,]\d/u.test(tail)||mixedTailAmbiguous(tail);
    const val=m[2]==='virgula'&&!signed&&!malformed?verbalCents(verbalInteger(m[1]),spokenDecimalFraction(m[3])):null;
    out.push({start,end,value:val});
  }
  return out;
}
function amountMatches(t) {
  const out=[...verbalMoneyMatches(t),...mixedDictationMatches(t),...spokenCommaMatches(t)];
  const add=(re,convert) => {
    for(const m of t.matchAll(re)) {
      const start=m.index,end=start+m[0].length;
      if(word(t[start-1])||word(t[end])||t[start-1]==='.'||/\d/.test(t[end]??'')||t[end]==='.'&&/\d/.test(t[end+1]??'')||t[end]===','&&/\d/.test(t[end+1]??'')) continue;
      const signed=/(?:[+−-]\s*|\b(?:menos|negativ[oa]|nao(?:\s+foi)?|sem)\s+)(?:r\$\s*)?$/u.test(t.slice(0,start));
      const percent=/^\s*(?:%|por cento\b)/u.test(t.slice(end));
      out.push({start,end,value:signed||percent?null:convert(m)});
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
  const matches=chooseNonNested([...out,...joinedAmountGuards(t,out)]);
  // A spoken estimate is not an exact price. Restrict the prefix to the
  // adjacent monetary span. A name touching the price without a separator
  // may itself be ambiguous; require confirmation instead of guessing.
  return matches.map(m=>{
    if(m.value===null)return m;
    const lead=t.slice(0,m.start),tail=t.slice(m.end);
    const approxPrefix=/(?:^|[^\p{L}\p{N}_])(?:uns|umas|cerca\s+de|por\s+volta\s+de|mais\s+ou\s+menos|pouco\s+mais\s+de|pouco\s+menos\s+de|mais\s+de|menos\s+de|aproximadamente|quase|coisa\s+de|valor\s+aproximado\s+de|em\s+torno\s+de)\s*$/u.test(lead);
    const approxSuffix=/^\s+(?:e\s+(?:pouc[oa]s?|alguma\s+coisa|tant[oa]s?|uns\s+quebrados)|mais\s+ou\s+menos|aproximadamente)\b/u.test(tail)|| /^\s+(?:por\s+ai|ou\s+coisa\s+assim)\s*(?=$|[,;\n.!?]|\b(?:no|na|nos|nas|em)\s)/u.test(tail)|| /^\s*[,;.!?]\s*(?:e\s+(?:pouc[oa]s?|alguma\s+coisa|tant[oa]s?|uns\s+quebrados)|mais\s+ou\s+menos|aproximadamente|por\s+ai|ou\s+coisa\s+assim)\s*(?=$|[,;\n.!?]|\b(?:no|na|nos|nas|em)\s)/u.test(tail);
    return approxPrefix||approxSuffix?{...m,value:null}:m;
  });
}
function choiceMatches(t, choices,keepNested=false) {
  const out=[];
  if(!Array.isArray(choices)) return out;
  for(const c of choices.slice(0,250)) {
    if(!c||typeof c.id!=='string'||!c.id||typeof c.label!=='string') continue;
    for(const label of [c.label,...(Array.isArray(c.aliases)?c.aliases.slice(0,20):[])]) {
      if(typeof label!=='string'||!label.trim()||label.length>80) continue;
      for(const m of scans(t,label))out.push({...m,value:c.id,choice:c});
    }
  }
  return keepNested?out:chooseNonNested(out);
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
function leadingTimeAmount(t){
  return /^(\s*(?:(?:(?:eu\s+)?(?:gastei|paguei|comprei|foi)|(?:gasto|despesa|compra)\s+de)\s+)?)([01]?\d|2[0-3])\s*(?:h|:)\s*([0-5]\d)(?=$|[,;.!?]|\s+)/u.exec(t);
}
function timeCorrectionCandidate(raw){
  if(typeof raw!=='string'||raw.length>500||raw!==raw.normalize('NFC'))return null;
  const t=norm(raw),m=leadingTimeAmount(t);
  if(!m||t.length!==raw.length||amountMatches(t).length)return null;
  const rest=t.slice(m[0].length);
  if(!/^\s*[,;]?\s*\p{L}/u.test(rest))return null;
  if(/(?:^|[^\p{L}\p{N}_])\p{N}+(?![\p{L}\p{N}_])|\d\s*(?:h|:)\s*\d/u.test(rest))return null;
  const numberWords=new RegExp('(?:^|[^\\p{L}\\p{N}_])('+NUMBER_WORD_RE+')(?=$|[^\\p{L}\\p{N}_])','gu');
  if([...rest.matchAll(numberWords)].some(x=>x[1]!=='e')||/\b(?:reais|real|centavos?|valor|preco|troco|desconto|total|mais|menos|horas?|horario|manha|tarde|noite|min|minutos?|segundos?|duracao|nao|sem|recebi|ganhei|reembolso|estorno|devolucao|estornar|estornei|cancelar|cancelei|reembolsar|dividir|ratear)\b/u.test(rest))return null;
  const shown=String(Number(m[2]))+','+m[3];
  if(!numeric(shown))return null;
  const rewritten=raw.slice(0,m[1].length)+shown+raw.slice(m[0].length);
  if(parseQuickExpense(rewritten).fields.amountCents!==numeric(shown))return null;
  return {rewritten,shown};
}
function knownFullMerchant(merchant,names){
 if(!Array.isArray(names)||names.length>35)return true;
 const key=s=>norm(s.trim()).replace(/\s+/g,' '),full=key(merchant);
 const repeated=(left,right)=>{let a=Array.from(left),b=Array.from(right);if(a.length>b.length)[a,b]=[b,a];if(b.length!==a.length+1)return false;return b.some((ch,i)=>/\p{L}/u.test(ch)&&(b[i-1]===ch||b[i+1]===ch)&&a.join('')===[...b.slice(0,i),...b.slice(i+1)].join(''));};
 return names.some(n=>typeof n==='string'&&n.trim().length<=80&&(key(n)===full||repeated(key(n),full)));
}
function merchantCategoryBoundary(merchant,categories){
 if(typeof merchant!=='string'||merchant.trim().length<2||merchant.length>80)return null;
 const full=norm(merchant),matches=choiceMatches(full,categories,true);
 if(/^mercado\s+pago\b/u.test(full)||onlyUnique(matches).length!==1)return null;
 const edges=new Map();for(const m of matches){
  if(m.start===0&&/^\s/u.test(merchant.slice(m.end)))edges.set('start:'+m.end,{to:merchant.slice(m.end).trim(),category:m.value,text:merchant.slice(0,m.end),side:'start'});
  if(m.end===merchant.length&&/\s$/u.test(merchant.slice(0,m.start)))edges.set('end:'+m.start,{to:merchant.slice(0,m.start).trim(),category:m.value,text:merchant.slice(m.start),side:'end'});
 }
 if(edges.size!==1)return null;const edge=[...edges.values()][0];return edge.to&&/[\p{L}]/u.test(edge.to)?edge:null;
}
function knownExactMerchantSuffix(merchant,categories,names){
 const safe=value=>typeof value==='string'&&value.trim().length>=2&&value.trim().length<=80&&!/[\p{Cc}\p{Cf}\uFFFD]/u.test(value)&&/[\p{L}]/u.test(value);
 if(!safe(merchant)||!Array.isArray(names)||names.length>35)return null;
 const key=s=>norm(s.trim()).replace(/\s+/g,' '),fullKey=key(merchant),edge=merchantCategoryBoundary(merchant,categories);
 if(!edge||!safe(edge.to))return null;
 const suffix=edge.to,candidates=[...new Set(names.filter(safe).map(n=>n.trim()))],suffixNorm=key(suffix);
 const repeatedDifference=(left,right)=>{let a=Array.from(left),b=Array.from(right);if(a.length>b.length)[a,b]=[b,a];if(b.length!==a.length+1)return false;return b.some((ch,i)=>/\p{L}/u.test(ch)&&(b[i-1]===ch||b[i+1]===ch)&&a.join('')===[...b.slice(0,i),...b.slice(i+1)].join(''));};
 if(candidates.some(n=>key(n)===fullKey||repeatedDifference(key(n),fullKey)))return null;
 if(candidates.some(n=>key(n)!==suffixNorm&&repeatedDifference(key(n),suffixNorm)))return null;
 const exact=candidates.filter(n=>key(n)===suffixNorm);
 return exact.length===1?{to:exact[0],category:edge.category,prefix:edge.text}:null;
}
function knownOrderedPayment(merchant,categories,names,t){
 if(typeof merchant!=='string'||merchant.length>80||!Array.isArray(names)||names.length>35||!names.length)return null;
 if(/\b(?:estabelecimento|local|loja)\s*:/u.test(t)||/\b(?:nao|sem|nunca|jamais|nem|talvez|acho|achava|acredito|suspeito|imagino|provavelmente|possivelmente|provavel|possivel|improvavel|duvida|lembro|recordo|ou|incerto|incerta|deve|deveria|pode|poderia|sera|seria|prefiro|preferia|queria|evito|evitar|confirmar|confirma|verificar|confere|em\s+tese|se|caso|tanto\s+faz|menos|mais|quase|aproximadamente|desconto|troco|estorno|reembolso|recebi|ganhei|transferencia|cancelar|cancelei|parcelado|parcelas|vezes|saldo|limite|errado|errada|corrigir|corrija|trocar|troque|mudar|mude|retirar|remover|nenhum|nenhuma|nada|impossivel|descarto|dispenso|evite)\b|\?/u.test(t)||/\b(?:dinheiro\s+vivo|credito\s+(?:pessoal|rotativo|consignado)|debito\s+automatico|pix\s+copia\s+e\s+cola)\b/u.test(t))return null;
 const full=norm(merchant),methods=fixedMatches(full,METHOD),rawMethods=fixedMatches(t,METHOD);
 if(methods.length!==1||rawMethods.length!==1)return null;
 const m=methods[0],method=m.value;
 if(!['credito','debito','pix','dinheiro'].includes(method)||full.slice(m.start,m.end)!==method||t.slice(rawMethods[0].start,rawMethods[0].end)!==method)return null;
 const without=span=>(merchant.slice(0,span.start)+' '+merchant.slice(span.end)).trim().replace(/\s+/g,' ');
 const exact=knownExactMerchantSuffix(without(m),categories,names);
 if(!exact||knownFullMerchant(merchant,names))return null;
 const cats=choiceMatches(full,categories,true).filter(c=>c.value===exact.category),stores=scans(full,exact.to),valid=new Map();
 for(const c of cats)for(const name of stores){
  if(overlaps(c,m)||overlaps(name,m)||overlaps(c,name))continue;
  const spans=[c,m,name].sort((a,b)=>a.start-b.start);
  if(!/^\s*$/u.test(full.slice(0,spans[0].start))||!/^\s+$/u.test(full.slice(spans[0].end,spans[1].start))||!/^\s+$/u.test(full.slice(spans[1].end,spans[2].start))||!/^\s*$/u.test(full.slice(spans[2].end)))continue;
  if(knownFullMerchant(without(c),names))continue;
  valid.set(c.start+':'+c.end+':'+name.start+':'+name.end,{...exact,method,text:merchant.slice(m.start,m.end)});
 }
 return valid.size===1?[...valid.values()][0]:null;
}
function parseQuickExpense(input,options={}) {
  const {categories=[],accounts=[],spaceLabels=[],people=[],merchantNames=[],suggestCategories=false,currentSpace=null,allowAccountSelection=false}=options&&typeof options==='object'?options:{};
  const keys=options&&Object.hasOwn(options,'people')&&Array.isArray(people)?[...KEYS,'personId']:KEYS;
  const fields=Object.fromEntries(keys.map(k=>[k,null])), provenance={},issues=[], used=[];
  const result=()=>({fields,unresolved:keys.filter(k=>fields[k]===null),issues,provenance});
  if(typeof input!=='string'||input.length>500) {issues.push({field:'input',code:'invalid_input'});return result();}
  const raw=input.normalize('NFC'),t=norm(raw);
  const issue=(field,code)=>{if(!issues.some(x=>x.field===field&&x.code===code))issues.push({field,code});};
  // Do not offer a debit for explicit reversal/income or a command
  // combining several purchases or requesting a split. A merchant called
  // Loja Estorno, Reembolso Café, Duas Compras, etc. stays a merchant.
  let intentPrices;
  const pricesForIntent=()=>intentPrices??(intentPrices=amountMatches(t));
  const priceAfter=(m,allowIntervening=false)=>pricesForIntent().some(p=>allowIntervening?p.start>=m.index+m[0].length:p.start===m.index+m[0].length);
  const incomeActions=[...t.matchAll(/\b(?:recebi|ganhei)\s+/gu)];
  const incomeAmount=incomeActions.some(m=>priceAfter(m,/^(?:\s*|[\s\S]*[,;\n]\s*)(?:eu\s+)?$/u.test(t.slice(0,m.index))));
  const negationActions=[...t.matchAll(/\bnao\s+(?:gastei|paguei|comprei|fiz|foi)\s+/gu)];
  const explicitNegation=negationActions.some(m=>priceAfter(m,/^(?:\s*|[\s\S]*[,;\n]\s*)(?:eu\s+)?$/u.test(t.slice(0,m.index))));
  const explicitReversal=/(?:^|[,;\n])\s*(?:cancelar|cancelei|estornar|reembolsar)\s+(?:(?:o|a|um|uma)\s+)?(?:gasto|despesa|compra|lancamento)\b/u.test(t)||
    /\b(?:cancelar|cancelei|estornar|reembolsar)\s+(?:(?:o|a|um|uma)\s+)?(?:gasto|despesa|compra|lancamento)\s*(?=$|[,;\n.!?])/u.test(t)||
    /\bfoi\s+(?:estornad[oa]|reembolsad[oa]|cancelad[oa])\s*(?=$|[,;\n.!?])/u.test(t);
  const nonExpense=/\b(?:recebi\s+(?:(?:um|uma|o|a)\s+)?(?:reembolso|estorno|devolucao)|recebi\s+de\s+volta|(?:reembolso|estorno|devolucao)\s+recebid[oa]|estornei\b|reembolsaram\b)\b/u.test(t)||
    /\b(?:estorno|reembolso|devolucao)\s+(?:(?:no|na|via|em|por)\s+)?(?:pix|credito|debito|dinheiro)\s*(?=$|[,;\n.!?])/u.test(t);
  const multiplePrefix=/(?:^|[,;\n])\s*(?:(?:eu\s+)?fiz\s+)?(?:[2-9]\d*|1\d+|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)\s+(?:compras|gastos|despesas)\s+de\s+/u.exec(t);
  const hasPriceAfterMultiple=multiplePrefix&&priceAfter(multiplePrefix);
  const multiAction=/(?:^|[,;\n])\s*(?:[2-9]\d*|1\d+|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)\s+(?:compras|gastos|despesas)\s+(?:da|do|de|na|no|em)\s+[^,;\n]{1,100}\b(?:passaram|foram|custaram|totalizaram|deram)\s+/u.exec(t);
  const multiPurchase=hasPriceAfterMultiple||multiAction&&priceAfter(multiAction)||/(?:^|[,;\n])\s*(?:eu\s+)?fiz\s+(?:[2-9]\d*|1\d+|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)\s+(?:compras|gastos|despesas)\b/u.test(t);
  const split=/\b(?:dividir|dividi|divida|ratear|rateei)\s+(?:em|por|entre)\s+(?:\d+|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)\b(?:\s+(?:partes|pessoas|vezes))?\s*(?=$|[,;\n.!?]|(?:com|para)\s)/u.test(t);
  if(incomeAmount||explicitNegation||explicitReversal||nonExpense||multiPurchase||split){issue('input','unsupported_expense_intent');return result();}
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
  const monetary=amountMatches(t);
  const timeLead=leadingTimeAmount(t);
  if(timeLead&&(!monetary.length||monetary.some(m=>m.start<timeLead[0].length))){issue('amountCents','invalid_value');issue('amountCents','time_like_amount');return result();}
  if(monetary.some(m=>m.ambiguousWith)){issue('amountCents','invalid_value');return result();}
  resolve('amountCents',monetary);
  // A bare joined spoken number at the amount position is ambiguous without
  // a currency unit. Do not treat it as the establishment or guess its cents.
  if(!monetary.length){
    const bareJoined=new RegExp('(?:^|[,;]\\s*)'+NUMBER_WORD_RE+'(?:\\s+'+NUMBER_WORD_RE+')*\\s+(?:e|virgula|ponto)\\s+(?:\\d+|'+NUMBER_WORD_RE+')(?![\\p{L}\\p{N}_])','u');
    if(bareJoined.test(t))issue('amountCents','invalid_value');
  }
  // Account strings may themselves contain a payment/space word; shield recognized multiword names against accidental inference.
  const rawAccounts=available(choiceMatches(t,accounts,allowAccountSelection)).map(a=>{
    if(!allowAccountSelection)return a;
    const start=t.slice(0,a.start).match(/\bcartao de\s+$/u);
    return start&&/^(?:credito|debito)\s+c6(?:$|\s)/u.test(t.slice(a.start,a.end))?{...a,start:a.start-start[0].length}:a;
  });
  // A generic native label "Cartão de Crédito C6" is not more specific
  // than another authorized C6 card. Preserve nested bank aliases at the
  // same generic span; distinctive full labels still dominate their alias.
  const rawGenericSpans=allowAccountSelection?rawAccounts.filter(a=>/^(?:cartao de )?(?:credito|debito)\s+c6(?:\s+bank)?$/u.test(t.slice(a.start,a.end))):[];
  const distinctive=g=>rawAccounts.some(a=>a.start>g.start&&a.start<g.end&&a.end>g.end&&norm(a.choice.label).replace(/\s+/g,' ')===t.slice(a.start,a.end).replace(/\s+/g,' '));
  const genericAccountSpans=rawGenericSpans.filter(g=>!distinctive(g));
  const matchedAccounts=chooseNonNested(rawAccounts.filter(a=>!rawGenericSpans.includes(a)||!distinctive(a)).map(a=>{
    const generic=genericAccountSpans.find(g=>g.start<=a.start&&g.end>=a.end&&/^c6(?:\s+bank)?$/u.test(t.slice(a.start,a.end)));
    return generic?{...a,start:generic.start,end:generic.end}:a;
  }));
  const accountShield=matchedAccounts.filter(m=>t.slice(m.start,m.end).includes(' '));
  const notWithinAccount=m=>!accountShield.some(a=>a.start<=m.start&&a.end>=m.end);
  const explicitSpaceLabels=Array.isArray(spaceLabels)?choiceMatches(t,spaceLabels.filter(x=>x&&['pessoal','casal'].includes(x.id))):[];
  const spaceRaw=chooseNonNested([...fixedMatches(t,SPACE),...explicitSpaceLabels]).filter(notWithinAccount);
  const knownMethodMatches=fixedMatches(t,METHOD);
  const speciesMatches=scans(t,'especie').filter(m=>{
    const before=t.slice(0,m.start),em=before.match(/\bem\s+$/u);
    if(!em)return false;
    const full={...m,start:m.start-em[0].length};
    const explicit=/\b(?:pagamento|pago|paguei|pagando|foi|nao|sem)\s+em\s+$/u.test(before)||isolatedSegment(t,full);
    // A shop ending in "Em Espécie" followed by a separately stated payment
    // can be a literal establishment. Do not strip it without a payment cue.
    const otherMethod=knownMethodMatches.some(n=>n.value!=='dinheiro'&&n.start>m.end&&/^[\s]*[,;]/u.test(t.slice(m.end,n.start))&&(isolatedSegment(t,n)||/\b(?:pagamento|pago|paguei)\s+(?:em|no|na|por|via)?\s*$/u.test(t.slice(0,n.start))));
    return explicit||!otherMethod;
  }).map(m=>({...m,value:'dinheiro'}));
  const allMethodRaw=chooseNonNested([...knownMethodMatches,...scans(t,'dinheiro vivo').filter(m=>isolatedSegment(t,m)).map(m=>({...m,value:'dinheiro'})),...speciesMatches,...scans(t,'dinheiro em especie').filter(m=>/^\s*(?:$|[,;\n.!?])/u.test(t.slice(m.end))).map(m=>({...m,value:'dinheiro'}))]);
  const methodRaw=allMethodRaw.filter(notWithinAccount);
  const embeddedMethods=allowAccountSelection?allMethodRaw.filter(m=>['credito','debito'].includes(m.value)&&accountShield.some(a=>a.start===m.start&&a.end>m.end&&(/^(?:cartao de )(?:credito|debito)$/u.test(t.slice(m.start,m.end))||/^(?:credito|debito)\s+c6(?:$|\s)/u.test(t.slice(a.start,a.end))))&&/^(?:cartao de )?(?:credito|debito)$/u.test(t.slice(m.start,m.end))):[];
  const spaceCue='no espaco|na area|espaco|destino|lancamento';
  const strongMethodCue='forma de pagamento|pagamento|forma|no cartao';
  const bareMethodCue='forma de pagamento em|pagamento em|pago em|pago via|paguei por|paguei em|pagando com|pagando via|paguei no|paguei com|paguei via|foi no|foi na|foi com|foi via|via transferencia|foi|no|na|via|por|em';
  const methodCue=strongMethodCue+'|'+bareMethodCue;
  const genitive=m=>/\b(?:do|da|dos|das|de)\s+$/u.test(t.slice(0,m.start));
  const adjacent=(m,n)=>{
    if(overlaps(m,n))return false;
    const gap=m.end<=n.start?t.slice(m.end,n.start):t.slice(n.end,m.start);
    return /^\s+$/u.test(gap);
  };
  function negative(m) {
    const lead=t.slice(0,m.start).match(/\b(?:nao|sem)(?:\s+(?:e|foi|era|no|na|em|com|de|do|da|por|via|sera|seria|use|usar|usei|utilizei|paguei|pago|gastei|comprei|pagando|escolha|para|espaco|pagamento|cartao|conta|banco|credito|debito))*\s+$/u);
    return lead?{...m,start:m.start-lead[0].length}:null;
  }
  const accountAdjacent=(m,n)=>adjacent(m,n)||Boolean(allowAccountSelection&&m.end<=n.start&&/^\s+(?:no|na|via|por)\s+$/u.test(t.slice(m.end,n.start)));
  function collectField(key,rawMatches,otherMatches,cue) {
    const postNegative=m=>{
      const tail=t.slice(m.end).match(/^\s+nao(?:\s+(?:foi|era|e))?\s*(?=$|[,;\n.!?])/u);
      return tail?{...extendCue(t,m,cue),end:m.end+tail[0].length}:null;
    };
    const conflictMatches=key==='method'?[...rawMatches,...embeddedMethods]:rawMatches;
    // A known authorized account can complete an explicit method phrase
    // before the conjunction (including a full label like Cartão de Crédito C6).
    // Extend only recognized spans; never scan arbitrary merchant words.
    const conflictSpan=m=>{
      if(key!=='method')return m;
      const attached=matchedAccounts.filter(n=>(n.start<=m.start&&n.end>=m.end&&embeddedMethods.some(x=>x.start===m.start&&x.end===m.end))||(m.end<=n.start&&accountAdjacent(m,n)));
      return attached.length?{...m,end:Math.max(m.end,...attached.map(n=>n.end))}:m;
    };
    const negatives=conflictMatches.map(m=>negative(m)||postNegative(conflictSpan(m))).filter(Boolean);
    // Explicit same-field alternatives are not independent words in a merchant.
    // A terminal/delimited pair or a pair introduced by a field cue is a conflict.
    // If the second word continues into a merchant name, leave the name intact.
    const alternatives=[];
    for(const rawA of conflictMatches)for(const rawB of conflictMatches){
      const a=conflictSpan(rawA),b=conflictSpan(rawB);
      if(a.end>b.start||a.value===b.value||!/^\s+(?:ou|e)\s+$/u.test(t.slice(a.end,b.start)))continue;
      const explicit=extendCue(t,a,cue),terminal=/^\s*(?:$|[,;\n.!?])/u.test(t.slice(b.end));
      if(terminal||explicit.start!==a.start||b.end>rawB.end||matchedAccounts.some(n=>accountAdjacent(b,n))||otherMatches.some(n=>adjacent(b,n))||/^\s+(?:espaco|destino|categoria|pagamento|quem gastou|pessoa|responsavel)\s*[: ]/u.test(t.slice(b.end)))alternatives.push({...explicit,end:b.end});
    }
    const accepted=rawMatches.filter(m=>{
      if(negative(m)||postNegative(m))return false;
      if(key==='method'){
        if(t.slice(m.start,m.end)==='dinheiro em especie'&&/^\s*(?:$|[,;\n.!?])/u.test(t.slice(m.end)))return true;
        if(extendCue(t,m,strongMethodCue).start!==m.start)return true;
        if(extendCue(t,m,bareMethodCue).start!==m.start){
          // A bare preposition can introduce a shop name (e.g. no Pix Market).
          // Consume it as payment only when the mention ends a segment or has
          // an authorized account immediately beside it.
          return /^\s*(?:$|[,;\n.!?])/u.test(t.slice(m.end))||matchedAccounts.some(n=>accountAdjacent(m,n))||spaceRaw.some(n=>{const explicit=extendCue(t,n,spaceCue);return explicit.start!==n.start&&adjacent(m,explicit);})||/^\s+(?:categoria|tipo de gasto|quem gastou|pessoa|responsavel)\s*[: ]/u.test(t.slice(m.end));
        }
      }
      const explicit=extendCue(t,m,cue).start!==m.start;
      if(explicit)return true;
      if(genitive(m))return false;
      if(key==='space'&&t.slice(m.start,m.end)==='conjunto')return false;
      if(isolatedSegment(t,m))return true;
      // In continuous dictation, accept only when adjacent to another known field or account.
      // Exclude genitive usages and generic "conjunto" from neighboring evidence, too.
      const neighbor=[...otherMatches,...rawMatches].find(n=>!genitive(n)&&(!negative(n)||otherMatches.includes(n))&&!(t.slice(n.start,n.end)==='conjunto')&&adjacent(m,n));
      if(neighbor)return true;
      return matchedAccounts.some(n=>accountAdjacent(m,n));
    }).map(m=>extendCue(t,m,cue));
    if(negatives.length||alternatives.length) {
      if(negatives.length)issue(key,'negated_mention');
      if(alternatives.length)issue(key,'ambiguous');
      [...negatives,...alternatives,...accepted].forEach(m=>used.push(m));
      return [];
    }
    return accepted;
  }
  const spaces=collectField('space',spaceRaw,methodRaw,spaceCue);
  const methods=collectField('method',methodRaw,spaceRaw,methodCue);
  for(const m of embeddedMethods)if(!negative(m)&&!issues.some(i=>i.field==='method'))methods.push(m);
  // Explicitly named card metadata after a separator may remain unresolved.
  // Never search outside the current authorization list or absorb an ambiguous
  // free-text merchant. This only supplies a visible native selection prompt.
  let explicitUnknownCard=null;
  if(allowAccountSelection&&['pessoal','casal'].includes(currentSpace)){
    const matches=[...t.matchAll(/(?:^|[,;\n])\s*(cartao de credito|cartao de debito)\s+([^,;\n]{1,80})(?=$|[,;\n])/gu)];
    if(matches.length===1){
      const m=matches[0],methodStart=m.index+m[0].indexOf(m[1]),methodEnd=methodStart+m[1].length,end=m.index+m[0].trimEnd().length;
      const tail=t.slice(methodEnd,end).trim();
      const segmentAccounts=matchedAccounts.filter(a=>a.start>=methodStart&&a.end<=end);
      const complete=segmentAccounts.some(a=>a.end===end);
      const partial=segmentAccounts.length>0&&!complete;
      const safeTail=tail&&/^[\p{L}\p{N} ._-]+$/u.test(tail)&&tail.split(/\s+/).length<=5&&!/\b(?:espaco|destino|categoria|responsavel|pessoa|pagamento|credito|debito|pix|dinheiro|real|reais|centavos|cartao|conta|banco|nao|sem)\b/u.test(tail);
      if(!complete&&safeTail&&!negative({start:methodStart,end:methodEnd})&&!/\bnao\b/u.test(tail)){
        const value=m[1].endsWith('credito')?'credito':'debito';
        const found=allMethodRaw.find(x=>x.start===methodStart&&x.end===methodEnd&&x.value===value);
        if(found){if(!methods.some(x=>x.start<=methodStart&&x.end>=methodEnd))methods.push(found);explicitUnknownCard={start:methodEnd,end,value,tail,partial,methodStart};}
      }
    }
  }
  if(!issues.some(i=>i.field==='space'&&['negated_mention','ambiguous'].includes(i.code)))resolve('space',spaces);
  if(!issues.some(i=>i.field==='method'&&['negated_mention','ambiguous'].includes(i.code)))resolve('method',methods);
  // Full authorized display names can contain explicit method wording.
  // Keep the whole name available to account selection; no implicit method
  // from unrelated names and no consumption of a different merchant.
  if(fields.method&&embeddedMethods.some(m=>provenance.method?.start===m.start&&provenance.method?.end===m.end)){
    for(let i=used.length-1;i>=0;i--)if(used[i].start===provenance.method.start&&used[i].end===provenance.method.end)used.splice(i,1);
  }
  // Choice lists are supplied by the caller, not learned from utterances. This function cannot validate entitlement.
  const availAccounts=available(matchedAccounts).filter(m=>typeof m.choice.space==='string'&&typeof m.choice.method==='string');
  // The native selected workspace can supply context for an editable card
  // suggestion only when the phrase itself contains no uncertain scope mention.
  // Pure parser callers that do not supply this context keep the old rule.
  const contextSpace=!fields.space&&!spaceRaw.length&&!issues.some(i=>i.field==='space')&&['pessoal','casal'].includes(currentSpace)?currentSpace:null;
  const effectiveSpace=fields.space||contextSpace;
  const compatible=availAccounts.filter(m=>(!effectiveSpace||m.choice.space===effectiveSpace)&&(!fields.method||m.choice.method===fields.method));
  // Identical exact spans are alternative interpretations of one mention (e.g. one bank label on two cards).
  // A separate mention cannot disappear just because a different one is compatible.
  const mentionSpans=[...new Set(available(matchedAccounts).map(m=>m.start+':'+m.end))];
  const negatedAccounts=allowAccountSelection?available(matchedAccounts).filter(m=>negative(m)||/^\s+nao(?:\s+(?:foi|era|e))?\s*(?:$|[,;\n.!?])/u.test(t.slice(m.end))):[];
  if(negatedAccounts.length){issue('accountId','negated_mention');negatedAccounts.forEach(m=>used.push(negative(m)||m));}
  else if(allowAccountSelection&&explicitUnknownCard&&effectiveSpace&&fields.method===explicitUnknownCard.value&&!issues.some(i=>i.field==='method'||i.field==='space')&&available(matchedAccounts).every(a=>a.start>=explicitUnknownCard.methodStart&&a.end<=explicitUnknownCard.end)){
    issue('accountId','unknown_choice');
    provenance.accountId={confidence:'selection-required',text:raw.slice(explicitUnknownCard.start,explicitUnknownCard.end).trim(),start:explicitUnknownCard.start,end:explicitUnknownCard.end,candidateIds:[]};
    used.push({...explicitUnknownCard,start:explicitUnknownCard.methodStart});
  }
  else if(mentionSpans.some(span=>!compatible.some(m=>m.start+':'+m.end===span)))issue('accountId','incompatible_choice');
  else if(compatible.length&&(!effectiveSpace||!fields.method)) {
    // Retain the label as a candidate but never assign an account ID without explicit workspace and method.
    issue('accountId','needs_space_and_method');
    provenance.accountId={confidence:'candidate',text:raw.slice(compatible[0].start,compatible[0].end),start:compatible[0].start,end:compatible[0].end,candidateIds:onlyUnique(compatible).slice(0,10)};
    compatible.forEach(m=>used.push(extendCue(t,m,'paguei no|paguei com|paguei via|foi no|foi na|foi com|foi via|banco|conta|cartao|no|na|via')));
  } else if(allowAccountSelection&&effectiveSpace&&fields.method&&compatible.length&&mentionSpans.length===1&&onlyUnique(compatible).length>1){
    issue('accountId','ambiguous');
    const m=compatible[0];
    provenance.accountId={confidence:'selection-required',text:raw.slice(m.start,m.end),start:m.start,end:m.end,candidateIds:onlyUnique(compatible).slice(0,10)};
    compatible.forEach(x=>used.push(extendCue(t,x,'paguei no|paguei com|paguei via|foi no|foi na|foi com|foi via|banco|conta|cartao|no|na|via')));
  } else resolve('accountId',compatible.map(m=>extendCue(t,m,'paguei no|paguei com|paguei via|foi no|foi na|foi com|foi via|banco|conta|cartao|no|na|via')),contextSpace?'current-space':'explicit');
  // A qualified payment mention is not affirmative evidence. Guard only
  // complete recognized method/account phrases, never assign a choice here.
  if(allowAccountSelection){
    const qualificationPrefix=m=>{
      const lead=t.slice(0,m.start);
      const denial=/(?:^|[^\p{L}\p{N}_])(?:nao\s+(?:foi|e|era|utilizei|usei|paguei)(?:\s+(?:o|a|usando|exatamente))|nao\s+quero(?:\s+usar)?|sem\s+utilizar)\s+$/u;
      const delimitedDenial=/(?:^|[,;\n])\s*(?:jamais|nunca|evitar)\s+$/u;
      if(denial.test(lead)||delimitedDenial.test(lead))return 'negated_mention';
      const clause=/(?:^|[,;\n])\s*(?:acho\s+que|talvez|provavelmente|possivelmente|nao\s+(?:sei(?:\s+se)?|lembro(?:\s+se)?|tenho\s+certeza\s+se)|pode\s+ter\s+sido)(?:\s+(?:foi|era|paguei|pago|usando|usei|no|na|em|com|por|via|o|a|cartao|conta|banco))*\s+$/u;
      const continuous=/(?:^|[^\p{L}\p{N}_])(?:acho\s+que\s+(?:foi|era|paguei|pago)|nao\s+(?:sei\s+se|lembro\s+se|tenho\s+certeza\s+se)|pode\s+ter\s+sido)(?:\s+(?:foi|era|paguei|pago|usando|usei|no|na|em|com|por|via|o|a|cartao|conta|banco))*\s+$/u;
      return clause.test(lead)||continuous.test(lead)?'ambiguous':null;
    };
    // An explicitly labeled, known category also delimits payment metadata.
    // An arbitrary following word may still be part of a merchant/card name.
    const categoryBoundaries=choiceMatches(t,categories).map(n=>({start:n.start,span:extendCue(t,n,'categoria|tipo de gasto')})).filter(n=>n.span.start<n.start).map(n=>n.span);
    const categoryAfter=end=>categoryBoundaries.some(n=>end<=n.start&&/^\s+$/u.test(t.slice(end,n.start))&&/^\s*(?:$|[,;\n.!?])/u.test(t.slice(n.end)));
    const qualifiedEnd=m=>/^\s*(?:$|[,;\n.!?])/u.test(t.slice(m.end))||spaceRaw.some(n=>m.end<=n.start&&/^\s+$/u.test(t.slice(m.end,n.start))&&/^\s*(?:$|[,;\n.!?])/u.test(t.slice(n.end)))||categoryAfter(m.end);
    // A separated clause may be the actual merchant ("Talvez"). Do not
    // infer uncertainty from a separated suffix.
    const uncertainSuffix=m=>{
      const tail=t.slice(m.end);
      const qualifier=tail.match(/^\s+(?:talvez|acho(?:\s+que\s+sim)?|provavelmente|possivelmente|nao\s+(?:sei|lembro|tenho\s+certeza))\b/u)||tail.match(/^\s*\?/u);
      return /^\s+(?:talvez|acho(?:\s+que\s+sim)?|provavelmente|possivelmente|nao\s+(?:sei|lembro|tenho\s+certeza))\s*(?=$|[,;\n.!?])/u.test(tail)||
        /^\s*\?\s*(?=$|[,;\n])/u.test(tail)||Boolean(qualifier&&categoryAfter(m.end+qualifier[0].length));
    };
    const relatedAccount=m=>matchedAccounts.filter(a=>(m.end<=a.start&&accountAdjacent(m,a))||(a.start===m.start&&a.end>m.end));
    const methodQualifiers=[...methodRaw,...embeddedMethods].map(m=>{
      const accounts=relatedAccount(m),prefix=qualificationPrefix(m);
      const selected=fields.method===m.value&&provenance.method?.start<=m.start&&provenance.method?.end>=m.end;
      if(prefix&&(accounts.some(qualifiedEnd)||(selected&&qualifiedEnd(m))))return prefix;
      return (selected&&(accounts.some(uncertainSuffix)||(!accounts.length&&uncertainSuffix(m))))?'ambiguous':null;
    }).filter(Boolean);
    const accountQualifiers=matchedAccounts.map(m=>{
      // A separated denial of an explicitly named card/account must not
      // leave its qualifier words in the merchant or select the denied account.
      const accountDenial=/(?:^|[,;\n])\s*nao\s+(?:foi|era|e|usei|utilizei)\s+(?:o\s+cartao|a\s+conta|o\s+banco)\s+$/u.test(t.slice(0,m.start));
      const prefix=qualificationPrefix(m)||(accountDenial?'negated_mention':null);
      return prefix&&qualifiedEnd(m)?prefix:fields.accountId===m.value&&uncertainSuffix(m)?'ambiguous':null;
    }).filter(Boolean);
    const guardField=(key,qualifiers)=>{
      if(!qualifiers.length)return;
      fields[key]=null;delete provenance[key];
      if(qualifiers.includes('negated_mention'))issue(key,'negated_mention');
      // Existing conflict type prevents leftover qualifier words from
      // becoming an establishment.
      issue(key,'ambiguous');
    };
    guardField('method',methodQualifiers);
    guardField('accountId',[...methodQualifiers,...accountQualifiers]);
  }
  // Category words may also be part of a merchant. Require an explicit label or an isolated phrase segment.
  const catMatches=available(choiceMatches(t,categories));
  const explicitCats=catMatches.filter(m=>isExplicitField(t,m,'categoria|tipo de gasto')).map(m=>extendCue(t,m,'categoria|tipo de gasto'));
  resolve('categoryId',explicitCats);
  if(!fields.categoryId&&catMatches.length&&!explicitCats.length) {
    issue('categoryId','unconfirmed_merchant_overlap');
    const m=catMatches[0];provenance.categoryId={confidence:'candidate',text:raw.slice(m.start,m.end),start:m.start,end:m.end,candidateIds:onlyUnique(catMatches).slice(0,10)};
  }
  // A person is removed from merchant text only with an explicit cue and an exact
  // authorized choice. A bare name can be part of a merchant, so is left intact.
  if(keys.includes('personId')){
    const personCue='quem gastou|pessoa|responsavel';
    const personal=available(choiceMatches(t,people)).filter(m=>extendCue(t,m,personCue).start!==m.start);
    const denied=personal.filter(m=>negative(extendCue(t,m,personCue)));
    if(denied.length){issue('personId','negated_mention');denied.forEach(m=>used.push(extendCue(t,m,personCue)));}
    else resolve('personId',personal.map(m=>extendCue(t,m,personCue)));
  }
  // A literal Valor: label attached to a recognized amount is metadata.
  // Do not strip an arbitrary merchant word 'Valor'.
  const price=provenance.amountCents;
  if(price&&Number.isInteger(price.start)){
    const marker=t.slice(0,price.start).match(/\bvalor\s*:\s*$/u);
    if(marker)used.push({start:price.start-marker[0].length,end:price.start});
    const spokenLabel=t.slice(0,price.start).match(/^\s*(?:gasto|despesa|compra)\s+de\s*$/u);
    if(spokenLabel)used.push({start:0,end:price.start});
  }
  // Check unresolved explicit metadata even if a known choice was already selected.
  // An unknown second mention invalidates the affected field rather than becoming merchant text.
  const chars=raw.split('');
  for(const m of used)for(let i=m.start;i<m.end;i++)chars[i]=' ';
  let merchant=chars.join('').replace(/^[\s,;:.-]+|[\s,;:.-]+$/g,'').replace(/\s+/g,' ');
  merchant=merchant.replace(/^(?:estabelecimento|local|loja)\s*:\s*/i,'').trim();
  // Remove leading spoken action fillers only when a monetary amount was
  // recognized. Do not strip these words from the middle of a merchant name.
  if(fields.amountCents&&/^(?:eu\s+)?(?:gastei|paguei|comprei|foi)\b/u.test(t))
    merchant=merchant.replace(/^(?:eu\s+)?(?:gastei|paguei|comprei|foi)\b[\s,;:.-]*/iu,'');
  merchant=merchant.replace(/^(?:foi no|foi na|paguei no|paguei na|no|na|nos|nas|em|gastei em)\b[\s,;:.-]+/iu,'').replace(/^[\s,;:.-]+|[\s,;:.-]+$/g,'').trim();
  if(price&&Number.isInteger(price.start)){
    const prefix=t.slice(0,price.start).trim();
    // Spoken action immediately adjacent to the *recognized* price, not
    // a similar word elsewhere in the establishment.
    const action=prefix.match(/\b(paguei|gastei|comprei|foi)\s*$/u);
    if(action&&fields.method&&merchant.toLowerCase().endsWith(action[1]))merchant=merchant.replace(new RegExp('\\s+'+action[1]+'$','iu'),'').trim();
    if(/^(?:despesa|compra)\s+(?:no|na|em)\s+.+\s+(?:de|por)$/u.test(prefix)){
      merchant=merchant.replace(/^(?:despesa|compra)\s+(?:no|na|em)\s+/iu,'').replace(/\s+(?:de|por)$/iu,'').trim();
    }
  }
  const leftover=norm(merchant);
  const unknown=(field,re)=>{
    if(re.test(leftover)&&(!issues.some(x=>x.field===field&&['ambiguous','incompatible_choice'].includes(x.code))||field==='accountId'&&provenance.accountId?.confidence==='selection-required')) {
      fields[field]=null;delete provenance[field];issue(field,'unknown_choice');
    }
  };
  unknown('categoryId',/\b(?:categoria|tipo de gasto)\b/i);
  unknown('accountId',/\b(?:cartao|conta|banco)\b/i);
  unknown('space',/\b(?:espaco|destino)\b/i);
  unknown('method',/\b(?:pagamento|forma de pagamento)\b/i);
  if(keys.includes('personId')){
    const bareNames=choiceMatches(leftover,people);
    const cues=[...leftover.matchAll(/\b(?:quem gastou|pessoa|responsavel)\b(?:\s*:\s*|\s+)(?=[\p{L}\p{N}])/gu)];
    // The token "Pessoa" can be a surname or the first word of a real
    // authorized name; do not turn an exact bare name into a person cue.
    const orphanCue=cues.some(m=>!bareNames.some(n=>n.start<=m.index&&n.end>m.index+m[0].length));
    if(orphanCue||/\bquem gastou\s*:?\s*$/u.test(leftover)){fields.personId=null;delete provenance.personId;issue('personId','unknown_choice');}
  }
  if(fields.accountId&&(!(fields.space||contextSpace)||!fields.method||issues.some(i=>i.field==='space'))){fields.accountId=null;delete provenance.accountId;issue('accountId','needs_space_and_method');}
  const conflict=issues.some(i=>['ambiguous','incompatible_choice','invalid_value','unknown_choice'].includes(i.code)&&!(i.field==='accountId'&&provenance.accountId?.confidence==='selection-required'));
  if(merchant&&merchant.length<=120&&!/^\d+$/.test(merchant)&&/[\p{L}]/u.test(merchant)&&!conflict) {
    fields.merchant=merchant;provenance.merchant={confidence:'candidate',text:merchant,start:null,end:null};
    const known=suggestCategories&&!/\b(?:estabelecimento|local|loja)\s*:/u.test(t)&&!issues.some(i=>i.field==='categoryId'&&i.code!=='unconfirmed_merchant_overlap')?knownExactMerchantSuffix(merchant,categories,merchantNames):null;
    const ordered=suggestCategories&&Number.isSafeInteger(fields.amountCents)&&fields.amountCents>0&&!fields.method&&!fields.accountId&&issues.every(i=>i.field==='categoryId'&&i.code==='unconfirmed_merchant_overlap')?knownOrderedPayment(merchant,categories,merchantNames,t):null;
    if(ordered&&(!fields.categoryId||fields.categoryId===ordered.category)){
      if(!fields.categoryId){fields.categoryId=ordered.category;provenance.categoryId={confidence:'suggested',text:ordered.prefix,start:null,end:null};}
      fields.merchant=ordered.to;provenance.merchant={confidence:'known-name',text:merchant,start:null,end:null};
      fields.method=ordered.method;provenance.method={confidence:'known-name-context',text:ordered.text,start:null,end:null};
    }else if(known&&(!fields.categoryId||fields.categoryId===known.category)){
      if(!fields.categoryId){fields.categoryId=known.category;provenance.categoryId={confidence:'suggested',text:known.prefix,start:null,end:null};}
      fields.merchant=known.to;provenance.merchant={confidence:'known-name',text:merchant,start:null,end:null};
    } else if(suggestCategories&&!fields.categoryId&&!issues.some(i=>i.field==='categoryId'&&i.code!=='unconfirmed_merchant_overlap')){
      const merchantNorm=norm(merchant);
      const shopWords=new Set(['mercado','supermercado','farmacia','padaria','restaurante','delivery','combustivel']);
      const matches=choiceMatches(merchantNorm,categories);
      const leading=matches.filter(m=>m.start===0&&shopWords.has(merchantNorm.slice(m.start,m.end)));
      // A leading class can be part of a brand; suggest only from a unique actual
      // category, keep the entire merchant, and require the normal editable review.
      if(leading.length&&onlyUnique(matches).length===1&&!/^mercado\s+pago\b/u.test(merchantNorm)){
        fields.categoryId=leading[0].value;provenance.categoryId={confidence:'suggested',text:merchant.slice(0,leading[0].end),start:null,end:null};
      }else if(!leading.length&&!/\b(?:estabelecimento|local|loja)\s*:/u.test(t)&&!knownFullMerchant(merchant,merchantNames)){
        const trailing=merchantCategoryBoundary(merchant,categories);
        if(trailing?.side==='end'&&shopWords.has(norm(trailing.text))){fields.categoryId=trailing.category;provenance.categoryId={confidence:'suggested',text:trailing.text,start:null,end:null};}
      }
    }
  }
  if(!fields.amountCents&&!issues.some(i=>i.field==='amountCents'))issue('amountCents','needs_explicit_amount');
  return result();
}

 const METHOD_LABEL={credito:'Crédito',debito:'Débito',pix:'Pix',dinheiro:'Dinheiro'};
 const SPACE_LABEL={pessoal:'Pessoal',casal:'Casal'};
 const FIELD_LABEL={amountCents:'valor',merchant:'local',categoryId:'categoria',space:'espaço',method:'forma de pagamento',accountId:'cartão/conta',personId:'quem gastou'};
 const BLOCK=new Set(['ambiguous','invalid_value','incompatible_choice','unknown_choice','negated_mention']);
 const $=id=>document.getElementById(id);
 const choices=select=>Array.from(select?.options||[]).filter(o=>o.value&&!o.disabled).map(o=>o.value);
 function nativeCardAliases(card){
  const bank=typeof card.banco==='string'?card.banco.trim():'';
  const aliases=bank?[bank,...(/\s+bank$/i.test(bank)?[bank.replace(/\s+bank$/i,'')]:[])]:[];
  // Only the actual authorized option's bank/label can supply this brand.
  // No fuzzy matching, person inference, cross-workspace lookup or arbitrary names.
  if(/^c6(?:\s*bank)?(?:$|\s)/iu.test(bank)||/^(?:(?:cartao de )?(?:credito|debito)\s+)?c6(?:\s*bank)?(?:$|\s)/u.test(norm(String(card.nome||''))))aliases.push('C6','C6 Bank');
  return [...new Set(aliases)];
 }

 function scope(){
  if(typeof appPronto==='undefined'||!appPronto||typeof atualizando==='undefined'||atualizando||typeof HAS_STORE==='undefined'||!HAS_STORE||typeof Store==='undefined')return null;
  const type=Store.space?.tipo,workspace=Store.space?.workspaceId;
  if(!SPACE_LABEL[type]||type!==spaceTipo||!workspace)return null;
  if(typeof Auth!=='undefined'&&Auth.isEnabled()&&(!Store.uid||!Store._isRemote()))return null;
  return {type,workspace,uid:Store.uid||null};
 }
 const sameScope=(a,b)=>Boolean(a&&b&&a.type===b.type&&a.workspace===b.workspace&&a.uid===b.uid);
 function init(){
  const form=$('gasto-form'),panel=$('lancamento-rapido'),toggle=$('quick-native-toggle'),phrase=$('quick-native-phrase'),apply=$('quick-native-apply'),mic=$('quick-native-mic'),micHelp=$('quick-native-mic-help'),review=$('quick-native-review'),status=$('quick-native-status');
  const title=$('quick-native-title'),previewTools=$('quick-native-preview-tools'),previewStatus=$('quick-native-preview-status'),secondary=$('quick-native-secondary'),manual=$('quick-native-manual'),other=$('quick-native-other');
  if(!form||!panel||!toggle||!phrase||!apply||!mic||!micHelp||!review||!status||!title||!previewTools||!previewStatus||!secondary||!manual||!other)return false;
  if(panel.dataset.wired)return true;
  panel.dataset.wired='1';
  const params=new URLSearchParams(location.search);
  // Edit and repeat retain the original native UI; login/redirect remains untouched.
  if(params.has('edit')||params.has('repetir'))return true;
  const method=$('f-pagamento'),card=$('f-cartao'),cat=$('f-categoria'),amount=$('f-valor'),merchant=$('f-local'),person=$('f-pessoa'),date=$('f-data');
  const submit=form.querySelector('button[type=submit]');
  if(!method||!card||!cat||!amount||!merchant||!person||!date||!submit)return true;
  // Presentation only, activated after the existing login/terms guard.
  // No storage or propagation of this flag; reopening the ordinary page restores its menu.
  const shortcut=params.getAll('atalho').join(',')==='1';
  const voiceLaunch=$('quick-voice-open'),voiceContent=$('quick-voice-content');
  const compactVoice=Boolean(shortcut&&voiceLaunch&&voiceContent);
  let voiceExpanded=!compactVoice;
  const stepHead=$('quick-step-head'),stepProgress=$('quick-step-progress'),stepQuestion=$('quick-step-question'),stepMessage=$('quick-step-message'),stepOptions=$('quick-step-options'),stepNavigation=$('quick-step-navigation'),stepBack=$('quick-step-back'),stepNext=$('quick-step-next');
  const manualWizard=shortcut&&stepHead&&stepProgress&&stepQuestion&&stepMessage&&stepOptions&&stepNavigation&&stepBack&&stepNext;
  let wizardStep=null,summaryAdjusting=false,summarySubmitArmed=false;
  const summary=$('quick-summary'),summaryFields=$('quick-summary-fields'),summaryWarnings=$('quick-summary-warnings'),summaryNativeMessage=$('quick-summary-native-message'),summaryConfirm=$('quick-summary-confirm'),summaryAdjust=$('quick-summary-adjust'),summaryEditor=$('quick-summary-editor'),summaryEditorFields=$('quick-summary-editor-fields'),summaryReturn=$('quick-summary-return');
  const summaryEnabled=Boolean(shortcut&&summary&&summaryFields&&summaryWarnings&&summaryNativeMessage&&summaryConfirm&&summaryAdjust&&summaryEditor&&summaryEditorFields&&summaryReturn);
  const full=$('quick-native-open-full');
  if(shortcut&&full){document.body.dataset.quickShortcut='1';full.hidden=false;if(manualWizard){manual.textContent='Lançar manualmente';title.after(manual);}}
  let mode='compose',nativeSubmission=false,lastAppliedPhrase=null,filling=false,suggestedCategory=null,suggestedMerchantPrefix=null,pendingAccountSelection=false;
  const confirmAccount=$('quick-account-confirm');
  const autoValues=new Map(),notes=new Map();
  const normalOnly=['launch-choices','launch-shortcuts-link','launch-shortcuts','launch-recent','launch-legacy-help','favorite-save'].map($).filter(Boolean);
  let timeChoiceButton=null;
  const clearTimeChoice=()=>{timeChoiceButton?.remove();timeChoiceButton=null;};
  const showText=message=>{clearTimeChoice();status.textContent=message;previewStatus.textContent=message;renderSummary();renderVoiceEntry();};
  function renderVoiceEntry(){
   if(!compactVoice)return;
   voiceLaunch.hidden=mode!=='compose'||voiceExpanded;
   voiceLaunch.setAttribute('aria-expanded',String(voiceExpanded));
   voiceContent.hidden=!voiceExpanded;
   const message=status.textContent.trim();
   status.hidden=mode==='compose'&&!voiceExpanded&&(!message||message==='Envie o texto para conferir os campos. Nada é salvo automaticamente.');
  }
  function clearNotes(){
   for(const [node,entry] of notes){
    entry.note.remove();node.classList.remove('quick-needs-review');
    if(entry.beforeDescription===null)node.removeAttribute('aria-describedby');else node.setAttribute('aria-describedby',entry.beforeDescription);
    if(entry.beforeInvalid===null)node.removeAttribute('aria-invalid');else node.setAttribute('aria-invalid',entry.beforeInvalid);
   }
   notes.clear();
  }
  function renderAccountSelection(){
   if(!confirmAccount)return;
   const visible=pendingAccountSelection&&mode!=='compose'&&(!wizardStep||wizardStep==='review');
   confirmAccount.hidden=!visible;
   if(visible){
    const value=card.value,withoutCard=['Pix','Dinheiro'].includes(method.value),policy=withoutCard?{mode:'legacy'}:entryCardPolicySnapshot();
    confirmAccount.disabled=Boolean(!scope()||submit.disabled||!withoutCard&&(!['legacy','restricted'].includes(policy.mode)||!wizardCardAllowed(value,policy)));
    confirmAccount.textContent=withoutCard?'Confirmar forma sem cartão':method.value==='Débito'&&!value?'Confirmar sem conta indicada':'Confirmar cartão/conta escolhido';
   }
  }
  function renderNotes(){
   renderAccountSelection();clearNotes();if(mode!=='preview'){renderSummary();return;}
   const requirements=[
    [amount,!Number.isFinite(manualEntryAmount(amount.value)),'Informe o valor.'],
    [merchant,!merchant.value.trim(),'Informe o estabelecimento.'],
    [cat,!choices(cat).includes(cat.value),'Escolha a categoria.'],
    [method,!choices(method).includes(method.value),'Escolha a forma de pagamento.'],
    [card,pendingAccountSelection||method.value==='Crédito'&&!choices(card).includes(card.value),'Escolha ou confirme um cartão/conta deste espaço.'],
    [date,!manualEntryDate(date.value),'Confira a data do gasto.'],
    [person,!choices(person).includes(person.value),'Escolha quem gastou.']
   ];
   for(const [node,missing,label] of requirements){
    const suggested=node===cat&&suggestedCategory&&node.value===suggestedCategory;
    if(!missing&&!suggested)continue;
    const note=document.createElement('small');note.id='quick-note-'+node.id;note.className='quick-field-note';
    note.textContent=missing?label:'Categoria sugerida; confira.';
    const beforeDescription=node.getAttribute('aria-describedby'),beforeInvalid=node.getAttribute('aria-invalid');
    node.after(note);node.setAttribute('aria-describedby',[beforeDescription,note.id].filter(Boolean).join(' '));
    if(missing){node.classList.add('quick-needs-review');node.setAttribute('aria-invalid','true');}
    notes.set(node,{note,beforeDescription,beforeInvalid});
   }
   renderSummary();
  }
  function showMode(next,scroll=false,expandVoice=false){
   clearTimeChoice();
   mode=next;voiceExpanded=!compactVoice||next==='compose'&&expandVoice;document.body.dataset.quickMode=next;summaryAdjusting=false;summarySubmitArmed=false;if(next!=='manual')wizardStep=null;
   panel.hidden=next!=='compose';form.hidden=next==='compose';
   previewTools.hidden=next==='compose';secondary.hidden=next==='manual';
   manual.hidden=next==='manual';other.hidden=next!=='compose';
   toggle.hidden=next==='compose';toggle.textContent=next==='manual'?'Voltar ao texto':'Editar texto';
   normalOnly.forEach(node=>node.hidden=next!=='manual');
   title.textContent=next==='compose'?'Registrar gasto':next==='preview'?'Conferir gasto':'Lançar gasto';
   submit.textContent=next==='preview'?'Confirmar gasto':'Lançar gasto';
   if(next==='compose')other.open=false;
   renderNotes();renderWizard();renderVoiceEntry();
   if(scroll)requestAnimationFrame(()=>{title.scrollIntoView({block:'start',behavior:'auto'});});
  }
  // Canonical route opens this dedicated state after the native authentication guard.
  showMode('compose');
  const goHash=()=>{if(nativeSaving())return;if(location.hash==='#lancamento-rapido')showMode('compose',false,true);else if(location.hash==='#launch-shortcuts'){manualMode(false);$('launch-shortcuts')?.scrollIntoView({block:'start'});}};
  const nativeSaving=()=>nativeSubmission&&submit.disabled;
  const fullLink=full?.querySelector('a');
  fullLink?.addEventListener('click',event=>{if(nativeSaving())event.preventDefault();});
  const updateModeControls=()=>{const busy=nativeSaving();if(busy||submit.disabled)clearTimeChoice();for(const node of [toggle,manual,$('quick-native-telegram'),stepBack,stepNext])if(node)node.disabled=busy;if(fullLink)fullLink.setAttribute('aria-disabled',String(busy));if(wizardStep)renderWizard();renderAccountSelection();renderSummary();};
  new MutationObserver(updateModeControls).observe(submit,{attributes:true,attributeFilter:['disabled']});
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
   review.hidden=!pending||Boolean(wizardStep&&wizardStep!=='review');review.disabled=!current||Boolean(lockedBase())||apply.disabled||Boolean(wizardStep&&wizardStep!=='review');
   if(!pending){renderSummary();return;}
   review.textContent=current?'Confirmar destino '+SPACE_LABEL[current.type]:'Aguardar espaço';
   if(updateStatus)showText(wizardStep&&wizardStep!=='review'?'O espaço mudou. Confira as opções do espaço atual e confirme o destino na última etapa.':guardText());else renderSummary();
  };
  const tell=message=>{if(mustReview()){refreshReview(false);showText(message+' '+guardText());}else showText(message);};
  const clearGuardMessage=()=>{const output=$('form-msg');if(output&&guardMessage&&output.textContent===guardMessage)output.textContent='';guardMessage='';};
  const acceptCurrentScope=current=>{draftScope=current;reviewRequired=false;clearGuardMessage();review.hidden=true;review.disabled=false;};
  const wizardQuestions={amount:'Qual o valor do gasto?',merchant:'Qual foi o estabelecimento?',method:'Qual foi a forma de pagamento?',card:'Qual cartão ou conta foi utilizado?',category:'Qual a categoria?',review:'Confira antes de lançar'};
  function steps(){
   const list=['amount','merchant','method'];
   if(['Crédito','Débito'].includes(method.value))list.push('card');
   list.push('category','review');return list;
  }
  function stepError(text){if(stepMessage)stepMessage.textContent=text||'';}
  function wizardCardAllowed(value,policy=null){
   if(!value)return method.value==='Débito';
   if(!choices(card).includes(value)||card.disabled)return false;
   policy=policy||entryCardPolicySnapshot();
   if(!['legacy','restricted'].includes(policy.mode))return false;
   const chosen=entryCardByLabel(value);
   return Boolean(chosen&&entryCardForPolicy(policy,chosen));
  }
  function summaryActive(){return summaryEnabled&&(mode==='preview'||mode==='manual'&&wizardStep==='review');}
  function summaryProblems(){
   const out=[],current=scope(),value=manualEntryAmount(amount.value),payment=method.value,invoice=$('f-fatura-confirmada');
   if(!current)out.push('Aguarde o espaço atual carregar.');
   if(mustReview())out.push('Confirme o destino atual antes de lançar.');
   if(!Number.isFinite(value)||value<=0)out.push('Informe o valor.');
   if(!merchant.value.trim())out.push('Informe o estabelecimento.');
   if(!choices(cat).includes(cat.value)||!validExpenseCategory(cat.value))out.push('Escolha a categoria.');
   if(!choices(method).includes(payment)||!['Pix','Débito','Crédito','Dinheiro'].includes(payment))out.push('Escolha a forma de pagamento.');
   if(pendingAccountSelection)out.push('Escolha ou confirme o cartão/conta em Ajustar.');
   if(current&&(payment==='Crédito'||payment==='Débito'&&card.value)&&!wizardCardAllowed(card.value))out.push('Escolha um cartão/conta autorizado ou aguarde a conferência.');
   if(!manualEntryDate(date.value))out.push('Confira a data.');
   if(!choices(person).includes(person.value)||!nomesDoEspaco.includes(person.value))out.push('Escolha quem gastou.');
   if($('f-interna')?.checked)out.push('Transferência interna: em Ajustar, desmarque para lançar uma despesa ou escolha Abrir Finance completo.');
   if(invoice&&!invoice.disabled&&invoice.value&&!confirmedInvoiceMonth({data:date.value,pagamento:payment,fatura_confirmada_mes:invoice.value}))out.push('Confira o mês da fatura.');
   if(Array.from(form.elements).some(node=>node.willValidate&&!node.validity.valid)&&!out.length)out.push('Confira os campos obrigatórios em Ajustar.');
   return [...new Set(out)];
  }
  const optionLabel=node=>node.selectedOptions?.[0]?.textContent?.trim()||node.value||'A conferir';
  const dateLabel=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)?value.split('-').reverse().join('/'):value||'A conferir';
  function knownMerchantSpelling(from,trimmed,favorites,recent){
   const safeName=value=>typeof value==='string'&&value.trim().length>=4&&value.trim().length<=80&&!/[\p{Cc}\uFFFD]/u.test(value)&&/[\p{L}]/u.test(value);
   const variants=[from,trimmed].filter(safeName).map(x=>norm(x.trim()));
   if(!variants.length||!Array.isArray(favorites)||favorites.length>30||!Array.isArray(recent)||recent.length>5)return null;
   const names=[];
   for(const [list,source] of [[favorites,'favorito'],[recent,'lançamento recente']])for(const value of list)if(safeName(value))names.push({to:value.trim(),source});
   if(names.some(n=>variants.includes(norm(n.to))))return null;
   const repeatedDifference=(left,right)=>{let a=Array.from(left),b=Array.from(right);if(a.length>b.length)[a,b]=[b,a];if(b.length!==a.length+1)return false;return b.some((ch,i)=>/\p{L}/u.test(ch)&&(b[i-1]===ch||b[i+1]===ch)&&a.join('')===[...b.slice(0,i),...b.slice(i+1)].join(''));};
   const matches=new Map();for(const entry of names)if(variants.some(from=>repeatedDifference(from,norm(entry.to)))&&!matches.has(entry.to))matches.set(entry.to,entry);
   return matches.size===1?[...matches.values()][0]:null;
  }
  function merchantClassTrim(from,token){
   const edges=new Map();for(const x of scans(norm(from),token)){
    if(x.start===0&&/^\s/u.test(from.slice(x.end)))edges.set('start:'+x.end,{to:from.slice(x.end).trim(),side:'start'});
    if(x.end===from.length&&/\s$/u.test(from.slice(0,x.start)))edges.set('end:'+x.start,{to:from.slice(0,x.start).trim(),side:'end'});
   }
   if(edges.size!==1)return null;const edge=[...edges.values()][0];return edge.to&&edge.to.length<=80&&/[\p{L}]/u.test(edge.to)?edge:null;
  }
  function merchantTrimChoice(){
   if(!summaryActive()||summaryAdjusting||mode!=='preview'||locked()||nativeSaving()||apply.disabled||!scope()||!draftScope||summaryProblems().length||mustReview()||phrase.value!==lastAppliedPhrase||!suggestedCategory||cat.value!==suggestedCategory||typeof suggestedMerchantPrefix!=='string'||!suggestedMerchantPrefix.trim()||!isUntouched(merchant)||merchant.disabled)return null;
   const from=merchant.value.trim(),edge=merchantClassTrim(from,suggestedMerchantPrefix);
   return edge?{from,to:edge.to,side:edge.side,category:suggestedCategory,epoch:scopeEpoch}:null;
  }
  function currentKnownMerchantNames(current){
   if(!current?.uid||!sameScope(current,scope())||typeof Auth==='undefined'||typeof Auth.getUserId!=='function'||Auth.getUserId()!==current.uid||typeof Store==='undefined'||typeof Store._isRemote!=='function'||!Store._isRemote()||Store._readFailed!==false)return [];
   const favorites=typeof financePreferences!=='undefined'&&typeof preferenceContext!=='undefined'&&preferenceContext?.user_id===current.uid&&preferenceContext.workspace_id===current.workspace&&Array.isArray(financePreferences?.favoritos)?financePreferences.favoritos.length<=30?financePreferences.favoritos.map(item=>item?.local):null:[];
   const recent=typeof financeRecentMerchantNames==='function'?financeRecentMerchantNames(current):[];
   if(!Array.isArray(favorites)||favorites.length>30||!Array.isArray(recent)||recent.length>5)return [];
   return [...favorites,...recent].filter(n=>typeof n==='string');
  }
  function merchantNameChoice(){
   const trim=merchantTrimChoice();
   if(!summaryActive()||summaryAdjusting||mode!=='preview'||locked()||nativeSaving()||apply.disabled||!draftScope||summaryProblems().length||mustReview()||phrase.value!==lastAppliedPhrase||!isUntouched(merchant)||merchant.disabled)return trim;
   const current=scope();
   if(!current?.uid||typeof Auth==='undefined'||typeof Auth.getUserId!=='function'||Auth.getUserId()!==current.uid||typeof Store==='undefined'||typeof Store._isRemote!=='function'||!Store._isRemote()||Store._readFailed!==false)return trim;
   const favorites=typeof financePreferences!=='undefined'&&typeof preferenceContext!=='undefined'&&preferenceContext?.user_id===current.uid&&preferenceContext.workspace_id===current.workspace&&Array.isArray(financePreferences?.favoritos)?financePreferences.favoritos.length<=30?financePreferences.favoritos.map(item=>item?.local):null:[];
   const recent=typeof financeRecentMerchantNames==='function'?financeRecentMerchantNames(current):[];
   const from=merchant.value.trim(),found=knownMerchantSpelling(from,trim?.to,favorites,recent);
   if(!found)return trim;
   let to=found.to;
   if(trim){const edge=merchantClassTrim(to,suggestedMerchantPrefix);if(edge){if(edge.side!==trim.side)return trim;to=edge.to;}else if(Math.abs(Array.from(norm(to)).length-Array.from(norm(trim.to)).length)!==1)return trim;if(norm(to)===norm(trim.to))return trim;}
   if(!to||to.length>80||!/[\p{L}]/u.test(to))return trim;
   return {from,to,category:cat.value,epoch:scopeEpoch,source:found.source};
  }
  function renderSummary(){
   if(!summaryEnabled)return;
   const active=summaryActive();
   if(!active){summary.hidden=true;summaryEditor.hidden=true;summaryReturn.hidden=true;delete document.body.dataset.quickSummary;form.hidden=mode==='compose';return;}
   const editing=summaryAdjusting;
   document.body.dataset.quickSummary=editing?'adjust':'receipt';
   summary.hidden=editing;summaryEditor.hidden=!editing;summaryReturn.hidden=!editing;form.hidden=!editing;
   const current=scope(),payment=method.value,invoice=$('f-fatura-confirmada'),value=manualEntryAmount(amount.value);
   const rows=[
    ['Valor',Number.isFinite(value)&&value>0?brl(value):'A conferir'],
    ['Local',merchant.value.trim()||'A conferir'],
    ['Categoria',cat.value?optionLabel(cat):'A conferir'],
    ['Pagamento',payment?optionLabel(method):'A conferir']
   ];
   if(payment==='Crédito'||payment==='Débito')rows.push(['Cartão / conta',card.value?optionLabel(card):payment==='Débito'?'Sem conta indicada':'A conferir']);
   rows.push(['Espaço',current?SPACE_LABEL[current.type]:'A conferir'],['Data',dateLabel(date.value)],['Quem gastou',person.value?optionLabel(person):'A conferir']);
   if($('f-interna')?.checked)rows.push(['Tipo','Transferência interna (não entra nas despesas)']);
   if(invoice&&!invoice.disabled)rows.push(['Mês da fatura',invoice.value?invoice.value.split('-').reverse().join('/'):'Calculado pelo ciclo']);
   const rowSignature=JSON.stringify(rows);
   if(summaryFields.dataset.signature!==rowSignature){
    summaryFields.dataset.signature=rowSignature;summaryFields.replaceChildren();
    for(const [label,text] of rows){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=text;summaryFields.append(dt,dd);}
   }
   const problems=summaryProblems(),warnings=[...problems];
   const cycle=$('gasto-ciclo-aviso')?.textContent?.trim();if(cycle)warnings.push(cycle);
   if(suggestedCategory&&cat.value===suggestedCategory)warnings.push('Categoria sugerida; confira.');
   const interpretation=previewStatus.textContent||'';
   for(const part of interpretation.split(/(?<=\.)\s+/u))if(/^(?:Mantive|Não escolhi|Revise|Falta conferir|Cartão sugerido)/u.test(part))warnings.push(part);
   const warningTexts=[...new Set(warnings.filter(Boolean))],choice=merchantNameChoice(),warningSignature=JSON.stringify([warningTexts,choice]);
   if(summaryWarnings.dataset.signature!==warningSignature){
    summaryWarnings.dataset.signature=warningSignature;summaryWarnings.replaceChildren();
    if(warningTexts.length){const list=document.createElement('ul');for(const msg of warningTexts){const item=document.createElement('li');item.textContent=msg;list.append(item);}summaryWarnings.append(list);}
    if(choice){
     const button=document.createElement('button');button.type='button';button.className='btn-ghost';button.textContent=choice.source?'Usar “'+choice.to+'” no local':'Usar só “'+choice.to+'” no local';
     if(choice.source){button.title='Nome já usado em '+choice.source;button.setAttribute('aria-label',button.textContent+' — nome já usado em '+choice.source);}
     button.addEventListener('click',()=>{
      const now=merchantNameChoice();
      if(!button.isConnected||!now||JSON.stringify(now)!==JSON.stringify(choice))return;
      merchant.value=choice.to;autoValues.delete(merchant);suggestedMerchantPrefix=null;
      try{filling=true;merchant.dispatchEvent(new Event('input',{bubbles:true}));}finally{filling=false;}
      renderNotes();summaryAdjust.focus({preventScroll:false});
     });summaryWarnings.append(button);
    }
   }
   summaryWarnings.hidden=!warningTexts.length&&!choice;
   const nativeMessage=$('form-msg')?.textContent?.trim()||'';
   if(summaryNativeMessage.textContent!==nativeMessage)summaryNativeMessage.textContent=nativeMessage;
   summaryNativeMessage.hidden=!nativeMessage;
   const busy=nativeSaving()||submit.disabled;
   summaryConfirm.disabled=editing||busy||problems.length>0;
   summaryConfirm.textContent=nativeSaving()?'Salvando…':'Confirmar gasto';
   summaryAdjust.disabled=busy;summaryReturn.disabled=busy;
   const editorFields=[['Valor',amount],['Local',merchant],['Categoria',cat],['Pagamento',method],['Cartão / conta',card],['Data',date],['Quem gastou',person],['Mês da fatura',invoice],['Transferência interna',$('f-interna')]].filter(([,node])=>node&&!node.disabled&&!node.closest('[hidden]'));
   // While the receipt hides the form, retain the editor list until it is opened.
   if(editing){
    const signature=editorFields.map(([label,node])=>label+'|'+node.id).join('\n');
    if(summaryEditorFields.dataset.signature!==signature){
     summaryEditorFields.dataset.signature=signature;summaryEditorFields.replaceChildren();
     for(const [label,node] of editorFields){const button=document.createElement('button');button.type='button';button.className='btn-ghost';button.textContent=label;button.addEventListener('click',()=>{if(summaryAdjusting&&!submit.disabled&&!node.disabled&&!node.closest('[hidden]')){try{node.focus({preventScroll:false});}catch{node.focus();}}});summaryEditorFields.append(button);}
    }
   }
  }
  function openSummaryEditor(focus=true){
   if(!summaryActive()||submit.disabled)return;
   summaryAdjusting=true;summarySubmitArmed=false;renderSummary();
   if(focus)$('quick-summary-editor-title')?.focus({preventScroll:false});
  }
  if(summaryEnabled){
   summaryAdjust.addEventListener('click',()=>openSummaryEditor());
   summaryReturn.addEventListener('click',()=>{
    if(!summaryActive()||submit.disabled)return;
    summaryAdjusting=false;summarySubmitArmed=false;renderSummary();
    if(summaryConfirm.disabled)summaryAdjust.focus({preventScroll:false});else summaryConfirm.focus({preventScroll:false});
   });
   summaryConfirm.addEventListener('click',()=>{
    if(!summaryActive()||summaryAdjusting||submit.disabled)return;
    const problems=summaryProblems();
    if(problems.length){renderSummary();openSummaryEditor();return;}
    summarySubmitArmed=true;
    try{if(typeof form.requestSubmit==='function')form.requestSubmit(submit);else submit.click();}
    finally{summarySubmitArmed=false;renderSummary();}
   });
   form.addEventListener('invalid',event=>{
    if(summaryActive()&&!summaryAdjusting){
     // Never leave an invalid native control hidden from its browser validation.
     summarySubmitArmed=false;openSummaryEditor(false);
    }
   },true);
   form.addEventListener('keydown',event=>{
    if(summaryActive()&&summaryAdjusting&&event.key==='Enter'&&event.target!==submit&&!(event.target instanceof HTMLButtonElement))event.preventDefault();
   });
   for(const id of ['gasto-ciclo-aviso','form-msg']){const node=$(id);if(node)new MutationObserver(renderSummary).observe(node,{subtree:true,childList:true,characterData:true});}
   for(const id of ['gasto-cartao-field','gasto-fatura-confirmada']){const node=$(id);if(node)new MutationObserver(renderSummary).observe(node,{attributes:true,attributeFilter:['hidden']});}
   const invoice=$('f-fatura-confirmada');if(invoice)new MutationObserver(renderSummary).observe(invoice,{attributes:true,attributeFilter:['disabled','min','max']});
  }
  function validateStep(step){
   if(!scope())return 'Aguarde o espaço atual carregar.';
   if(step==='amount'&&(!Number.isFinite(manualEntryAmount(amount.value))||manualEntryAmount(amount.value)<=0))return 'Informe um valor maior que zero.';
   if(step==='merchant'&&!merchant.value.trim())return 'Informe o estabelecimento.';
   if(step==='method'&&!choices(method).includes(method.value))return 'Escolha a forma de pagamento.';
   if(step==='card'&&!wizardCardAllowed(card.value))return 'Escolha uma opção autorizada neste espaço ou aguarde os cartões carregarem.';
   if(step==='category'&&!choices(cat).includes(cat.value))return 'Escolha a categoria.';
   return '';
  }
  function showWizardStep(step,focus=false){
   wizardStep=step;summaryAdjusting=false;summarySubmitArmed=false;stepError('');renderWizard();refreshReview(false);renderAccountSelection();renderSummary();
   if(focus){const input=step==='amount'?amount:step==='merchant'?merchant:null;
    if(input){if(root.matchMedia('(max-width:650px)').matches)input.focus();else try{input.focus({preventScroll:true});}catch{input.focus();}}
    else if(step==='review'){const target=summaryActive()?(summaryConfirm.disabled?summaryAdjust:summaryConfirm):submit;target.focus({preventScroll:true});}
    else stepOptions.querySelector('button')?.focus({preventScroll:true});
   }
  }
  function advanceWizard(){
   if(!wizardStep||wizardStep==='review'||nativeSaving())return;
   const error=validateStep(wizardStep);if(error){stepError(error);renderWizard();return;}
   const list=steps(),index=list.indexOf(wizardStep);
   if(index<0){showWizardStep('method',true);return;}
   showWizardStep(list[index+1]||'review',true);
  }
  function renderWizard(){
   if(!manualWizard)return;
   const active=mode==='manual'&&wizardStep!==null;
   stepHead.hidden=!active;stepNavigation.hidden=!active;
   for(const [input,step] of [[amount,'amount'],[merchant,'merchant']]){if(active&&wizardStep===step)input.setAttribute('enterkeyhint','next');else input.removeAttribute('enterkeyhint');}
   if(!active){delete document.body.dataset.quickStep;renderSummary();return;}
   const list=steps(),index=list.indexOf(wizardStep);
   if(index<0){wizardStep='method';}
   document.body.dataset.quickStep=wizardStep;
   const current=scope(),busy=nativeSaving();
   title.textContent=wizardStep==='review'?'Conferir gasto':'Registrar gasto';
   if(!busy)submit.textContent='Confirmar gasto';
   stepProgress.textContent='Etapa '+(list.indexOf(wizardStep)+1)+' de '+list.length+(current?' · '+SPACE_LABEL[current.type]:'');
   stepQuestion.textContent=wizardQuestions[wizardStep];
   stepBack.textContent=wizardStep==='amount'?'Voltar ao texto':'Voltar';
   stepBack.disabled=busy;stepNext.hidden=wizardStep==='review';stepNext.disabled=busy||!current;
   stepNext.textContent=wizardStep==='category'?'Conferir gasto':'Avançar';
   const selected=wizardStep==='method'?method:wizardStep==='card'?card:wizardStep==='category'?cat:null;
   // Derive tap targets only from the existing enabled native options.
   const policy=selected===card&&current&&!selected.disabled?entryCardPolicySnapshot():null;
   const eligible=selected&&current&&!selected.disabled?Array.from(selected.options).filter(o=>!o.disabled&&(o.value||selected===card)&&(selected!==card||wizardCardAllowed(o.value,policy))):[];
   const sig=selected?[wizardStep,current?.workspace,current?.uid,scopeEpoch,selected.value,busy,selected.disabled,policy?.mode,...eligible.map(o=>[o.value,o.textContent].join('|'))].join('\n'):'';
   if(stepOptions.dataset.signature!==sig){
    stepOptions.dataset.signature=sig;stepOptions.replaceChildren();
    if(selected&&current&&!busy&&!selected.disabled){
     const visibleOptions=eligible;
     if(selected===method){const order=['Crédito','Débito','Pix','Dinheiro'];visibleOptions.sort((a,b)=>order.indexOf(a.value)-order.indexOf(b.value));}
     for(const opt of visibleOptions){
      const button=document.createElement('button');button.type='button';button.className='btn-ghost quick-step-choice';button.textContent=opt.textContent;
      button.setAttribute('aria-pressed',String(selected.value===opt.value));
      const target=opt.value,expected=wizardStep,expectedScope=current,expectedEpoch=scopeEpoch;
      button.addEventListener('click',()=>{
       if(wizardStep!==expected||expectedEpoch!==scopeEpoch||!sameScope(expectedScope,scope())||nativeSaving()||selected.disabled)return;
       if(!Array.from(selected.options).some(o=>!o.disabled&&o.value===target)||selected===card&&!wizardCardAllowed(target)){stepError('A opção mudou. Escolha novamente.');renderWizard();return;}
       selected.value=target;selected.dispatchEvent(new Event('change',{bubbles:true}));advanceWizard();
      });
      stepOptions.append(button);
     }
    }
   }
   renderSummary();
  }
  if(manualWizard){
   stepNext.addEventListener('click',advanceWizard);
   stepBack.addEventListener('click',()=>{
    if(!wizardStep||nativeSaving())return;
    const list=steps(),i=list.indexOf(wizardStep);
    if(i<=0){showMode('compose',true,true);return;}showWizardStep(list[i-1],true);
   });
   for(const node of [method,card,cat,person,date])node.addEventListener('change',()=>queueMicrotask(renderWizard));
   new MutationObserver(renderWizard).observe(card,{childList:true,attributes:true,attributeFilter:['disabled','required']});
   new MutationObserver(renderWizard).observe(cat,{childList:true});
   const cycle=$('gasto-ciclo-aviso');if(cycle)new MutationObserver(renderWizard).observe(cycle,{childList:true,characterData:true,subtree:true});
   form.addEventListener('keydown',event=>{
    if(!wizardStep||event.key!=='Enter'||event.target===submit||event.target instanceof HTMLButtonElement)return;
    // Enter from composition is not a request to advance. The native submit guard
    // still blocks every incomplete wizard step and unarmed compact receipt.
    if(event.isComposing||event.keyCode===229)return;
    event.preventDefault();
    const expected=wizardStep==='amount'?amount:wizardStep==='merchant'?merchant:null;
    if(expected&&event.target===expected&&!event.repeat)advanceWizard();
   });
   // Safari may shrink only the visual viewport when the keyboard appears.
   // If the input and its two buttons fit together, reveal them on resize.
   // Otherwise leave normal scrolling intact; never move the keyboard or blur.
   const viewport=root.visualViewport;
   let keyboardFrame=0;
   const keepWizardControlsVisible=()=>{
    if(keyboardFrame)return;
    keyboardFrame=root.requestAnimationFrame(()=>{
     keyboardFrame=0;
     const input=wizardStep==='amount'?amount:wizardStep==='merchant'?merchant:null;
     if(!input||mode!=='manual'||document.activeElement!==input||!root.matchMedia('(max-width:650px)').matches||!viewport||root.innerHeight-viewport.height<100||viewport.scale!==1||stepNavigation.hidden)return;
     const field=input.getBoundingClientRect(),buttons=stepNavigation.getBoundingClientRect();
     const top=viewport.offsetTop,bottom=top+viewport.height,padding=12;
     if(buttons.bottom-field.top>viewport.height-2*padding)return;
     const delta=buttons.bottom+padding-bottom;
     if(delta>0&&field.top-delta>=top+padding)root.scrollBy(0,Math.ceil(delta));
    });
   };
   viewport?.addEventListener('resize',keepWizardControlsVisible,{passive:true});
  }
  const Speech=root.SpeechRecognition||root.webkitSpeechRecognition;
  let recognition=null,speechActive=false,speechGeneration=0,speechDraftEdited=false;
  const micLabel=mic.querySelector('span');
  const micState=active=>{mic.setAttribute('aria-pressed',String(active));mic.setAttribute('aria-label',active?'Parar ditado':'Ditar gasto no microfone');if(micLabel)micLabel.textContent=active?'Parar':'Falar';};
  micState(false);mic.disabled=!Speech;mic.hidden=!Speech;mic.parentElement.classList.toggle('has-native-mic',Boolean(Speech));
  if(!Speech)micHelp.textContent='Para falar, use o microfone do teclado do celular. Também pode digitar normalmente.';
  function finishSpeech(generation){
   if(generation!==speechGeneration)return;
   speechGeneration++;speechActive=false;recognition=null;micState(false);apply.disabled=false;
   if(mustReview())refreshReview(false);
  }
  function stopSpeech(abort=false){
   if(!speechActive)return;
   const activeRecognition=recognition;
   if(abort){speechGeneration++;speechActive=false;recognition=null;micState(false);apply.disabled=false;if(mustReview())refreshReview(false);}
   try{if(abort)activeRecognition?.abort();else activeRecognition?.stop();}catch{if(!abort){finishSpeech(speechGeneration);try{activeRecognition?.abort();}catch{}tell('Não foi possível encerrar o ditado normalmente. Confira o texto ou tente novamente.');}}
  }
  toggle.addEventListener('click',()=>{if(nativeSaving())return;stopSpeech(true);showMode('compose',true,true);});
  function manualMode(scroll=true){
   if(nativeSaving())return;
   stopSpeech(true);
   if(lastAppliedPhrase!==null&&phrase.value!==lastAppliedPhrase){
    const preserved=[];try{filling=true;clearPriorAutos(new Set(),preserved);}catch{}finally{filling=false;}
    tell('Texto alterado ainda não enviado. Revise os campos manuais.'+(preserved.length?' Mantive '+[...new Set(preserved)].join(', ')+' devido à seleção manual; confira.':''));
   }
   if(manualWizard){const current=scope();if(!current){tell('Aguarde o Finance carregar.');return;}if(!draftScope)draftScope=current;wizardStep='amount';}
   showMode('manual',scroll);refreshReview(false);
   if(manualWizard)showWizardStep('amount',true);
  }
  manual.addEventListener('click',()=>manualMode());
  for(const [id,selector] of [['quick-native-telegram','.launch-telegram']]){
   $(id)?.addEventListener('click',()=>{manualMode(false);const item=document.querySelector(selector);if(item){item.open=true;item.scrollIntoView({block:'start'});}});
  }
  function toggleSpeech(){
   if(mode!=='compose'||compactVoice&&!voiceExpanded)return;
   if(speechActive){stopSpeech(false);return;}
   const initial=scope(),epoch=scopeEpoch,initialText=phrase.value;
   if(!Speech||!initial||lockedBase()||apply.disabled){tell('Aguarde o Finance ou use o microfone do teclado.');return;}
   const generation=++speechGeneration;
   let lastWritten=initialText,hadFinal=false,tooLong=false,acceptedSegments=[];
   speechDraftEdited=false;
   try{
    recognition=new Speech();recognition.lang='pt-BR';recognition.continuous=false;recognition.interimResults=false;recognition.maxAlternatives=1;
    recognition.onresult=e=>{
     if(generation!==speechGeneration||!speechActive||mode!=='compose'||epoch!==scopeEpoch||!sameScope(initial,scope())||speechDraftEdited||phrase.value!==lastWritten)return;
     // SpeechRecognitionEvent.results is the whole current list, not a chunk
     // to append on every callback. Retain each final segment once, in order.
     const results=e?.results,segments=[];
     if(!results||!Number.isSafeInteger(results.length)||results.length>64){tooLong=true;tell('Ditado incompleto ou muito longo. Confira o texto.');return;}
     for(let i=0;i<results.length;i++){
      const result=results[i];if(!result||result.isFinal!==true)break;
      const words=typeof result?.[0]?.transcript==='string'?result[0].transcript.trim():'';
      if(!words)break;segments.push(words);
     }
     // Previously finalized results must not be retracted or rewritten.
     if(segments.length<acceptedSegments.length||acceptedSegments.some((part,i)=>segments[i]!==part)){tooLong=true;tell('Ditado incompleto. Confira o texto que já foi captado.');return;}
     const joinSpeech=(left,right)=>left&&right?left+(/^[,.;:!?]/u.test(right)?'':' ')+right:left||right;
     const transcript=segments.reduce(joinSpeech,'');
     const next=joinSpeech(initialText.trim(),transcript);
     if(!transcript)return;
     if(next.length>500){tooLong=true;tell('Ditado muito longo. Confira o texto ou complete digitando.');return;}
     phrase.value=lastWritten=next;acceptedSegments=segments;hadFinal=true;tooLong=false;
     tell('Confira o texto e toque em Enviar para conferir.');
    };
    recognition.onerror=e=>{if(generation!==speechGeneration||!speechActive)return;const current=mode==='compose'&&epoch===scopeEpoch&&sameScope(initial,scope());if(current)tell(e.error==='not-allowed'?'Microfone não autorizado. Digite ou use o microfone do teclado.':'Ditado indisponível. Digite ou use o microfone do teclado.');finishSpeech(generation);if(current&&compactVoice&&mode==='compose'&&voiceExpanded&&document.activeElement===mic)try{phrase.focus({preventScroll:false});}catch{phrase.focus();}};
    recognition.onend=()=>{
     if(generation!==speechGeneration||!speechActive)return;
     if(mode==='compose'&&epoch===scopeEpoch&&sameScope(initial,scope())){
      if(speechDraftEdited||phrase.value!==lastWritten)tell('Ditado encerrado. Mantive o texto que você editou. Confira antes de enviar.');
      else if(tooLong)tell('Ditado incompleto ou muito longo. Confira o texto ou complete digitando.');
      else if(!hadFinal)tell('Não recebi nenhuma fala. Toque em Falar para tentar novamente ou digite o gasto.');
     }
     finishSpeech(generation);
    };
    speechActive=true;apply.disabled=true;micState(true);tell('Ouvindo… toque em Parar para terminar.');
    recognition.start();
   }catch{finishSpeech(generation);tell('Não foi possível iniciar o microfone. Digite ou use o microfone do teclado.');}
  }
  mic.addEventListener('click',toggleSpeech);
  if(compactVoice)voiceLaunch.addEventListener('click',()=>{
   if(mode!=='compose'||voiceExpanded||nativeSaving())return;
   voiceExpanded=true;renderVoiceEntry();
   if(Speech){toggleSpeech();const focusTarget=speechActive?mic:phrase;try{focusTarget.focus({preventScroll:false});}catch{focusTarget.focus();}}
   else{tell('Digite ou use o microfone do teclado do celular.');try{phrase.focus({preventScroll:false});}catch{phrase.focus();}}
  });
  const suspendSpeech=()=>{clearTimeChoice();if(speechActive){stopSpeech(true);tell('Ditado interrompido. Confira o texto captado ou toque em Falar para continuar.');}};
  root.addEventListener('pagehide',suspendSpeech);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)suspendSpeech();});
  form.addEventListener('reset',()=>{
   clearTimeChoice();
   const receipt=nativeSubmission?$('form-msg')?.textContent:'';
   const wasManual=mode==='manual'&&!draftScope;
   nativeSubmission=false;pendingAccountSelection=false;updateModeControls();draftScope=null;reviewRequired=false;scopeEpoch++;lastAppliedPhrase=null;autoValues.clear();suggestedCategory=null;suggestedMerchantPrefix=null;clearGuardMessage();review.hidden=true;review.disabled=false;
   stopSpeech(true);phrase.value='';showText(/^(?:Gasto lançado:|Transferência interna registrada)/u.test(receipt||'')?receipt:'');showMode(wasManual?'manual':'compose',!wasManual);
  });
  // Native header and native expense-space selector both use this existing button.
  // Detect every accepted switch attempt, even a switch out and back while an async parse is waiting.
  document.addEventListener('click',event=>{
   const target=event.target instanceof Element?event.target.closest('button[data-espaco]'):null;
   const current=scope();
   if(!target||target.disabled||target.hidden||!current||!SPACE_LABEL[target.dataset.espaco]||target.dataset.espaco===current.type)return;
   scopeEpoch++;clearTimeChoice();suggestedMerchantPrefix=null;const interrupted=speechActive;stopSpeech(true);if(interrupted)tell('Ditado interrompido ao trocar de espaço. Confira o texto ou tente novamente.');
   if(draftScope){reviewRequired=true;refreshReview();review.disabled=true;}
  },true);
  const main=document.querySelector('main');
  if(main)new MutationObserver(()=>{
   clearTimeChoice();
   if(speechActive){stopSpeech(true);tell('Ditado interrompido enquanto o Finance atualiza. Confira o texto ou tente novamente.');}
   const current=scope();
   if(draftScope&&(!current||!sameScope(draftScope,current)))suggestedMerchantPrefix=null;
   if(draftScope&&current&&!sameScope(draftScope,current))reviewRequired=true;
   if(draftScope)refreshReview();if(wizardStep)renderWizard();renderSummary();
  }).observe(main,{attributes:true,attributeFilter:['aria-busy']});
  // Guard the existing native submit before its writer callback. Manual-only drafts are unaffected.
  form.addEventListener('submit',event=>{
   if(wizardStep&&wizardStep!=='review'){event.preventDefault();event.stopImmediatePropagation();stepError('Avance até a conferência antes de lançar.');return;}
   if(mode==='compose'){
    event.preventDefault();event.stopImmediatePropagation();tell('Envie o texto para conferir ou abra Preencher manualmente. Nenhum gasto foi lançado.');return;
   }
   if(summaryActive()&&(summaryAdjusting||!summarySubmitArmed||summaryProblems().length)){
    event.preventDefault();event.stopImmediatePropagation();renderSummary();
    return;
   }
   if(pendingAccountSelection){
    event.preventDefault();event.stopImmediatePropagation();
    tell('Escolha ou confirme o cartão/conta autorizado antes de lançar. Nenhum gasto foi salvo.');
    const output=$('form-msg');if(output)output.textContent='Confirme o cartão/conta selecionado antes de lançar.';
    renderAccountSelection();return;
   }
   if(!mustReview()){nativeSubmission=true;return;}
   event.preventDefault();event.stopImmediatePropagation();
   refreshReview();
   guardMessage='O destino do lançamento rápido mudou. Confirme o espaço atual no Lançamento rápido antes de lançar.';
   const output=$('form-msg');if(output)output.textContent=guardMessage;
   if(!review.disabled)review.focus();
  },true);
  review.addEventListener('click',()=>{
   const current=scope();
   if(!mustReview()||!current||lockedBase()||apply.disabled||wizardStep&&wizardStep!=='review'){refreshReview();return;}
   acceptCurrentScope(current);
   showText('Destino revisado: '+SPACE_LABEL[current.type]+'. Confira os campos e use o botão de confirmar. Ainda não foi salvo.');renderNotes();
  });
  phrase.addEventListener('input',()=>{if(speechActive)speechDraftEdited=true;if(!apply.disabled)tell('Texto alterado. Toque em Enviar para conferir.');});
  const confirmAccountChoice=()=>{
   if(!pendingAccountSelection||!scope()||submit.disabled)return;
   if(['Pix','Dinheiro'].includes(method.value)||['Crédito','Débito'].includes(method.value)&&wizardCardAllowed(card.value)){
    pendingAccountSelection=false;renderNotes();tell('Cartão/conta conferido manualmente. Revise os demais campos e confirme. Ainda não foi salvo.');
    const output=$('form-msg');if(output?.textContent==='Confirme o cartão/conta selecionado antes de lançar.')output.textContent='';
   }
  };
  confirmAccount?.addEventListener('click',confirmAccountChoice);
  const markEdited=event=>{
   if(!filling){
    if(event.target===card||event.target===method&&['Pix','Dinheiro'].includes(method.value))confirmAccountChoice();
    autoValues.delete(event.target);if(event.target===cat){suggestedCategory=null;suggestedMerchantPrefix=null;}
    if(mustReview())refreshReview();else if(!apply.disabled&&phrase.value.trim())tell('Confira as alterações antes de confirmar.');
   }
   queueMicrotask(renderNotes);
  };
  form.addEventListener('input',markEdited);form.addEventListener('change',markEdited);
  new MutationObserver(renderNotes).observe(card,{childList:true});
  new MutationObserver(renderNotes).observe(person,{childList:true});
  const isUntouched=node=>autoValues.has(node)&&autoValues.get(node)===node.value;
  const hasManualInvoice=()=>Boolean($('f-fatura-confirmada')?.value&&!$('f-fatura-confirmada').disabled);
  const hasManualCardContext=()=>Boolean((card.value&&!isUntouched(card))||hasManualInvoice());
  function clearPriorAutos(keep,existing=[]){
   const cleared=[];
   // Clear the old card before a method change; never overwrite a manually selected
   // card or the native invoice-month override as a side effect of new suggestions.
   for(const node of [card,amount,merchant,cat,person,method]){
    if(!autoValues.has(node))continue;
    if(!isUntouched(node)){autoValues.delete(node);continue;}
    if(keep.has(node))continue;
    if(node===method&&hasManualCardContext()){existing.push('forma de pagamento/cartão');continue;}
    if(node===card&&hasManualInvoice()){existing.push('cartão/fatura');continue;}
    node.value='';autoValues.delete(node);cleared.push(node);
    if(node===cat){suggestedCategory=null;suggestedMerchantPrefix=null;}
    if(node===method||node===card)syncManualExpenseChoices();
   }
   return cleared.length;
  }
  function rejectCorrection(message,raw){
   // A changed phrase that cannot be understood must not leave the old
   // inferred values silently ready to submit. Keep genuinely manual edits.
   if(lastAppliedPhrase!==null&&raw!==lastAppliedPhrase){
    try{filling=true;const n=clearPriorAutos(new Set());if(n)message+=' Limpei as sugestões anteriores não revisadas.';}
    catch{message+=' Confira também os campos já preenchidos.';}
    finally{filling=false;}
   }
   tell(message);
  }
  const originalValues=()=>[amount.value,merchant.value,cat.value,method.value,card.value,$('f-data')?.value,$('f-pessoa')?.value,$('f-fatura-confirmada')?.value].join('\u0000');
  function offerTimeChoice(raw,initial,epoch){
   const correction=timeCorrectionCandidate(raw);
   if(!correction||mode!=='compose'||compactVoice&&!voiceExpanded||nativeSaving()||speechActive||locked()||mustReview()||amount.value.trim()||epoch!==scopeEpoch||!sameScope(initial,scope())||raw!==phrase.value)return;
   const fields=originalValues(),button=document.createElement('button');
   button.type='button';button.className='btn-ghost';button.id='quick-native-time-choice';button.textContent='Era R$ '+correction.shown+'? Usar valor';timeChoiceButton=button;
   button.addEventListener('click',()=>{
    if(timeChoiceButton!==button||!button.isConnected||mode!=='compose'||compactVoice&&!voiceExpanded||nativeSaving()||speechActive||locked()||apply.disabled||mustReview()||amount.value.trim()||epoch!==scopeEpoch||!sameScope(initial,scope())||raw!==phrase.value||fields!==originalValues()){if(timeChoiceButton===button)clearTimeChoice();return;}
    const current=timeCorrectionCandidate(phrase.value);
    if(!current||current.rewritten!==correction.rewritten||current.shown!==correction.shown){clearTimeChoice();return;}
    clearTimeChoice();phrase.value=current.rewritten;phrase.dispatchEvent(new Event('input',{bubbles:true}));apply.click();
   });status.after(button);
  }
  apply.addEventListener('click',async()=>{
   clearTimeChoice();
   if(compactVoice&&!voiceExpanded)return;
   const initial=scope(),raw=phrase.value,initialFields=originalValues(),initialEpoch=scopeEpoch;
   if(!initial||locked()){tell('O lançamento rápido está indisponível agora. Aguarde o Finance carregar ou use o formulário normal.');return;}
   if(!raw.trim()||raw.length>500){rejectCorrection('Digite ou dite uma frase de até 500 caracteres.',raw);return;}
   if(/\b(?:boleto|transfer[eê]ncias?|transferir)\b/iu.test(raw)){
    rejectCorrection('Boleto ou menção a transferência precisa de conferência no formulário próprio. Nenhum campo foi preenchido.',raw);return;
   }
   apply.disabled=true;
   try{
    const stable=()=>mode==='compose'&&initialEpoch===scopeEpoch&&sameScope(initial,scope())&&!locked()&&raw===phrase.value&&initialFields===originalValues();
    // Only the native current-space policy and native list may supply account labels.
    // No alternate read path, new writer, workspace guess or account lookup by free text.
    let policy=entryCardPolicySnapshot();
    const deadline=Date.now()+3500;
    if(policy.mode==='pending')tell('Conferindo as opções do espaço atual…');
    while(policy.mode==='pending'&&Date.now()<deadline){await new Promise(settle=>setTimeout(settle,30));if(!stable()){tell('O formulário mudou. Confira e pressione Preencher novamente.');return;}policy=entryCardPolicySnapshot();}
    if(!stable()){tell('O formulário mudou. Confira e pressione Preencher novamente.');return;}
    if(!['legacy','restricted'].includes(policy.mode)){tell('Ainda não consegui conferir os cartões deste espaço. Tente novamente pela forma de pagamento do formulário normal. Nenhum campo foi preenchido.');return;}
    const nativeCards=entryCardsInCurrentSpace().filter(c=>entryCardByLabel(c.nome)===c&&entryCardForPolicy(policy,c));
    const accounts=nativeCards.flatMap(c=>['credito','debito'].map(m=>({id:m+'|'+String(c.id||c.nome),label:c.nome,space:initial.type,method:m,aliases:nativeCardAliases(c)})));
    const categories=choices(cat).map(label=>({id:label,label,aliases:[...(label.includes('/')?label.split('/').map(x=>x.trim()).filter(Boolean):[]),...(norm(label)==='mercado'?['supermercado']:[])]}));
    const personOptions=choices($('f-pessoa'));
    const spaceLabels=initial.type==='pessoal'&&personOptions.length===1
     ?[{id:'pessoal',label:'Pessoal '+personOptions[0]}]:[];
    const people=personOptions.map(label=>({id:label,label}));
    const result=parseQuickExpense(raw,{categories,accounts,spaceLabels,people,merchantNames:currentKnownMerchantNames(initial),suggestCategories:true,currentSpace:initial.type,allowAccountSelection:true});const f=result.fields;
    if(result.issues.some(i=>i.code==='unsupported_expense_intent')){
     rejectCorrection('O lançamento rápido é para uma despesa avulsa. Para entradas, estornos, várias compras ou divisões, confira no Finance completo. Nenhum campo foi preenchido.',raw);return;
    }
    if(result.issues.some(i=>i.field==='input')||f.method==='boleto'){
     rejectCorrection('Datas, parcelas, despesas programadas e boleto precisam do formulário próprio. Nenhum campo foi preenchido.',raw);return;
    }
    // Explicitly requested different destination: require the native space switch and reparse there.
    // This avoids looking up other-space accounts or carrying suggestions across a scope switch.
    if(f.space&&f.space!==initial.type){rejectCorrection('A frase indica '+SPACE_LABEL[f.space]+'. Troque para esse espaço no seletor do Finance, se disponível, e envie novamente. Nenhum campo foi preenchido.',raw);return;}
    const accountSelection=result.provenance.accountId?.confidence==='selection-required';
    const conflicts=result.issues.filter(i=>BLOCK.has(i.code)&&!(accountSelection&&i.field==='accountId'&&['ambiguous','unknown_choice'].includes(i.code)));
    if(conflicts.length){
     if(result.issues.some(i=>i.code==='time_like_amount')){rejectCorrection('O ditado trouxe um horário no início da frase. Se era o valor do gasto, informe o valor exato em reais (ex.: 10,55). Nenhum campo foi preenchido.',raw);offerTimeChoice(raw,initial,initialEpoch);return;}
     const advice=conflicts.some(i=>i.field==='amountCents')?' Informe o valor exato com números (ex.: 1,50) ou por extenso (ex.: um real e cinquenta centavos).':'';
     const paymentAdvice=conflicts.some(i=>i.field==='method'||i.field==='accountId')?' Na mesma frase, corrija a forma de pagamento e, se for o caso, o cartão/conta que realmente usou.':'';
     const personAdvice=conflicts.some(i=>i.field==='personId')?' Informe quem gastou entre as opções deste espaço.':'';
     rejectCorrection('Revise na frase: '+[...new Set(conflicts.map(i=>FIELD_LABEL[i.field]||'informações'))].join(', ')+'.'+advice+paymentAdvice+personAdvice+' Se preferir, use o lançamento manual. Nenhum campo foi preenchido.',raw);return;
    }
    if(mustReview()&&f.space!==initial.type){rejectCorrection('Indique explicitamente o espaço atual na frase ou confirme o destino no formulário. Nenhum campo foi preenchido.',raw);return;}
    const saved=[],existing=[];
    filling=true;
    const intended=new Set();
    if(Number.isSafeInteger(f.amountCents)&&f.amountCents>0)intended.add(amount);
    if(typeof f.merchant==='string'&&f.merchant.trim().length<=80)intended.add(merchant);
    if(choices(cat).includes(f.categoryId))intended.add(cat);
    if(choices(person).includes(f.personId))intended.add(person);
    if(choices(method).includes(METHOD_LABEL[f.method]))intended.add(method);
    if(f.accountId)intended.add(card);
    const removed=lastAppliedPhrase!==null&&raw!==lastAppliedPhrase?clearPriorAutos(intended,existing):0;
    lastAppliedPhrase=raw;
    suggestedCategory=null;
    suggestedMerchantPrefix=null;
    // Bind before the first possible mutation, not at successful completion.
    // If native synchronization throws midway, partially applied fields remain scope-bound.
    // Keep an earlier stale binding/latch in place until explicit successful review.
    const bindBeforeMutation=()=>{if(!draftScope)draftScope=initial;};
    const set=(node,val,label,change=false)=>{
     if(val==null||val==='')return false;
     if(node.value&&node.value!==val&&(!isUntouched(node)||node===card&&hasManualInvoice())){existing.push(label);return false;}
     if(node.value===val)return true;
     if(node.disabled)return false;
     bindBeforeMutation();
     node.value=val;
     if(node.value!==val)return false;
     autoValues.set(node,val);
     if(change)node.dispatchEvent(new Event('change',{bubbles:true}));
     else node.dispatchEvent(new Event('input',{bubbles:true}));
     saved.push(label);return true;
    };
    if(Number.isSafeInteger(f.amountCents)&&f.amountCents>0)set(amount,Math.floor(f.amountCents/100)+','+String(f.amountCents%100).padStart(2,'0'),'valor');
    if(typeof f.merchant==='string'&&f.merchant.trim().length<=80)set(merchant,f.merchant.trim(),'local');
    if(choices(cat).includes(f.categoryId)){set(cat,f.categoryId,'categoria',true);if(result.provenance.categoryId?.confidence==='suggested'&&cat.value===f.categoryId){suggestedCategory=f.categoryId;suggestedMerchantPrefix=result.provenance.merchant?.confidence==='known-name'?null:result.provenance.categoryId.text;}}
    if(choices(person).includes(f.personId))set(person,f.personId,'quem gastou',true);
    if(choices(method).includes(METHOD_LABEL[f.method])){
     // Call the same native option synchronization, without triggering a redundant policy read.
     const target=METHOD_LABEL[f.method];
     if(!method.value||method.value===target||isUntouched(method)&&!hasManualCardContext()){
      bindBeforeMutation();
      if(method.value!==target){method.value=target;autoValues.set(method,target);saved.push('forma de pagamento');}
      syncManualExpenseChoices();
     }else existing.push('forma de pagamento');
    }
    const a=accounts.find(x=>x.id===f.accountId&&x.space===initial.type&&METHOD_LABEL[x.method]===method.value);
    if(a&&choices(card).includes(a.label)&&!card.disabled)set(card,a.label,'cartão/conta',true);
    else if((intended.has(card)||accountSelection)&&isUntouched(card)&&!hasManualInvoice()){card.value='';autoValues.delete(card);syncManualExpenseChoices();}
    const missing=[];
    if(!amount.value)missing.push('valor');if(!merchant.value.trim())missing.push('local');if(!cat.value)missing.push('categoria');if(!method.value)missing.push('forma de pagamento');
    if(method.value==='Crédito'&&!card.value)missing.push('cartão');
    if(result.issues.some(i=>i.field==='accountId')&&!card.value&&!missing.includes('cartão'))missing.push('cartão/conta (se aplicável)');
    if(accountSelection&&!draftScope)draftScope=initial;
    pendingAccountSelection=accountSelection;
    if(saved.length||draftScope)acceptCurrentScope(initial);
    lastAppliedPhrase=raw;
    const segments=[];if(saved.length)segments.push('Preenchi '+saved.join(', ')+'.');else segments.push('Nenhum novo campo preenchido.');
    if(result.provenance.accountId?.confidence==='current-space'&&a&&card.value===a.label)segments.push('Cartão sugerido no espaço atual; confira.');
    if(accountSelection)segments.push('Não escolhi o cartão/conta. Selecione uma opção autorizada do espaço atual.');
    if(result.provenance.categoryId?.confidence==='suggested'&&cat.value===f.categoryId)segments.push('Categoria sugerida: '+cat.options[cat.selectedIndex].textContent+'. Confira.');
    if(result.provenance.method?.confidence==='known-name-context'&&method.value===METHOD_LABEL[f.method]&&isUntouched(method))segments.push('Revise a forma de pagamento sugerida pelo contexto; escolha o cartão, se necessário.');
    if(result.provenance.merchant?.confidence==='known-name'&&merchant.value===f.merchant&&isUntouched(merchant))segments.push('Revise o estabelecimento sugerido a partir de um nome já usado; em Ajustar, pode manter o texto completo.');
    if(removed)segments.push('Atualizei as sugestões da frase anterior.');
    if(existing.length)segments.push('Mantive os campos já preenchidos; revise '+[...new Set(existing)].join(', ')+'.');
    if(missing.length)segments.push('Falta conferir: '+missing.join(', ')+'.');
    segments.push('Destino atual: '+SPACE_LABEL[initial.type]+'. Confira e confirme. Ainda não foi salvo.');
    showMode('preview',true);tell(segments.join(' '));
   }catch{tell('Não consegui preparar a frase. Confira os dados do formulário; o lançamento rápido não salva nenhuma despesa.');}
   finally{filling=false;apply.disabled=false;if(mustReview())refreshReview(false);renderNotes();}
  });
  goHash();root.addEventListener('hashchange',goHash);
  return true;
 }
 root.FinanceQuickEntry={init};
})(window);
