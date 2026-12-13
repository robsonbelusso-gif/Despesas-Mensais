/* BRL inputs: natural reais while typing, thousands separators and cents on blur. */
(function(root){
  function parse(value){
    if(typeof value!=="string")return NaN;
    const text=value.trim().replace(/^R\$\s*/i,"").replace(/\s/g,"");
    if(!text)return NaN;
    let normalized;
    if(/^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(text))
      normalized=text.replace(/\./g,"").replace(",",".");
    else if(/^-?\d+\.\d{1,2}$/.test(text))normalized=text;
    else return NaN;
    const number=Number(normalized);
    return Number.isFinite(number)&&Math.abs(number)*100<=Number.MAX_SAFE_INTEGER?number:NaN;
  }
  function format(value){
    const number=typeof value==="number"?value:parse(value);
    return Number.isFinite(number)?number.toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2}):"";
  }
  function draft(value,decimalDot=false){
    let text=value.replace(/^R\$\s*/i,"").replace(/\s/g,"");
    if(!text||text==="-")return text;
    if(!/^-?[\d.,]+$/.test(text))return value;
    if(!text.includes(",")&&decimalDot&&text.includes(".")){
      const last=text.lastIndexOf(".");text=text.slice(0,last)+","+text.slice(last+1);
    }
    const negative=text.startsWith("-");if(negative)text=text.slice(1);
    const parts=text.split(",");if(parts.length>2)return value;
    let integer=parts[0].replace(/\./g,"").replace(/^0+(?=\d)/,"")||"0";
    integer=integer.replace(/\B(?=(\d{3})+(?!\d))/g,".");
    return (negative?"-":"")+integer+(parts.length===2?","+parts[1].slice(0,2):"");
  }
  const selector='#f-valor, #f-conta-total, #f-entrada-valor, #f-fixa-valor, .meta-input, [data-money]';
  function isMoney(field){return field&&field.matches&&field.matches(selector);}
  function refresh(scope=root.document){
    if(!scope)return;
    for(const field of scope.querySelectorAll(selector)){
      if(scope.activeElement===field||root.document?.activeElement===field)continue;
      if(field.value.trim()&&Number.isFinite(parse(field.value)))field.value=format(field.value);
    }
  }
  function init(){
    const doc=root.document;if(!doc||init.ready)return;init.ready=true;
    // Capture phase formats before the app recalculates its installment preview.
    doc.addEventListener("input",event=>{
      const field=event.target;if(!isMoney(field)||event.isComposing)return;
      const raw=field.value,caret=field.selectionStart??raw.length;
      const pasted=event.inputType==="insertFromPaste";
      let edited=raw;
      if(event.data==="."&&!raw.includes(","))edited=raw.slice(0,caret-1)+","+raw.slice(caret);
      const decimalDot=pasted&&/^\s*(?:R\$\s*)?-?\d+\.\d{1,2}\s*$/.test(raw);
      const next=draft(edited,decimalDot);
      if(next===raw)return;
      const meaningful=text=>text.replace(/[^\d,-]/g,"");
      const count=meaningful(edited.slice(0,caret)).length;
      field.value=next;
      let position=0,seen=0;
      if(caret===raw.length)position=next.length;
      while(position<next.length&&seen<count){if(/[\d,-]/.test(next[position]))seen++;position++;}
      try{field.setSelectionRange(position,position);}catch{}
    },true);
    doc.addEventListener("focusout",event=>{
      const field=event.target;if(!isMoney(field)||!field.value.trim())return;
      const value=parse(field.value);if(Number.isFinite(value))field.value=format(value);
    });
    refresh();
  }
  root.FinanceMoney={parse,format,draft,refresh,init};
  if(root.document){
    if(root.document.readyState==="loading")root.document.addEventListener("DOMContentLoaded",init);
    else init();
  }
})(typeof window!=="undefined"?window:globalThis);
