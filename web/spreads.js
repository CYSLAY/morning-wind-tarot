'use strict';
const Spreads = (() => {
  const layout=(name,labels,cells)=>({name,positions:labels.split(' ').map((label,j)=>({label,x:cells[j][0],y:cells[j][1]}))});
  const row=[[0,0],[1,0],[2,0]];
  const presets=[
    layout('时间之流','过去 现在 未来趋势',row),
    layout('行动指引','现状 挑战 建议',row),
    layout('关系牌阵','我 对方 关系走向',[[0,1],[2,1],[1,0]]),
    layout('五牌十字','现状 根基 过去影响 发展潜力 可能结果',[[1,1],[1,2],[0,1],[1,0],[2,1]]),
    layout('马蹄牌阵','过去 现在 隐藏影响 自身态度 他人影响 行动建议 可能结果',[[0,0],[0,1],[1,2],[2,2],[3,2],[4,1],[4,0]]),
    // Separate the crossing pair so both cards are tappable.
    layout('凯尔特十字','现状 阻碍 目标 基础 过去影响 近期发展 自身立场 周围环境 期望担忧 可能结果',[[1,1],[2,1],[1,0],[1,2],[0,1],[3,1],[4,3],[4,2],[4,1],[4,0]])
  ];
  let records={},templates={},work,design,selected,manual=false,changed=false,issue='',timer,writing,other;
  let query='',unfinished=false,listView=false;
  const copy=v=>JSON.parse(JSON.stringify(v));
  const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  const now=()=>{const t=new Date();return `${iso(t)}T${pad(t.getHours())}:${pad(t.getMinutes())}`};
  const fresh=(layout=presets[0])=>({id:uid(),rev:0,question:'',querent:'',time:now(),notes:'',layout:copy(layout),cards:layout.positions.map(()=>null)});
  const querent=e=>(e.querent||'').trim();
  const filled=e=>e.cards.filter(Boolean).length;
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
    const before=records;
    records=data.spreads||{};templates=data.templates||{};
    if(view==='spreads'&&$('#sp-list')){
      if(sessionKey!==key())render();
      else if(Object.keys(before).length!==count()||Object.keys(records).some(id=>before[id]?.rev!==records[id].rev)){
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
    line.textContent=issue||(writing?'保存中…':changed?'等待保存':work.rev?savedStatus():'');
    line.classList.toggle('failed',!!issue);
    $('#sp-remove').hidden=!work.rev;
    $('#sp-save').disabled=!!writing||(!work.rev&&!changed);
  }
  window.addEventListener('mw-status',()=>{if($('#sp-status'))statusLine()});
  function mark(auto=true){
    changed=true;issue='';editSeq++;remember();statusLine();clearTimeout(timer);
    if(auto&&!composing)timer=setTimeout(flush,950);
  }
  async function persist(){
    const sent=copy(work),seq=editSeq;
    // Always send an explicit empty string when clearing a previously saved name.
    sent.querent=querent(work);
    try{
      const saved=await api('spreads/'+sent.id,'PUT',sent).catch(e=>{
        // A previous request may have committed before losing its response.
        if(e.status===409&&e.current&&querent(e.current)===sent.querent&&['time','question','notes','cards','layout'].every(field=>
          JSON.stringify(e.current[field])===JSON.stringify(sent[field])))return e.current;
        throw e;
      });
      records[saved.id]=saved;work.rev=saved.rev;work.updatedAt=saved.updatedAt;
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
    if($('#sp-list')&&!history.state?.spreadEditor)history.pushState({spreadEditor:true},'');
    close();work=record;listView=false;issue=draft?'已恢复草稿，请核对后保存':'';changed=draft;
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
    const item=work.cards[j],label=p.label,face=item&&card[item.card];
    const celtic=!listView&&dim.celtic;
    const action=item?face.title+' '+pos(item.reversed):manual?'选择实体牌':'随机抽一张';
    const place=listView?'':`style="grid-column:${celtic&&p.x===4?6:p.x-dim.left+1};grid-row:${p.y-dim.top+1}"`;
    return `<button class="sp-slot${item?' is-up':''}${celtic&&j<6?' sp-cross':''}${celtic&&(j===2||j===3)?' sp-center-pair':''}" data-do="sp-slot" data-index="${j}" aria-label="${esc(`${j+1} ${label}，${action}`)}"
      ${place}>
      <span class="sp-card" style="${Sky.color(item?.card)}">${item?art(item.card,item.reversed,false,true):`<span class="turn-card"><span class="card-side cover"><img src="twin-orbit-stars.webp" class="art" alt="" draggable="false"></span><span class="card-side reveal" aria-hidden="true"></span></span>`}</span>
      <span class="sp-position" title="${esc(label)}"><b>${j+1}</b>${esc(label)}</span>
      ${item?`<span class="sp-name">${face.title} · ${pos(item.reversed)}</span><span class="sp-orient ${item.reversed?'down':''}">${item.reversed?'逆':'正'}</span>`:
        listView?`<span class="sp-name">${action}</span>`:''}
      ${listView?icon('CaretRight',18):''}</button>`;
  }
  function table(){
    const {layout}=work,dim=dimensions(layout),n=filled(work),total=work.cards.length;
    const compact=dim.w>=4||dim.h>2;
    const canList=compact||total>=5||layout.positions.some(p=>p.label.length>5);
    if(!canList)listView=false;
    dim.celtic=layout.name==='凯尔特十字'&&JSON.stringify(layout.positions)===JSON.stringify(presets[5].positions);
    const limit=[0,176,116,81,64,56,51,46][dim.h];
    const gap=dim.w>4?6:dim.w===4?12:20;
    const choices=btn('sp-mode','Sparkle','随机抽牌','','',`data-kind="draw" aria-pressed="${!manual}"`)+
      btn('sp-mode','Cards','记录实体牌','','',`data-kind="pick" aria-pressed="${manual}"`);
    const board=listView?'sp-positions':`sp-board${compact?' compact':''}${dim.celtic?' sp-celtic':''}`;
    $('#sp-table').innerHTML=`<div class="sp-heading">${btn('sp-layout','',`<span>${esc(layout.name)}</span>${icon('CaretDown',17)}`,'sp-title','选择牌阵')}
      <span>${n} / ${total} 张</span></div>
      <div class="sp-controls"><div class="sp-modes">${choices}</div>
        ${canList?btn('sp-view',listView?'CardsThree':'Notebook',listView?'牌阵图':'牌位列表','sp-view'):''}
      </div>
      <div class="sp-field"><div class="${board}" style="--columns:${dim.w};--limit:${limit}px;--g:${gap}px">
        ${layout.positions.map((p,j)=>slot(p,j,dim)).join('')}
      </div></div>
      <p class="sp-hint" role="status">${icon('StarFour',13)}${n===total?'已完成，点牌面查看牌意或调整正逆位':manual?'点一个牌位，选入你抽到的实体牌':'轻触任意卡背，每次翻开一张，不重复'}</p>`;
    statusLine();
  }
  function editor(){
    app.innerHTML=`<div class="sp-workspace">
      <div class="sp-table" id="sp-table"></div>
      <section class="paper sp-sheet">
        <div class="sp-top">
          <header><h1>牌阵记录</h1>${btn('sp-history','CaretLeft','返回列表')}${btn('sp-new','Plus','新建')}</header>
          <label class="sp-meta sp-time">${icon('CalendarBlank',18)}<span>时间</span><input id="sp-time" type="datetime-local" min="0001-01-01T00:00" max="9999-12-31T23:59" value="${esc(work.time)}"></label>
          <label class="sp-meta sp-querent" for="sp-querent">${icon('Tag',18)}<span>问卜人</span><input id="sp-querent" name="querent" type="text" placeholder="输入姓名（选填）" maxlength="80" autocomplete="off" spellcheck="false" value="${esc(querent(work))}"></label>
          <label class="sp-caption" for="sp-question">${icon('MoonStars',18)}我的问题</label>
          <textarea id="sp-question" placeholder="这次想问什么？" rows="2" maxlength="500">${esc(work.question)}</textarea>
        </div>
        <div class="sp-bottom">
          <label class="sp-caption" for="sp-notes">${icon('Feather',18)}我的解读</label>
          <textarea id="sp-notes" rows="4" maxlength="10000" placeholder="记下每个牌位的含义，以及它们之间的联系…">${esc(work.notes)}</textarea>
          <footer>${btn('sp-delete','Trash','','round','删除这次牌阵','id="sp-remove"')}<span id="sp-status" role="status"></span>${btn('sp-save','FloppyDisk','保存牌阵','primary','','id="sp-save"')}</footer>
        </div>
      </section>
    </div>`;
    table();
  }
  const exclusions=j=>new Set(work.cards.filter((item,k)=>item&&k!==j).map(item=>item.card));
  function pick(j){
    const old=work.cards[j];
    choose(old?.card,old?.reversed||false,{label:work.layout.positions[j].label,excluded:exclusions(j),
      async place(item){
        if(exclusions(j).has(item.card))return memo('这张牌已在阵中');
        close();work.cards[j]=item;mark(false);table();await flush();
      }});
  }
  async function flip(button,j){
    const used=exclusions(j),pool=deck.filter(c=>!used.has(c.id));
    const chosen=drawFromDeck(pool),hash=location.hash;
    turning=true;
    work.cards[j]=chosen;mark(false);
    const saved=flush();
    try{
      const frame=$('.turn-card',button);
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches&&frame.animate){
        $('.reveal',frame).innerHTML=art(chosen.card,chosen.reversed,false,true);
        await Promise.race([$('.reveal img',frame).decode().catch(()=>{}),new Promise(r=>setTimeout(r,700))]);
        Sky.trail(frame.parentElement,660,true);
        await frame.animate([{transform:'rotateY(0)'},{transform:'translateY(-5%) rotateY(85deg) scale(1.04)'},{transform:'rotateY(180deg)'}],
          {duration:660,fill:'forwards',easing:'cubic-bezier(.34,.02,.2,1)'}).finished.catch(()=>{});
      }
      await saved;
    }finally{
      turning=false;table();
      $(`.sp-slot[data-index="${j}"]`).focus({preventScroll:true});
      if(location.hash!==hash)go(...route());
    }
  }
  function cardActions(preview){
    const {reversed}=work.cards[selected];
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
  function historyRow(e){
    const n=filled(e),total=e.cards.length,name=querent(e);
    const date=Number.isFinite(+dateOf(e.time.slice(0,10)))?format(e.time.slice(0,10))+' '+e.time.slice(11):'时间待填写';
    return `<button class="sp-entry" data-do="sp-open" data-id="${esc(e.id)}">
      ${fan(e.cards)}
      <span class="sp-entry-text">
        <span class="sp-entry-info"><time>${esc(date)}</time>
          ${name?`<span class="sp-who" title="问卜人 · ${esc(name)}">${icon('Tag',14)}<bdi>${esc(name)}</bdi></span>`:''}</span>
        <strong>${esc(e.question.trim()||'未填写问题')}</strong>
        <span class="sp-summary"><span>${esc(e.layout.name)}</span><span>${n}/${total} 张</span>
          ${drafts[e.id]?'<em>待保存</em>':n<total?'<em>未抽完</em>':''}</span>
      </span>${icon('CaretRight',18)}</button>`;
  }
  function matches(e,q,term){
    const [y,m,d]=e.time.slice(0,10).split('-');
    const fields=[querent(e),e.question,e.notes,e.layout.name,e.time.replace('T',' '),y+'/'+m+'/'+d,y+m+d,
      y+'年'+Number(m)+'月'+Number(d)+'日',y+'年'+m+'月'+d+'日'];
    if(fields.some(text=>text.toLowerCase().includes(q)))return true;
    return term&&e.cards.some(item=>{
      if(!item)return false;
      const c=card[item.card],orientation=pos(item.reversed);
      return [c.title+orientation,orientation+c.title,c.en,c.id,c.aliases].some(text=>text.toLowerCase().replace(/\s/g,'').includes(term));
    });
  }
  function showRows(all=historyRows()){
    const q=query.trim().toLowerCase(),term=q.replace(/[\s·]/g,''),rows=all.filter(e=>
      (!unfinished||filled(e)<e.cards.length)&&(!q||matches(e,q,term)));
    $('#sp-count').textContent=(q||unfinished?'找到 ':'共 ')+rows.length+' 次';
    $('[data-do="sp-unfinished"]').setAttribute('aria-pressed',unfinished);
    $('#sp-results').innerHTML=rows.map(historyRow).join('')||
      `<div class="sp-no-results"><p>${q?'没有匹配的牌阵':'所有牌阵都已抽完'}</p>
        ${btn('sp-reset','','查看全部牌阵','textbtn')}</div>`;
  }
  function render(){
    readDrafts();
    work=null;
    const rows=historyRows();
    if(!rows.length){query='';unfinished=false}
    app.innerHTML=`<section id="sp-list" class="paper index" aria-labelledby="sp-list-title">
      <header class="section-top"><h1 id="sp-list-title">牌阵记录</h1>
        ${rows.length?'<span id="sp-count" role="status"></span>':''}
        ${btn('sp-new','Plus','新建牌阵','primary')}</header>
      ${rows.length?`<div class="sp-filters">
        ${search(query,'搜姓名、问题或牌名','sp-search')}
        ${btn('sp-unfinished','','未抽完','secondary','','aria-pressed="false"')}
      </div><div id="sp-results"></div>`:`<div class="sp-empty">
        ${fan([null,null,null])}
        <h2>还没有牌阵记录</h2><p>新建牌阵，写下问题，选好牌阵后逐张抽牌。</p>
      </div>`}
    </section>`;
    if(rows.length)showRows(rows);
  }
  function backToList(){
    close();
    if(history.state?.spreadEditor)history.back();
    else{render();window.scrollTo(0,0)}
  }
  function layouts(){
    const option=(t,idx)=>{
      const current=JSON.stringify(t.positions)===JSON.stringify(work.layout.positions)&&work.layout.name===t.name;
      return `<div class="sp-option"><button class="sp-row" data-do="sp-use" data-id="${t.id||idx}" aria-pressed="${current}">
        ${diagram(t)}<span><strong>${esc(t.name)}<em>${t.positions.length} 张</em></strong>
        <small>${esc(t.positions.map(p=>p.label).join(' · '))}</small></span>${current?icon('Check',18):''}</button>
        ${t.id?btn('sp-edit','PencilLine','','round','编辑模板',`data-id="${t.id}"`):''}</div>`;
    };
    pop('选择牌阵',`${btn('sp-create','Plus','自建牌阵','secondary')}
      ${Object.keys(templates).length?'<h3>我的牌阵</h3>'+Object.values(templates).map(option).join(''):''}
      <h3>经典牌阵</h3>${presets.map(option).join('')}`,'sp-dialog');
  }
  function use(t){
    const layout={name:t.name,positions:copy(t.positions)};
    if(JSON.stringify(work.layout)===JSON.stringify(layout))return close();
    if(filled(work)){
      design=layout;
      pop('切换到「'+esc(t.name)+'」？',`<p>当前牌阵保留在历史里。新记录会沿用这次的${querent(work)?'问卜人和':''}问题，重新抽牌。</p>
        <div class="actions">${btn('close','','取消','secondary')}${btn('sp-switch','','新记录','primary')}</div>`);
    }else{
      work.layout=layout;work.cards=layout.positions.map(()=>null);close();table();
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
      if(drop)return layouts();
      design.id=uid();design.rev=0;memo('模板已在别处改动。再次保存会另建一份。');
    }finally{button.disabled=false}
  }
  const previewCards=()=>work.cards.flatMap((item,slot)=>item?[{slot,id:item.card,r:slot===selected?inspect.r:item.reversed}]:[]);
  function inspectSlot(j){
    const item=work.cards[j];
    selected=j;
    showDetail(item.card,item.reversed);
  }
  async function act(b){
    const {do:action,id,index,kind}=b.dataset,j=Number(index);
    if(view!=='spreads')return;
    switch(action){
      case 'sp-mode':manual=kind==='pick';remember();table();break;
      case 'sp-view':listView=!listView;table();$('.sp-view').focus({preventScroll:true});break;
      case 'sp-slot':{
        if(work.cards[j])inspectSlot(j);
        else if(manual)pick(j);
        else await flip(b,j);
        break;
      }
      case 'sp-orient':{
        const item=work.cards[selected],reversed=!!+b.dataset.rev;
        if(item.reversed===reversed)break;
        item.reversed=reversed;mark(false);table();showDetail(item.card,reversed);
        await flush();
        break;
      }
      case 'sp-clear':{
        const item=work.cards[selected];
        pop('移除这张牌？',`<p>将从「${positionTitle()}」移除${card[item.card].title} · ${pos(item.reversed)}。其他牌位、问题和解读都会保留。</p>
          <div class="actions">${btn('sp-cancel-clear','','取消','secondary')}${btn('sp-confirm-clear','','确认移除','danger')}</div>`);
        break;
      }
      case 'sp-cancel-clear':showDetail(inspect.id,inspect.r);break;
      case 'sp-confirm-clear':
        work.cards[selected]=null;
        close();mark(false);table();await flush();break;
      case 'sp-replace':pick(selected);break;
      case 'sp-new':if(await flush())load(fresh(work?.layout));break;
      case 'sp-layout':if(await flush())layouts();break;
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
      case 'sp-unfinished':unfinished=!unfinished;showRows();break;
      case 'sp-reset':query=$('#sp-search').value='';unfinished=false;showRows();break;
      case 'sp-history':if(await flush())backToList();break;
      case 'sp-open':if(drafts[id]||records[id])load(copy(drafts[id]||records[id]),!!drafts[id]);break;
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
      mark(!event.isComposing);
    }
  }
  document.addEventListener('input',reading);
  document.addEventListener('compositionend',e=>{
    if(e.target.matches('#sp-querent,#sp-question,#sp-notes')){composing=false;reading(e)}
  });
  const positionTitle=()=>esc(work.layout.positions[selected].label);
  return {act,cardActions,count,exportData,flush,pending,positionTitle,render,update,previewCards,inspectSlot};

})();
