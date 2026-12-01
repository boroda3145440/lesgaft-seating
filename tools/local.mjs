import http from 'node:http';
import fs from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import api from '../server/api.mjs';
const db=new DatabaseSync(process.env.SEATING_DB||':memory:');
db.exec(await fs.readFile(new URL('../server/schema.sql',import.meta.url),'utf8'));
const DB={prepare(sql){const stmt=db.prepare(sql);return {first:()=>stmt.get(),bind:(...args)=>({run:()=>({meta:{changes:stmt.run(...args).changes}})})}}};
const types={mjs:'text/javascript',html:'text/html',css:'text/css',json:'application/json'};
http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname==='/state'||url.pathname==='/login'){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const r=await api.fetch(new Request(url,{method:req.method,headers:req.headers,...(['PUT','POST'].includes(req.method)?{body:Buffer.concat(chunks)}:{})}),{DB,LOCAL:true,LOGIN_GRANTS:process.env.LOGIN_GRANTS});
   res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));return;
  }
  const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
  if(!/^[a-z][a-z0-9.-]+$/.test(name))throw Error();
  const file=await fs.readFile(new URL('../public/'+name,import.meta.url));
  res.writeHead(200,{'Content-Type':(types[name.split('.').pop()]||'application/octet-stream')+'; charset=utf-8'});res.end(file);
 }catch{res.writeHead(404);res.end()}
}).listen(Number(process.env.PORT||8371),'127.0.0.1',()=>console.log('http://127.0.0.1:'+(process.env.PORT||8371)));
