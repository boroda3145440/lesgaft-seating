// Publish a read-only hall snapshot. The two unlisted GitHub files contain only
// random values. Keep their identifiers and the working grants outside the repo.
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {aes,b64,bytes,derive,random,seal,unseal} from '../public/crypto.mjs';
import {locator,maskId} from '../public/pages-access.mjs';
import {readState} from '../public/shared-state.mjs';

const privateDir=process.argv[2];
if(!privateDir)throw Error('Pass the directory containing private login grants');
const read=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const grants=await read(path.join(privateDir,'pin-grants.json'));
const roles=await Promise.all(grants.map(async g=>({...await unseal(await derive(g.code,g.salt),g.box),code:g.code})));
const viewer=roles.find(a=>a.role==='view');
const response=await fetch('https://lesgaft-seating-sync.successfulvine16.chatgpt.site/state',{headers:{Authorization:'Bearer '+viewer.read},redirect:'error',signal:AbortSignal.timeout(20000)});
if(!response.ok)throw Error('Cannot read current hall revision: '+response.status);
const snapshot=await response.json();
if(!Number.isSafeInteger(snapshot.revision)||snapshot.revision<0||(snapshot.revision>0&&!snapshot.box))throw Error('Invalid snapshot');
if(snapshot.box)await readState(await aes(bytes(viewer.raw)),snapshot.box);

const vaultFile=path.join(privateDir,'pages-view-locations.json');
let vault={};
try{vault=await read(vaultFile)}catch(e){if(e.code!=='ENOENT')throw e}
for(const {role} of roles){
  if(vault[role])continue;
  const value=b64(random(32));
  const process=spawnSync('gh',['api','gists','--method','POST','--input','-','--jq','.id'],{
    input:JSON.stringify({public:false,description:'',files:{'access.txt':{content:value}}}),
    encoding:'utf8',windowsHide:true
  });
  const id=process.stdout?.trim();
  if(process.status!==0||!/^[a-f0-9]{32}$/.test(id||''))throw Error('Could not provision the unlisted GitHub file');
  vault[role]={id,value};
  await fs.writeFile(vaultFile,JSON.stringify(vault),{mode:0o600});
}
let salt=vault.salt,parts;
do{
  salt=salt||b64(random(16));
  parts=await Promise.all(roles.map(a=>locator(a.code,salt)));
  if((parts[0][31]&1)===(parts[1][31]&1)){
    if(vault.salt)throw Error('Reprovision GitHub access for changed codes');
    salt=null;
  }
}while((parts[0][31]&1)===(parts[1][31]&1));
vault.salt=salt;
await fs.writeFile(vaultFile,JSON.stringify(vault),{mode:0o600});
const entries=[];
for(const [i,{role,raw}] of roles.entries()){
  const {id,value}=vault[role];
  entries[parts[i][31]&1]={path:maskId(id,parts[i]),box:await seal(await aes(bytes(value)),{role,raw},'published-view')};
}
await fs.writeFile(new URL('../public/pages-view.json',import.meta.url),JSON.stringify({salt,entries,snapshot}));
console.log('Published read-only snapshot at revision',snapshot.revision);
