const enc = new TextEncoder();
export function b64(bytes) {
  let s = '';
  for (const n of new Uint8Array(bytes)) s += String.fromCharCode(n);
  return btoa(s);
}
export const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const random = n => crypto.getRandomValues(new Uint8Array(n));
export const aes = raw => crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
export async function derive(password,salt) {
  const key = await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:bytes(salt),iterations:600000},key,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function seal(key,data,context='') {
  const iv=random(12);
  const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(context)},key,enc.encode(JSON.stringify(data)));
  return {iv:b64(iv),ct:b64(ct)};
}
export async function unseal(key,box,context='') {
  const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(box.iv),additionalData:enc.encode(context)},key,bytes(box.ct));
  return JSON.parse(new TextDecoder().decode(raw));
}
