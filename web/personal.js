'use strict';
// One independent revision per card and orientation. Opening a note or filtering
// examples never creates a record. Save only edits, even if the dialog closes.
const Personal=(()=>{
  const address=(id,r)=>id+'-'+Number(r);
  const active=()=>modal.open&&modal.classList.contains('personal');
  const draft=id=>(browserJournal?.name||'')+'mw-insight-'+id;
  // If the tab's storage is full, retain the edit in this page until it can be saved.
  const memoryDrafts=new Map();
  let work,source,back,filter,delay,writing,failed,recovered,collision,other,closing;
  const saveStates={
    empty:['PenNib','保存牌意','正逆位分开保存'],
    ready:['PenNib','保存牌意','待保存'],
    writing:['ArrowsClockwise','保存中…','正在写入'],
    saved:['CheckCircle','已保存'],
    retry:['ArrowClockwise','重新保存','未保存，请重试'],
    conflict:['WarningCircle','待核对','需要核对版本']
  };
  const equals=(a,b)=>a.summary===(b?.summary||'')&&a.keywords===(b?.keywords||'');
  const modified=()=>work&&!equals(work,source);
  const pending=()=>active()&&!!(writing||modified());
  function link(id,r){
    const note=insights[address(id,r)];
    return `<button class="note-link" data-do="personal">
      <strong>${icon('BookOpenText',18)} 我的牌意 · ${pos(r)} ${icon('CaretRight',16)}</strong>
      <span>${esc(note?.summary||note?.keywords||'记下自己的理解，回看同一张牌的经历。')}</span>
    </button>`;
  }
  function open({id,r},fromDetail){
    back=fromDetail;writing=null;filter='all';collision=failed=recovered=false;
    const target=address(id,r);
    source=insights[target];
    work={id:target,rev:0,summary:'',keywords:'',...source};
    try{
      const key=draft(target);
      const copy=memoryDrafts.has(key)?memoryDrafts.get(key):JSON.parse(sessionStorage.getItem(key));
      if(copy?.id===target&&!equals(copy,source)){
        SyncStore.normalize('insights/'+target,copy);
        work=copy;recovered=true;
      }
    }catch{}
    pop('我的牌意',`<div class="note-cover">${art(id,r,false,true)}<div>
      <h3>${esc(card[id].title)}</h3>
      <div class="switch">${[false,true].map(v=>btn('personal-side',v?'ArrowDown':'ArrowUp',pos(v),'','',`data-rev="${+v}" aria-pressed="${r===v}"`)).join('')}</div>
    </div></div>
    <div class="writing">
      <label for="my-summary">${icon('Feather')}我对「${card[id].title} · ${pos(r)}」的理解</label>
      <textarea id="my-summary" rows="3" maxlength="10000" autocomplete="off" placeholder="用自己的话，写下这张牌对你的意义…"></textarea>
      <label for="my-keywords">${icon('Tag')}个人关键词</label>
      <input id="my-keywords" type="text" maxlength="200" autocomplete="off" placeholder="用空格或顿号分开">
    </div>
    <div id="note-conflict" hidden></div>
    <div class="note-footer"><span id="note-status" role="status"></span>
      ${btn('personal-save','','','primary','','disabled aria-live="polite" aria-atomic="true"')}
      ${btn('personal-done','','完成','secondary')}</div>
    <section id="note-examples"></section>`,'personal');
    if(back)$('#dialogTitle').insertAdjacentHTML('beforebegin',btn('personal-back','CaretLeft','','round','返回牌面详情'));
    $('#my-summary').value=work.summary;
    $('#my-keywords').value=work.keywords;
    examples();statusNote();
  }
  function examples(){
    const all=latest().filter(e=>address(e.card,e.reversed)===work.id);
    const list=all.filter(e=>filter==='all'||(filter==='pinned'?e.pinned:e.verdict===filter));
    list.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned));
    const chip=(name,text,n)=>btn('personal-filter','',text+' '+n,'','',`data-key="${name}" aria-pressed="${name===filter}"`);
    $('#note-examples').innerHTML=`<h3>同牌回看 · ${pos(work.id.endsWith('-1'))}</h3>
      <div class="note-filters">${chip('all','全部',all.length)}${chip('pinned','代表记录',all.filter(e=>e.pinned).length)}
      ${Object.entries(verdictLabels).map(([k,title])=>chip(k,title,all.filter(e=>e.verdict===k).length)).join('')}</div>
      ${recordList(list)||'<p>还没有符合条件的每日记录。</p>'}`;
  }
  function statusNote(){
    if(!active())return;
    // Acknowledgement belongs to the current edit. Cloud status can change
    // separately, and a late write may have saved only a previous draft.
    const state=collision?'conflict':writing?'writing':modified()?(failed?'retry':'ready'):source?'saved':'empty';
    const button=$('[data-do="personal-save"]',modal);
    const [glyph,label,hint]=saveStates[state];
    if(button.dataset.state!==state){
      button.dataset.state=state;
      button.disabled=state!=='ready'&&state!=='retry';
      button.setAttribute('aria-busy',String(state==='writing'));
      button.innerHTML=icon(glyph)+label;
    }
    const status=$('#note-status');
    const detail=state==='saved'
      ?(browserJournal?Cloud.itemStatus('insights/'+work.id,work):local?'已存本机':'已存电脑')
      :state==='ready'&&recovered?'已找回未保存的草稿':hint;
    if(status.textContent!==detail)status.textContent=detail;
    status.classList.toggle('failed',state==='retry'||state==='conflict');
    CloudUI.updateBadge();
  }
  function keep(){
    const key=draft(work.id);
    try{
      if(modified())sessionStorage.setItem(key,JSON.stringify(work));
      else sessionStorage.removeItem(key);
      memoryDrafts.delete(key);
      return true;
    }catch{
      memoryDrafts.set(key,modified()?{...work}:null);
      return false;
    }
  }
  async function saveNote(){
    clearTimeout(delay);
    if(!active())return true;
    // A slow write may finish after the user has closed or reopened the editor.
    const note=work;
    const current=()=>active()&&work===note;
    if(writing){if(!await writing||!current())return false;return saveNote()}
    if(collision)return false;
    if(!modified())return true;
    const edit={...work};
    failed=recovered=false;
    writing=api('insights/'+edit.id,'PUT',edit).then(row=>{
      if(!current())return false;
      source=insights[edit.id]=row;work.rev=row.rev;editSeq++;keep();return true;
    }).catch(e=>{
      if(!current())return false;
      if(e.status===409){
        other=e.current;
        if(equals(edit,other)){
          source=insights[edit.id]=other;work.rev=other?.rev||0;keep();return true;
        }
        collision=true;
        const block=$('#note-conflict');
        block.hidden=false;
        block.innerHTML=`<h3>另一端已更新</h3><p>${esc(other?[other.keywords,other.summary].join('\n'):'已删除')}</p>
          <div class="actions">${btn('personal-other','','采用已存版本','secondary')}${btn('personal-mine','','保留当前编辑','secondary')}</div>
          <p class="muted">也可以点右上角关闭，草稿会保留在当前标签页。</p>`;
        block.scrollIntoView({block:'nearest'});
      }else failed=true;
      return false;
    }).finally(()=>{if(current()){writing=null;statusNote()}});
    statusNote();
    const ok=await writing;
    return ok&&current()&&(!modified()||saveNote());
  }
  async function act(b){
    if(!active())return;
    const {do:action,key,rev}=b.dataset;
    if(action==='personal-done'||action==='personal-back')return dismiss(action==='personal-back');
    if(closing===work)return;
    if(action==='personal-save')return saveNote();
    if(action==='personal-side'){
      const note=work;
      if(await saveNote()&&active()&&work===note&&closing!==note)open({id:work.id.slice(0,3),r:!!+rev},back);
    }else if(action==='personal-filter'){
      filter=key;examples();$('[data-key="'+key+'"]',$('#note-examples')).focus({preventScroll:true});
    }else if(collision){
      const localCopy=action==='personal-mine';
      source=other;
      if(other)insights[work.id]=other;else delete insights[work.id];
      work.rev=other?.rev||0;
      collision=false;$('#note-conflict').hidden=true;
      if(localCopy){keep();await saveNote()}
      else{
        work.summary=$('#my-summary').value=source?.summary||'';
        work.keywords=$('#my-keywords').value=source?.keywords||'';
        keep();statusNote();
      }
    }
  }
  async function dismiss(toDetail=false){
    if(!active()||closing===work)return;
    const note=work,hadConflict=collision;
    closing=note;
    let timeout;
    try{
      // Commit the keyboard's last edit before deciding whether a write is needed.
      if(document.activeElement?.matches('#my-summary,#my-keywords'))document.activeElement.blur();
      // A saved note exits in this same event. Never wait for a sync notification.
      let saved=!hadConflict&&!pending();
      if(!saved&&!hadConflict){
        keep();
        saved=await Promise.race([
          saveNote(),new Promise(resolve=>{timeout=setTimeout(()=>resolve(false),1500)})
        ]);
        if(!active()||work!==note||collision)return;
      }
      const retained=saved||keep();
      clearTimeout(delay);
      // Only the back arrow returns to a preview. X and Done leave the dialog.
      if(toDetail&&back)showDetail(note.id.slice(0,3),note.id.endsWith('-1'));
      else close();
      if(!saved)memo(retained?'草稿已保留在当前标签页，重新打开这张牌即可继续编辑。':
        '浏览器无法保存草稿，已暂存在本页。请重新打开牌意并保存，刷新或关闭网页会丢失草稿。',6000);
    }finally{
      clearTimeout(timeout);
      if(closing===note)closing=null;
    }
  }
  document.addEventListener('input',({target})=>{
    if(!active()||!target.matches('#my-summary,#my-keywords'))return;
    work[target.id==='my-summary'?'summary':'keywords']=target.value;
    failed=recovered=false;keep();statusNote();clearTimeout(delay);
    if(!collision&&!composing)delay=setTimeout(saveNote,900);
  });
  document.addEventListener('compositionend',()=>{if(pending()){clearTimeout(delay);delay=setTimeout(saveNote,900)}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&pending())saveNote()});
  window.addEventListener('mw-status',statusNote);
  return {link,open,act,leave:saveNote,dismiss,active,pending};
})();
