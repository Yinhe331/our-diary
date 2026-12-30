import {deriveKey,decrypt,unpack,decode} from './crypto.mjs';
import {session,writeRecord,deleteRecord} from './store.mjs';
const root=new URL('./',import.meta.url),form=document.querySelector('form'),button=form.querySelector('button'),status=document.querySelector('#status');
function destination(){const current=new URL(location.href);return current.pathname.startsWith(root.pathname)&&/\/(blog|editor|memories|admin)(\/|$)/.test(current.pathname)?current.href:new URL('blog/',root).href;}
async function verify(key,meta){const r=await fetch(new URL(meta.manifest,root));if(!r.ok)throw new Error('资源暂时不可用');JSON.parse(decode(await unpack(await decrypt(await r.arrayBuffer(),key,'manifest'),true)));}
try{
  if(!('serviceWorker' in navigator)||!crypto.subtle)throw new Error('请使用新版 Safari、Chrome 或 Edge 浏览器打开');
  const registration=await navigator.serviceWorker.register(new URL('sw.js',root),{type:'module',scope:root.pathname,updateViaCache:'none'});await navigator.serviceWorker.ready;
  if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
  const meta=await (await fetch(new URL('vault.json',root),{cache:'no-store'})).json();
  const saved=await session();
  if(saved?.keyId===meta.keyId){try{await verify(saved.key,meta);location.replace(destination());}catch{await deleteRecord('session');}}
  button.disabled=false;button.textContent='进入星球';
  form.addEventListener('submit',async event=>{
    event.preventDefault();button.disabled=true;status.textContent='正在解密…';
    try{
      const key=await deriveKey(form.password.value,meta);await verify(key,meta);
      await writeRecord('session',{key,keyId:meta.keyId,expires:Date.now()+(form.querySelector('#remember').checked?30*86400000:4*3600000)});
      registration.active?.postMessage({type:'reload-vault'});form.password.value='';location.replace(destination());
    }catch{status.textContent='密码不正确，或网络暂时不可用，请重试。';button.disabled=false;}
  });
}catch(error){status.textContent=error.message;button.textContent='暂时无法进入';}
