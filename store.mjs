import {encrypt,decrypt,encode,decode} from './crypto.mjs';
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

// The single active service worker serializes read/modify/write across all tabs.
// History never becomes part of editor-state, a draft, or a GitHub submission.
let activityQueue=Promise.resolve();
export function activityRequest(data,editor){
  const next=activityQueue.then(async()=>{
    const auth=await session();
    if(!auth)return null;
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
  return activityQueue;
}
