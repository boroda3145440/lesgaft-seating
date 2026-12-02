import {unseal} from './crypto.mjs?v=3';

const $=id=>document.getElementById(id);
const normalize=text=>text.toLocaleLowerCase('ru').replace(/ё/g,'е').trim();
const tableName=n=>n?'Стол '+n:'Резерв';
const positions=[
 [1,26,24],[2,41,31],[3,9,16],[4,10,31],[5,56,10],[6,57,26],
 [7,10,46],[8,27,42],[9,41,47],[10,58,40],[11,71,26],[12,71,14],
 [13,87,12],[14,87,32],[15,71,45],[16,58,55],[17,41,68],[18,27,59],
 [19,10,60],[20,86,54],[21,71,59],[22,58,69],[23,27,78],[24,41,87],
 [25,58,85],[26,71,78],[27,87,77],
];
const numbers=[...positions.map(([n])=>n),0];
let guests,loading=false,mode='map',selected=1,query='',sessionKey;
let history,historyLoading=false,historyFailed=false;
const capacity=10;
let baseline,changes=null,editor=false,writable=false,revision=0,persist;
let dialogTarget=null,dialogGuest=null,dialogRevision,feedback='';
function occupants(n){return guests.filter(g=>g.table===n).length}
function vacancy(n){return Math.max(0,capacity-occupants(n))}
function applyAssignments(){
 if(!baseline)return;
 guests=[...baseline,...(changes?.added||[])].map(g=>{
  const table=changes?.tables?.[g.id]??g.table;
  return {...g,table,search:normalize([g.name,g.raw,g.role,g.org,g.status,tableName(table)].join(' '))};
 }).sort((a,b)=>a.priority-b.priority||a.name.localeCompare(b.name,'ru'));
}
export function syncBanquet(state,canEdit,canSave,version,save){
 const changed=state!==changes,redraw=changed||editor!==canEdit||writable!==canSave;
 changes=state;editor=canEdit;writable=canSave;revision=version;persist=save;
 if(changed)applyAssignments();
 if(redraw)render();
}
function elem(tag,cls,text){
 const node=document.createElement(tag);
 if(cls)node.className=cls;
 if(text!==undefined)node.textContent=text;
 return node;
}
function action(label,fn,cls){
 const node=elem('button',cls,label);
 node.type='button';node.addEventListener('click',fn);
 return node;
}
function choose(n,scroll=false){
 selected=n;query='';$('b-search').value='';mode='map';render();
 if(location.hash!=='#banquet')location.hash='banquet';
 if(scroll&&matchMedia('(max-width:760px)').matches)$('b-roster').scrollIntoView({block:'start'});
}
function drawMap(matches){
 const floor=elem('div','b-floor');
 floor.setAttribute('role','group');floor.setAttribute('aria-label','План зала со сценой и столами');
 floor.append(elem('span','b-stage','Сцена'));
 for(const x of [18,49,78])for(const y of [26,48,69]){
  const pillar=elem('i','b-pillar');pillar.style.left=x+'%';pillar.style.top=y+'%';floor.append(pillar);
 }
 for(const [n,x,y] of positions){
  const button=action(String(n),()=>choose(n,true),'b-table');
  button.style.left=x+'%';button.style.top=y+'%';
  const free=vacancy(n);
  button.setAttribute('aria-label',tableName(n)+', свободных мест: '+free);
  button.title=tableName(n)+' · '+occupants(n)+' из '+capacity;
  if(free)button.append(elem('span','b-free-badge','+'+free));
  if(occupants(n)>capacity)button.append(elem('span','b-over-badge','!'));
  button.setAttribute('aria-pressed',String(!query&&selected===n));
  if(query)button.classList.add(matches.some(g=>g.table===n)?'b-match':'b-faded');
  floor.append(button);
 }
 return floor;
}
function person(g,showTable){
 const item=elem('li','b-person'),name=elem('div','b-person-name');
 name.append(elem('strong','',g.name));
 if(showTable)name.append(action(tableName(g.table),()=>choose(g.table,true),'b-ref'));
 if(editor){
  const move=action('Пересадить',()=>openEditor(null,g.id),'b-move');
  move.disabled=!writable;move.setAttribute('aria-label','Пересадить: '+g.name);name.append(move);
 }
 item.append(name);
 if(g.role)item.append(elem('div','b-role',g.role));
 if(g.org)item.append(elem('div','b-org',g.org));
 if(g.status)item.append(elem('div','b-status-line',g.status));
 return item;
}
function roster(title,rows,showTable=false,n=null){
 const wrap=elem('section','b-roster'),head=elem('div','b-roster-head');
 const count=n===null||n===0?String(rows.length):occupants(n)+' из '+capacity;
 head.append(elem('h2','',title),elem('span','b-count',count));
 wrap.append(head);
 if(n===0&&!query&&editor){
  const add=action('Добавить в резерв',()=>openEditor(0,null),'b-place');add.disabled=!writable;wrap.append(add);
 }
 if(n>0&&occupants(n)>capacity)wrap.append(elem('p','b-overflow','Сверх вместимости: '+(occupants(n)-capacity)));
 const ul=elem('ul','b-people');
 ul.append(...rows.map(g=>person(g,showTable)));
 if(n>0&&!query){
  for(let i=0;i<vacancy(n);i++){
   const line=elem('li','b-vacancy','Свободное место');
   if(editor){const b=action('Посадить гостя',()=>openEditor(n,null),'b-move');b.disabled=!writable;line.append(b)}
   ul.append(line);
  }
 }
 if(!ul.children.length)ul.append(elem('li','b-empty',n===0?'В резерве пока никого нет.':'Гостей по этому запросу нет.'));
 wrap.append(ul);
 return wrap;
}
function searchMatches(){
 if(!query)return guests;
 if(query==='резерв')return guests.filter(g=>g.table===0);
 const table=query.match(/^(?:стол\s*№?\s*)?(\d+)$/);
 if(table)return guests.filter(g=>g.table===Number(table[1]));
 const tokens=query.split(/\s+/);
 return guests.filter(g=>tokens.every(t=>g.search.includes(t)));
}
function render(){
 if(!guests)return;
 const out=$('b-content'),matches=searchMatches();
 $('b-map-mode').setAttribute('aria-pressed',String(mode==='map'));
 $('b-list-mode').setAttribute('aria-pressed',String(mode==='list'));
 $('b-changes-mode').setAttribute('aria-pressed',String(mode==='changes'));
 $('b-status').textContent=query?'Найдено записей: '+matches.length:editor&&!writable?'Для сохранения пересадок требуется подключение к общей рассадке.':feedback;
 out.replaceChildren();
 if(mode==='changes'){
  $('b-status').textContent='';
  if(!history){
   if(historyFailed)out.append(action('Повторить загрузку изменений',loadHistory));
   else out.textContent='Загружаются изменения…';
   return;
  }
  const recent=[...(changes?.moves||[])].reverse().map(h=>makeHistory({...h,name:guests.find(g=>g.id===h.id)?.name||h.name}));
  const rows=[...recent,...history].filter(h=>query.split(/\s+/).every(t=>h.search.includes(t)));
  if(!rows.length){out.append(elem('p','b-empty',query?'Совпадений нет.':'Изменений в рассадке нет.'));return}
  const ul=elem('ul','b-people b-history');
  for(const h of rows){
   const li=elem('li','b-person');li.append(elem('strong','',h.name),elem('div','b-org',h.detail));ul.append(li);
  }
  out.append(ul);
 }else if(mode==='map'){
  const layout=elem('div','b-layout'),left=elem('div','b-plan'),rail=elem('aside','b-panel');
  left.append(drawMap(matches));
  if(guests.some(g=>g.table>0))left.append(elem('p','b-map-key','+ на схеме – число свободных мест. За каждым столом 10 мест.'));
  const pending=guests.filter(g=>!g.table).length;
  left.append(action('Резерв ('+pending+')',()=>choose(0,true),'b-unassigned'));
  rail.id='b-roster';rail.append(query?roster('Результаты поиска',matches,true):roster(tableName(selected),guests.filter(g=>g.table===selected),false,selected));
  layout.append(left,rail);out.append(layout);
 }else{
  const grid=elem('div','b-groups');
  for(const n of numbers){
   const group=matches.filter(g=>g.table===n);
   if(group.length||!query)grid.append(roster(tableName(n),group,false,n));
  }
  if(!matches.length)grid.append(elem('p','b-empty','Попробуй другую фамилию или часть названия.'));
  out.append(grid);
 }
}
$('b-search').addEventListener('input',e=>{query=normalize(e.target.value);render()});
export function selectBanquetView(value){
 mode=value;render();if(mode==='changes'&&!history)loadHistory();
}
$('b-map-mode').onclick=()=>{location.hash='banquet'};
$('b-list-mode').onclick=()=>{location.hash='banquet/list'};
$('b-changes-mode').onclick=()=>{location.hash='banquet/changes'};
async function loadHistory(){
 if(historyLoading||!sessionKey)return;
 historyLoading=true;historyFailed=false;render();
 try{
  const response=await fetch('./banquet-history.json',{cache:'no-cache'});
  if(!response.ok)throw Error('load');
  const rows=await unseal(sessionKey,await response.json(),'banquet-history-v1');
  history=rows.map(makeHistory);
 }catch{historyFailed=true}
 finally{historyLoading=false;render()}
}
function makeHistory(h){
 const detail=h.to===null?'Исключение из рассадки · '+tableName(h.from):h.from===null?'Добавление в рассадку · '+tableName(h.to):tableName(h.from)+' → '+tableName(h.to);
 return {...h,detail,search:normalize([h.name,h.role,h.org,detail].join(' '))};
}
function listCandidates(){
 const field=$('b-guest'),previous=field.value,filter=normalize($('b-filter').value);
 field.replaceChildren(new Option('Выбери гостя',''));
 if(dialogTarget===0)field.add(new Option('Новый гость…','new'));
 const candidates=guests.filter(g=>dialogGuest?g.id===dialogGuest:g.table!==dialogTarget&&g.search.includes(filter));
 candidates.sort((a,b)=>(a.table!==0)-(b.table!==0)||a.name.localeCompare(b.name,'ru'));
 for(const g of candidates)field.add(new Option(g.name+' · '+tableName(g.table),g.id));
 if(dialogGuest)field.value=dialogGuest;
 else if([...field.options].some(o=>o.value===previous))field.value=previous;
 updateEditor();
}
function updateEditor(){
 const isNew=$('b-guest').value==='new';
 $('b-new-fields').hidden=!isNew;$('b-new-name').required=isNew;
 $('b-submit').disabled=!$('b-guest').value||$('b-destination').value==='';
}
function openEditor(target,guestId){
 if(!editor||!writable)return;
 dialogRevision=revision;dialogTarget=target;dialogGuest=guestId;
 const form=$('b-edit-form'),field=$('b-destination');
 form.reset();$('b-edit-error').textContent='';
 $('b-edit-title').textContent=guestId?'Пересадить гостя':target===0?'Добавить в резерв':'Посадить за стол '+target;
 $('b-filter-label').hidden=Boolean(guestId);$('b-guest').disabled=Boolean(guestId);
 const current=guests.find(g=>g.id===guestId);
 field.replaceChildren(new Option('Выбери стол или резерв',''));
 for(const n of [0,...numbers.filter(Boolean)]){
  if(target!==null&&n!==target)continue;
  const opt=new Option(tableName(n)+(n?' · свободно '+vacancy(n):''),String(n));
  opt.disabled=current?.table===n||(n>0&&!vacancy(n));field.add(opt);
 }
 field.disabled=target!==null;field.value=target===null?'':String(target);
 $('b-guest').value='';listCandidates();
 $('b-dialog').showModal();(guestId?field:$('b-filter')).focus();
}
$('b-filter').oninput=listCandidates;
$('b-guest').onchange=updateEditor;$('b-destination').onchange=updateEditor;
$('b-cancel').onclick=()=>$('b-dialog').close();
$('b-edit-form').onsubmit=async e=>{
 e.preventDefault();
 const error=$('b-edit-error'),value=$('b-guest').value,to=Number($('b-destination').value);
 if(!editor||!writable||revision!==dialogRevision){error.textContent='Рассадка обновилась. Закрой окно и выбери место заново.';return}
 if(!value||$('b-destination').value===''||!numbers.includes(to)||to>0&&!vacancy(to)){error.textContent='Выбери свободный стол или резерв.';return}
 const added=[...(changes?.added||[])],tables={...changes?.tables};
 let guest=guests.find(g=>g.id===value),from=guest?.table??null;
 if(value==='new'&&to===0){
  const name=$('b-new-name').value.trim(),role=$('b-new-role').value.trim(),org=$('b-new-org').value.trim();
  if(!name||guests.some(g=>normalize(g.name)===normalize(name))){error.textContent=name?'Такой гость уже есть в рассадке. Выбери его из списка.':'Укажи ФИО гостя.';return}
  guest={id:crypto.randomUUID(),name,role,org,status:'',raw:'',table:0,priority:Number.MAX_SAFE_INTEGER};
  added.push(guest);
 }else{
  if(!guest||from===to)return;
  tables[guest.id]=to;
 }
 const moves=[...(changes?.moves||[]).slice(-99),{id:guest.id,name:guest.name,from,to}];
 $('b-dialog').close();feedback='';
 if(await persist({added,tables,moves},dialogRevision)){
  feedback=guest.name+' · '+tableName(to);choose(to);
 }else{feedback='Проверь текущую рассадку перед повтором.';render()}
};
export async function openBanquet(key){
 if(guests||loading)return;
 sessionKey=key;
 loading=true;$('b-status').textContent='Загружаю рассадку…';
 try{
  const response=await fetch('./banquet.json',{cache:'no-cache'});
  if(!response.ok)throw Error('load');
  const data=await unseal(key,await response.json(),'banquet-v1');
  baseline=data;applyAssignments();
  render();
  if(mode==='changes'&&!history&&!historyLoading)loadHistory();
 }catch{
  $('b-status').replaceChildren('Не удалось загрузить рассадку. ',action('Повторить',()=>openBanquet(key)));
 }finally{loading=false}
}

