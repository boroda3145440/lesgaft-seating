import {aes,bytes,derive,seal,unseal} from './crypto.mjs';
const $=id=>document.getElementById(id);
const api=['localhost','127.0.0.1'].includes(location.hostname)?'/state':'https://lesgaft-seating-sync.successfulvine16.chatgpt.site/state';
let base,key,access,current,delta={},history=[],revision=0,online=false,busy=false,polling=false;
let row=1,selected=null,from=null,changes=false;
const norm=s=>s.toLocaleLowerCase('ru').replace(/ё/g,'е').trim();
const loc=k=>{const [r,n]=k.split('-').map(Number);return (r?'Ряд '+r:'Ряд не указан')+' · '+(n?'место '+n:'без номера')};
const name=(id)=>id==null?'Без подписи':base.catalog[id].name;
function el(tag,txt,cls){const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e}
function button(txt,fn,cls){const b=el('button',txt,cls);b.type='button';b.onclick=fn;return b}
function small(e,s){e.append(el('small',s))}
function message(txt,error=false){$('sync').textContent=txt;$('sync').classList.toggle('offline',error)}
function addresses(map){const by=Array.from(base.catalog,()=>[]);for(const [k,id] of Object.entries(map))if(id!=null)by[id].push(k);for(const a of by)a.sort();return by}
function stats(){
 const was=addresses(base.before),now=addresses(current);
 return base.catalog.flatMap((p,id)=>{
   if(p.block||String(was[id])===String(now[id]))return [];
   const a=was[id],b=now[id];
   const type=!a.length?'Только после':!b.length?'Только до':a.length>1||b.length>1||b.some(k=>k.startsWith('0-'))?'Уточнить':'Пересели';
   return [{id,a,b,type}];
 }).sort((a,b)=>name(a.id).localeCompare(name(b.id),'ru'));
}
async function ask(title,body,ok){
 const d=$('dialog');$('dtitle').textContent=title;$('dtext').textContent=body;$('dokay').hidden=!ok;$('dokay').textContent=ok||'';
 d.returnValue='';d.showModal();return new Promise(resolve=>d.addEventListener('close',()=>resolve(d.returnValue==='ok'),{once:true}));
}
async function request(method,data){
 const res=await fetch(api,{method,cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(9000),
 headers:{Authorization:'Bearer '+(method==='PUT'?access.write:access.read),...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 if(!res.ok){const e=Error('HTTP '+res.status);e.status=res.status;throw e}return res.json();
}
function updateView(){current={...base.after,...delta};for(const k of Object.keys(current))if(current[k]==null)delete current[k];render()}
async function refresh(manual=false){
 if(!access||busy||polling)return;polling=true;
 try{
  const next=await request('GET');
  if(!Number.isInteger(next.revision))throw Error('format');
  if(next.revision<revision||busy)return;
  const update=next.revision!==revision;
  if(update){const record=next.box?await unseal(key,next.box):{delta:{},history:[]};if(next.revision<revision||busy)return;delta=record.delta;history=record.history;revision=next.revision;from=null;}
  const reconnect=!online;online=true;
  if(update||reconnect||manual)updateView();
  message('Общая рассадка · версия '+(revision+1)+(from?' · выбери новое место':''));
 }catch{online=false;from=null;render();message(revision?'Связь потеряна. Показана последняя полученная версия.':'Хранилище недоступно. Показана рассадка из таблицы от 30.11.2026.',true)}
 finally{polling=false}
}
$('login').onsubmit=async e=>{
 e.preventDefault();const password=$('pwd').value,b=$('login').querySelector('button');b.disabled=true;$('err').textContent='Открываю схему…';
 try{const response=await fetch('./baseline.json',{cache:'no-cache'});if(!response.ok)throw Error('load');
   const file=await response.json(),wrapping=await derive(password,file.salt);
   let a;for(const box of file.wrappers){try{a=await unseal(wrapping,box);break}catch{}}
   if(!a){$('err').textContent='Пароль не подошёл.';return}
   key=await aes(bytes(a.raw));base=await unseal(key,file.baseline);access=a;current={...base.after};
   $('pwd').value='';$('role').textContent=a.role==='edit'?'Редактор':'Просмотр';$('gate').hidden=true;$('app').hidden=false;$('logout').hidden=false;
   message('Подключаю общую рассадку…');render();await refresh(true);
 }catch{$('err').textContent='Не удалось открыть схему. Обнови страницу и попробуй снова.'}finally{b.disabled=false}
};
$('logout').onclick=()=>location.reload();
function seatClass(k){
 const id=current[k];if(id!=null&&base.catalog[id].block)return 'special';
 if(id!==base.before[k])return 'changed';return id==null?'empty':'';
}
function available(k){return k in base.before||k in base.after||k in current||((+k.split('-')[0]<=22||+k.split('-')[1]>=16)&&+k.split('-')[0]>0&&+k.split('-')[1]>0)}
function pickRow(r){row=r;$('rowselect').value=String(r);renderHall();$('detail').scrollIntoView({block:'nearest'})}
function drag(b,k){
 if(access.role!=='edit'||!online||busy||!available(k))return;
 const p=base.catalog[current[k]];
 if(p&&!p.block){b.draggable=true;b.ondragstart=e=>{from=k;e.dataTransfer.setData('text/plain',k);e.dataTransfer.effectAllowed='move'};b.ondragend=()=>{from=null}}
 if(!p?.block){b.ondragover=e=>{if(from){e.preventDefault();b.classList.add('drop')}};b.ondragleave=()=>b.classList.remove('drop');
 b.ondrop=e=>{e.preventDefault();b.classList.remove('drop');const src=from;from=null;if(src&&src!==k)move(src,k)}}
}
async function choose(k){if(busy)return;if(from){const src=from;from=null;if(k!==src)await move(src,k);else renderHall();return}
 selected=k;const r=Number(k.split('-')[0]);row=r;renderHall();const id=current[k],p=base.catalog[id];
 const was=id==null?[]:addresses(base.before)[id];
 const detail=loc(k)+(was.length?'\nДо пересадки: '+was.map(loc).join('; '):'');
 const editable=online&&access.role==='edit'&&p&&!p.block;
 if(await ask(name(id),detail,editable?'Пересадить':null)){from=k;message('Выбери новое место для '+name(id)+'. Повторное нажатие на прежнее место отменит выбор.');renderHall()}
}
function renderHall(){
 const grid=$('map');grid.replaceChildren();
 for(let r=1;r<=25;r++){const line=el('div',null,'maprow'+(r===row?' active':''));const rb=button(''+r,()=>pickRow(r),'rlabel');rb.title='Ряд '+r;line.append(rb);
 for(let n=30;n>=1;n--){if(n===15)line.append(el('span'));const k=r+'-'+n;
  if(!available(k)){line.append(el('span'));continue}
  const b=button(''+n,()=>choose(k),'seat '+seatClass(k)+(k===selected||k===from?' chosen':''));b.title=loc(k)+' · '+name(current[k]);b.setAttribute('aria-label',b.title);drag(b,k);line.append(b);
 }grid.append(line)}
 $('rowselect').value=String(row);$('rowtitle').textContent=row?'Ряд '+row:'Ряд не указан';
 const cards=$('cards');cards.replaceChildren();
 const nums=[0,...Array.from({length:30},(_,i)=>30-i)];
 for(const n of nums){const k=row+'-'+n;if(!available(k))continue;
  const b=button('',()=>choose(k),'card '+seatClass(k)+(selected===k||from===k?' chosen':''));small(b,n?'Место '+n:'Без номера');b.append(document.createTextNode(name(current[k])));drag(b,k);cards.append(b)}
}
for(const r of [...Array.from({length:25},(_,i)=>i+1),0])$('rowselect').add(new Option(r?'Ряд '+r:'Ряд не указан',String(r)));
$('rowselect').onchange=e=>pickRow(Number(e.target.value));
function selectSeat(k){changes=false;selected=k;row=Number(k.split('-')[0]);$('search').value='';render();$('detail').scrollIntoView({block:'start'});}
function renderSearch(){
 const q=norm($('search').value),hits=$('hits');hits.replaceChildren();hits.hidden=!q||changes;if(hits.hidden)return;
 const matches=base.catalog.flatMap((p,id)=>norm(p.name).includes(q)?[id]:[]);const now=addresses(current),was=addresses(base.before);
 for(const id of matches.slice(0,40)){const dest=now[id].length?now[id]:was[id];for(const k of dest){
  const b=button(name(id),()=>now[id].length?selectSeat(k):ask(name(id),'Только в исходной схеме: '+loc(k),null),'hit');small(b,(now[id].length?'Сейчас: ':'Только до: ')+loc(k));hits.append(b);
 }}
 if(!matches.length)hits.textContent='Совпадений нет.';if(matches.length>40)hits.append(el('p','Показаны первые 40 записей. Уточни имя.'));
}
function renderChanges(){
 const out=$('changeitems');out.replaceChildren();const q=norm($('search').value),filter=$('filter').value;
 const items=stats().filter(x=>(filter==='Все изменения'||filter===x.type)&&norm(name(x.id)).includes(q));
 out.append(el('p','Записей: '+items.length));for(const x of items){const body='Было: '+(x.a.map(loc).join('; ')||'нет в списке')+'\nСейчас: '+(x.b.map(loc).join('; ')||'нет в списке');
 const b=button(name(x.id),()=>x.b.length===1?selectSeat(x.b[0]):ask(name(x.id),body,null),'change');small(b,x.type+' · '+body.replace('\n','  /  '));out.append(b)}
}
function render(){
 $('hall').hidden=changes;$('changes').hidden=!changes;$('halltab').setAttribute('aria-pressed',String(!changes));$('changetab').setAttribute('aria-pressed',String(changes));
 $('undo').hidden=access.role!=='edit';$('undo').disabled=!online||busy||!history.length;
 if(changes)renderChanges();else renderHall();renderSearch();
}
$('halltab').onclick=()=>{changes=false;render()};$('changetab').onclick=()=>{changes=true;from=null;render()};$('filter').onchange=renderChanges;
$('search').oninput=()=>{if(changes)renderChanges();renderSearch()};$('refresh').onclick=()=>refresh(true);
async function save(next,h,expected){
 if(!online||busy||expected!==revision){message('Схема изменилась. Выбери места заново.',true);return}
 busy=true;let failed=false;
 try{const box=await seal(key,{delta:next,history:h});const r=await request('PUT',{revision:expected,box});
 delta=next;history=h;revision=r.revision;message('Пересадка сохранена · версия '+(revision+1))}
 catch(e){failed=true;message(e.status===409?'Другой редактор уже изменил рассадку. Обновляю схему.':'Не удалось подтвердить сохранение. Проверяю общую схему.',true)}
 finally{busy=false;updateView();if(failed){await refresh(true);await ask('Проверь места','Получена последняя доступная версия. Перед повтором проверь новое место гостя.',null)}}
}
function put(d,k,id){if(id===base.after[k]||(id==null&&base.after[k]==null))delete d[k];else d[k]=id??null}
async function move(src,dst){
 const p=current[src],q=current[dst],expected=revision;
 if(busy||!online||access.role!=='edit'||src===dst||p==null||base.catalog[p].block||base.catalog[q]?.block||!available(dst))return;
 const swap=q!=null;const desc=name(p)+'\n'+loc(src)+' → '+loc(dst)+(swap?'\n\n'+name(q)+'\n'+loc(dst)+' → '+loc(src):'\n\nУ места нет подписи. Подтверди, что оно доступно.');
 if(!await ask(swap?'Поменять гостей местами?':'Пересадить гостя?',desc,swap?'Поменять местами':'Пересадить'))return;
 const d={...delta};put(d,dst,p);put(d,src,q);
 selected=dst;row=Number(dst.split('-')[0]);await save(d,[...history.slice(-39),{src,dst,p,q:q??null}],expected);
}
$('undo').onclick=async()=>{const last=history.at(-1),expected=revision;if(!last)return;
 if(!await ask('Отменить последнюю пересадку?',name(last.p)+' вернётся на '+loc(last.src)+(last.q==null?'':'. '+name(last.q)+' вернётся на '+loc(last.dst)), 'Вернуть места'))return;
 const d={...delta};put(d,last.src,last.p);put(d,last.dst,last.q);await save(d,history.slice(0,-1),expected);
};
setInterval(()=>{if(!document.hidden&&!from&&!$('dialog').open)refresh()},20000);
