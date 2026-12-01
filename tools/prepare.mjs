import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {aes,b64,derive,random,seal} from '../public/crypto.mjs';
const [input,privateDir]=process.argv.slice(2);
if(!input||!privateDir)throw Error('Required: normalized input and private directory');
const d=JSON.parse(await fs.readFile(input,'utf8'));
const passwords={view:process.env.SEATING_VIEW_PIN,edit:process.env.SEATING_EDIT_PIN};
if(!Object.values(passwords).every(p=>typeof p==='string'&&/^\d{4}$/.test(p))||passwords.view===passwords.edit)throw Error('Two distinct four-digit PINs are required');
const raw=random(32),key=await aes(raw);
const read=randomBytes(32).toString('base64url'),write=randomBytes(32).toString('base64url');
const digest=t=>createHash('sha256').update(t).digest('hex');
let catalog=[],indices=new Map();
function parse(records){
  const seats={};
  for(const x of records){
    const block=x.group||/^(ОХРАНА|ПРЕССА|КОНТРАКТНАЯ|МБД|АФК|ФУиОО|ВЕЛИКИ|ГРЕБЛЯ|ПАРУС)(\s|$)/iu.test(x.label);
    const name=x.label.trim(),k=(block?'b:':'p:')+name.toLocaleLowerCase('ru').replace(/ё/g,'е');
    if(!indices.has(k)){indices.set(k,catalog.length);catalog.push({name,block});}
    for(let r=x.row??0;r<=(x.endRow??0);r++)
      for(let n=x.seat??0;n>=(x.endSeat??0);n--){
        const id=r+'-'+n;if(id in seats)throw Error('Overlapping source seats');seats[id]=indices.get(k);
      }
  }
  return seats;
}
const before=parse(d.before),after=parse(d.after);
const grants=await Promise.all(['view','edit'].map(async role=>{
  const code=passwords[role],salt=b64(random(16));
  const box=await seal(await derive(code,salt),{role,raw:b64(raw),read,...(role==='edit'?{write}:{})});
  return {code,salt,box};
}));
const baseline=await seal(key,{catalog,before,after});
await fs.mkdir(privateDir,{recursive:true});
await fs.writeFile(path.join(privateDir,'pin-grants.json'),JSON.stringify(grants),{flag:'wx'});
await fs.writeFile('public/baseline.json',JSON.stringify({baseline}),{flag:'wx'});
await fs.writeFile('server/auth.mjs','export const readHash='+JSON.stringify(digest(read))+';\nexport const writeHash='+JSON.stringify(digest(write))+';\n',{flag:'wx'});
