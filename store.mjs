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
