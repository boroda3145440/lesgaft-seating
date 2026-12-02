import {aes,bytes,unseal} from './crypto.mjs?v=3';

export async function locator(pin,salt){
  const password=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:bytes(salt),iterations:600000,hash:'SHA-256'},password,256));
}

export function maskId(id,parts){
  return id.match(/../g).map((hex,i)=>(parseInt(hex,16)^parts[i]).toString(16).padStart(2,'0')).join('');
}

export async function pagesAccess(pin,get){
  const manifest=await get('./pages-view.json',{cache:'no-cache'},15000);
  if(!manifest.ok)throw Error('publication');
  const data=await manifest.json(),parts=await locator(pin,data.salt);
  const entry=data.entries[parts[31]&1],id=maskId(entry.path,parts);
  let secret;
  try{
    const raw=await get('https://gist.githubusercontent.com/boroda3145440/'+id+'/raw/access.txt',{credentials:'omit',referrerPolicy:'no-referrer'},6500);
    if(!raw.ok)throw Error('lookup');
    secret=(await raw.text()).trim();
    if(!/^[A-Za-z0-9+/]{43}=$/.test(secret))throw Error('lookup');
  }catch{
    const result=await get('https://api.github.com/gists/'+id,{credentials:'omit',referrerPolicy:'no-referrer'},6500);
    if(!result.ok)throw Error(result.status===404?'code':'lookup');
    secret=(await result.json()).files['access.txt'].content.trim();
  }
  const access=await unseal(await aes(bytes(secret)),entry.box,'published-view');
  return {access,snapshot:data.snapshot};
}
