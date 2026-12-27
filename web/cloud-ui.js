'use strict';
const CloudUI=(()=>{
  let selected,versions=[],expected,chosen;
  const button=(id,label,cls='secondary',glyph='',attrs='')=>btn('cloud-'+id,glyph,label,cls,'',attrs);
  const date=t=>new Date(t).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',year:'numeric'});
  function dayCheck(s){
    if(view!=='day')return '';
    const row=journal[day];
    const checked=s.enabled&&s.verified&&!s.busy&&!s.error&&!s.pending&&!s.conflicts&&
      !Cloud.rows().some(r=>r.key==='entries/'+day&&r.value);
    const detail=dirty()?'当前页面有未保存的内容，请先返回保存。':
      row?card[row.card].title+' · '+pos(row.reversed)+'　'+Cloud.dayStatus(row):
      checked?'本次核对时，这个浏览器和云端都没有当天的每日一牌。':'这个浏览器没有当天的每日一牌。';
    const help=!row&&!dirty()?'<p class="mw-recover">已抽过却没看到？用当时抽牌的浏览器打开核对链接，用同一 GitHub 账号同步，再回到这里刷新。链接只包含日期。</p>':'';
    return '<p id="cloud-day"><strong>'+esc(format(day))+'</strong><br>'+esc(detail)+'</p>'+help+
      button('copy','复制当天核对链接','cloud-link','Copy');
  }
  function panel(){
    const s=Cloud.status();
    const title='<h3>'+icon('CloudCheck',19)+' 云同步</h3>'+(s.configured?dayCheck(s):'');
    if(!s.configured)return title+'<p>云服务尚未连接，记录仅保存在当前浏览器。</p>';
    if(view==='day'&&dirty())return title+button('return','返回每日记录','secondary');
    const warning=s.error?'<p class="cloud-alert">'+esc(s.error)+'</p>':'';
    if(!s.login&&s.github===undefined)return title+'<p>正在检查登录服务…</p>';
    if(!s.login&&s.github!==true)return title+'<p>'+(s.github===false?'GitHub 登录尚未启用':'暂时无法连接登录服务')+
      '，记录仅保存在当前浏览器。</p>'+button('check','重新检查','cloud-link','ArrowsClockwise');
    if(!s.login)return title+warning+'<p>手机和电脑请用同一 GitHub 账号。登录后会先备份本机内容，再自动合并每日记录、个人牌意、牌阵记录和自建牌阵。有冲突时由你选择。</p>'+
      '<div class="actions">'+button('login','使用 GitHub 登录并同步','primary')+'</div>';
    const exit=button('logout','退出登录','cloud-link');
    if(s.enrolling)return title+warning+'<p>'+(s.busy?'正在合并本机和云端的记录…':'首次同步未完成，本机记录已保留。联网后会自动重试。')+'</p>'+
      '<div class="actions">'+button('sync','立即重试','primary','',s.busy?'disabled':'')+exit+'</div>';
    if(!s.enabled)return title+warning+'<p>开启后会先备份本机日记，再与 Supabase 逐条合并。两边内容不同的记录由你选择保留哪份。</p>'+
      '<div class="actions">'+button('enable',s.busy?'正在核对…':'开启同步并合并','primary','',s.busy?'disabled':'')+exit+'</div>';
    const status=s.busy?'同步中…':s.error?'同步未完成':s.conflicts?s.conflicts+' 条记录待核对':
      s.pending?'已存本机，待同步':s.last?'上次同步于 '+date(s.last):'等待同步';
    return title+'<p>'+esc(status)+'</p>'+warning+
      '<div class="actions">'+(s.conflicts?button('review','核对版本','primary'):'')+
      button('sync','立即同步','secondary','ArrowsClockwise',s.busy?'disabled':'')+
      button('history','历史备份','secondary','ClockCounterClockwise')+'</div>'+
      '<div class="cloud-controls">'+button('toggle','自动同步 · '+(s.auto?'开':'关'),'cloud-link','','role="switch" aria-checked="'+s.auto+'"')+exit+'</div>'+
      '<p class="cloud-foot">退出后，本机仍保留这本日记。</p>';
  }
  function updateBadge(){
    const s=Cloud.status(),badge=$('#sync-state');
    if(badge){
      const label=dirty()||Spreads.pending()||Personal.pending()?'待保存':s.starting?'连接中':s.error?'同步失败':s.conflicts?'待核对':
        s.busy||s.enrolling?'同步中':!s.login?'登录同步':!s.enabled?'开启同步':
        s.pending?'待同步':!s.auto?'手动同步':s.verified?'已同步':'同步中';
      if(badge.textContent===label)return;
      const glyph=s.error||s.conflicts?'WarningCircle':label==='已同步'?'CloudCheck':'ArrowsClockwise';
      badge.innerHTML=icon(glyph,17)+'<span>'+label+'</span>';
      badge.classList.toggle('synced',label==='已同步');
    }
  }
  function update(){
    if($('#status'))status();else updateBadge();
    const spot=$('#cloud-panel');
    if(spot)spot.innerHTML=panel();
  }
  window.addEventListener('mw-status',update);
  function summary(item){
    const {key,value:v}=item;
    if(key.startsWith('entries/'))return key.slice(8)+' · 每日记录';
    if(key.startsWith('insights/'))return '我的牌意 · '+card[key.slice(9,12)].title+' · '+pos(key.endsWith('-1'));
    if(key.startsWith('templates/'))return '自建牌阵 · '+(v?.name||'已删除');
    return v?[v.time.replace('T',' '),v.querent,v.question.trim()||v.layout.name].filter(Boolean).join(' · '):'已删除的牌阵';
  }
  const describe=({value:v})=>{
    if(!v)return '已删除';
    const face=x=>x?card[x.card].title+' · '+pos(x.reversed):'未抽';
    if('summary' in v)return [v.keywords&&'关键词　'+v.keywords,v.summary||'尚未填写个人牌意'].filter(Boolean).join('\n');
    if(v.card)return [face(v),v.morning&&'第一印象　'+v.morning,v.verdict&&verdictLabels[v.verdict],v.pinned&&'代表记录',v.events&&'现实事件　'+v.events,v.reflection&&'我的解读　'+v.reflection].filter(Boolean).join('\n');
    if(v.cards)return [v.querent&&'问卜人　'+v.querent,v.question,v.time.replace('T',' ')+'  '+v.layout.name,
      ...v.cards.map((c,i)=>v.layout.positions[i].label+'　'+(v.concealed?.some(x=>x.slot===i)?'待翻开':face(c))),
      ...(v.clarifiers||[]).map(c=>'补牌 · '+(c.slot===null?'整个牌阵':v.layout.positions[c.slot].label)+'　'+face(c)),
      v.notes].filter(Boolean).join('\n');
    return [v.name,...v.positions.map((p,i)=>(i+1)+'　'+p.label+'　'+(p.y+1)+' 行 '+(p.x+1)+' 列')].join('\n');
  };
  const preview=(item,title)=>'<div class="compare"><b>'+esc(title)+'</b><small>'+esc(date(item.at))+'</small><p>'+esc(describe(item))+'</p></div>';
  const back=()=>button('back','返回设置','cloud-link','CaretLeft');
  function review(){
    selected=Cloud.conflicts()[0];
    if(!selected)return settings();
    pop('核对两端的记录','<p>'+esc(summary(selected.l))+'</p>'+preview(selected.l,'本机')+preview(selected.r,'云端')+
      '<p class="muted">另一份会保留在历史备份中。</p><div class="actions">'+button('local','保留本机')+button('remote','采用云端','primary')+'</div>','cloud-log');
  }
  async function historyList(isCurrent){
    const synced=await Cloud.sync();
    if(!isCurrent())return;
    if(!synced)return settings();
    const rows=Cloud.rows().sort((a,b)=>b.at.localeCompare(a.at));
    const row=item=>button('versions','<span>'+esc(summary(item))+'<small>'+esc(date(item.at))+(item.value?'':' · 已删除')+'</small></span>'+icon('CaretRight',18),'cloud-row','','data-key="'+item.key+'"');
    pop('历史备份',back()+(rows.length?rows.map(row).join(''):'<p>还没有云端记录。</p>'),'cloud-log');
  }
  async function showVersions(key,isCurrent){
    const items=await Cloud.versions(key);
    const prior=await SyncStore.backup(),copies=await SyncStore.archived();
    if(!isCurrent())return;
    expected=items[0].rev;
    versions=[...items,...[...copies,...prior?.rows||[]].filter(v=>v.key===key).map(v=>({...v,local:true}))];
    const html=versions.map((item,index)=>{
      const current=index===0;
      return preview(item,current?'当前云端版本':item.local?'本机备份':'云端版本 '+item.rev)+
        (current||!item.value?'':button('restore','恢复此版本','cloud-link','','data-index="'+index+'" data-rev="'+(item.local?'local-':'')+item.rev+'"'));
    });
    pop('记录版本',button('history','返回历史备份','cloud-link','CaretLeft')+html.join(''),'cloud-log');
  }
  async function act(b){
    const revision=modalRevision;
    const isCurrent=()=>modal.open&&revision===modalRevision;
    b.disabled=true;
    try{
      switch(b.dataset.do){
        case 'cloud-copy':{
          const url=new URL('.',location.href).href+'#sync/'+day;
          try{await navigator.clipboard.writeText(url);memo('已复制核对链接，只含日期')}
          catch{window.prompt('在抽牌的浏览器里打开这个链接',url)}
          break;
        }
        case 'cloud-return':close();break;
        case 'cloud-check':await Cloud.checkLogin();break;
        case 'cloud-login':await Cloud.login();break;
        case 'cloud-logout':await Cloud.logout();if(isCurrent())settings();break;
        case 'cloud-enable':await Cloud.sync(true);break;
        case 'cloud-sync':await Cloud.sync();break;
        case 'cloud-toggle':Cloud.toggle();break;
        case 'cloud-review':review();break;
        case 'cloud-back':settings();break;
        case 'cloud-local':case 'cloud-remote':
          await Cloud.resolve(selected,b.dataset.do==='cloud-local');if(isCurrent())review();break;
        case 'cloud-history':await historyList(isCurrent);break;
        case 'cloud-versions':await showVersions(b.dataset.key,isCurrent);break;
        case 'cloud-restore':
          chosen=versions[+b.dataset.index];
          pop('恢复这份记录？',preview(chosen,summary(chosen))+'<p class="muted">恢复后会同步到其他设备，原版本仍会保留。</p><div class="actions">'+button('back','取消')+button('apply','确认恢复','primary')+'</div>','cloud-log');
          break;
        case 'cloud-apply':
          await Cloud.restore(chosen,expected);if(isCurrent())settings();memo('已恢复所选版本');break;
      }
    }catch(e){if(isCurrent())memo(e.safe?e.message:'暂时无法完成，请检查连接后重试。')}
    finally{b.disabled=false}
  }
  return {panel,act,update,updateBadge};
})();
