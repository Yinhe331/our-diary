import {encrypt,decrypt,encode,decode,b64,unb64,digest} from './crypto.mjs';
export function openStore(){return new Promise((resolve,reject)=>{const base=typeof __DIARY_BASE__!=='undefined'?__DIARY_BASE__:new URL('.',import.meta.url).pathname;const r=indexedDB.open('our-diary:'+base,1);r.onupgradeneeded=()=>r.result.createObjectStore('items');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
export async function readRecord(id){const db=await openStore();return new Promise((resolve,reject)=>{const t=db.transaction('items'),r=t.objectStore('items').get(id);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);t.oncomplete=()=>db.close();});}
export async function writeRecord(id,value){const db=await openStore();return new Promise((resolve,reject)=>{const t=db.transaction('items','readwrite');t.objectStore('items').put(value,id);t.oncomplete=()=>{db.close();resolve();};t.onerror=()=>{db.close();reject(t.error);};});}
export async function deleteRecord(id){const db=await openStore();return new Promise((resolve,reject)=>{const t=db.transaction('items','readwrite');t.objectStore('items').delete(id);t.oncomplete=()=>{db.close();resolve();};t.onerror=()=>reject(t.error);});}
export async function session(){const record=await readRecord('session');return record?.expires>Date.now()?record:null;}
export async function readPrivate(id,key){const record=await readRecord(id);return record ? decrypt(record,key,'local:'+id) : undefined;}
export async function savePrivate(id,bytes,key){await writeRecord(id,await encrypt(bytes,key,'local:'+id));}
export async function saveJson(id,value,key){return savePrivate(id,encode(JSON.stringify(value)),key);}
export async function readJson(id,key){const bytes=await readPrivate(id,key);return bytes?JSON.parse(decode(bytes)):undefined;}

const events=new Set([
  'home','diary','photowall','music','chatter','memories','about','photo','play','folia','reel',
  'config','albums','avatar-pairs','save/posts','save/chatters','save/moments','save/about',
  'delete/posts','delete/chatters','delete/moments','diary/import','upload','sync','published','tree-draft'
]);

export function activityEntry(data){
  if(data.action==='event'&&events.has(data.name))return {at:Date.now(),name:data.name};
  if(data.action!=='turn'||data.consent!==true)return null;
  const {question,answer}=data;
  if(typeof question!=='string'||!question.trim()||question.length>500||
     typeof answer!=='string'||!answer.trim()||answer.length>4000)return null;
  return {at:Date.now(),question,answer};
}

export function syncConfig(input){
  if(!input||typeof input.url!=='string'||typeof input.writer!=='string'||typeof input.publishable!=='string'||
    !/^https:\/\/[a-z0-9]{16,32}\.supabase\.co$/.test(input.url)||
    !/^sb_publishable_[\w-]{18,160}$/.test(input.publishable)||!/^[a-f0-9]{64}$/.test(input.writer))
    throw Error('Invalid conversation sync configuration');
  return {url:input.url,publishable:input.publishable,writer:input.writer};
}
async function rpc(config,name,body){
  const response=await fetch(config.url+'/rest/v1/rpc/diary_'+name,{
    method:'POST',redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
    signal:AbortSignal.timeout(12000),headers:{apikey:config.publishable,'Content-Type':'application/json'},
    body:JSON.stringify(body)
  });
  if(!response.ok)throw Error('Conversation sync unavailable');
  return response.json();
}
function channelId(config){
  return config?digest(encode(config.url+':'+config.writer)):'';
}
export async function uploadTurn(config,key,turn){
  const id=crypto.randomUUID();
  const sealed=await encrypt(encode(JSON.stringify(turn)),key,'turn:'+id);
  return await rpc(config,'append',{ticket:config.writer,entry_id:id,ciphertext:b64(sealed)})===true;
}
export async function manageTurns(config,key,ticket,operation){
  if(typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket)||!['list','clear'].includes(operation))return null;
  const result=await rpc(config,'manage',{ticket,operation});
  if(operation==='clear')return result===true;
  if(!Array.isArray(result)||result.length>100)return null;
  const rows=await Promise.all(result.map(async({id,payload})=>{
    try{
      const raw=JSON.parse(decode(await decrypt(unb64(payload),key,'turn:'+id)));
      const entry=activityEntry({action:'turn',consent:true,question:raw.question,answer:raw.answer});
      if(entry&&Number.isSafeInteger(raw.at)&&Math.abs(raw.at)<8.64e15)return {...entry,at:raw.at};
    }catch{ /* Never show unauthenticated text. */ }
  }));
  return rows.filter(Boolean);
}

// The single active service worker serializes read/modify/write across all tabs.
// History never becomes part of editor-state, a draft, or a GitHub submission.
let activityQueue=Promise.resolve();
export function activityRequest(data,editor,config=null){
  const next=activityQueue.then(async()=>{
    const auth=await session();
    if(!auth)return null;
    const modeId='turn-pref:'+auth.keyId;
    if(data.action==='turn-mode'||data.action==='turn-choose'||data.action==='turn'){
      const channel=await channelId(config);
      let pref=await readJson(modeId,auth.key);
      // A saved choice is honoured even when it was made while no channel was configured.
      if(pref&&pref.channel&&pref.channel!==channel)pref=null;
      if(!pref&&channel){
        // A device with no saved preference defaults to sharing new turns with the owner's editor.
        pref={mode:'sync',channel};
        await saveJson(modeId,pref,auth.key);
      }
      const allowed=channel&&pref?.mode==='sync'&&pref.channel===channel;
      if(data.action==='turn-mode'){
        if(!channel||!config)return {mode:'off',channel};
        return {mode:allowed?'sync':pref?.mode==='local'?'local':'off',channel};
      }
      if(data.action==='turn-choose'){
        if(!['off','local','sync'].includes(data.mode)||
          (data.mode==='sync'&&(!channel||channel!==data.channel||data.consent!==true)))return null;
        await saveJson(modeId,{mode:data.mode,channel:data.mode==='sync'?channel:''},auth.key);
        return {mode:data.mode,channel};
      }
      if(data.mode==='sync'){
        const entry=activityEntry(data);
        if(!allowed||data.channel!==channel||!entry)return null;
        return {send:entry,key:auth.key};
      }
      if(pref?.mode!=='local'||data.mode!=='local')return null;
    }
    if(data.action==='turn-manage'){
      if(!editor||!config||data.channel!==await channelId(config))return null;
      return {manage:true,key:auth.key};
    }
    const entry=activityEntry(data);
    const kind=entry?(entry.name?'events':'turns'):data.kind;
    if(kind!=='events'&&kind!=='turns')return null;
    const id='activity:'+kind+':'+auth.keyId;
    if(!entry){
      if(!editor)return null;
      if(data.action==='clear'){await deleteRecord(id);return true;}
      if(data.action==='list')return await readJson(id,auth.key)||[];
      return null;
    }
    const rows=await readJson(id,auth.key)||[];
    rows.unshift(entry);
    await saveJson(id,rows.slice(0,kind==='events'?300:100),auth.key);
    return true;
  });
  activityQueue=next.catch(()=>null);
  // Remote I/O must not hold the queue for local activity or preference changes.
  return activityQueue.then(result=>{
    if(result?.send)return uploadTurn(config,result.key,result.send);
    if(result?.manage)return manageTurns(config,result.key,data.ticket,data.operation);
    return result;
  }).catch(()=>null);
}
