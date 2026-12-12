(() => {
"use strict";
document.addEventListener("DOMContentLoaded",()=>{
 const form=document.getElementById("profile-name-form");if(!form)return;
 const input=form.querySelector("input"),msg=form.querySelector("[role=status]"),button=form.querySelector("button");
 let edited=false;input.addEventListener("input",()=>{edited=true;});
 if(typeof Auth!=="undefined")Auth.getSession().then(async session=>{if(!session?.user)return;const saved=await Auth.ownMemberName();if(!edited)input.value=saved||Auth.displayName();}).catch(()=>{msg.textContent="Entre na sua conta para editar seu nome.";});
 form.addEventListener("submit",async e=>{
  e.preventDefault();
  const name=input.value.trim().replace(/\s+/g," ");
  if(name.length<2 || name.length>80 || /[\x00-\x1f<>]/.test(name)){msg.textContent="Informe seu nome com 2 a 80 caracteres.";return;}
  if(!appPronto){msg.textContent="Aguarde o carregamento do app.";return;}
  button.disabled=true;
  try {
   const client=await Auth.client();
   const session=await Auth.getSession();if(!session?.user)throw Error("Entre novamente para alterar seu nome.");
   const membership=await client.from("workspace_members").update({nome:name}).eq("user_id",session.user.id);
   if(membership.error)throw membership.error;
   const result=await client.auth.updateUser({data:{nome:name}});
   if(result.error)throw result.error;
   if(Auth._session?.user)Auth._session.user.user_metadata={...Auth._session.user.user_metadata,nome:name};
   try{localStorage.setItem("seiva-casal-nome",name);}catch{}
   msg.textContent="Nome atualizado. Ele aparecerá nas próximas telas e nos novos gastos. Os registros financeiros anteriores foram preservados.";
  }catch(e){msg.textContent="Não foi possível confirmar a alteração completa. Confira sua conexão e tente novamente. "+(e.message||"");}
  finally{button.disabled=false;}
 });
});
})();