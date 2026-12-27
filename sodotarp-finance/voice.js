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
