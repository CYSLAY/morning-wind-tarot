'use strict';
// One independent revision per card and orientation. Opening a note or filtering
// examples never creates a record. Save only edits, even if the dialog closes.
const Personal=(()=>{
  const address=(id,r)=>id+'-'+Number(r);
  const active=()=>modal.open&&modal.classList.contains('personal');
  const draft=id=>(browserJournal?.name||'')+'mw-insight-'+id;
  let work,source,back,filter,delay,writing,failed,collision,other;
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
    back=fromDetail;filter='all';collision=false;failed='';
    const target=address(id,r);
    source=insights[target];
    work={id:target,rev:0,summary:'',keywords:'',...source};
    try{
      const copy=JSON.parse(sessionStorage.getItem(draft(target)));
      if(copy?.id===target&&!equals(copy,source)){
        SyncStore.normalize('insights/'+target,copy);
        work=copy;failed='已找回未保存的草稿';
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
    <div class="note-footer"><span id="note-status" role="status"></span>${btn('personal-save','PenNib','保存牌意','primary')}</div>
    <section id="note-examples"></section>`,'personal');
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
    const state=$('#note-status');
    state.textContent=collision?'需要核对版本':failed||(writing?'保存中…':modified()?'待保存':
      !source?'正逆位分开保存':browserJournal?Cloud.itemStatus('insights/'+work.id,work):'已保存');
    $('[data-do="personal-save"]').disabled=!!writing||collision;
    CloudUI.updateBadge();
  }
  function keep(){
    try{
      if(modified())sessionStorage.setItem(draft(work.id),JSON.stringify(work));
      else sessionStorage.removeItem(draft(work.id));
    }catch{}
  }
  async function saveNote(){
    clearTimeout(delay);
    if(!active())return true;
    if(writing){if(!await writing)return false;return saveNote()}
    if(collision)return false;
    if(!modified())return true;
    const edit={...work};
    failed='';
    writing=api('insights/'+edit.id,'PUT',edit).then(row=>{
      source=insights[edit.id]=row;work.rev=row.rev;editSeq++;keep();return true;
    }).catch(e=>{
      if(e.status===409){
        other=e.current;
        if(equals(edit,other)){
          source=insights[edit.id]=other;work.rev=other?.rev||0;keep();return true;
        }
        collision=true;
        const block=$('#note-conflict');
        block.hidden=false;
        block.innerHTML=`<h3>另一端已更新</h3><p>${esc(other?[other.keywords,other.summary].join('\n'):'已删除')}</p>
          <div class="actions">${btn('personal-other','','采用已存版本','secondary')}${btn('personal-mine','','保留当前编辑','secondary')}</div>`;
        block.scrollIntoView({block:'nearest'});
      }else failed='未保存，请重试';
      return false;
    }).finally(()=>{writing=null;statusNote()});
    statusNote();
    const ok=await writing;
    return ok&&(!modified()||saveNote());
  }
  async function act(b){
    if(!active())return;
    const {do:action,key,rev}=b.dataset;
    if(action==='personal-save'){if(await saveNote())memo(source?'已保存个人牌意':'还没有填写内容');return}
    if(action==='personal-side'){
      if(await saveNote())open({id:work.id.slice(0,3),r:!!+rev},back);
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
  async function dismiss(){
    if(!await saveNote())return;
    if(back)showDetail(inspect.id,inspect.r);else close();
  }
  document.addEventListener('input',({target})=>{
    if(!active()||!target.matches('#my-summary,#my-keywords'))return;
    work[target.id==='my-summary'?'summary':'keywords']=target.value;
    failed='';keep();statusNote();clearTimeout(delay);
    if(!collision&&!composing)delay=setTimeout(saveNote,900);
  });
  document.addEventListener('compositionend',()=>{if(pending()){clearTimeout(delay);delay=setTimeout(saveNote,900)}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&pending())saveNote()});
  window.addEventListener('mw-status',statusNote);
  return {link,open,act,leave:saveNote,dismiss,active,pending};
})();
