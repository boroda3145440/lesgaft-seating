import {aes,bytes,derive,unseal} from './crypto.mjs?v=3';
import {openBanquet,selectBanquetView,syncBanquet} from './banquet.mjs?v=reserve4';
import {readState,writeState} from './shared-state.mjs';
import {pagesAccess} from './pages-access.mjs';
const $=id=>document.getElementById(id);
const api=['localhost','127.0.0.1'].includes(location.hostname)?'/state':'https://lesgaft-seating-sync.successfulvine16.chatgpt.site/state';
let base,key,access,current,delta={},history=[],revision=0,online=false,busy=false,polling=false;
let row=1,selected=null,from=null,concertView='hall';
let banquet=false;
let banquetChanges=null;
let section='concert';
let transferGateReady=false,transferKeyPromise;
const guestFormat='seating-guests-v2';
let catalog=[],addedNames=[],guestRevision=0;
let protocolOrder=new Map();
function loadGuests(names){
 addedNames=names;
 catalog=base.catalog.concat(names.map(name=>({name,block:false})));
}
const norm=s=>s.toLocaleLowerCase('ru').replace(/ё/g,'е').trim();
const loc=k=>{const [r,n]=k.split('-').map(Number);return (r?'Ряд '+r:'Ряд не указан')+' · '+(n?'место '+n:'без номера')};
const name=(id)=>id==null?'Без подписи':catalog[id].name;
function compareGuests(a,b){
 const order=id=>protocolOrder.get(norm(name(id)))??Number.MAX_SAFE_INTEGER;
 return order(a)-order(b)||name(a).localeCompare(name(b),'ru');
}
function el(tag,txt,cls){const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e}
function button(txt,fn,cls){const b=el('button',txt,cls);b.type='button';b.onclick=fn;return b}
function small(e,s){e.append(el('small',s))}
function message(txt,error=false){$('sync').textContent=txt;$('sync').classList.toggle('offline',error)}
function addresses(map){const by=Array.from(catalog,()=>[]);for(const [k,id] of Object.entries(map))if(id!=null)by[id].push(k);for(const a of by)a.sort();return by}
function stats(){
 const was=addresses(base.before),now=addresses(current);
 return catalog.flatMap((p,id)=>{
   if(p.block||String(was[id])===String(now[id]))return [];
   const a=was[id],b=now[id];
   const type=!a.length?'Только после':!b.length?'Только до':a.length>1||b.length>1||b.some(k=>k.startsWith('0-'))?'Уточнить':'Пересели';
   return [{id,a,b,type}];
 }).sort((a,b)=>compareGuests(a.id,b.id));
}
async function ask(title,body,ok){
 const d=$('dialog');$('dtitle').textContent=title;$('dtext').textContent=body;$('dokay').hidden=!ok;$('dokay').textContent=ok||'';
 d.returnValue='';d.showModal();return new Promise(resolve=>d.addEventListener('close',()=>resolve(d.returnValue==='ok'),{once:true}));
}
async function timedFetch(url,options,milliseconds){
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),milliseconds);
 try{return await fetch(url,{...options,signal:controller.signal})}
 finally{clearTimeout(timeout)}
}
async function request(method,data){
 const res=await timedFetch(api,{method,cache:'no-store',credentials:'omit',
 headers:{Authorization:'Bearer '+(method==='PUT'?access.write:access.read),...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})},15000);
 if(!res.ok){const e=Error('HTTP '+res.status);e.status=res.status;throw e}return res.json();
}
function updateView(){current={...base.after,...delta};for(const k of Object.keys(current))if(current[k]==null)delete current[k];render()}
async function refresh(manual=false){
 if(usingPublication){if(manual||access?.role==='edit')await connectLive(sessionPin);return}
 if(!access||busy||polling)return;polling=true;
 try{
  const next=await request('GET');
  if(!Number.isInteger(next.revision))throw Error('format');
  if(busy)return;
  if(next.revision<revision){
   online=false;render();message('Показана последняя полученная рассадка. Ожидаю обновления общей версии.',true);return;
  }
  const update=next.revision!==revision;
  if(update){
   const record=await readState(key,next.box);
   if(next.revision<revision||busy)return;
   loadGuests(record.addedNames||[]);delta=record.delta||{};history=record.history||[];banquetChanges=record.banquet||null;revision=next.revision;from=null;
  }
  const reconnect=!online;online=true;
  if(update||reconnect||manual)updateView();
  message(from?'Выберите новое место':'Общая рассадка');
 }catch{online=false;from=null;render();message(revision?'Связь потеряна. Показана последняя полученная версия.':'Хранилище недоступно. Показана рассадка из таблицы от 30.11.2026.',true)}
 finally{polling=false}
}
let entering=false;
let sessionPin='',connecting=false,usingPublication=false;
async function serverAccess(pin){
 const response=await timedFetch(api.replace(/\/state$/,'/login'),{method:'POST',body:pin,credentials:'omit',cache:'no-store'},9000);
 if(!response.ok)throw Error(response.status===401?'code':response.status===429?'wait':'login');
 const {box,salt}=await response.json();
 return unseal(await derive(pin,salt),box);
}
async function connectLive(pin){
 if(connecting||!usingPublication||!access)return;
 connecting=true;
 try{
  const live=await serverAccess(pin);
  if(live.role!==access.role)throw Error('profile');
  access=live;sessionPin='';usingPublication=false;
  await refresh(true);
 }catch{
  message('Опубликованная рассадка · только просмотр. Общие правки сейчас недоступны.',true);
 }finally{connecting=false}
}
function paintDots(){
 $('dots').querySelectorAll('.pin-dot').forEach((dot,i)=>dot.classList.toggle('on',i<$('pwd').value.length));
}
async function enterPin(value){
 if(entering||$('gate').hidden)return;
 const field=$('pwd'),panel=$('pinpanel'),prompt=$('prompt');
 field.value=value.replace(/\D/g,'').slice(0,4);paintDots();$('dots').classList.remove('shake');
 prompt.textContent='Введите код-пароль';
 if(field.value.length!==4)return;
 const pin=field.value;entering=true;field.readOnly=true;panel.classList.add('busy');prompt.textContent='Проверяю код…';
 let failure='Не удалось загрузить данные для входа. Обнови страницу и повтори попытку.';
 try{
   if(!window.crypto?.subtle){failure='Открой ссылку по HTTPS в обычном браузере устройства.';throw Error('crypto')}
   let a,snapshot;
   try{({access:a,snapshot}=await pagesAccess(pin,timedFetch))}
   catch(pagesError){
    try{a=await serverAccess(pin)}catch(e){
     if(e.message==='code'||pagesError.message==='code')failure='Код не подошёл';
     if(e.message==='wait')failure='Слишком много попыток. Попробуй позже.';
     throw e;
    }
   }
   prompt.textContent='Код принят. Загружаю схему…';
   failure='Код принят. Не удалось скачать схему зала. Обнови страницу и повтори вход.';
   const source=await timedFetch('./baseline.json',{cache:'reload'},30000);
   if(!source.ok)throw Error('source');
   const file=await source.json();key=await aes(bytes(a.raw));base=await unseal(key,file.baseline);
   protocolOrder=new Map((base.protocolOrder||[]).map((label,i)=>[label,i]));
   failure='Код принят. Браузер не смог открыть схему. Открой ссылку в обновлённом браузере.';
   if(snapshot){
    const saved=await readState(key,snapshot.box);banquetChanges=saved.banquet||null;
    revision=snapshot.revision;delta=saved.delta||{};history=saved.history||[];loadGuests(saved.addedNames||[]);
    sessionPin=pin;usingPublication=true;
   }else{loadGuests([])}
   access=a;$('zoom').value=matchMedia('(max-width:720px)').matches?'1':'.85';$('role').textContent=a.role==='edit'?'Редактор':'Просмотр';
   updateView();route();
   if(usingPublication){message('Опубликованная рассадка · подключаю общие правки…');void connectLive(pin)}
   else{message('Подключаю общую рассадку…');await refresh(true)}
 }catch{access=null;syncShell();prompt.textContent=failure}
 finally{field.value='';paintDots();entering=false;field.readOnly=false;panel.classList.remove('busy');if(!$('gate').hidden)$('dots').classList.add('shake')}
}
$('pwd').oninput=e=>enterPin(e.target.value);
for(const b of $('pinpanel').querySelectorAll('[data-digit]'))b.onclick=()=>enterPin($('pwd').value+b.dataset.digit);
$('erase').onclick=()=>enterPin($('pwd').value.slice(0,-1));
document.addEventListener('keydown',e=>{
 if($('gate').hidden||e.target===$('pwd')||e.ctrlKey||e.altKey||e.metaKey||e.repeat)return;
 if(/^\d$/.test(e.key)||e.key==='Backspace'){e.preventDefault();enterPin(e.key==='Backspace'?$('pwd').value.slice(0,-1):$('pwd').value+e.key)}
});
document.addEventListener('paste',e=>{
 if($('gate').hidden||e.target===$('pwd'))return;
 const text=e.clipboardData.getData('text').trim();
 if(/^\d{4}$/.test(text)){e.preventDefault();enterPin(text)}
});
$('logout').onclick=()=>location.reload();
function seatClass(k){
 const id=current[k];if(id!=null&&catalog[id].block)return 'special';
 if(id==null&&numberedSeat(k))return base.before[k]!=null?'changed empty':'empty';
 if(id!==base.before[k])return 'changed';return id==null?'empty':'';
}
function numberedSeat(k){
 const [r,n]=k.split('-').map(Number);
 if(r<1||r>25||n<1||n>30)return false;
 if(r<=22)return true;
 // The two blank merged strips beside rows 23–24 are outside the seating grid.
 return r===25?n>=16:n>16&&n<30;
}
function available(k){return current[k]!=null||numberedSeat(k)||k in base.before||k in base.after}
function pickRow(r){
 row=r;
 $('rowselect').value=String(r);
 markRow();
 const view=$('viewport'),line=$('map').querySelector('[data-row="'+r+'"]');
 if(line)view.scrollTop+=line.getBoundingClientRect().top-view.getBoundingClientRect().top-$('map').tHead.getBoundingClientRect().height-2;
}
function drag(b,k){
 if(access.role!=='edit'||!online||busy||!available(k))return;
 const p=catalog[current[k]];
 if(p&&!p.block){b.draggable=true;b.ondragstart=e=>{from=k;e.dataTransfer.setData('text/plain',k);e.dataTransfer.effectAllowed='move'};b.ondragend=()=>{from=null}}
 if(!p?.block){b.ondragover=e=>{if(from){e.preventDefault();b.classList.add('drop')}};b.ondragleave=()=>b.classList.remove('drop');
 b.ondrop=e=>{e.preventDefault();b.classList.remove('drop');const src=from;from=null;if(src&&src!==k)move(src,k)}}
}
async function choose(k){if(busy)return;if(from){const src=from;from=null;if(k!==src)await move(src,k);else renderHall();return}
 selected=k;const r=Number(k.split('-')[0]);row=r;renderHall();const id=current[k],p=catalog[id];
 if(id==null&&numberedSeat(k)&&online&&access.role==='edit'){openGuestForm(k);return}
 const was=id==null?[]:addresses(base.before)[id];
 const detail=loc(k)+(was.length?'\nДо пересадки: '+was.map(loc).join('; '):'');
 const editable=online&&access.role==='edit'&&p&&!p.block;
 if(await ask(id==null&&numberedSeat(k)?'Свободное место':name(id),detail,editable?'Пересадить':null)){from=k;message('Выбери новое место для '+name(id)+'. Повторное нажатие на прежнее место отменит выбор.');renderHall()}
}
// Merged reservations in the final spreadsheet, in hall coordinates.
const blocks=[[13,30,13,26],[13,2,16,1],[14,30,14,27],[14,26,14,17],[14,7,15,4],[14,3,16,3],[15,28,15,25],[15,24,15,21],[15,20,15,16],[15,14,15,11],[15,10,15,8],[16,28,16,20],[16,15,16,14],[16,12,16,10],[16,9,16,8],[16,7,16,4],[17,15,17,1],[18,15,18,6],[18,5,18,1],[19,18,19,16],[19,15,19,1],[20,4,22,1],[21,5,22,5]];
const mapRows=[1,2,3,4,5,6,7,8,9,0,...Array.from({length:16},(_,i)=>i+10)];
const columns=[0,...Array.from({length:15},(_,i)=>30-i),'aisle',...Array.from({length:15},(_,i)=>15-i)];
const anchors=new Map();
let positioned=false;
function markRow(){
 for(const line of $('map').tBodies[0].rows)line.classList.toggle('active',Number(line.dataset.row)===row);
}
function sector(where){
 const view=$('viewport');
 if(where==='aisle'){
  const strip=$('map').querySelector('thead .aisle');
  view.scrollLeft+=strip.getBoundingClientRect().left-view.getBoundingClientRect().left-(view.clientWidth-strip.getBoundingClientRect().width)/2;
 }else view.scrollLeft=where==='left'?0:view.scrollWidth;
}
function scaleMap(){
 const view=$('viewport'),map=$('map');
 map.style.zoom=$('zoom').value==='fit'?String((view.clientWidth-2)/map.offsetWidth):$('zoom').value;
}
document.querySelectorAll('[data-sector]').forEach(b=>b.onclick=()=>sector(b.dataset.sector));
$('zoom').onchange=()=>{scaleMap();sector('aisle')};
function fitResizedMap(){if($('zoom').value==='fit'&&$('viewport').clientWidth)scaleMap()}
if(window.ResizeObserver)new ResizeObserver(fitResizedMap).observe($('viewport'));
else window.addEventListener('resize',fitResizedMap);
function renderHall(){
 const map=$('map'),view=$('viewport'),top=view.scrollTop,left=view.scrollLeft;
 const covered=new Map();anchors.clear();
 for(const rect of blocks){
  const [r,n,endR,endN]=rect,anchor=r+'-'+n,ids=[];
  for(let i=r;i<=endR;i++)for(let j=n;j>=endN;j--)ids.push(i+'-'+j);
  if(catalog[current[anchor]]?.block&&ids.every(k=>current[k]===current[anchor])){
   for(const k of ids){covered.set(k,rect);anchors.set(k,anchor)}
  }
 }
 const cols=el('colgroup');cols.append(el('col',null,'rowcol'));
 for(const n of columns)cols.append(el('col',null,n==='aisle'?'aislecol':'seatcol'));
 const head=el('thead'),hr=el('tr');head.append(hr);
 for(const n of ['row',...columns]){
  const h=el('th',n==='row'?'Ряд':n==='aisle'?'Проход':n===0?'Без №':String(n),n==='row'?'rowaxis':n==='aisle'?'aisle':'');h.scope='col';hr.append(h);
 }
 const body=el('tbody');
 for(const r of mapRows){
  const line=el('tr',null,r?'maprow':'maprow cross');line.dataset.row=r;
  const label=el('th',null,'rowaxis');label.scope='row';label.append(button(r?String(r):'Проход',()=>pickRow(r),'rlabel'));line.append(label);
  for(const n of columns){
   if(n==='aisle'){line.append(el('td',null,'aisle'));continue}
   const k=r+'-'+n,rect=covered.get(k);
   if(rect&&anchors.get(k)!==k)continue;
   const td=el('td');line.append(td);
   if(!available(k)){td.className=r?'void':'walkway';continue}
   if(rect){td.rowSpan=rect[2]-r+1;td.colSpan=n-rect[3]+1}
   const id=current[k],p=catalog[id];
   td.className='place '+seatClass(k);
   const b=button('',()=>choose(k),'seat '+seatClass(k));b.id='seat-'+k;
   if(k===(anchors.get(selected)||selected)||k===(anchors.get(from)||from))b.classList.add('chosen');
   const free=id==null&&numberedSeat(k);
   b.title=loc(k)+' · '+(free?'Свободное место':name(id));b.setAttribute('aria-label',b.title);
   if(p&&!p.block){
    const split=p.name.indexOf(' ');
    b.append(el('strong',split<0?p.name:p.name.slice(0,split)));
    if(split>=0)b.append(document.createTextNode(' '+p.name.slice(split+1)));
   }else b.textContent=p?p.name:free?'Свободно':'Без подписи';
   drag(b,k);td.append(b);
  }
  body.append(line);
 }
 map.replaceChildren(cols,head,body);markRow();$('rowselect').value=String(row);scaleMap();
 view.scrollTop=top;view.scrollLeft=left;
 if(!positioned){sector('aisle');positioned=true}
}
for(const r of [...Array.from({length:25},(_,i)=>i+1),0])$('rowselect').add(new Option(r?'Ряд '+r:'Ряд не указан',String(r)));
$('rowselect').onchange=e=>pickRow(Number(e.target.value));
function selectSeat(k){
 if(concertView!=='hall'){
  window.history.pushState(null,'','#concert');$('concerttab').hash='concert';
 }
 concertView='hall';selected=k;row=Number(k.split('-')[0]);$('search').value='';render();
 const seat=$('seat-'+(anchors.get(k)||k));
 if(seat){seat.scrollIntoView({block:'center',inline:'center'});seat.focus({preventScroll:true})}
}
function renderSearch(){
 const q=norm($('search').value),hits=$('hits');hits.replaceChildren();hits.hidden=!q||concertView!=='hall';if(hits.hidden)return;
 const matches=catalog.flatMap((p,id)=>norm(p.name).includes(q)?[id]:[]).sort(compareGuests);const now=addresses(current),was=addresses(base.before);
 const placed=matches.filter(id=>now[id].length||was[id].length);
 for(const id of placed.slice(0,40)){const dest=now[id].length?now[id]:was[id];for(const k of dest){
  const b=button(name(id),()=>now[id].length?selectSeat(k):ask(name(id),'Только в исходной схеме: '+loc(k),null),'hit');small(b,(now[id].length?'Сейчас: ':'Только до: ')+loc(k));hits.append(b);
 }}
 if(!placed.length)hits.textContent='Гость не найден. Проверьте написание фамилии.';if(placed.length>40)hits.append(el('p','Показаны первые 40 записей. Уточните имя.'));
}
function renderChanges(){
 const out=$('changeitems');out.replaceChildren();const q=norm($('search').value),filter=$('filter').value;
 const items=stats().filter(x=>(filter==='Все изменения'||filter===x.type)&&norm(name(x.id)).includes(q));
 out.append(el('p','Записей: '+items.length));for(const x of items){const body='Было: '+(x.a.map(loc).join('; ')||'нет в списке')+'\nСейчас: '+(x.b.map(loc).join('; ')||'нет в списке');
 const b=button(name(x.id),()=>x.b.length===1?selectSeat(x.b[0]):ask(name(x.id),body,null),'change');small(b,x.type+' · '+body.replace('\n','  /  '));out.append(b)}
}
function render(){
 if(section==='transfers')return;
 $('banquet').hidden=!banquet;
 $('concert-views').hidden=banquet;
 $('app').querySelector('.topline h1').textContent=banquet?'Рассадка на банкете':'Рассадка на концерте';
 $('sync').hidden=banquet;$('refresh').hidden=banquet&&access?.role!=='edit';
 $('search').closest('.tools').hidden=banquet||concertView==='free';
 if(banquet){
  syncBanquet(banquetChanges,access?.role==='edit',online&&!busy,revision,saveBanquet);
  for(const id of ['hall','changes','free-seats','hits','undo','addguest'])$(id).hidden=true;
  return;
 }
 for(const [view,panel,tab] of [['hall','hall','halltab'],['free','free-seats','freetab'],['changes','changes','changetab']]){
  $(panel).hidden=concertView!==view;$(tab).setAttribute('aria-pressed',String(concertView===view));
 }
 const free=vacantSeats();$('freetab').textContent='Свободные места ('+free.length+')';
 $('undo').hidden=access.role!=='edit';$('undo').disabled=!online||busy||!history.length;
 $('undo').textContent=history[history.length-1]?.kind==='add'?'Отменить добавление':'Отменить пересадку';
 $('addguest').hidden=access.role!=='edit';$('addguest').disabled=!online||busy;
 if(concertView==='changes')renderChanges();else if(concertView==='free')renderVacancies(free);else renderHall();
 renderSearch();
}
$('halltab').onclick=()=>{location.hash='concert'};
$('freetab').onclick=()=>{location.hash='concert/free'};
$('changetab').onclick=()=>{location.hash='concert/changes'};
$('filter').onchange=renderChanges;
const transferFrame=$('transfer-frame');
let transferTimer,transferReady=false;
function syncShell(){
 const transfers=section==='transfers';
 document.querySelector('.portal-nav').hidden=!access;
 $('gate').hidden=Boolean(access);$('app').hidden=transfers||!access;
 $('transfer-panel').hidden=!transfers||!access;$('logout').hidden=!access;
 $('role').hidden=!access;
 for(const [id,value] of [['concerttab','concert'],['banquettab','banquet'],['transfertab','transfers']]){
  const a=$(id);if(value===section)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
 }
}
function expectedTransferFrame(){
 try{return transferFrame.contentWindow.location.pathname.replace(/index\.html$/,'')===new URL('../lesgaft-congress/',location.href).pathname}
 catch{return false}
}
async function readTransferKey(){
 const response=await timedFetch('./transfer-access.json',{cache:'reload'},20000);
 if(!response.ok)throw Error('transfer-access');
 const raw=await unseal(key,await response.json(),'transfer-access-v1');
 return crypto.subtle.importKey('raw',bytes(raw),'AES-GCM',false,['decrypt']);
}
function transferError(){
 clearTimeout(transferTimer);
 $('transfer-status').textContent='Не удалось загрузить трансферы.';
 $('transfer-retry').hidden=false;
}
async function tryTransferSession(){
 if(!access||section!=='transfers'||!transferGateReady||!expectedTransferFrame())return;
 try{
  transferKeyPromise??=readTransferKey();
  const transferKey=await transferKeyPromise;
  if(transferGateReady&&expectedTransferFrame()){
   transferGateReady=false;
   transferFrame.contentWindow.postMessage({type:'congress-transfer-key',key:transferKey},location.origin);
  }
 }catch{transferKeyPromise=null;transferError()}
}
function openTransfers(view){
 const url=new URL('../lesgaft-congress/',location.href);
 if(transferFrame.getAttribute('src')){
  tryTransferSession();
  if(transferReady&&view)transferFrame.contentWindow.postMessage({type:'congress-transfer-view',view},location.origin);
  return;
 }
 url.searchParams.set('embedded','1');url.hash=view;transferFrame.src=url.href;
 $('transfer-status').textContent='Загружаем трансферы…';
 transferTimer=setTimeout(transferError,30000);
}
window.addEventListener('message',e=>{
 if(e.origin!==location.origin||e.source!==transferFrame.contentWindow||!expectedTransferFrame())return;
 if(e.data?.type==='congress-transfer-gate'){transferGateReady=true;tryTransferSession();return}
 if(e.data?.type==='congress-transfer-route'&&['trips','program','vip'].includes(e.data.view)){
  const hash='#transfers'+(e.data.view==='trips'?'':'/'+e.data.view);
  $('transfertab').hash=hash;
  if(section==='transfers'&&location.hash!==hash)window.history.replaceState(null,'',hash);
  return;
 }
 if(e.data?.type==='congress-transfer-error'){transferError();return}
 if(e.data?.type!=='congress-transfer-size')return;
 const h=e.data.height;if(!Number.isFinite(h)||h<=0)return;
 transferReady=true;$('transfer-retry').hidden=true;clearTimeout(transferTimer);$('transfer-status').textContent='';
 transferFrame.style.height=Math.max(300,Math.min(h,150000))+'px';
});
function route(){
 const [area,view='']=location.hash.slice(1).split('/');
 const previousSection=section;
 section=['concert','banquet','transfers'].includes(area)?area:'concert';
 banquet=section==='banquet';
 if(previousSection!=='concert'||section!=='concert'||view==='changes')from=null;
 if(section==='concert'){concertView=['changes','free'].includes(view)?view:'hall';$('concerttab').hash=concertView==='hall'?'concert':'concert/'+concertView}
 if(banquet){
  const mode=['list','reserve','changes'].includes(view)?view:'map';
  $('banquettab').hash=mode==='map'?'banquet':'banquet/'+mode;
  selectBanquetView(mode);
 }
 syncShell();
 document.title=({concert:'Концерт',banquet:'Банкет',transfers:'Трансферы'})[section]+' · Университет Лесгафта';
 if(section==='transfers'){if(access)openTransfers(['program','vip'].includes(view)?view:'trips');return}
 if(access){render();if(banquet)void openBanquet(key)}
}
$('transfer-retry').onclick=()=>{
 clearTimeout(transferTimer);transferReady=false;transferGateReady=false;
 $('transfer-retry').hidden=true;transferFrame.removeAttribute('src');route();
};
window.addEventListener('hashchange',route);
route();
$('search').oninput=()=>{if(concertView==='changes')renderChanges();renderSearch()};$('refresh').onclick=()=>refresh(true);
function saveBanquet(next,expected){
 if(access?.role!=='edit')return false;
 return save(delta,history,expected,addedNames,'Изменения банкета сохранены',next);
}
async function save(next,h,expected,names=addedNames,success='Пересадка сохранена',banquetState=banquetChanges){
 if(!online||busy||expected!==revision){message('Схема изменилась. Выбери место заново.',true);return false}
 busy=true;let failed=false;
 try{
  // Older clients must not decrypt, modify and re-save a record without its guest catalog.
  const format=names.length||h.some(entry=>entry.kind==='add')?guestFormat:'';
  const record={delta:next,history:h,addedNames:names};
  if(banquetState)record.banquet=banquetState;
  const box=await writeState(key,record,format);
  const r=await request('PUT',{revision:expected,box});
  loadGuests(names);delta=next;history=h;banquetChanges=banquetState;revision=r.revision;message(success);
 }
 catch(e){failed=true;message(e.status===409?'Другой редактор уже изменил рассадку. Обновляю схему.':'Не удалось подтвердить сохранение. Проверяю общую схему.',true)}
 finally{busy=false;updateView();if(failed){await refresh(true);await ask('Проверь места','Получена последняя доступная версия. Перед повтором проверь новое место гостя.',null)}}
 return !failed;
}
function vacantSeats(){
 const seats=[];
 for(const r of mapRows.filter(Boolean))for(const n of columns){
  if(n==='aisle')continue;
  const k=r+'-'+n;
  if(numberedSeat(k)&&current[k]==null)seats.push(k);
 }
 return seats;
}
function renderVacancies(seats){
 const groups=new Map(),list=$('free-list');
 $('free-hint').textContent=!seats.length?'':from?'Выбери новое место для '+name(current[from])+'.':online&&access.role==='edit'?'Нажми на номер места, чтобы посадить гостя.':'Нажми на номер места, чтобы увидеть его на схеме.';
 for(const k of [...seats].sort((a,b)=>a.localeCompare(b,'ru',{numeric:true}))){
  const [r,n]=k.split('-');
  if(!groups.has(r)){
   const group=el('div',null,'vacancy-row');group.append(el('strong','Ряд '+r));groups.set(r,group);
  }
  const place=button(n,()=>{
   if(from){void choose(k);return}
   if(online&&access.role==='edit')openGuestForm(k);else selectSeat(k);
  });
  place.dataset.seat=k;place.setAttribute('aria-label',loc(k)+' · свободно');groups.get(r).append(place);
 }
 list.replaceChildren(...groups.values());
 if(!seats.length)list.textContent='Все места заняты.';
}
function openGuestForm(preferred){
 if(busy||!online||access.role!=='edit')return;
 const seats=vacantSeats(),field=$('guestseat');
 if(!seats.length){ask('Свободных мест нет','Все доступные места уже заняты.',null);return}
 guestRevision=revision;from=null;$('guestform').reset();
 field.replaceChildren(...seats.map(k=>new Option(loc(k),k)));
 field.value=seats.includes(preferred)?preferred:seats.find(k=>k.startsWith(row+'-'))||seats[0];
 $('guestname').setCustomValidity('');$('guesthint').textContent='Выбери место, которое свободно в зале.';
 $('guestdialog').showModal();$('guestname').focus();
}
$('addguest').onclick=()=>openGuestForm(null);
$('guestcancel').onclick=()=>$('guestdialog').close();
$('guestname').oninput=()=>{
 const input=$('guestname');input.setCustomValidity('');
 const matching=Object.entries(current).filter(([,id])=>norm(name(id))===norm(input.value)).map(([k])=>loc(k));
 $('guesthint').textContent=matching.length?'Гость с таким ФИО уже указан: '+matching.join('; ')+'. Проверь, что добавляешь другого человека.':'Выбери место, которое свободно в зале.';
};
$('guestform').onsubmit=async e=>{
 e.preventDefault();
 const input=$('guestname'),fullName=input.value.trim().replace(/\s+/g,' '),dst=$('guestseat').value;
 if(!fullName){input.setCustomValidity('Введи ФИО гостя.');input.reportValidity();return}
 if(!online||busy||access.role!=='edit')return;
 if(revision!==guestRevision||!vacantSeats().includes(dst)){
  $('guestdialog').close();openGuestForm(dst);input.value=fullName;
  $('guesthint').textContent='Рассадка изменилась. Проверь место ещё раз.';return;
 }
 const matches=base.catalog.flatMap((p,id)=>!p.block&&norm(p.name)===norm(fullName)?[id]:[]);
 const reuse=matches.length===1&&!Object.values(current).includes(matches[0]);
 const id=reuse?matches[0]:catalog.length;
 const names=reuse?addedNames:[...addedNames,fullName];
 const d={...delta};put(d,dst,id);
 const event={kind:'add',dst,p:id,newGuest:!reuse};
 $('guestdialog').close();
 if(await save(d,[...history.slice(-39),event],guestRevision,names,'Гость добавлен')){
  selectSeat(dst);
 }else if(online&&norm(name(current[dst]))!==norm(fullName)){
  openGuestForm(dst);
  if($('guestdialog').open){input.value=fullName;$('guesthint').textContent='Проверь выбранное место и повтори сохранение.'}
 }
};
function put(d,k,id){if(id===base.after[k]||(id==null&&base.after[k]==null))delete d[k];else d[k]=id??null}
async function move(src,dst){
 const p=current[src],q=current[dst],expected=revision;
 if(busy||!online||access.role!=='edit'||src===dst||p==null||catalog[p].block||catalog[q]?.block||!available(dst))return;
 const swap=q!=null;const desc=name(p)+'\n'+loc(src)+' → '+loc(dst)+(swap?'\n\n'+name(q)+'\n'+loc(dst)+' → '+loc(src):'\n\nУ места нет подписи. Подтверди, что оно доступно.');
 if(!await ask(swap?'Поменять гостей местами?':'Пересадить гостя?',desc,swap?'Поменять местами':'Пересадить'))return;
 const d={...delta};put(d,dst,p);put(d,src,q);
 selected=dst;row=Number(dst.split('-')[0]);await save(d,[...history.slice(-39),{src,dst,p,q:q??null}],expected);
}
$('undo').onclick=async()=>{const last=history[history.length-1],expected=revision;if(!last)return;
 if(last.kind==='add'){
  if(!await ask('Отменить добавление?',name(last.p)+' · '+loc(last.dst)+'. Место освободится.','Отменить добавление'))return;
  const d={...delta};put(d,last.dst,null);
  await save(d,history.slice(0,-1),expected,last.newGuest?addedNames.slice(0,-1):addedNames,'Добавление отменено');return;
 }
 if(!await ask('Отменить последнюю пересадку?',name(last.p)+' вернётся на '+loc(last.src)+(last.q==null?'':'. '+name(last.q)+' вернётся на '+loc(last.dst)), 'Вернуть места'))return;
 const d={...delta};put(d,last.src,last.p);put(d,last.dst,last.q);await save(d,history.slice(0,-1),expected);
};
setInterval(()=>{if(!document.hidden&&!from&&!document.querySelector('dialog[open]'))refresh()},20000);
