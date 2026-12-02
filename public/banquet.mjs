import {unseal} from './crypto.mjs?v=3';

const $=id=>document.getElementById(id);
const normalize=text=>text.toLocaleLowerCase('ru').replace(/ё/g,'е').trim();
const tableName=n=>n?'Стол '+n:'Без номера стола';
const positions=[
 [1,26,24],[2,41,31],[3,9,16],[4,10,31],[5,56,10],[6,57,26],
 [7,10,46],[8,27,42],[9,41,47],[10,58,40],[11,71,26],[12,71,14],
 [13,87,12],[14,87,32],[15,71,45],[16,58,55],[17,41,68],[18,27,59],
 [19,10,60],[20,86,54],[21,71,59],[22,58,69],[23,27,78],[24,41,87],
 [25,58,85],[26,71,78],[27,87,77],
];
const numbers=[...positions.map(([n])=>n),0];
let guests,loading=false,mode='map',selected=1,query='';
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
  button.setAttribute('aria-label',tableName(n));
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
 item.append(name);
 if(g.role&&g.role!=='Не указано')item.append(elem('div','b-role',g.role));
 if(g.org)item.append(elem('div','b-org',g.org));
 if(g.status)item.append(elem('div','b-status-line',g.status));
 if(!g.role&&!g.status)item.append(elem('div','b-org','Должность уточняется'));
 if(g.provisional)item.append(elem('small','b-origin','По сведениям организаторов, требуется подтверждение'));
 if(g.url){
  const source=elem('a','b-source','Источник сведений');
  source.href=g.url;source.target='_blank';source.rel='noopener noreferrer';item.append(source);
 }
 if(g.note)item.append(elem('p','b-note',g.note));
 return item;
}
function roster(title,rows,showTable=false){
 const wrap=elem('section','b-roster'),head=elem('div','b-roster-head');
 head.append(elem('h2','',title),elem('span','b-count',String(rows.length)));
 wrap.append(head);
 if(!rows.length){wrap.append(elem('p','b-empty','Попробуй другую фамилию или часть названия.'));return wrap}
 const ul=elem('ul','b-people');
 ul.append(...rows.map(g=>person(g,showTable)));wrap.append(ul);
 return wrap;
}
function searchMatches(){
 if(!query)return guests;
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
 $('b-status').textContent=query?'Найдено записей: '+matches.length:'';
 out.replaceChildren();
 if(mode==='map'){
  const layout=elem('div','b-layout'),left=elem('div','b-plan'),rail=elem('aside','b-panel');
  left.append(drawMap(matches));
  const pending=guests.filter(g=>!g.table).length;
  left.append(action('Без номера стола ('+pending+')',()=>choose(0,true),'b-unassigned'));
  rail.id='b-roster';rail.append(query?roster('Результаты поиска',matches,true):roster(tableName(selected),guests.filter(g=>g.table===selected)));
  layout.append(left,rail);out.append(layout);
 }else{
  const grid=elem('div','b-groups');
  for(const n of numbers){
   const group=matches.filter(g=>g.table===n);
   if(group.length)grid.append(roster(tableName(n),group));
  }
  if(!matches.length)grid.append(elem('p','b-empty','Попробуй другую фамилию или часть названия.'));
  out.append(grid);
 }
}
$('b-search').addEventListener('input',e=>{query=normalize(e.target.value);render()});
$('b-map-mode').onclick=()=>{mode='map';render()};
$('b-list-mode').onclick=()=>{mode='list';render()};
export async function openBanquet(key){
 if(guests||loading)return;
 loading=true;$('b-status').textContent='Загружаю рассадку…';
 try{
  const response=await fetch('./banquet.json',{cache:'no-cache'});
  if(!response.ok)throw Error('load');
  const data=await unseal(key,await response.json(),'banquet-v1');
  guests=data.map(g=>({...g,search:normalize([g.name,g.raw,g.role,g.org,g.status,tableName(g.table)].join(' '))}));
  render();
 }catch{
  $('b-status').replaceChildren('Не удалось загрузить рассадку. ',action('Повторить',()=>openBanquet(key)));
 }finally{loading=false}
}

