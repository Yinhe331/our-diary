import {decrypt,unpack,decode,digest} from './crypto.mjs';
import {session,readPrivate,deleteRecord,activityRequest,syncConfig} from './store.mjs';
const root=new URL('./',self.location.href),base=root.pathname;
let loaded;
const fetching=new Map();
async function encryptedObject(object){
 if(fetching.has(object))return (await fetching.get(object)).clone();
 const work=(async()=>{let cache;try{cache=await caches.open('diary-encrypted-objects-v1');}catch{}const url=new URL(object,root);let saved;try{saved=await cache?.match(url);}catch{}if(saved)return saved;
  const response=await fetch(url);if(!response.ok)throw new Error('Encrypted file unavailable');
  try{if(cache){await cache.put(url,response.clone());const keys=await cache.keys();if(keys.length>250)await Promise.all(keys.slice(0,keys.length-250).map(key=>cache.delete(key)));}}catch{}return response;
 })();fetching.set(object,work);try{return (await work).clone();}finally{fetching.delete(object);}
}
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('message',event=>{if(event.data?.type==='reload-vault')loaded=undefined;});
self.addEventListener('message',event=>{
  if(event.data?.type!=='local-activity'||!event.ports[0]||!event.source?.url)return;
  const url=new URL(event.source.url);
  if(url.origin!==root.origin||!url.pathname.startsWith(base))return;
  const path=url.pathname.slice(base.length);
  const editor=/^editor(?:\/|$)/.test(path);
  if(!editor&&!/^(blog|memories)(?:\/|$)/.test(path))return;
  event.waitUntil((async()=>{
    const data=event.data;
    let config=null;
    if(data.action==='turn-mode'||data.action==='turn-manage'||data.mode==='sync'){
      const name='blog/turn-sync.json';
      const response=await handle(new Request(new URL(name,root)),name);
      if(!response.ok&&response.status!==404)throw Error();
      const settings=response.ok?await response.json():null;
      if(settings)config=syncConfig(settings);
    }
    return activityRequest(data,editor,config);
  })().catch(()=>null).then(result=>event.ports[0].postMessage(result)));
});
async function manifest(key,keyId){
  if(loaded?.keyId===keyId&&loaded.until>Date.now())return loaded.value;
  const meta=await (await fetch(new URL('vault.json',root),{cache:'no-store'})).json();
  if(meta.keyId!==keyId)throw new Error('Please unlock again');
  const bytes=await (await encryptedObject(meta.manifest)).arrayBuffer();
  const value=JSON.parse(decode(await unpack(await decrypt(bytes,key,'manifest'),true)));
  // Cache only resolved, authenticated data, not another request's fetch promise.
  loaded={value,keyId,until:Date.now()+10000};return value;
}
const types={lrc:'text/plain; charset=utf-8',zip:'application/zip',wasm:'application/wasm',task:'application/octet-stream',html:'text/html; charset=utf-8',js:'application/javascript; charset=utf-8',mjs:'application/javascript; charset=utf-8',css:'text/css; charset=utf-8',json:'application/json; charset=utf-8',txt:'text/plain; charset=utf-8',svg:'image/svg+xml',webp:'image/webp',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',avif:'image/avif',woff2:'font/woff2',woff:'font/woff',ttf:'font/ttf',mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',ogg:'audio/ogg',flac:'audio/flac',aac:'audio/aac',weba:'audio/webm',webm:'video/webm',ico:'image/x-icon'};
export function selectPath(path,files){return [path,path+'/index.html',path+'.html'].find(p=>Object.hasOwn(files,p));}
// Browsers use a byte probe to determine duration before enabling seek.
function mediaResponse(request,bytes,headers){
  const size=bytes.byteLength;
  headers['Accept-Ranges']='bytes';
  headers['Content-Length']=String(size);
  if(request.method==='HEAD')return new Response(null,{headers});
  const range=/^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range')||'');
  if(!range||!(range[1]||range[2]))return new Response(bytes,{headers});
  const start=range[1]?Number(range[1]):Math.max(0,size-Number(range[2]));
  const end=range[1]&&range[2]?Math.min(size-1,Number(range[2])):size-1;
  if(start>end)return new Response(null,{status:416,headers:{...headers,'Content-Length':'0','Content-Range':'bytes */'+size}});
  headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  headers['Content-Length']=String(end-start+1);
  return new Response(bytes.slice(start,end+1),{status:206,headers});
}
async function handle(request,path){
  if(path==='auth/logout'){await deleteRecord('session');loaded=undefined;return new Response('{}',{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});}
  const auth=await session();
  if(!auth){if(request.mode==='navigate')return fetch(new URL('unlock.html',root),{cache:'no-store'});return new Response('请先输入密码',{status:401,headers:{'Cache-Control':'no-store'}});}
  if(!path||path==='index.html')return Response.redirect(new URL('blog/',root),302);
  if(path.startsWith('blog/couple/')){
    const local=await readPrivate('upload:'+decodeURIComponent(path.slice(12)),auth.key);
    if(local)return new Response(local,{headers:{'Content-Type':types[path.split('.').pop()]||'application/octet-stream','Cache-Control':'private, no-store'}});
  }
  const vault=await manifest(auth.key,auth.keyId);
  const logical=decodeURIComponent(path).replace(/\/$/,'');
  const flight=request.headers.get('rsc')==='1'?[logical+'/index.txt',logical+'.txt'].find(p=>Object.hasOwn(vault.files,p)):undefined;
  const preview=new URL(request.url).searchParams.get('preview')==='1'&&logical.startsWith('blog/couple/')?'blog/couple/previews/'+logical.slice(12)+'.webp':undefined;
  const selected=(preview&&Object.hasOwn(vault.files,preview)?preview:undefined)||flight||selectPath(logical,vault.files)||(logical.startsWith('blog/couple/')?selectPath('editor-images/'+logical.slice(12),vault.files):undefined);
  if(!selected)return new Response('Not found',{status:404});
  const entry=vault.files[selected],response=await encryptedObject(entry.object);
  if(!response.ok)throw new Error('Encrypted file unavailable');
  const bytes=await unpack(await decrypt(await response.arrayBuffer(),auth.key,selected),entry.gzip);
  if(await digest(bytes)!==entry.sha256)throw new Error('File integrity check failed');
  const headers={'Content-Type':types[selected.split('.').pop()]||'application/octet-stream','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex,nofollow'};
  if(/^(audio|video)\//.test(headers['Content-Type']))return mediaResponse(request,bytes,headers);
  if(selected.endsWith('.svg'))headers['Content-Security-Policy']="default-src 'none'; style-src 'unsafe-inline'; sandbox";
  return new Response(request.method==='HEAD'?null:bytes,{headers});
}
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);if(url.origin!==root.origin||!url.pathname.startsWith(base))return;
  const path=url.pathname.slice(base.length);
  if(/^(?:vault\/|vault\.json$|unlock\.html$|boot\.js$|sw\.js$|crypto\.mjs$|store\.mjs$|\.nojekyll$)/.test(path))return;
  event.respondWith(handle(event.request,path).catch(()=>new Response('页面加载暂时失败，请刷新重试。',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}})));
});
