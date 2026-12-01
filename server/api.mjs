import {readHash,writeHash} from './auth.mjs';
const uiOrigin='https://boroda3145440.github.io';
const hash=async t=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t))),b=>b.toString(16).padStart(2,'0')).join('');
const attemptLimit=10, windowMs=10*60*1000;
const localFailures=new Map();
async function login(req,env,json){
  if(req.method!=='POST')return json(405,{error:'method'});
  if(!env.LOGIN_GRANTS)return json(503,{error:'unavailable'});
  const body=await req.text();
  if(!/^\d{4}$/.test(body))return json(400,{error:'code'});
  const grants=JSON.parse(env.LOGIN_GRANTS);
  const now=Date.now(),bucket=env.BUCKET;
  const saved=bucket?await bucket.get('seating-login-failures'):null;
  const old=saved?await saved.json():localFailures.get('window');
  const active=old&&old.until>now?old:{count:0,until:now+windowMs};
  if(active.count>=attemptLimit)return json(429,{error:'wait',until:active.until});
  const grant=grants.find(g=>g.code===body);
  if(grant)return json(200,{salt:grant.salt,box:grant.box});
  const next={count:active.count+1,until:active.until};
  if(bucket){
    const updated=await bucket.put('seating-login-failures',JSON.stringify(next),{
      onlyIf:saved?{etagMatches:saved.etag}:new Headers({'If-None-Match':'*'})
    });
    if(!updated)return json(429,{error:'wait'});
  }else if(env.LOCAL)localFailures.set('window',next);
  return json(401,{error:'code'});
}
export default {async fetch(req,env){
  const origin=req.headers.get('origin')||'',local=env.LOCAL===true;
  const allowed=origin===uiOrigin||(local&&/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
  const headers={'Cache-Control':'no-store','Content-Type':'application/json','Vary':'Origin','X-Content-Type-Options':'nosniff'};
  if(allowed) Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET, PUT, POST, OPTIONS'});
  const json=(status,data)=>new Response(JSON.stringify(data),{status,headers});
  const route=new URL(req.url).pathname;
  if(route!='/state'&&route!='/login')return json(404,{error:'route'});
  if(origin&&!allowed)return json(403,{error:'origin'});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(route==='/login')return login(req,env,json);
  if(!['GET','PUT'].includes(req.method))return json(405,{error:'method'});
  const token=(req.headers.get('Authorization')||'').replace(/^Bearer /,'');
  if(token.length!==43)return json(401,{error:'auth'});
  const h=await hash(token);
  if(h!==readHash&&h!==writeHash)return json(401,{error:'auth'});
  if(req.method==='PUT'&&h!==writeHash)return json(403,{error:'edit'});
  if(req.method==='GET'){
    if(env.BUCKET){
      const current=await env.BUCKET.get('seating-v1');
      return json(200,current?await current.json():{revision:0,box:null});
    }
    const v=await env.DB.prepare('SELECT revision, sealed FROM seating WHERE id=1').first();
    return json(200,v?{revision:v.revision,box:JSON.parse(v.sealed)}:{revision:0,box:null});
  }
  if(Number(req.headers.get('content-length')||0)>200000)return json(413,{error:'size'});
  const text=await req.text();if(text.length>200000)return json(413,{error:'size'});
  let data;try{data=JSON.parse(text)}catch{return json(400,{error:'json'})}
  const {revision,box}=data||{};
  if(!Number.isSafeInteger(revision)||revision<0||typeof box?.iv!=='string'||box.iv.length!==16||typeof box.ct!=='string'||box.ct.length<24)return json(400,{error:'format'});
  if(env.BUCKET){
    const current=await env.BUCKET.head('seating-v1');
    if(Number(current?.customMetadata?.revision||0)!==revision)return json(409,{error:'changed'});
    const next=revision+1;
    const saved=await env.BUCKET.put('seating-v1',JSON.stringify({revision:next,box}),{
      onlyIf:current?{etagMatches:current.etag}:new Headers({'If-None-Match':'*'}),
      customMetadata:{revision:String(next)}
    });
    return saved?json(200,{revision:next}):json(409,{error:'changed'});
  }
  const sql=revision===0?'INSERT INTO seating(id,revision,sealed) VALUES(1,1,?) ON CONFLICT(id) DO NOTHING':'UPDATE seating SET revision=revision+1,sealed=? WHERE id=1 AND revision=?';
  const params=revision===0?[JSON.stringify(box)]:[JSON.stringify(box),revision];
  const result=await env.DB.prepare(sql).bind(...params).run();
  return result.meta.changes===1?json(200,{revision:revision+1}):json(409,{error:'changed'});
}};
