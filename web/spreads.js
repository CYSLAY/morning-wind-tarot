'use strict';
const Spreads = (() => {
  const layout=(name,labels,cells)=>({name,positions:labels.split(' ').map((label,j)=>({label,x:cells[j][0],y:cells[j][1]}))});
  const row=[[0,0],[1,0],[2,0]];
  const choice=layout('二选一牌阵','取舍关键 A的优势 B的优势 A的劣势 B的劣势',[[1,1],[0,0],[2,0],[0,2],[2,2]]);
  const presets=[
    layout('时间之流','过去 现在 未来趋势',row),
    layout('行动指引','现状 挑战 建议',row),
    layout('关系牌阵','我 对方 关系走向',[[0,1],[2,1],[1,0]]),
    layout('五牌十字','现状 根基 过去影响 发展潜力 可能结果',[[1,1],[1,2],[0,1],[1,0],[2,1]]),
    layout('马蹄牌阵','过去 现在 隐藏影响 自身态度 他人影响 行动建议 可能结果',[[0,0],[0,1],[1,2],[2,2],[3,2],[4,1],[4,0]]),
    // Separate the crossing pair so both cards are tappable.
    layout('凯尔特十字','现状 阻碍 目标 基础 过去影响 近期发展 自身立场 周围环境 期望担忧 可能结果',[[1,1],[2,1],[1,0],[1,2],[0,1],[3,1],[4,3],[4,2],[4,1],[4,0]]),
    choice
  ];
  const purposes=['过去与未来','行动与建议','双方的关系','现状与走向','过程与影响','全面分析','比较两个选项的优劣'];
  const sameLayout=(a,b)=>a.name===b.name&&a.positions.length===b.positions.length&&
    a.positions.every(({x,y,label},i)=>x===b.positions[i].x&&y===b.positions[i].y&&label===b.positions[i].label);
  let records={},templates={},work,design,selected,manual=false,changed=false,issue='',timer,writing,other;
  let query='',filter='all',listView=false,listAnchor;
  // Presentation only. Don't write archive state to a reading or sync it.
  const openPeriods=new Set();
  const copy=v=>JSON.parse(JSON.stringify(v));
  const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  const now=()=>{const t=new Date();return `${iso(t)}T${pad(t.getHours())}:${pad(t.getMinutes())}`};
  const fresh=(layout=presets[0])=>({id:uid(),rev:0,question:'',querent:'',time:now(),notes:'',layout:copy(layout),cards:layout.positions.map(()=>null)});
  const querent=e=>(e.querent||'').trim();
  const filled=e=>e.cards.filter(Boolean).length;
  // Only revealed cards belong in previews, search, history artwork or progress.
  const hidden=e=>e.concealed||[];
  const down=j=>hidden(work).find(item=>item.slot===j);
  const vacancies=()=>work.cards.flatMap((item,j)=>!item&&!down(j)?[j]:[]);
  const extras=e=>e.clarifiers||[];
  const allCards=e=>e.cards.concat(extras(e));
  // Limit new draws only. Older readings may already have multiple clarifiers.
  const canAdd=()=>filled(work)>0&&extras(work).length===0&&work.cards.length<deck.length;
  let shuffled=[],mixing;
  const pending=()=>!!(changed||writing);
  const count=()=>Object.keys(records).length;
  const historyRows=()=>Object.values({...records,...drafts}).sort((a,b)=>
    b.time.localeCompare(a.time)||(b.updatedAt||'').localeCompare(a.updatedAt||''));
  const exportData=data=>({spreads:Object.values(data.spreads||{}),templates:Object.values(data.templates||{})});
  const key=()=>(browserJournal?.name||location.origin)+':spread-session';
  // A reload always opens the list. Unfinished local edits are still available by ID.
  let drafts={},sessionKey='';
  function readDrafts(){
    if(sessionKey===key())return;
    sessionKey=key();
    openPeriods.clear();
    let prev;
    try{prev=JSON.parse(sessionStorage.getItem(sessionKey))}catch{}
    manual=!!prev?.manual;
    drafts=prev?.drafts||{};
    if(prev?.draft)drafts[prev.draft.id]=prev.draft;
  }
  function remember(){
    if(changed)drafts[work.id]=work;else delete drafts[work.id];
    try{sessionStorage.setItem(sessionKey,JSON.stringify({manual,drafts}))}catch{}
  }
  function update(data){
    const before=records,oldTemplates=templates;
    records=data.spreads||{};templates=data.templates||{};
    if(view==='spreads'&&$('#sp-list')){
      if(sessionKey!==key())return render();
      if(Object.keys(oldTemplates).length!==Object.keys(templates).length||
        Object.keys(templates).some(id=>oldTemplates[id]?.rev!==templates[id].rev)){
        $('.sp-shortcuts').outerHTML=quickStarts();
      }
      const results=$('#sp-results');
      if((results&&results.dataset.today!==today())||Object.keys(before).length!==count()||
        Object.keys(records).some(id=>before[id]?.rev!==records[id].rev)){
        if($('#sp-search')&&(count()||Object.keys(drafts).length))showRows();else render();
      }
      return;
    }
    if(!work||pending())return;
    const remote=records[work.id];
    if((remote?.rev||0)!==work.rev){
      work=remote?copy(remote):null;
      if(view==='spreads'){if(work)editor();else render();memo(remote?'已载入另一端的修改':'这条牌阵记录已被移除')}
    }
  }
  function savedStatus(){
    return browserJournal?Cloud.itemStatus('spreads/'+work.id,work):local?'已存本机':'已存电脑';
  }
  function statusLine(){
    if(browserJournal)CloudUI.updateBadge();
    const line=$('#sp-status');if(!line||!work)return;
    line.textContent=issue||(writing?'保存中…':changed?'等待保存':work.rev?savedStatus():'填写后自动保存');
    line.classList.toggle('failed',!!issue);
    $('#sp-remove').hidden=!work.rev;
    const save=$('#sp-save'),done=!writing&&!changed&&!!work.rev;
    save.disabled=!!writing||(!work.rev&&!changed);
    save.classList.toggle('is-saved',done);
    const retry=!!issue&&changed&&!issue.startsWith('已恢复');
    save.classList.toggle('is-error',retry);
    const label=writing?'保存中…':done?'已保存':retry?'重试保存':'保存';
    if(save.textContent!==label)save.innerHTML=icon(done?'CheckCircle':'FloppyDisk',18)+label;
    save.setAttribute('aria-busy',String(!!writing));
    if(work.rev)$('#sp-heading').textContent='牌阵记录';
  }
  window.addEventListener('mw-status',()=>{if($('#sp-status'))statusLine()});
  function mark(auto=true){
    changed=true;issue='';editSeq++;remember();statusLine();clearTimeout(timer);
    if(auto&&!composing)timer=setTimeout(flush,950);
  }
  async function persist(){
    const sent=copy(work),seq=editSeq;
    // Explicit empty values clear fields. Older clients omit fields they never saw.
    sent.querent=querent(work);
    sent.clarifiers=extras(sent);
    sent.concealed=hidden(sent);
    try{
      const saved=await api('spreads/'+sent.id,'PUT',sent).catch(e=>{
        // A previous request may have committed before losing its response.
        if(e.status===409&&e.current&&querent(e.current)===sent.querent&&
          JSON.stringify(hidden(e.current))===JSON.stringify(sent.concealed)&&
          JSON.stringify(extras(e.current))===JSON.stringify(sent.clarifiers)&&['time','question','notes','cards','layout'].every(field=>
          JSON.stringify(e.current[field])===JSON.stringify(sent[field])))return e.current;
        throw e;
      });
      records[saved.id]=saved;
      if(work?.id!==sent.id)return true;
      work.rev=saved.rev;work.updatedAt=saved.updatedAt;
      changed=editSeq!==seq;issue='';remember();return true;
    }catch(e){
      issue=e.message;
      if(e.status===409){
        other=e.current;
        if(other)records[work.id]=other;else delete records[work.id];
        issue='这条记录在别处有变动';
        pop('牌阵记录有更新',`<p>${other?'另一端修改了这条记录。':'这条记录已被删除。'}你可以把当前修改另存为新记录。</p>
          <div class="actions">${btn('sp-remote','','放弃当前修改','secondary')}${btn('sp-duplicate','','另存一份','primary')}</div>`);
      }else memo(issue,4300);
      return false;
    }
  }
  async function flush(){
    clearTimeout(timer);
    if(writing&&!await writing)return false;
    if(!changed)return true;
    if(!work.time||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(work.time)){
      issue='请补全日期和时间';statusLine();$('#sp-time')?.focus();return false;
    }
    if(!writing){
      writing=persist().finally(()=>{writing=null;statusLine()});
      statusLine();
    }
    return (await writing)&&(changed?flush():true);
  }
  function load(record,draft=false){
    if($('#sp-list')){
      const row=document.querySelector('.sp-entry[data-id="'+record.id+'"]');
      if(row)listAnchor={id:record.id,top:row.getBoundingClientRect().top,y:window.scrollY};
      else{listAnchor=null;query='';filter='all'}
      if(!history.state?.spreadEditor)history.pushState({spreadEditor:true},'');
    }
    if(!record.rev&&!draft)manual=false;
    shuffled=[];close();work=record;listView=false;issue=draft?'已恢复草稿，请核对后保存':'';changed=draft;
    editSeq++;remember();editor();window.scrollTo(0,0);
  }
  function dimensions(layout){
    const xs=layout.positions.map(p=>p.x),ys=layout.positions.map(p=>p.y);
    const left=Math.min(...xs),top=Math.min(...ys);
    return {left,top,w:Math.max(...xs)-left+1,h:Math.max(...ys)-top+1};
  }
  function diagram(layout){
    const {left,top,w,h}=dimensions(layout),u=Math.min(14,70/w,49/h);
    return `<svg class="sp-diagram" viewBox="0 0 78 54" aria-hidden="true">${layout.positions.map(({x,y})=>
      `<rect x="${39+(x-left-w/2+.5)*u-u*.26}" y="${27+(y-top-h/2+.5)*u-u*.42}" width="${u*.52}" height="${u*.84}" rx="1.2"/>`).join('')}</svg>`;
  }
  function slot(p,j,dim){
    const item=work.cards[j],covered=down(j),label=p.label,face=item&&card[item.card];
    const celtic=!listView&&dim.celtic;
    const tags=item&&listView?meaning(item.card,item.reversed)?.tags:null;
    const waiting=!item&&!covered&&!manual;
    const action=item?face.title+' '+pos(item.reversed):covered?'点击翻开':manual?'选择实体牌':'待抽牌';
    const place=listView?'':`style="grid-column:${celtic&&p.x===4?6:p.x-dim.left+1};grid-row:${p.y-dim.top+1}"`;
    return `<button class="sp-slot${item?' is-up':covered?' is-down':''}${celtic&&j<6?' sp-cross':''}${celtic&&(j===2||j===3)?' sp-center-pair':''}" data-do="sp-slot" data-index="${j}" aria-label="${esc(`${j+1} ${label}，${action}`)}"
      ${place} ${waiting?'disabled':''}>
      <span class="sp-card" style="${Sky.color(item?.card)}">${item?art(item.card,item.reversed,false,true):covered?Pack.back():icon(manual?'Plus':'StarFour',18)}</span>
      <span class="sp-position" title="${esc(label)}"><b>${j+1}</b>${esc(label)}</span>
      ${item?`<span class="sp-name">${face.title}<span> · ${pos(item.reversed)}</span></span><span class="sp-orient ${item.reversed?'down':''}">${item.reversed?'逆':'正'}</span>`:
        listView?`<span class="sp-name">${action}</span>`:''}
      ${tags?.length?`<span class="sp-tags">${esc(tags.join(' · '))}</span>`:''}
      ${listView&&!waiting?icon('CaretRight',18):''}</button>`;
  }
  const dealPrompt=()=> (shuffled.length?'已洗牌':'点牌堆可洗牌')+' · 本次抽 '+work.cards.length+' 张';
  function stock(){
    return `<div class="sp-stock">
      <div class="sp-stack">${Pack.stack('点击牌堆洗牌','sp-deck')}</div>
      <p role="status" id="sp-draw-prompt">${dealPrompt()}</p>
      ${btn('sp-next','Sparkle','开始抽牌','sp-next')}
    </div>`;
  }
  async function shuffle(instant){
    const pack=$('.sp-stack .mw-pack');
    if(!pack||pack===mixing)return;
    const source=deck.slice(),order=[];
    while(source.length){
      const next=drawFromDeck(source);
      source.splice(source.findIndex(c=>c.id===next.card),1);
      order.push(next);
    }
    mixing=pack;
    const controls=Array.from($('.sp-stock').querySelectorAll('button'));
    controls.forEach(b=>b.disabled=true);
    $('#sp-draw-prompt').textContent='洗牌中…';
    try{
      if(!instant)await Pack.shuffle(pack);
      if(!pack.isConnected)return;
      shuffled=order;
      $('#sp-draw-prompt').textContent=dealPrompt();
    }finally{
      controls.forEach(b=>b.disabled=false);
      if(mixing===pack)mixing=null;
    }
  }
  function table(){
    const {layout}=work,dim=dimensions(layout),n=filled(work),total=work.cards.length;
    const waiting=hidden(work).length,empty=vacancies(),next=empty[0];
    const stacked=!n&&!waiting&&!listView&&!manual;
    const compact=dim.w>=4||dim.h>2;
    dim.celtic=sameLayout(layout,presets[5]);
    const compare=sameLayout(layout,choice);
    const cells=extraCells(layout,dim,compare);
    const columns=Math.max(dim.w,...cells.map(([x])=>dim.celtic?x-1:x));
    const wide=columns>dim.w&&columns>4;
    const start=$('#sp-table .sp-field')?.scrollLeft||0;
    $('#sp-question').placeholder=compare?'例如：A 留任，B 转岗，怎么选？':'这次想问什么？';
    $('#sp-notes').placeholder=compare?'对照 A 和 B 的优劣，结合中间那张牌，写下你最看重的因素。':'写下牌与问题的联系，或此刻的感受…';
    const limit=compare?96:[0,174,116,81,64,56,51,46][dim.h];
    const gap=columns>4?6:columns===4?12:20;
    const choices=btn('sp-mode','Sparkle','随机抽牌','','',`data-kind="draw" aria-pressed="${!manual}"`)+
      btn('sp-mode','Cards','记录实体牌','','',`data-kind="pick" aria-pressed="${manual}"`);
    const board=listView?'sp-positions':`sp-board${compact?' compact':''}${dim.celtic?' sp-celtic':''}`;
    $('#sp-table').innerHTML=`<div class="sp-heading">
        ${btn('sp-layout','',`${diagram(layout)}<span>${esc(layout.name)}</span>${icon('CaretDown',17)}`,'sp-title','选择牌阵')}
        <span class="sp-progress" role="status">${n} / ${total} 张</span>
        ${btn('sp-view',listView?'CardsThree':'Notebook',listView?'牌阵图':'牌位列表','sp-view')}
      </div>
      ${next===undefined?(waiting?`<p class="sp-uncover">${icon('Sparkle',16)}点任意牌背，逐张翻开</p>`:''):`<div class="sp-modes" role="group" aria-label="录牌方式">${choices}</div>`}
      ${stacked?stock():`<div class="sp-field${wide?' sp-wide':''}"><div class="${board}${compare?' sp-choice':''}" style="--columns:${columns};--limit:${limit}px;--g:${gap}px">
        ${layout.positions.map((p,j)=>slot(p,j,dim)).join('')}
        ${extras(work).map((item,i)=>extraCard(item,i,cells[i])).join('')}
      </div></div>`}
      <div class="sp-below${stacked?' sp-prelude':next!==undefined&&(compact||listView||dim.h>1)?' sp-pin':''}">
        ${stacked?'':next===undefined?`<span class="sp-hint">${waiting?'还有 '+waiting+' 张待翻开':'点牌面查看牌意或调整正逆位'}</span>`:
          manual?btn('sp-next','Cards',`<span>选第 ${next+1} 张 · ${esc(layout.positions[next].label)}</span>`,'sp-next'):
          btn('sp-next','',miniPack()+'开始抽牌','sp-next')}
        ${canAdd()?btn('sp-add','',miniPack()+'补牌'+icon('Plus',15),'sp-add','补牌'):''}
        ${btn('sp-write','Feather',work.notes.trim()?'查看解读':'写解读','sp-write')}
      </div>`;
    if(wide&&start)$('#sp-table .sp-field').scrollLeft=start;
    statusLine();
  }
  // Show the full question and reading without nested scrolling.
  function fitText(field){
    if(!field||!field.clientWidth)return;
    const height=field.offsetHeight;
    // Keep the document tall while measuring. WebKit otherwise clamps the
    // scroll position to the temporarily collapsed field on every keystroke.
    const parent=field.parentElement;
    parent.style.minHeight=parent.offsetHeight+'px';
    field.style.height='0';
    const content=field.scrollHeight;
    field.style.height=content+'px';
    parent.style.minHeight='';
    if(field.offsetHeight!==height&&field===document.activeElement&&field.selectionEnd===field.value.length){
      const bottom=field.getBoundingClientRect().bottom;
      const viewport=window.visualViewport;
      const limit=(viewport?viewport.height+viewport.offsetTop:innerHeight)-(innerWidth<=760?82:24);
      if(bottom>limit&&height<content)window.scrollBy(0,bottom-limit);
    }
  }
  const resizeFields=()=>{
    fitText($('#sp-question'));
    fitText($('#sp-notes'));
  };
  let lastWidth=innerWidth;
  window.addEventListener('resize',()=>{
    if(lastWidth!==innerWidth){lastWidth=innerWidth;if($('#sp-question'))resizeFields()}
  });
  function editor(){
    app.innerHTML=`<section class="sp-workspace" aria-labelledby="sp-heading">
      <header class="sp-tools">
        ${btn('sp-history','CaretLeft','牌阵列表','sp-back')}
        <h1 id="sp-heading">${work.rev?'牌阵记录':'新建牌阵'}</h1>
        <span id="sp-status" role="status"></span>
        ${btn('sp-save','FloppyDisk','保存','primary','','id="sp-save"')}
      </header>
      <div class="sp-paper paper">
        <div class="sp-top">
          <label class="sp-caption" for="sp-question">${icon('MoonStars',19)}占卜问题</label>
          <textarea id="sp-question" name="question" rows="1" maxlength="500"></textarea>
          <div class="sp-details">
            <label class="sp-meta sp-querent" for="sp-querent"><span>${icon('Tag',16)}问卜人</span>
              <input id="sp-querent" name="querent" type="text" placeholder="输入姓名（选填）" maxlength="80" autocomplete="off" spellcheck="false" value="${esc(querent(work))}"></label>
            <label class="sp-meta sp-time" for="sp-time"><span>${icon('CalendarBlank',16)}时间</span>
              <input id="sp-time" name="time" type="datetime-local" min="0001-01-01T00:00" max="9999-12-31T23:59" value="${esc(work.time)}"></label>
          </div>
        </div>
        <div class="sp-table" id="sp-table"></div>
        <div class="sp-bottom">
          <label class="sp-caption" for="sp-notes">${icon('Feather',19)}我的解读</label>
          <textarea id="sp-notes" name="notes" rows="4" maxlength="10000"></textarea>
          <footer>${btn('sp-new','Plus','新建牌阵')}${btn('sp-delete','Trash','删除记录','','删除这次牌阵','id="sp-remove"')}</footer>
        </div>
      </div>
    </section>`;
    $('#sp-question').value=work.question;
    $('#sp-notes').value=work.notes;
    table();resizeFields();
  }
  const miniPack=()=>`<span class="mw-pack sp-mini" aria-hidden="true">${Pack.skin()}</span>`;
  // Old readings can still describe a link to a main position. A new extra
  // belongs to the spread, independently of the grid cell used to draw it.
  const isExtra=j=>j>=work.cards.length;
  function positionName(j){
    if(!isExtra(j))return work.layout.positions[j].label;
    const i=j-work.cards.length,slot=extras(work)[i].slot;
    const link=slot===null?'':' · '+work.layout.positions[slot].label+' · '+card[work.cards[slot].card].title;
    return '补牌 '+(i+1)+link;
  }

  // Prefer open corners of the existing spread. The choice layout has a
  // zero-height middle row and the Celtic cross uses half-cell offsets.
  function extraCells(layout,dim,compare){
    const count=extras(work).length,cells=[];
    if(!count||listView)return cells;
    const rows=[...new Set(layout.positions.map(p=>p.y-dim.top+1))].sort((a,b)=>b-a);
    if(dim.celtic)cells.push([4,4],[4,1],[1,4],[1,1]);
    else if(!compare){
      for(const y of rows){
        for(let x=dim.w;x>=1;x--){
          if(!layout.positions.some(p=>p.x-dim.left+1===x&&p.y-dim.top+1===y))cells.push([x,y]);
        }
      }
    }
    // If the layout is full, extend it to the right without moving any
    // primary card to another row. The fifth Celtic track is a spacer.
    for(let x=dim.celtic?7:dim.w+1;cells.length<count;x++){
      for(const y of rows)if(!compare||y!==2)cells.push([x,y]);
    }
    return cells.slice(0,count);
  }
  function extraCard(item,i,cell){
    const j=work.cards.length+i,title=card[item.card].title;
    const label='补牌'+(extras(work).length>1?' '+(i+1):'');
    const place=cell?`grid-column:${cell[0]};grid-row:${cell[1]};`:'';
    const angle=cell&&cell[0]===1?-6:6;
    return `<button type="button" class="sp-extra" data-do="sp-extra" data-index="${j}"
        aria-label="${esc(label+'，'+title+'，'+pos(item.reversed))}" style="${place}">
      <span class="sp-card" style="${Sky.color(item.card)};--lean:${angle}deg">${art(item.card,item.reversed,false,true)}</span>
      <span class="sp-position">${label}</span>
      <span class="sp-name">${title}<span> · ${pos(item.reversed)}</span></span>
      <span class="sp-orient ${item.reversed?'down':''}">${item.reversed?'逆':'正'}</span>
      ${listView?icon('CaretRight',18):''}</button>`;
  }
  const exclusions=j=>new Set(allCards(work).filter((item,k)=>item&&k!==j).map(item=>item.card));
  function putCard(j,item,slot){
    if(!isExtra(j))work.cards[j]=item;
    else{
      work.clarifiers??=[];
      work.clarifiers[j-work.cards.length]={slot,...item};
    }
    mark(false);
  }
  const destination=j=>$('.sp-table [data-index="'+j+'"] .sp-card');
  function placeCard(j){
    table();
    const target=destination(j);
    target.closest('button').scrollIntoView({block:'nearest',behavior:'instant'});
    return target;
  }
  function pick(j,slot=allCards(work)[j]?.slot){
    const old=allCards(work)[j];
    const label=positionName(j);
    choose(old?.card,old?.reversed||false,{label,excluded:exclusions(j),
      async place(item){
        if(exclusions(j).has(item.card)||hidden(work).some(x=>x.card===item.card))return memo('这张牌已在阵中');
        if(!isExtra(j)&&old&&old.card!==item.card&&extras(work).some(x=>x.slot===j)){
          return pop('更换这张主牌？',`<p>「${card[old.card].title}」将换成「${card[item.card].title} · ${pos(item.reversed)}」。原来的补牌会保留，并解除与这张牌的关联。</p>
            <div class="actions">${btn('close','','取消','secondary')}${btn('sp-confirm-replace','','确认更换','primary','','data-id="'+item.card+'" data-rev="'+Number(item.reversed)+'"')}</div>`);
        }
        close();putCard(j,item,slot);placeCard(j);await flush();
      }});
  }
  // The pool includes cards already on the table even when no face is visible.
  const reserved=()=>new Set(allCards(work).concat(hidden(work)).filter(Boolean).map(x=>x.card));
  function draw(used){
    while(shuffled.length&&used.has(shuffled[0].card))shuffled.shift();
    const chosen=shuffled.shift()||drawFromDeck(deck.filter(c=>!used.has(c.id)));
    used.add(chosen.card);
    return chosen;
  }
  async function deal(instant){
    const empty=vacancies();
    if(!empty.length||mixing?.isConnected)return;
    const hash=location.hash,wasEditor=history.state?.spreadEditor;
    const origin=$('#sp-table .mw-pack')?.getBoundingClientRect();
    const used=reserved(),dealt=empty.map(slot=>({slot,...draw(used)}));
    work.concealed=hidden(work).concat(dealt).sort((a,b)=>a.slot-b.slot);
    turning=true;
    const controller=new AbortController();
    try{
      mark(false);
      const saved=flush().then(ok=>{if(!ok)controller.abort();return ok});
      table();
      const field=$('.sp-field');
      const targets=empty.map(destination);
      if(!listView&&field.offsetHeight<innerHeight-150)field.scrollIntoView({block:innerWidth<=760?'center':'nearest',behavior:'instant'});
      else targets[0].closest('button').scrollIntoView({block:'nearest',behavior:'instant'});
      if(!instant)await Pack.deal(origin,targets,controller.signal);
      await saved;
      if(instant&&!modal.open&&!controller.signal.aborted)targets[0].closest('button').focus({preventScroll:true});
    }finally{
      turning=false;
      if(location.hash!==hash||(wasEditor&&!history.state?.spreadEditor))go(...route());
    }
  }
  async function flip(j,instant){
    const extra=isExtra(j),dealt=down(j);
    if(!extra&&!dealt)return;
    const chosen=extra?draw(reserved()):{card:dealt.card,reversed:dealt.reversed};
    const hash=location.hash,wasEditor=history.state?.spreadEditor;
    const source=extra?$('.sp-add .mw-pack'):destination(j);
    turning=true;
    if(!extra)work.concealed=hidden(work).filter(x=>x.slot!==j);
    putCard(j,chosen,null);
    const controller=new AbortController();
    const saved=flush().then(ok=>{if(!ok)controller.abort();return ok});
    let target,revealed;
    function place(){
      target=placeCard(j);
      return target;
    }
    try{
      if(!instant)revealed=await Ritual.reveal(source,chosen,place,controller.signal);
      await saved;
    }finally{
      turning=false;
      if(!target)place();
      if(location.hash!==hash||(wasEditor&&!history.state?.spreadEditor))go(...route());
      else if(!modal.open&&!controller.signal.aborted){
        if(!extra||instant)target.closest('button').focus({preventScroll:true});
        if(revealed)Ritual.glow(target);
      }
    }
  }
  function cardActions(preview){
    const {reversed}=allCards(work)[selected];
    const detail=preview===reversed?'切换牌意仅供预览':'正在预览'+pos(preview);
    return `<div class="sp-adjust">
      <span role="status">牌阵中为${pos(reversed)} · ${detail}</span>
      ${btn('sp-orient','','改为'+pos(!reversed),'secondary','','data-rev="'+Number(!reversed)+'"')}
      ${btn('sp-replace','Cards','更换牌面','secondary')}${btn('sp-clear','X','移除','danger')}</div>`;
  }
  function fan(cards){
    const items=cards.filter(Boolean);
    const images=Array.from({length:Math.min(3,cards.length)},(_,i)=>items[i]
      ?art(items[i].card,items[i].reversed)
      :'<img class="art" src="twin-orbit-stars.webp" alt="" loading="lazy">');
    if(items.length===1&&images.length===3)[images[0],images[1]]=[images[1],images[0]];
    return `<span class="sp-fan" aria-hidden="true">${images.join('')}</span>`;
  }
  // A completed draw and a written interpretation are different milestones.
  const stage=e=>filled(e)<e.cards.length?'unfinished':e.notes.trim()?'done':'unread';
  function historyRow(e,dayHeading=false){
    const n=filled(e),total=e.cards.length,name=querent(e),state=stage(e);
    const time=e.time?(dayHeading?'':Number(e.time.slice(8,10))+' 日  ')+e.time.slice(11):'时间待填写';
    const status=drafts[e.id]?'待保存':hidden(e).length?hidden(e).length+' 张待翻开':
      state==='unfinished'?`未抽完 ${n}/${total}`:state==='unread'?'待解读':'';
    const snippet=e.notes.trim();
    const more=extras(e).length;
    return `<button class="sp-entry" data-do="sp-open" data-id="${esc(e.id)}">
      <span class="sp-entry-text">
        <span class="sp-entry-info"><time>${esc(time)}</time>
          ${name?`<span class="sp-who" title="问卜人 · ${esc(name)}">${icon('Tag',14)}<bdi>${esc(name)}</bdi></span>`:''}
        </span>
        <strong>${esc(e.question.trim()||'未填写问题')}</strong>
        <span class="sp-summary"><span>${esc(e.layout.name)}${more?' · 补牌 '+more+' 张':''}</span>
          ${status?`<em>${esc(status)}</em>`:`<span>${total} 张</span>`}
        </span>
        ${snippet?`<span class="sp-excerpt">${icon('Feather',14)}<span>${esc(snippet.slice(0,140))}</span></span>`:''}
      </span>
      ${fan(e.cards)}${icon('CaretRight',17)}</button>`;
  }
  function matches(e,q,term){
    const [y,m,d]=e.time.slice(0,10).split('-');
    const fields=[querent(e),e.question,e.notes,e.layout.name,e.time.replace('T',' '),y+'/'+m+'/'+d,y+m+d,
      y+'年'+Number(m)+'月'+Number(d)+'日',y+'年'+m+'月'+d+'日'];
    if(fields.some(text=>text.toLowerCase().includes(q)))return true;
    return term&&allCards(e).some(item=>{
      if(!item)return false;
      const c=card[item.card],orientation=pos(item.reversed);
      return [c.title+orientation,orientation+c.title,c.en,c.id,c.aliases].some(text=>text.toLowerCase().replace(/\s/g,'').includes(term));
    });
  }
  function historySections(rows,now,filtered){
    // Use the reading's local calendar date, never its last update or UTC date.
    const recent=shift(now,-7),yesterday=shift(now,-1),sections=new Map();
    for(const e of rows){
      const date=e.time.slice(0,10);
      const period=filtered||date<recent?date.slice(0,7):date;
      if(!sections.has(period))sections.set(period,[]);
      sections.get(period).push(e);
    }
    let archive=false,html='';
    for(const [period,items] of sections){
      const daily=period.length===10;
      const [y,m,d]=period.split('-').map(Number);
      const month=y+' 年 '+m+' 月';
      const date=m+' 月 '+d+' 日';
      const entries=items.map(e=>historyRow(e,daily)).join('');
      if(filtered||!period||period>=now){
        const title=!period?'待补时间':!daily?month:period===now?'今天 · '+date:format(period);
        html+='<h2 class="sp-month">'+esc(title)+'</h2>'+entries;
        continue;
      }
      if(!archive){
        html+='<h2 class="sp-month">过往记录</h2>';
        archive=true;
      }
      const open=openPeriods.has(period),id='sp-period-'+period;
      const title=daily?date:month;
      let caption='';
      if(daily)caption=period===yesterday?'昨天':weekname(period).replace('星期','周');
      else if(period===recent.slice(0,7)){
        const end=Number(recent.slice(8))-1;
        caption=end===1?'1 日':'1–'+end+' 日';
      }
      html+=`<section class="sp-group">
        <h3><button class="sp-fold" data-do="sp-fold" data-period="${esc(period)}" aria-expanded="${open}" aria-controls="${esc(id)}">
          ${fan(items[0].cards)}
          <span class="sp-period">${title}</span>${caption?`<span class="sp-caption-date">${caption}</span>`:''}
          <span class="sp-total">${items.length} 次</span>${icon('CaretDown',17)}
        </button></h3>
        <div class="sp-entries" id="${esc(id)}" ${open?'':'hidden'}>${entries}</div>
      </section>`;
    }
    return html;
  }
  function showRows(all=historyRows()){
    const q=query.trim().toLowerCase(),term=q.replace(/[\s·]/g,'');
    const matchesQuery=all.filter(e=>!q||matches(e,q,term));
    const rows=filter==='all'?matchesQuery:matchesQuery.filter(e=>stage(e)===filter);
    $('#sp-count').textContent=(q||filter!=='all'?'找到 ':'共 ')+rows.length+' 次';
    for(const button of document.querySelectorAll('.sp-tabs button')){
      const type=button.dataset.do.slice(3);
      button.setAttribute('aria-pressed',type===filter);
      $('span',button).textContent=type==='all'?matchesQuery.length:matchesQuery.filter(e=>stage(e)===type).length;
    }
    const results=$('#sp-results'),now=today();
    results.dataset.today=now;
    results.innerHTML=historySections(rows,now,!!q||filter!=='all')||`<div class="sp-no-results">${icon(q?'MagnifyingGlass':'CheckCircle',32)}
      <p>${q?'没有找到匹配的记录':filter==='unfinished'?'牌阵都已抽完':'没有待解读的牌阵'}</p>
      ${btn('sp-reset','','查看全部记录','textbtn')}</div>`;
  }
  function quickStarts(){
    const start=(t,i)=>`<button class="sp-quick" data-do="sp-start" data-id="${esc(t.id||i)}">
      ${diagram(t)}<span>${esc(t.name)}<small>${t.positions.length} 张${t.id?'':' · '+purposes[i]}</small></span>${icon('Plus',16)}</button>`;
    const mine=Object.values(templates);
    return `<aside class="paper sp-shortcuts" aria-label="从牌阵新建">
      <h2>快速新建</h2>
      ${mine.length?`<h3>我的牌阵</h3>${mine.map(start).join('')}<h3>经典牌阵</h3>`:''}
      ${presets.map(start).join('')}
      ${btn('sp-design','Plus','自建牌阵','secondary')}</aside>`;
  }
  function render(){
    readDrafts();
    const restore=work&&listAnchor;
    listAnchor=null;work=null;
    const rows=historyRows();
    if(!rows.length){query='';filter='all'}
    const tab=(type,title)=>btn('sp-'+type,'',title+'<span></span>','','','aria-pressed="false"');
    app.innerHTML=`<div id="sp-list">
      <section class="paper sp-archive" aria-labelledby="sp-list-title">
        <header class="section-top"><h1 id="sp-list-title">牌阵记录</h1>
          ${rows.length?'<span id="sp-count" role="status"></span>':''}
          ${btn('sp-new','Plus','新建牌阵','primary')}</header>
        ${rows.length?`<div class="sp-filters">
          ${search(query,'搜问题、姓名、牌名或解读','sp-search')}
          <div class="sp-tabs" role="group" aria-label="按进度筛选">
            ${tab('all','全部')+tab('unfinished','未抽完')+tab('unread','待解读')}
          </div>
        </div><div id="sp-results"></div>`:`<div class="sp-empty">
          ${fan([null,null,null])}
          <h2>还没有牌阵记录</h2><p>新建牌阵，写下问题后就可以抽牌了。</p>
        </div>`}
      </section>${quickStarts()}</div>`;
    if(rows.length)showRows(rows);
    if(restore)requestAnimationFrame(()=>{
      // Never take focus back from a search the user has already started.
      if(!$('#sp-list')||$('#sp-list').contains(document.activeElement))return;
      const row=document.querySelector('.sp-entry[data-id="'+restore.id+'"]');
      window.scrollTo(0,row?window.scrollY+row.getBoundingClientRect().top-restore.top:restore.y);
      row?.focus({preventScroll:true});
    });
  }
  function backToList(){
    close();
    if(history.state?.spreadEditor)history.back();
    else{render();window.scrollTo(0,0)}
  }
  function layouts(){
    const option=(t,idx)=>{
      const current=sameLayout(t,work.layout);
      return `<div class="sp-option"><button class="sp-row" data-do="sp-use" data-id="${t.id||idx}" aria-pressed="${current}">
        ${diagram(t)}<span><strong>${esc(t.name)}<em>${t.positions.length} 张</em></strong>
        <small>${t===choice?'比较 A、B 的优劣与取舍关键':esc(t.positions.map(p=>p.label).join(' · '))}</small></span>${current?icon('Check',18):''}</button>
        ${t.id?btn('sp-edit','PencilLine','','round','编辑模板',`data-id="${t.id}"`):''}</div>`;
    };
    pop('选择牌阵',`${btn('sp-create','Plus','自建牌阵','secondary')}
      ${Object.keys(templates).length?'<h3>我的牌阵</h3>'+Object.values(templates).map(option).join(''):''}
      <h3>经典牌阵</h3>${presets.map(option).join('')}`,'sp-dialog');
  }
  function use(t){
    const layout={name:t.name,positions:copy(t.positions)};
    if(sameLayout(work.layout,layout))return close();
    if(filled(work)||hidden(work).length){
      design=layout;
      pop('切换到「'+esc(t.name)+'」？',`<p>当前牌阵保留在历史里。新记录会沿用这次的${querent(work)?'问卜人和':''}问题，重新抽牌。</p>
        <div class="actions">${btn('close','','取消','secondary')}${btn('sp-switch','','新记录','primary')}</div>`);
    }else{
      shuffled=[];work.layout=layout;work.cards=layout.positions.map(()=>null);close();table();resizeFields();
      if(work.rev||changed)mark();
      remember();
    }
  }

  function builder(t){
    design=t?copy(t):{id:uid(),rev:0,name:'',positions:[]};
    pop(t?'编辑牌阵':'自建牌阵',`<input id="sp-template-name" class="sp-input" maxlength="32" aria-label="牌阵名称" placeholder="牌阵名称" value="${esc(design.name)}">
      <p>按顺序点格子放牌，再点一次移除。可放 1–15 张牌。</p>
      <div class="sp-create-fields"><div id="sp-cells"></div><div id="sp-labels"></div></div>
      <div class="actions">${t?btn('sp-drop','Trash','','round','删除模板'):''}${btn('sp-layout','','返回','secondary')}${btn('sp-store','','保存并使用','primary')}</div>`,'sp-designer');
    displayDesign();
  }
  function displayDesign(){
    const {positions}=design;
    $('#sp-cells').innerHTML=Array.from({length:49},(_,n)=>{
      const j=positions.findIndex(p=>p.y*7+p.x===n);
      return btn('sp-cell','',j>=0?j+1:'','',`${Math.floor(n/7)+1} 行 ${n%7+1} 列`, `data-index="${n}" aria-pressed="${j>=0}"`);
    }).join('');
    $('#sp-labels').innerHTML=positions.map(({label},j)=>`<label><b>${j+1}</b><input class="sp-input" data-slot="${j}" value="${esc(label)}" maxlength="24" placeholder="牌位 ${j+1}" aria-label="牌位 ${j+1} 名称"></label>`).join('')||'<p>添加后可填写牌位含义</p>';
    $('[data-do="sp-store"]').disabled=!positions.length;
  }
  function toggleCell(n){
    const arr=design.positions,j=arr.findIndex(p=>p.y*7+p.x===n);
    if(j>=0)arr.splice(j,1);
    else if(arr.length===15)return memo('最多可放 15 张牌');
    else arr.push({x:n%7,y:Math.floor(n/7),label:''});
    displayDesign();
    if(j<0)$('#sp-labels').scrollTop=$('#sp-labels').scrollHeight;
    $(`[data-do="sp-cell"][data-index="${n}"]`).focus({preventScroll:true});
  }
  async function saveLayout(button,drop=false){
    const {id,rev,name,positions}=design;
    const value={rev,name:name.trim()||'我的牌阵',positions:positions.map((p,j)=>({...p,label:p.label.trim()||'牌位 '+(j+1)}))};
    button.disabled=true;editSeq++;
    try{
      const t=await api('templates/'+id,drop?'DELETE':'PUT',value);
      if(drop)delete templates[id];else templates[id]=t;
      if(button.isConnected){if(drop)layouts();else use(t)}
    }catch(e){
      if(e.status!==409)throw e;
      if(e.current)templates[id]=e.current;else delete templates[id];
      if(!button.isConnected)return;
      if(drop)return layouts();
      design.id=uid();design.rev=0;memo('模板已在别处改动。再次保存会另建一份。');
    }finally{button.disabled=false}
  }
  const previewCards=()=>allCards(work).flatMap((item,slot)=>item?[{slot,id:item.card,r:slot===selected?inspect.r:item.reversed}]:[]);
  function inspectSlot(j){
    const item=allCards(work)[j];
    selected=j;
    showDetail(item.card,item.reversed);
  }
  async function act(b,instant=false){
    const {do:action,id,index,kind}=b.dataset,j=Number(index);
    if(view!=='spreads')return;
    switch(action){
      case 'sp-mode':
        manual=kind==='pick';remember();table();
        $('[data-do="sp-mode"][data-kind="'+kind+'"]').focus({preventScroll:true});break;
      case 'sp-write':{
        const notes=$('#sp-notes');
        if(!work.notes.trim()||innerWidth>760)notes.focus({preventScroll:true});
        notes.scrollIntoView({block:'start'});
        break;
      }
      case 'sp-deck':await shuffle(instant);break;
      case 'sp-next':{
        const next=vacancies()[0];
        if(next===undefined||mixing?.isConnected)return;
        if(manual)pick(next);
        else await deal(instant);
        break;
      }
      case 'sp-add':if(canAdd())await flip(allCards(work).length,instant);break;
      case 'sp-extra':inspectSlot(j);break;
      case 'sp-view':listView=!listView;table();$('.sp-view').focus({preventScroll:true});break;
      case 'sp-slot':{
        if(work.cards[j])inspectSlot(j);
        else if(down(j))await flip(j,instant);
        else if(manual)pick(j);
        break;
      }
      case 'sp-orient':{
        const item=allCards(work)[selected],reversed=!!+b.dataset.rev;
        if(item.reversed===reversed)break;
        item.reversed=reversed;mark(false);table();showDetail(item.card,reversed);
        await flush();
        break;
      }
      case 'sp-clear':{
        const item=allCards(work)[selected];
        const more=extras(work);
        const warning=isExtra(selected)||!more.length?'':filled(work)===1?'这是最后一张主牌，所有补牌也会一并移除。':
          more.some(x=>x.slot===selected)?'补牌会保留，并解除与这张牌的关联。':'';
        pop(isExtra(selected)?'移除这张补牌？':'移除这张牌？',`<p>将移除「${positionTitle()}」的${card[item.card].title} · ${pos(item.reversed)}。${warning}问题和解读会保留。</p>
          <div class="actions">${btn('sp-cancel-clear','','取消','secondary')}${btn('sp-confirm-clear','','确认移除','danger')}</div>`);
        break;
      }
      case 'sp-cancel-clear':showDetail(inspect.id,inspect.r);break;
      case 'sp-confirm-clear':
        if(isExtra(selected))work.clarifiers.splice(selected-work.cards.length,1);
        else{
          work.cards[selected]=null;
          if(!filled(work))work.clarifiers=[];
          else for(const item of extras(work))if(item.slot===selected)item.slot=null;
        }
        close();mark(false);table();await flush();break;
      case 'sp-replace':pick(selected);break;
      case 'sp-confirm-replace':
        for(const item of extras(work))if(item.slot===selected)item.slot=null;
        close();putCard(selected,{card:id,reversed:!!+b.dataset.rev});placeCard(selected);await flush();break;
      case 'sp-new':if(await flush())load(fresh(work?.layout));break;
      case 'sp-start':{
        const t=templates[id]||presets[+id];
        if(t)load(fresh({name:t.name,positions:t.positions}));
        break;
      }
      case 'sp-design':load(fresh());builder();break;
      case 'sp-layout':if(await flush()&&b.isConnected)layouts();break;
      case 'sp-use':use(templates[id]||presets[+id]);break;
      case 'sp-switch':{
        const draft=fresh(design);draft.question=work.question;draft.querent=querent(work);
        load(draft);if(draft.question||draft.querent)mark();break;
      }
      case 'sp-create':builder();break;
      case 'sp-edit':builder(templates[id]);break;
      case 'sp-cell':toggleCell(j);break;
      case 'sp-store':await saveLayout(b);break;
      case 'sp-drop':
        pop('删除这份模板？',`<p>已保存的牌阵记录不会改变。</p><div class="actions">${btn('sp-layout','','取消','secondary')}${btn('sp-do-drop','Trash','删除模板','danger')}</div>`);break;
      case 'sp-do-drop':await saveLayout(b,true);break;
      case 'sp-save':if(await flush())memo(savedStatus());break;
      case 'sp-fold':{
        const period=b.dataset.period,group=document.getElementById(b.getAttribute('aria-controls'));
        const open=group.hidden;
        if(open)openPeriods.add(period);else openPeriods.delete(period);
        b.setAttribute('aria-expanded',String(open));
        group.hidden=!open;
        // A row near the bottom can otherwise open entirely behind the mobile nav.
        if(open)group.firstElementChild.scrollIntoView({block:'nearest',behavior:'instant'});
        break;
      }
      case 'sp-all':case 'sp-unread':case 'sp-unfinished':
        filter=filter===action.slice(3)?'all':action.slice(3);showRows();break;
      case 'sp-reset':query=$('#sp-search').value='';filter='all';showRows();$('#sp-search').focus();break;
      case 'sp-history':if(await flush())backToList();break;
      case 'sp-open':if(await flush()&&(drafts[id]||records[id]))load(copy(drafts[id]||records[id]),!!drafts[id]);break;
      case 'sp-delete':
        if(await flush())pop('删除这次牌阵？',`<p>${esc(work.time.replace('T',' '))} · ${esc(work.layout.name)}</p><p>本次问题、牌面和解读会一起删除。</p><div class="actions">${btn('close','','取消','secondary')}${btn('sp-remove','Trash','确认删除','danger')}</div>`);break;
      case 'sp-remove':{
        b.disabled=true;
        const {id,rev}=work;
        try{
          editSeq++;
          writing=api('spreads/'+id,'DELETE',{rev}).then(()=>{
            delete records[id];
            if(work.id===id&&!changed)backToList();
            else if(work.id===id){delete drafts[id];work.id=uid();work.rev=0;remember()}
            memo('牌阵记录已删除');return true;
          }).finally(()=>{writing=null;statusLine()});
          await writing;
        }catch(e){close();await refresh();throw e}
        break;
      }
      case 'sp-remote':
        changed=false;remember();
        if(other)load(copy(other));else backToList();
        break;
      case 'sp-duplicate':close();delete drafts[work.id];work.id=uid();work.rev=0;mark(false);await flush();break;
    }
  }
  function reading(event){
    const t=event.target;
    if(!t.id?.startsWith('sp-')&&t.dataset.slot===undefined)return;
    if(t.id==='sp-search'){query=t.value;showRows()}
    else if(t.id==='sp-template-name')design.name=t.value;
    else if(t.dataset.slot!==undefined)design.positions[+t.dataset.slot].label=t.value;
    else if(['sp-querent','sp-question','sp-time','sp-notes'].includes(t.id)){
      if(t.id==='sp-querent'&&!changed&&querent(work)===t.value.trim())return;
      work[t.id.slice(3)]=t.value;
      if(t.tagName==='TEXTAREA')fitText(t);
      if(t.id==='sp-notes')$('.sp-write').lastChild.textContent=t.value.trim()?'查看解读':'写解读';
      mark(!event.isComposing);
    }
  }
  document.addEventListener('input',reading);
  document.addEventListener('compositionend',e=>{
    if(e.target.matches('#sp-querent,#sp-question,#sp-notes')){composing=false;reading(e)}
  });
  const positionTitle=()=>esc(positionName(selected));
  return {act,cardActions,count,exportData,flush,pending,positionTitle,render,update,previewCards,inspectSlot};

})();
