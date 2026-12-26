'use strict';
const $ = (sel, root=document) => root.querySelector(sel);
const app = $('#app'), modal = $('#modal'), deck = window.DECK || [];
const card = Object.fromEntries(deck.map(c=>[c.id,c]));
const groups = ['全部','大阿卡纳','权杖','圣杯','宝剑','星币'];
const icon = (name,n=20) => `<svg class="glyph" width="${n}" height="${n}" viewBox="0 0 256 256" aria-hidden="true">${GLYPHS[name].map(d=>`<path d="${d}"/>`).join('')}</svg>`;
const esc = s=> String(s??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const btn = (doWhat,name,text='',cls='',label='',attrs='')=>`<button type="button" data-do="${doWhat}" class="${cls}" ${label?`aria-label="${label}" title="${label}"`:''} ${attrs}>${name?icon(name):''}${text}</button>`;
const pad = n=>String(n).padStart(2,'0');
const dateOf = s=>new Date(s+'T12:00:00');
const iso = d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const shift = (day,n)=>{let d=dateOf(day);d.setDate(d.getDate()+n);return iso(d)};
const today = ()=>iso(new Date());
const dayFormat=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long',day:'numeric'});
const weekFormat=new Intl.DateTimeFormat('zh-CN',{weekday:'long'});
const format = s=>dayFormat.format(dateOf(s));
const weekname = s=>weekFormat.format(dateOf(s));
const pos = rev=>rev?'逆位':'正位';
const cardVersions = {M14:'3.5.1',W10:'3.5.2',C03:'3.5.3'};
for(const id of ['C08','C14','S02','S04','S07','S11','S12','W05'])cardVersions[id]='3.5.4';
for(const id of ['W10','M16','W05','C03','C11','S01'])cardVersions[id]='3.5.5';
cardVersions.M10='3.5.6';
const cardUrl = (id,full=false)=>`cards/${full?'':'thumb/'}${id}.webp?v=${cardVersions[id]||'3.5'}`;
const art = (id, rev=false, full=false, eager=full) => `<img src="${cardUrl(id,full)}" class="art${rev?' reverse':''}" width="916" height="1717" ${eager?'fetchpriority="high"':'loading="lazy"'} alt="${card[id].title} ${pos(rev)}" draggable="false">`;
const meaning = (id,rev)=>window.MEANINGS?.[id]?.[Number(rev)];
const keywords = m=>(m?.tags||[]).map(t=>`<span>${esc(t)}</span>`).join('');
const blank = date=>({date,card:null,reversed:false,events:'',reflection:'',rev:0});
const same = (a,b)=>a && b && ['date','card','reversed','events','reflection','morning','verdict'].every(k=>(a[k]??'')===(b[k]??''))&&!!a.pinned===!!b.pinned;
let dayDetails=false,morningOpen=false;
const verdictLabels={match:'有呼应',unclear:'不明显',miss:'不符合'};
let insights={};
let day=today(), month=day.slice(0,7), view='day', journal={}, entry=blank(day);
let local=false,phoneUrl=null,ready=false,historyQuery='',lastToday=day,fixedDate=false;
let busy=null,timer,toastTimer,editSeq=0,saveFailed=false,composing=false,clash=false;
let picker,library={q:'',group:'全部'},inspect,viewer;
const dirty=()=>!!entry.card&&!same(entry,journal[day]);
const savedDays = ()=>Object.keys(journal).sort().reverse();
const key = d=>(browserJournal?.name||'')+'mw-draft-'+d;
const latest = ()=>savedDays().map(s=>journal[s]);
const noteSaved = ()=>entry.events.trim()||entry.reflection.trim()||entry.morning?.trim()||entry.verdict||entry.pinned;
function memo(text,wait=2500){
  const t=$('#toast');
  if(modal.open){
    let msg=$('#dialog-message');
    if(!msg){msg=document.createElement('div');msg.id='dialog-message';msg.setAttribute('role','status');modal.append(msg)}
    msg.textContent=text;return;
  }t.textContent=text;t.classList.add('show');clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>t.classList.remove('show'),wait);
}
function keepDraft(){
  try {
    if(dirty())sessionStorage.setItem(key(day),JSON.stringify(entry));
    else sessionStorage.removeItem(key(day));
  }catch{}
}
function loadEntry(){
  entry=journal[day]?{...journal[day]}:blank(day);
  morningOpen=day===today()&&new Date().getHours()<12&&!noteSaved();
  saveFailed=clash=false;
  try{
    const draft=JSON.parse(sessionStorage.getItem(key(day)));
    if(draft && draft.date===day && card[draft.card] && !same(draft,entry)){
      entry=draft;morningOpen=!!draft.morning;saveFailed=true;memo('已恢复上次未保存的内容，请核对后保存。',4200)
    }
  }catch{}
}
async function api(url,method='GET',body){
  if(browserJournal)return browserJournal.api(url,method,body);
  let r,data;
  try{
    r=await fetch('/api/'+url,{method,cache:'no-store',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    data=await r.json();
  }catch{throw new Error('连接中断，请确认电脑上的晨风仍在运行。')}
  if(!r.ok)throw Object.assign(new Error(data.error||'请重新连接。'),{status:r.status,current:data.current});
  return data;
}
function status(){
  if(browserJournal)CloudUI.updateBadge();
  let spot=$('#status');if(!spot)return;
  const saveButton=$('[data-do="save"]');
  if(saveButton)saveButton.disabled=!!busy;
  const label=clash?'需要核对另一份记录':saveFailed?'未能保存，请重试':busy?'保存中…':dirty()?'有未保存的修改':
    browserJournal&&Cloud.status().configured?Cloud.dayStatus(entry):noteSaved()?'已保存':'已记录牌面';
  spot.innerHTML=icon(saveFailed||clash?'WarningCircle':dirty()||busy?'PencilLine':'CheckCircle',17)+label;
  spot.classList.toggle('failed',saveFailed||clash);
}
function conflict(version){
  clash=true;status();
  const desc=e=>e?`<strong>${card[e.card].title} · ${pos(e.reversed)}</strong>${recordNotes(e)}`:'这条记录已被删除。';
  pop('核对两次修改',`<p>另一台设备或页面更新了同一天的日记。请选要保留的版本。</p>
  <div class="compare">已存版本${desc(version)}</div><div class="compare">当前编辑${desc(entry)}</div>
  <div class="actions">${btn('useOther','','采用已存版本','secondary')}${btn('keepMine','','保留当前编辑','primary')}</div>`,'conflict');
  modal.version=version;
}
async function save(loud=false){
  clearTimeout(timer);
  if(!entry.card)return false;
  if(busy){const ok=await busy;if(!ok)return false;return save(loud)}
  if(!dirty()){if(loud)memo('这一天的记录已保存');return true}
  const writing={...entry};
  busy=(async()=>{
    try{
      const result=await api('entries/'+writing.date,'PUT',writing);
      journal[writing.date]=result;
      if(day===writing.date){
        entry.rev=result.rev;entry.updatedAt=result.updatedAt;keepDraft();
        saveFailed=clash=false;
      }
      return true;
    }catch(e){
      if(e.status===409){
        if(same(writing,e.current)){
          journal[day]=e.current;entry.rev=e.current.rev;saveFailed=clash=false;keepDraft();return true;
        }
        conflict(e.current);
      }else{saveFailed=true;memo(e.message,4800)}
      return false;
    }finally{busy=null;status()}
  })();
  status();
  const ok=await busy;
  if(ok&&loud){if(dirty())return save(true);memo('已保存这一天的记录')}
  return ok;
}
function changed(auto=true){
  editSeq++;keepDraft();status();clearTimeout(timer);
  if(auto&&!clash&&!composing)timer=setTimeout(()=>save(),1100);
}
async function flush(){
  clearTimeout(timer);
  if(busy && !(await busy))return false;
  while(dirty())if(!await save())return false;
  return true;
}
function close(){
  viewer=null;
  if(modal.open)modal.close();
  modal.innerHTML='';modal.className='';
}
function pop(title,body,cls='',focus){
  modal.className=cls;
  modal.innerHTML=`<div class="modal-top"><h2 id="dialogTitle">${title}</h2>${btn('close','X','','round','关闭')}</div>${body}`;
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
  if(focus)$(focus,modal)?.focus({preventScroll:true});
}
function bar(){
  $('#nav').innerHTML=[['day','NotePencil','每日记录'],['spreads','CardsThree','牌阵记录'],['history','CalendarDots','日历回顾'],['library','Cards','牌意图鉴']].map(([id,name,label])=>btn(id,name,label,'','',view===id?'aria-current="page"':'')).join('');
  const sync=browserJournal&&Cloud.status().configured?'<button type="button" id="sync-state" data-do="syncSettings"></button>':'';
  $('#tools').innerHTML=(local?btn('phone','DeviceMobile','<span>连接手机</span>','pair','连接手机'):sync)+btn('settings','GearSix','','round','设置');
  if(browserJournal)CloudUI.update();
  document.title='晨风塔罗 · '+({day:'每日记录',spreads:'牌阵记录',history:'日历回顾',library:'牌意图鉴'})[view];
}
function datebar(details=false){
  return `<div class="datebar">
    ${details?btn('day-cover','CaretLeft','<span>牌面</span>','back-to-card','返回牌面'):''}
    ${btn('history','CalendarBlank',`<time datetime="${day}">${format(day)}</time><span>${weekname(day)}</span>`,'date','按日期查看')}
    <div class="pager">${btn('prev','CaretLeft','','round','前一天')}${btn('today','','今天','today','回到今天')}${btn('next','CaretRight','','round','后一天',day>=today()?'disabled':'')}</div></div>`;
}
// Sample a remaining card and orientation without modulo bias.
function drawFromDeck(pool=deck){
  const count=pool.length*2,range=0x100000000;
  const value=new Uint32Array(1);
  do { crypto.getRandomValues(value) } while (value[0]>=range-range%count);
  const i=value[0]%count;
  return {card:pool[Math.floor(i/2)].id,reversed:!!(i%2)};
}
let turning=false;
function faceDown(){
  return `<button type="button" class="big-card back" data-do="draw" aria-label="点击卡背，随机抽一张牌">
    <span class="turn-card">
      <span class="card-side cover"><img class="art" src="twin-orbit-stars.webp" width="916" height="1717" fetchpriority="high" alt="晨风塔罗 · 双月星轨卡背" draggable="false"></span>
      <span class="card-side reveal" aria-hidden="true"></span>
    </span>
  </button>`;
}
function skyCard(button){
  return `<div class="sky-card">
    <img src="orbit.svg" alt="" class="orbit" width="600" height="600">
    ${button}
  </div>`;
}
function dailyCover(c,r){
  const name=c?c.title+' · '+pos(r):'';
  const face=c?`<button type="button" class="big-card" data-do="day-detail" aria-label="${name}，查看详情">${art(c.id,r,true)}</button>`:faceDown();
  const actions=c?`
    <h1 class="cover-title">${c.title}<span>${icon(r?'ArrowDown':'ArrowUp',16)}${pos(r)}</span></h1>
    <div class="cover-buttons">
      ${btn('zoom','MagnifyingGlassPlus','','secondary','放大'+c.title+pos(r))}
      ${btn('day-detail','','查看详情'+icon('ArrowRight',18),'primary')}
    </div>
    <div class="saved" id="status" role="status"></div>`:`
    <h1 class="tap-hint" aria-live="polite"><i></i><span>点击卡背抽牌</span><i></i></h1>
    <div class="cover-buttons">
      ${btn('draw','Sparkle','抽一张牌','primary')}
      ${btn('choose','Cards','记录实体牌','secondary')}
    </div>
    ${browserJournal&&Cloud.status().configured?btn('recoverDay','ClockCounterClockwise','已抽过？找回记录','recover-day'):''}`;
  app.innerHTML=`<div class="desk day-cover${c?'':' empty'}" data-face="${c?.id||'back'}" style="${Sky.color(c?.id)}">
    ${datebar()}
    <div class="stage">${skyCard(face)}</div>
    <div class="cover-actions">${actions}</div>
  </div>`;
  status();
}
async function turnCard(button,choice){
  const frame=$('.turn-card',button),front=$('.reveal',button);
  if(matchMedia('(prefers-reduced-motion: reduce)').matches||!frame.animate)return;
  front.innerHTML=art(choice.card,choice.reversed,true);
  const img=$('img',front);
  const decoded=img.decode().then(()=>true,()=>false);
  const timeout=ms=>new Promise(resolve=>setTimeout(()=>resolve(false),ms));
  // Keep a visible face through the turn even on a slower phone connection.
  if(!await Promise.race([decoded,timeout(400)])){
    const preview=img.cloneNode();
    preview.src=cardUrl(choice.card);
    const small=preview.decode().then(()=>true,()=>false);
    await Promise.race([decoded.then(ok=>ok||small),small.then(ok=>ok||decoded),timeout(1400)]);
    if((!img.complete||!img.naturalWidth)&&preview.complete&&preview.naturalWidth){
      img.replaceWith(preview);
      decoded.then(ok=>{if(ok)preview.replaceWith(img)});
    }
  }
  const move='cubic-bezier(0.45, 0, 0.35, 1)';
  const ease='cubic-bezier(0.23, 1, 0.32, 1)';
  // Two rigid surfaces share a hinge. The orientation only applies to the face image.
  Sky.trail(button,900);
  const lift=frame.animate([
    {transform:'translateY(0) rotateY(0deg) scale(1)',offset:0,easing:ease},
    {transform:'translateY(-2.7%) rotateY(-9deg) scale(1.035)',offset:.18,easing:move},
    {transform:'translateY(-2.7%) rotateY(180deg) scale(1.035)',offset:.81,easing:ease},
    {transform:'translateY(0) rotateY(180deg) scale(1)',offset:1}
  ],{duration:900,fill:'forwards'});
  $('.orbit').animate([{opacity:.62},{opacity:1,offset:.5},{opacity:.62}],{duration:900});
  await lift.finished.catch(()=>{});
}
async function draw(){
  if(turning||view!=='day'||entry.card||journal[day]||busy||modal.open)return;
  const button=$('.back');
  if(!button)return;
  const selected=day,previousHash=location.hash,deskTop=$('.stage').getBoundingClientRect().top;
  turning=true;editSeq++;
  const focused=document.activeElement===button;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const desk=$('.desk');
  desk.classList.add('turning');
  desk.setAttribute('aria-busy','true');
  button.setAttribute('aria-disabled','true');
  const caption=$('.tap-hint span');
  let result,existing=false;
  try{
    if(browserJournal){
      caption.textContent='正在核对当天的记录…';
      await Cloud.waitForIncoming();
      // refresh() defers screen changes while the card is turning.
      result=(await api('state')).entries[selected];
      existing=!!result;
    }
    if(!existing){
      caption.textContent='正在翻牌…';
      // A creation with rev=0 cannot replace an entry from another device.
      const candidate={...blank(selected),...drawFromDeck()};
      try{
        result=await api('entries/'+selected,'PUT',candidate);
      }catch(e){
        if(e.status!==409||!e.current)throw e;
        result=e.current;existing=true;
      }
    }
    journal[selected]=result;
    if(!existing)await turnCard(button,result);
  }finally{
    turning=false;editSeq++;
    if(result){
      const face=$('.reveal img',button);
      entry={...result};dayDetails=false;morningOpen=!existing;keepDraft();drawDay();
      if(face)$('.big-card .art').replaceWith(face);
      if(!reduce){
        $('.cover-actions').animate([{opacity:.6},{opacity:1}],{duration:200,easing:'ease'});
        const delta=deskTop-$('.stage').getBoundingClientRect().top;
        if(Math.abs(delta)>1)$('.stage').animate([{transform:'translateY('+delta+'px)'},{transform:'translateY(0)'}],{duration:250,easing:'cubic-bezier(0.23, 1, 0.32, 1)'});
      }
      if(focused)$('.big-card').focus({preventScroll:true});
      if(existing)memo('已载入另一端的记录');
    }else{
      desk.removeAttribute('aria-busy');desk.classList.remove('turning');
      button.removeAttribute('aria-disabled');
      caption.textContent='点击卡背抽牌';
    }
    if(location.hash!==previousHash)go(...route());
  }
}
function drawDay(){
  const {reversed:r,card:id}=entry,c=card[id];
  if(!c||!dayDetails)return dailyCover(c,r);
  const m=meaning(id,r);
  const hero=`<div class="stage">
    ${skyCard(`<button data-do="zoom" class="big-card" aria-label="放大${c.title}${pos(r)}">${art(id,r,true)}</button>`)}
    <div class="card-options">${btn('choose','Cards','更换牌面')}<i></i>${btn('reverse','ArrowsClockwise','转为'+pos(!r),'','切换为'+pos(!r))}</div>
  </div>`;
  const body=`<div class="intro ${id==='M18'?'lunar':''} ${c.title.length>=4?'long':''}">
    ${Sky.plate()}<div class="title-row"><h1>${c.title}</h1>${btn('reverse',r?'ArrowDown':'ArrowUp',pos(r),'orientation'+(r?' inverted':''),'切换为'+pos(!r))}</div>
    <div class="english">${c.num} <i>·</i> ${c.en}</div>
    <div class="reading"><div>${keywords(m)}</div>
      <button data-do="detail">查看牌意${icon('CaretRight',15)}</button>
      ${btn('choose','Cards','更换牌面','mobile-choose')}
    </div></div>
    <div class="review-tabs" role="group" aria-label="记录和回看">
      ${btn('am','SunHorizon','晨间一牌','','','aria-pressed="'+morningOpen+'"')}
      ${btn('pm','MoonStars','晚间回看','','','aria-pressed="'+!morningOpen+'"')}
      ${btn('personal','BookOpenText','我的牌意','','','aria-haspopup="dialog"')}
    </div>
    <div class="writing">
    <section id="first-look" ${morningOpen?'':'hidden'}>
      <label for="morning">${icon('SunHorizon',22)}第一印象 <small>可不填</small></label>
      <textarea id="morning" maxlength="10000" rows="2" autocomplete="off" placeholder="看到这张牌，最先想到什么…" spellcheck="false"></textarea>
    </section>
    <button class="morning-quote" data-do="editMorning" ${morningOpen||!entry.morning?.trim()?'hidden':''}>
      <strong>早晨的第一印象 ${icon('PencilLine',15)}</strong><span>${esc(entry.morning?.trim())}</span>
    </button>
    <label for="events">${icon('Notebook',22)}现实事件</label>
    <textarea id="events" name="events" autocomplete="off" maxlength="50000" rows="3" placeholder="写下${day===today()?'今天':'这一天'}让你印象深刻的事…" spellcheck="false"></textarea>
    <label for="reflection">${icon('Feather',23)}我的解读</label>
    <textarea id="reflection" name="reflection" autocomplete="off" maxlength="50000" rows="2" placeholder="这些事和「${c.title}」的${pos(r)}有什么呼应？" spellcheck="false"></textarea>
    <fieldset class="verdict">
      <legend><span>${entry.morning?.trim()?'和早晨的想法相比':'和这张牌的呼应'}</span><small>可不选</small></legend>
      <div>${Object.entries(verdictLabels).map(([key,word])=>btn('verdict','',word,'','',`data-value="${key}" aria-pressed="${entry.verdict===key}"`)).join('')}</div>
    </fieldset>
    <div class="markers">
      ${btn('pin','BookmarkSimple',entry.pinned?'已收为代表记录':'收为代表记录','','','aria-pressed="'+!!entry.pinned+'"')}
      ${btn('personalHistory','ClockCounterClockwise','同牌回看','','回看同牌同方向的记录')}
    </div>
    </div><div class="foot">
      <div class="saved" id="status" role="status"></div>
      ${btn('extras','DotsThree','','round more','更多记录操作')}
      ${btn('save','PenNib','保存记录','primary')}
    </div>`;
  app.innerHTML=`<div data-face="${id}" style="${Sky.color(id)}" class="desk day-compact">${hero}<section class="paper journal">${datebar(true)}${body}</section></div>`;
  $('#morning').value=entry.morning||'';
  $('#events').value=entry.events;
  $('#reflection').value=entry.reflection;
  status();
}
// Keep an entry in browser history for the second screen without putting
// the card or notes in a URL. A new visit to Today always starts on the card.
function openDayDetails(){
  if(!entry.card||dayDetails)return;
  history.replaceState({coverFor:day},'');
  history.pushState({detailFor:day,pinned:fixedDate},'');
  dayDetails=true;
  drawDay();window.scrollTo(0,0);
  app.focus({preventScroll:true});
}
async function backToCard(){
  if(!await flush())return;
  if(history.state?.detailFor===day&&history.state.pinned===fixedDate)return history.back();
  // A calendar entry or a shared date link may have no preceding cover.
  history.replaceState({coverFor:day},'');
  dayDetails=false;
  drawDay();window.scrollTo(0,0);
  app.focus({preventScroll:true});
}
async function go(where,date=day,explicit=false,showSync=false,details=explicit){
  if(!await Personal.leave())return;
  if(turning||!(await flush())||turning)return;
  if(view==='spreads'&&!await Spreads.flush())return;
  const now=today();
  if(date>now)return;
  lastToday=now;
  if(where==='day'){
    fixedDate=explicit||date!==now;
    dayDetails=details;
  }
  const changedDay=day!==date;
  if(changedDay){day=date;loadEntry()}
  if(where==='history'&&view!=='history'){month=(fixedDate?day:now).slice(0,7);historyQuery=''}
  if(where==='library'&&view!=='library')library={q:'',group:'全部'};
  view=where;close();render();window.scrollTo(0,0);
  const dest=where==='day'?(fixedDate?(showSync?'#sync/':'#')+date:''):'#'+where;
  const state=where==='day'&&!details?{coverFor:day}:null;
  if(location.hash!==dest)history.pushState(state,'',location.pathname+dest);
  else if(state)history.replaceState(state,'');
  if(showSync)settings();
}
function render(){
  bar();
  if(view==='day')drawDay();
  else if(view==='history')historyPage();
  else if(view==='spreads')Spreads.render();
  else libraryPage();
}
function search(text,ph,id){
  return `<div class="search">${icon('MagnifyingGlass')}<input id="${id}" name="${id}" type="search" autocomplete="off" aria-label="${ph}" placeholder="${ph}…" value="${esc(text)}"></div>`;
}
function filterBar(state){
  return `${search(state.q,'搜索牌名、拼音或编号','findCard')}<div class="filters">${groups.map((g,i)=>btn('group','',''+g,'','',`data-index="${i}" aria-pressed="${state.group===g}"`)).join('')}</div>`;
}
function findCards({q,group}){
  const query=q.trim().toLowerCase().replace(/[\s·]/g,'').replace(/^(正位|逆位)|(正位|逆位)$/g,'');
  const includes=s=>s.toLowerCase().replace(/[\s·]/g,'').includes(query);
  const score=c=>[c.title,c.en,c.num,c.id,...c.aliases.split(' ')].some(t=>t.toLowerCase().replaceAll(' ','')===query)?1:0;
  let list=deck.filter(c=>(group==='全部'||group===c.group)&&(!query||[c.title,c.en,c.id,c.num,c.aliases].some(includes)));
  if(query)list.sort((a,b)=>score(b)-score(a));
  return list;
}
function grid(picking=false){
  const f=picking?picker:library;
  const cards=findCards(f).filter(c=>!picking||!f.excluded?.has(c.id));
  if(picking){
    if(!cards.some(c=>c.id===picker.id))picker.id=null;
    if(f.q.trim()&&cards.length===1)picker.id=cards[0].id;
    pickFoot();
  }
  const counts=new Map();
  if(!picking)for(const e of Object.values(journal)){
    const count=counts.get(e.card)||[0,0];
    count[Number(e.reversed)]++;
    counts.set(e.card,count);
  }
  $('#grid').innerHTML=cards.map(({id,title})=>{
    const label=picking?'选中':'查看';
    const n=counts.get(id);
    const stat=n?`正位 ${n[0]} 次，逆位 ${n[1]} 次`:'';
    const mark=n?`<i class="in-journal" title="${stat}" aria-hidden="true">${icon('StarFour',13)}${n[0]+n[1]}</i>`:'';
    return `<button class="tile" data-do="${picking?'pick':'info'}" data-id="${id}" aria-label="${label+title+(stat?'，'+stat:'')}" ${picking?`aria-pressed="${id===picker.id}"`:''}><span>${art(id)}${mark}</span>${title}</button>`;
  }).join('')||`<div class="no-match">没有匹配的牌。${btn('clearCards','','查看全部','textbtn')}</div>`;
}
function orientation(rev){
  return `<div class="switch">${[false,true].map(x=>btn('orient',x?'ArrowDown':'ArrowUp',pos(x),'','',`data-rev="${+x}" aria-pressed="${x===rev}"`)).join('')}</div>`;
}
function pickFoot(){
  const c=card[picker.id];
  $('.pick-foot').innerHTML=`<strong>${c?c.title:'请选择一张牌'}</strong>${orientation(picker.rev)}${btn('confirm','',c?'记录'+c.title+' · '+pos(picker.rev):'确认记录','primary','',!c?'disabled':'')}`;
}
function choose(id=null,r=false,slot=null){
  picker={id:slot?id:id||entry.card,rev:(slot||id)?r:entry.reversed,q:'',group:'全部',...slot};
  picker.manualRev=picker.rev;
  pop(slot?'选牌 · '+esc(slot.label):'选择牌面',`<div class="finds">${filterBar(picker)}</div><div class="grid" id="grid"></div><div class="pick-foot"></div>`,'picker',matchMedia('(pointer: fine)').matches?'#findCard':null);
  grid(true);
}
function libraryPage(){
  app.innerHTML=`<section class="paper index library"><div class="section-top"><h1>牌意图鉴</h1><span>${new Set(latest().map(e=>e.card)).size} / 78 张有记录</span></div>
    <div class="finds">${filterBar(library)}</div><div class="grid" id="grid"></div></section>`;
  grid();
}
function recordNotes(entry){
  const field=(kind,glyph,label,value)=>value.trim()?`
    <span class="record-field ${kind}">
      <span class="record-label">${icon(glyph,16)}${label}</span>
      <span class="record-value">${esc(value.trim())}</span>
    </span>`:'';
  const events=field('events','Notebook','现实事件',entry.events);
  const reading=field('reflection','Feather','我的解读',entry.reflection);
  const morning=field('morning','SunHorizon','第一印象',entry.morning||'');
  const flags=[entry.pinned?'代表记录':'',verdictLabels[entry.verdict]].filter(Boolean);
  const notes=morning||events||reading?`<span class="record-notes">${morning}${events}${reading}</span>`:
    '<span class="record-empty">尚未填写事件和解读</span>';
  return notes+(flags.length?'<span class="record-flags">'+flags.join(' · ')+'</span>':'');
}
function recordList(rows){
  return rows.map(e=>{
    const c=card[e.card];
    return `<button class="record" data-do="date" data-day="${e.date}">
      <span class="record-head">${art(e.card,e.reversed)}
        <span class="record-meta"><span class="record-date">${format(e.date)}　${weekname(e.date)}</span>
          <span class="record-title">${c.title}<span>${pos(e.reversed)}</span></span>
        </span>${icon('CaretRight',17)}
      </span>
      ${recordNotes(e)}
    </button>`;
  }).join('');
}
function showDetail(id,r){
  inspect={id,r};
  const c=card[id], m=meaning(id,r), rows=latest().filter(e=>e.card===id&&e.reversed===r);
  const title=`${c.title}<small>${view==='spreads'?Spreads.positionTitle():c.en}</small>`;
  if(!m?.symbol){
    pop(title,`<p>牌意暂时没能载入，请检查网络后重试。</p><div class="actions">${btn('retryMeaning','ArrowsClockwise','重新载入牌意','primary')}</div>`);
    return;
  }
  pop(title,`<div class="detail-body">
    <div class="insight" style="${Sky.color(id)}">
      <button class="preview" data-do="inspectZoom" aria-label="放大${c.title}${pos(r)}">${art(id,r,false,true)}</button>
      <div>${orientation(r)}<h3>${keywords(m)}</h3><p>${esc(m.hint)}</p></div>
    </div>
    <section class="symbols"><h3>${icon('Sparkle',18)}牌面象征</h3><p>${esc(m.symbol)}</p></section>
    <div class="reflect"><p class="question">${icon('Feather',19)}${esc(m.question)}</p>
      ${view==='spreads'?Spreads.cardActions(r):view==='library'?btn('recordCard','NotePencil','记为今日牌','primary'):btn('toNotes','PencilLine','写下解读','secondary')}</div>
    ${Personal.link(id,r)}
    <h3 class="past-title">我的${pos(r)}记录 · ${rows.length}</h3>${recordList(rows)||'<p>还没有这个牌位的个人记录。</p>'}
  </div>`,'details');
}
function retryMeaning(button){
  button.disabled=true;
  const script=document.createElement('script');
  const url=new URL($('script[src^="meanings.js"]')?.src || 'meanings.js',location.href);
  url.searchParams.set('retry',Date.now());
  script.src=url.href;
  script.onload=script.onerror=()=>{
    script.remove();
    if($('.reading>div'))$('.reading>div').innerHTML=keywords(meaning(entry.card,entry.reversed));
    if(button.isConnected)showDetail(inspect.id,inspect.r);
  };
  document.head.append(script);
}
function libraryOrientation(id,history=latest()){
  const named=library.q.match(/正位|逆位/);
  return named?named[0]==='逆位':history.find(e=>e.card===id)?.reversed||false;
}
function zoom(detail=false){
  const start=detail?inspect:{id:entry.card,r:entry.reversed};
  const history=view==='library'?latest():null;
  const items=view==='spreads'?Spreads.previewCards():
    (view==='library'?findCards(library):deck).map(({id})=>({
      id,r:id===start.id?start.r:view==='library'&&libraryOrientation(id,history)
    }));
  viewer=createPreview(items,start.id);
  modal.dataset.back=detail?'yes':'no';
}
function historyPage(){
  app.innerHTML=`<section class="paper index history" aria-labelledby="history-title">
    <div class="section-top"><h1 id="history-title">日历回顾</h1><span id="total-days"></span>
      ${btn('recap-open','MoonStars','查看月报','recap-open','','aria-haspopup="dialog"')}
    </div>
    <div class="two">
      <section id="month" aria-labelledby="visible-month"></section>
      <section class="log" aria-labelledby="timeline-title">
        <label class="search">${icon('MagnifyingGlass')}<input type="search" id="findText" name="findText"
          autocomplete="off" aria-label="搜索所有日期的牌名、事件或解读" placeholder="搜牌名、事件或解读…" value="${esc(historyQuery)}"></label>
        ${Recap.filters()}
        <div id="timeline"></div>
      </section>
    </div>
  </section>`;
  calendar();timeline();
}
function calendar(){
  const first=dateOf(month+'-01'), year=first.getFullYear(), index=first.getMonth();
  const offset=(first.getDay()+6)%7, count=new Date(year,index+1,0).getDate();
  const focus=$('#month').contains(document.activeElement)?document.activeElement.dataset.do:null;
  const now=today();
  const days=[];
  for(let k=1;k<=count;k++){
    const s=month+'-'+pad(k),e=journal[s],current=s===now;
    const stage=e&&Recap.stage(e);
    const name=e?`${card[e.card].title} · ${pos(e.reversed)} · ${stage.label}`:s>now?'未来日期':'暂无记录';
    days.push(`<button type="button" data-day="${s}" data-do="date"
      class="${current?'is-today ':''}${e?'recorded':''}"
      aria-label="${format(s)} ${weekname(s)} ${name}" ${current?'aria-current="date"':''}
      ${s>now?'disabled':''} ${e?`title="${name}"`:''}>
        <time datetime="${s}">${k}</time>${e?`<span class="day-art">${art(e.card,e.reversed)}${stage.mark}</span>`:''}
      </button>`);
  }
  $('#total-days').textContent=`共记录 ${savedDays().length} 天`;
  $('#month').innerHTML=`<div class="monthtop">
    ${btn('prevMonth','CaretLeft','','round','上个月')}
    <h2 id="visible-month" aria-live="polite">${year}年${index+1}月</h2>
    ${btn('nextMonth','CaretRight','','round','下个月',month>=now.slice(0,7)?'disabled':'')}
    ${btn('thisMonth','','本月','today','回到本月')}
  </div>
  <div class="calendar">
    ${[...'一二三四五六日'].map(s=>`<span>${s}</span>`).join('')}
    ${offset?`<div aria-hidden="true" style="grid-column:span ${offset}"></div>`:''}
    ${days.join('')}
  </div>${Recap.legend()}`;
  if(focus&&['prevMonth','nextMonth','thisMonth'].includes(focus)){
    const target=$(`#month [data-do="${focus}"]`);
    (target.disabled?$('#month .today'):target).focus({preventScroll:true});
  }
}
function timeline(){
  const q=historyQuery.trim().toLowerCase(),term=q.replace(/[\s·]/g,'');
  const filter=Recap.activeFilter();
  const rows=latest().filter(e=>{
    if(!filter.accept(e))return false;
    if(!q)return filter.crossMonth||e.date.startsWith(month);
    const c=card[e.card],o=pos(e.reversed);
    return (term&&[c.title+o,o+c.title,c.en,c.aliases,c.id].some(t=>t.toLowerCase().replace(/\s/g,'').includes(term)))||
      [e.morning,e.events,e.reflection,e.date,verdictLabels[e.verdict]].some(t=>t?.toLowerCase().includes(q));
  });
  const title=filter.label?`${q||filter.crossMonth?'全部日期':'本月'} · ${filter.label}`:q?'全部日期的搜索结果':'本月记录';
  const empty=q?'没有匹配的日记':filter.empty||'这个月还没有记录';
  const hint=q?'试试其他牌名或关键词':filter.label?'选择「全部」查看本月记录':'点选日期，就可以补记当天的牌。';
  const none=`<div class="calendar-empty"><img src="moon.svg" alt="" width="106" height="62"><p>${empty}</p><small>${hint}</small></div>`;
  $('#timeline').innerHTML=`<h2 class="past-title" aria-live="polite" id="timeline-title">${title}<small>${rows.length} 天</small></h2>
    <div class="calendar-entries${rows.length===1?' single':''}">${rows.length?recordList(rows):none}</div>`;
}
function theme(pref){
  document.documentElement.classList.toggle('dark',pref==='dark');
  try{localStorage.setItem('mw-star-paper',pref)}catch{}
}
function recordTotals(){
  return `每日记录 ${savedDays().length} 天，牌阵 ${Spreads.count()} 次。`;
}
function settings(){
  Cloud.checkLogin();
  const dark=document.documentElement.classList.contains('dark');
  const storage=browserJournal?'清除浏览器数据前请先导出备份。':
    '日记保存在'+(local?'这台':'已连接的')+'电脑上。填完后会自动保存，也可以点「保存记录」。';
  pop('日记设置',`<h3>纸张配色</h3><div class="switch">
    ${btn('light','Sun','晨光','','',`aria-pressed="${!dark}"`)}${btn('dark','Moon','星夜','','',`aria-pressed="${dark}"`)}</div>
    ${browserJournal?'<section id="cloud-panel" aria-live="polite">'+CloudUI.panel()+'</section>':''}
    <h3>我的记录</h3><p><span id="record-totals">${recordTotals()}</span>${storage}</p>
    <div class="actions">${btn('export','DownloadSimple','导出日记','secondary')}${Backup.controls()}${local?btn('phone','DeviceMobile','连接手机','secondary'):''}</div>
    <p class="muted">导出文件包含每日记录、牌阵、自建模板和个人牌意，请妥善保管。</p>`,'settings');
}
async function exportDiary(){
  const state=await api('state');
  const rows=Object.values(state.entries).sort((a,b)=>b.date.localeCompare(a.date)).map(e=>({...e,cardName:card[e.card].title,position:pos(e.reversed)}));
  const a=document.createElement('a');
  const blob=new Blob([JSON.stringify({name:'晨风塔罗',schemaVersion:2,entries:rows,...Spreads.exportData(state),insights:Object.values(state.insights||{})},null,2)],{type:'application/json'});
  a.href=URL.createObjectURL(blob);a.download='晨风塔罗-'+today()+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
async function phone(){
  const desc=phoneUrl?'让手机和这台电脑连上同一个可信 Wi-Fi，用相机扫码打开。使用期间请保持电脑和晨风运行。':'开启后，用手机扫码即可在同一个可信 Wi-Fi 下读写这本日记。电脑需要保持运行。';
  pop('连接手机',`<p>${desc}</p>${phoneUrl?'<div id="qr" aria-label="手机专用配对二维码"></div>':''}
    <p class="muted">${phoneUrl?'请勿分享二维码。关闭连接或重启服务后，需要重新配对。':'日记只存在电脑上。局域网连接使用 HTTP，请勿在公共网络开启。'}</p>
    <div class="actions">${phoneUrl?btn('copyUrl','Copy','复制链接','secondary')+btn('shareOff','','关闭连接','primary'):btn('share','QrCode','开启手机连接','primary')}</div>`,'phone');
  if(!phoneUrl)return;
  try{
    if(!window.qrcode)await new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='qrcode.js';script.onload=resolve;script.onerror=reject;document.head.append(script);
    });
    if(!$('#qr'))return;
    const qr=qrcode(0,'M');qr.addData(phoneUrl);qr.make();$('#qr').innerHTML=qr.createSvgTag({cellSize:5,margin:20,scalable:true});
  }catch{if($('#qr'))$('#qr').textContent='二维码载入失败，请复制链接。'}
}
async function copyUrl(){
  try{await navigator.clipboard.writeText(phoneUrl);memo('已复制手机专用链接')}
  catch{window.prompt('复制这个链接到手机',phoneUrl)}
}
function filterGrid(picking,group,clear){
  const state=picking?picker:library;
  state.group=group;
  if(clear){state.q=$('#findCard').value='';if(picking)picker.rev=picker.manualRev}
  document.querySelectorAll('.filters button').forEach(b=>b.setAttribute('aria-pressed',groups[b.dataset.index]===state.group));
  grid(picking);$('#grid').scrollTop=0;
}
function dismiss(){
  if(Personal.active())return Personal.dismiss();
  if(modal.classList.contains('zoom')&&modal.dataset.back==='yes'){
    const item=viewer.current();
    viewer=null;
    if(view==='spreads')return Spreads.inspectSlot(item.slot);
    if(view==='library')return showDetail(item.id,item.r);
    return showDetail(inspect.id,inspect.r);
  }
  close();
}
async function act(b){
  if(!ready||turning)return;
  // A tap on resume can arrive before focus, visibilitychange or the next poll.
  const previous=day,hadCard=!!entry.card;
  rollDate();
  if(day!==previous&&!b.isConnected&&(hadCard||entry.card))return;
  const {do:action,id,index,rev}=b.dataset;
  const picking=modal.classList.contains('picker');
  if(action.startsWith('personal-'))return Personal.act(b);
  if(action.startsWith('recap-'))return Recap.act(b);
  if(action.startsWith('backup-'))return Backup.act(b);
  if(action.startsWith('sp-'))return Spreads.act(b);
  if(action.startsWith('cloud-'))return CloudUI.act(b);
  switch(action){
    case 'close':dismiss();break;
    case 'save':await save(true);break;
    case 'day':case 'today':
      if(view==='day'&&dayDetails&&!fixedDate)await backToCard();
      else await go('day',today());
      break;
    case 'prev':case 'next':
      await go('day',shift(day,action==='prev'?-1:1),true,false,dayDetails&&!!entry.card);
      break;
    case 'date':await go('day',b.dataset.day,true);break;
    case 'spreads':case 'history':case 'library':await go(action);break;
    case 'thisMonth':case 'prevMonth':case 'nextMonth':{
      const d=dateOf(month+'-01');d.setMonth(d.getMonth()+(action==='prevMonth'?-1:1));
      month=(action==='thisMonth'?today():iso(d)).slice(0,7);
      historyQuery=$('#findText').value='';calendar();timeline();break;
    }
    case 'draw':await draw();break;
    case 'day-detail':openDayDetails();break;
    case 'day-cover':await backToCard();break;
    case 'am':case 'pm':case 'editMorning':
      morningOpen=action!=='pm';
      $('#first-look').hidden=!morningOpen;
      $('.morning-quote').hidden=morningOpen||!entry.morning?.trim();
      $('.morning-quote span').textContent=entry.morning?.trim()||'';
      $('[data-do="am"]').setAttribute('aria-pressed',morningOpen);
      $('[data-do="pm"]').setAttribute('aria-pressed',!morningOpen);
      if(morningOpen)$('#morning').focus();
      break;
    case 'verdict':
      entry.verdict=entry.verdict===b.dataset.value?'':b.dataset.value;
      for(const tag of document.querySelectorAll('.verdict button'))tag.setAttribute('aria-pressed',tag.dataset.value===entry.verdict);
      changed(false);await save();break;
    case 'pin':
      entry.pinned=!entry.pinned;b.setAttribute('aria-pressed',entry.pinned);
      b.lastChild.textContent=entry.pinned?'已收为代表记录':'收为代表记录';
      changed(false);await save();break;
    case 'personalHistory':case 'personal':
      if(await flush()){
        Personal.open(modal.open?inspect:{id:entry.card,r:entry.reversed},modal.open);
        if(action==='personalHistory')$('#note-examples').scrollIntoView({block:'start'});
      }break;
    case 'reverse':
      entry.reversed=!entry.reversed;changed(false);drawDay();await save();break;
    case 'group':filterGrid(picking,groups[+index],false);break;
    case 'clearCards':filterGrid(picking,'全部',true);break;
    case 'choose':choose();break;
    case 'pick':
      $('#findCard').blur();
      picker.id=id;
      $('#grid [aria-pressed="true"]')?.setAttribute('aria-pressed','false');
      b.setAttribute('aria-pressed','true');pickFoot();break;
    case 'orient':
      if(picking){picker.manualRev=picker.rev=!!+rev;pickFoot()}
      else showDetail(inspect.id,!!+rev);break;
    case 'confirm':
      if(!picker.id)return;
      if(picker.place)return picker.place({card:picker.id,reversed:picker.rev});
      if(!entry.card){dayDetails=false;morningOpen=true}
      entry.card=picker.id;entry.reversed=picker.rev;changed(false);close();drawDay();
      if(await save()&&dayDetails)memo(`已记录「${card[entry.card].title} · ${pos(entry.reversed)}」`);break;
    case 'detail':showDetail(entry.card,entry.reversed);break;
    case 'retryMeaning':retryMeaning(b);break;
    case 'info':showDetail(id,libraryOrientation(id));break;
    case 'recordCard':
      await go('day',today());if(view==='day')choose(inspect.id,inspect.r);break;
    case 'toNotes':close();$('#reflection').focus();break;
    case 'zoom':case 'inspectZoom':zoom(action==='inspectZoom');break;
    case 'turnZoom':viewer.rotate();break;
    case 'zoomPrev':viewer.move(-1);break;
    case 'zoomNext':viewer.move(1);break;
    case 'phone':
      if(local){const data=await api('state');phoneUrl=data.phoneUrl;await phone()}break;
    case 'share':case 'shareOff':
      b.disabled=true;
      try{phoneUrl=(await api('lan','POST',{enabled:action==='share'})).phoneUrl;await phone();if(!phoneUrl)memo('手机连接已关闭')}
      finally{b.disabled=false}
      break;
    case 'copyUrl':await copyUrl();break;
    case 'recoverDay':case 'syncSettings':case 'settings':if(await flush()&&await Spreads.flush())settings();break;
    case 'dark':case 'light':theme(action);settings();break;
    case 'export':await exportDiary();break;
    case 'extras':
      if(!await flush())return;
      pop('这一天的记录',`<p>${format(day)}　${card[entry.card].title} · ${pos(entry.reversed)}</p>
        <div class="actions">${btn('detail','BookOpenText','同牌记录','secondary')}${btn('delete','Trash','删除记录','danger')}</div>`);break;
    case 'delete':
      pop('删除这一天的记录？',`<p>${format(day)} 的「${card[entry.card].title} · ${pos(entry.reversed)}」和你填写的内容都会从日记中移除。</p><div class="actions">${btn('close','','取消','secondary')}${btn('remove','Trash','确认删除','danger')}</div>`);break;
    case 'remove':
      b.disabled=true;
      try{
        await api('entries/'+day,'DELETE',{rev:entry.rev});editSeq++;
        delete journal[day];entry=blank(day);dayDetails=false;keepDraft();close();drawDay();window.scrollTo(0,0);memo('记录已删除');
      }catch(e){close();await refresh();throw e}break;
    case 'useOther':case 'keepMine':{
      const v=modal.version;close();clash=false;editSeq++;
      if(v)journal[day]=v;else delete journal[day];
      if(action==='useOther'){entry=v?{...v}:blank(day);keepDraft();saveFailed=false;drawDay()}
      else{entry.rev=v?.rev||0;changed(false);await save(true)}
      break;
    }
  }
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button[data-do]');
  if(b && !b.disabled)act(b).catch(err=>{console.error(err);memo(err.message,4500)});
});
modal.addEventListener('cancel',e=>{e.preventDefault();dismiss()});
modal.addEventListener('click',e=>{
  if(e.target!==modal)return;
  const r=modal.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismiss();
});
document.addEventListener('compositionstart',()=>composing=true);
document.addEventListener('compositionend',e=>{composing=false;if(e.target.matches('#events,#reflection,#morning'))changed()});
document.addEventListener('input',({target:t})=>{
  if(t.matches('#events,#reflection,#morning')){entry[t.id]=t.value;
    if(t.id==='morning')$('.verdict legend span').textContent=t.value.trim()?'和早晨的想法相比':'和这张牌的呼应';
    changed();return}
  if(t.id==='findText'){historyQuery=t.value;timeline()}
  if(t.id==='findCard'){
    const picking=modal.classList.contains('picker');
    (picking?picker:library).q=t.value;
    if(picking)picker.rev=/(逆位|正位)/.test(t.value)?t.value.includes('逆位'):picker.manualRev;
    grid(picking);$('#grid').scrollTop=0;
  }
});
document.addEventListener('keydown',e=>{
  if(!ready||turning)return;
  if(modal.open&&modal.classList.contains('zoom')&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&
    (e.key==='ArrowLeft'||e.key==='ArrowRight')){
    e.preventDefault();viewer.move(e.key==='ArrowLeft'?-1:1);return;
  }
  if(e.key==='Enter'&&!e.isComposing&&e.target.id==='findCard'){
    e.preventDefault();$('#grid .tile:not(:disabled)')?.click();return;
  }
  if(modal.open)return;
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'&&view==='day'){
    e.preventDefault();if(entry.card)save(true);else choose();
  }

});
let refreshing=false;
modal.addEventListener('close',()=>refresh());
const editing=()=>turning||dirty()||busy||Spreads.pending()||(modal.open&&!modal.classList.contains('settings'));
// Only the live Today view follows midnight. Calendar selections, explicit
// links and an edit already in progress stay with their original local date.
function rollDate(){
  const now=today();
  if(now===lastToday)return;
  if(view==='day'){
    const writing=document.activeElement?.matches('textarea')||composing;
    if(day<now&&!fixedDate&&(writing||turning||dirty()||busy||modal.open&&modal.classList.contains('picker'))){
      fixedDate=true;
      history.replaceState(history.state,'','#'+day);
    }
    if(writing||editing())return;
    if(fixedDate&&day>now)history.replaceState(history.state,'',location.pathname+location.search);
    if(!fixedDate||day>now){fixedDate=false;dayDetails=false;day=now;loadEntry()}
    drawDay();
  }else if(view==='history'){
    const currentMonth=now.slice(0,7);
    if(month===lastToday.slice(0,7)||month>currentMonth)month=currentMonth;
    calendar();timeline();
  }
  lastToday=now;
}
async function refresh(){
  if(!ready||document.hidden)return;
  Sky.clock();
  rollDate();
  if(refreshing||editing()||lastToday!==today())return;
  const seq=editSeq;
  refreshing=true;
  try{
    const data=await api('state');
    if(seq!==editSeq||editing())return;
    Spreads.update(data);
    const old=journal; journal=data.entries;insights=data.insights||{};phoneUrl=data.phoneUrl;
    const totals=$('#record-totals');
    if(totals)totals.textContent=recordTotals();
    const changed=journal[day]?.rev!==old[day]?.rev;
    if(changed)loadEntry();
    if(view==='day'&&changed){
      drawDay();
      if(browserJournal&&$('#cloud-panel'))CloudUI.update();
      memo('已载入另一端的修改');
    }else if(view==='history'&&JSON.stringify(journal)!==JSON.stringify(old)){
      calendar();timeline();
    }else if(view==='library'&&JSON.stringify(journal)!==JSON.stringify(old)){
      grid();$('.section-top span').textContent=new Set(latest().map(e=>e.card)).size+' / 78 张有记录';
    }
  }catch{}finally{refreshing=false}
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&view==='spreads')Spreads.flush();
  if(document.hidden && dirty() && !clash)save();else if(!document.hidden)refresh();
});
window.addEventListener('focus',refresh);
window.addEventListener('pageshow',e=>{if(e.persisted)refresh()});
window.addEventListener('beforeunload',e=>{
  if(ready&&(dirty()||Spreads.pending()||Personal.pending())){keepDraft();e.preventDefault();e.returnValue=''}
});
function route(){
  const dest=location.hash.slice(1);
  if(['spreads','history','library'].includes(dest))return [dest,today()];
  // This shortcut only opens settings. Consent still belongs to this browser.
  const hit=/^(sync\/)?(\d{4}-\d{2}-\d{2})$/.exec(dest);
  if(hit&&hit[2]>='0001-01-01'&&hit[2]<=today()&&iso(dateOf(hit[2]))===hit[2])
    return ['day',hit[2],true,!!hit[1]&&Cloud.status().configured];
  return ['day',today()];
}
window.addEventListener('popstate',()=>{
  if(!ready||location.hash==='#app')return;
  const args=route();
  if(args[0]==='day'){
    if(history.state?.detailFor===args[1])args[4]=true;
    if(history.state?.coverFor===args[1]){args[3]=false;args[4]=false}
  }
  go(...args);
});
async function start(){
  if(location.protocol==='file:'){
    app.innerHTML='<div class="paper loading"><h2>打开晨风塔罗</h2><p>双击项目中的「启动晨风.command」即可打开日记。</p><a href="http://127.0.0.1:47281/">前往本机日记</a></div>';return;
  }
  try{
    if(!deck.length||!window.GLYPHS||typeof browserJournal==='undefined'||typeof Spreads==='undefined'||typeof Cloud==='undefined')
      throw new Error('页面没有加载完整，请重新打开。');
    // Only retry a stalled read. Never start with a fabricated empty journal.
    const state=await api('state').catch(err=>{
      if(err.storageTimeout)return api('state');
      throw err;
    });
    journal=state.entries;insights=state.insights||{};local=state.local;phoneUrl=state.phoneUrl;
    Cloud.start();
    let showSync;
    Spreads.update(state);ready=true;[view,day,fixedDate=false,showSync]=route();
    dayDetails=fixedDate&&history.state?.coverFor!==day;
    lastToday=today();month=day.slice(0,7);loadEntry();render();
    if(showSync)settings();
  }catch(err){
    console.error(err);ready=false;
    app.innerHTML=`<div class="paper loading" role="alert"><p>${esc(err.message)}</p><button type="button" class="primary">重新打开</button></div>`;
    $('button',app).onclick=()=>location.reload();
  }
}
try{theme(localStorage.getItem('mw-star-paper')||'dark')}catch{theme('dark')}
setInterval(refresh,10000);
function watchMidnight(){
  const next=new Date();
  next.setHours(24,0,0,50);
  setTimeout(()=>{watchMidnight();refresh()},Math.max(50,next.getTime()-Date.now()));
}
watchMidnight();
start();
if(browserJournal&&'serviceWorker' in navigator){
  window.addEventListener('load',()=>navigator.serviceWorker.register('./offline.js').catch(()=>{}),{once:true});
}
