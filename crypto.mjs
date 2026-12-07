export const encode = value => new TextEncoder().encode(value);
export const decode = value => new TextDecoder('utf-8', { fatal: true }).decode(value);
export const b64 = bytes => { let text=''; for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192)); return btoa(text); };
export const unb64 = value => Uint8Array.from(atob(value),char=>char.charCodeAt(0));
export async function deriveKey(password, config) {
  const seed=await crypto.subtle.importKey('raw',encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:unb64(config.salt),iterations:config.iterations},seed,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function encrypt(bytes,key,path) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode(path)},key,bytes));
  const result=new Uint8Array(16+ciphertext.length);result.set(encode('ODV1'));result.set(iv,4);result.set(ciphertext,16);return result;
}
export async function decrypt(bytes,key,path) {
  bytes=new Uint8Array(bytes);if(bytes.length<32||decode(bytes.subarray(0,4))!=='ODV1')throw new Error('Invalid encrypted file');
  return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.subarray(4,16),additionalData:encode(path)},key,bytes.subarray(16)));
}
export async function digest(bytes) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join(''); }
export async function unpack(bytes,compressed) {
  return compressed ? new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()) : bytes;
}
