'use strict';

// Read-only views over the current journal. A missing verdict stays unreviewed,
// even for older entries that already have a full written interpretation.
const Recap=(()=>{
  const stages={
    drawn:['仅抽牌','Circle'],reading:['待解读','PencilLine'],
    check:['待验证','ClockCounterClockwise'],done:['已验证','Check']
  };
  const verified=e=>['match','unclear','miss'].includes(e.verdict);
  const status=e=>verified(e)?'done':e.reflection?.trim()?'check':
    e.events?.trim()||e.morning?.trim()?'reading':'drawn';
  const mark=key=>`<b aria-hidden="true" class="review-mark status-${key}">${icon(stages[key][1],14)}</b>`;
  function stage(e){
    const key=status(e);
    return {label:stages[key][0],mark:mark(key)};
  }
  const filtersById={
    all:{accept:()=>true},
    pending:{label:'待回顾',crossMonth:true,accept:e=>!verified(e),empty:'没有待回顾的记录'},
    pinned:{label:'代表记录',crossMonth:true,accept:e=>e.pinned,empty:'还没有代表记录'}
  };
  for(const [key,[label]] of Object.entries(stages)){
    filtersById[key]={label,accept:e=>status(e)===key,empty:`本月没有「${label}」的记录`};
  }
  function filterButton(key,body){
    const {label,crossMonth}=filtersById[key];
    const help=crossMonth?`查看所有月份的${label}`:label?`查看本月「${label}」的记录`:'查看全部记录';
    return btn('recap-filter','',body,'',help,`data-filter="${key}" aria-pressed="false"`);
  }
  function legend(){
    return `<div class="review-legend" role="group" aria-label="按记录进度筛选">
      ${Object.entries(stages).map(([key,[label]])=>filterButton(key,mark(key)+label)).join('')}
    </div>`;
  }
  function filters(){
    return `<div class="review-filters" role="group" aria-label="筛选日记">
      ${filterButton('all','全部')}
      ${filterButton('pending','待回顾 <span id="pending-count"></span>')}
      ${filterButton('pinned',icon('BookmarkSimple',16)+'代表记录')}
    </div>`;
  }
  function activeFilter(){
    const id=$('#timeline').dataset.filter||'all';
    for(const b of app.querySelectorAll('[data-do="recap-filter"]')){
      b.setAttribute('aria-pressed',String(b.dataset.filter===id));
    }
    $('#pending-count').textContent=Object.values(journal).filter(filtersById.pending.accept).length;
    return filtersById[id];
  }
  function filter(b){
    const data=$('#timeline').dataset;
    data.filter=data.filter===b.dataset.filter?'all':b.dataset.filter;
    timeline();
    if(b.closest('.review-legend')&&matchMedia('(max-width:900px)').matches){
      $('.log').scrollIntoView({block:'start'});
    }
  }

  const monthName=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long'});
  const percent=new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:1});
  // The displayed metrics and their drill-downs share exactly the same rows.
  let period,source,scroll;
  const targets=new Map();
  function metric(key,label,rows,style,body){
    targets.set(key,{label,rows});
    return btn('recap-drill','',body,style,`${label} ${rows.length} 天${rows.length?'，查看日记':''}`,
      `data-metric="${esc(key)}" ${rows.length?'':'disabled'}`);
  }
  function totals(rows){
    const checked=rows.filter(verified);
    const count=(id,label,list)=>metric(id,label,list,'recap-count',
      `<span>${label}</span><strong>${list.length}<small> 天</small></strong>`);
    const verdicts=Object.entries(verdictLabels).map(([id,label])=>{
      const entries=checked.filter(e=>e.verdict===id);
      return metric(id,label,entries,`recap-verdict ${id}`,`${label}<strong>${entries.length}</strong>`);
    });
    return `<div class="recap-totals">
        ${count('days','记录天数',rows)}${count('verified','已验证',checked)}
        ${count('pending','待回顾',rows.filter(filtersById.pending.accept))}
      </div><div class="recap-verdicts">${verdicts.join('')}</div>
      <p class="recap-caption">未选验证结果的记录归入待回顾。点按数字可查看日记。</p>`;
  }
  function rank(rows,keys){
    const entries=new Map();
    for(const row of rows){
      for(const key of new Set(keys(row))){
        if(!entries.has(key))entries.set(key,[]);
        entries.get(key).push(row);
      }
    }
    return Array.from(entries).sort((a,b)=>b[1].length-a[1].length);
  }
  function expandable(items,limit,more,cls){
    const extra=items.length-limit;
    const list=buttons=>`<div class="${cls}">${buttons.join('')}</div>`;
    return list(items.slice(0,limit))+(extra>0?
      `<details><summary>还有 ${extra} ${more}</summary>${list(items.slice(limit))}</details>`:'');
  }
  function frequent(rows){
    const cards=rank(rows,e=>[e.card]);
    const best=cards[0][1].length,leaders=cards.filter(([,list])=>list.length===best);
    const buttons=leaders.map(([id,list])=>{
      const upright=list.filter(e=>!e.reversed).length;
      const label=card[id].title;
      return metric('card-'+id,label,list,'recap-card',
        `${art(id,!upright)}<span><strong>${label}</strong>
          <small>正位 ${upright} · 逆位 ${list.length-upright}</small></span>
          <b>${list.length} 天</b>${icon('CaretRight',15)}`);
    });
    return `<h3>最常出现的牌${leaders.length>1?`<small>${leaders.length} 张并列</small>`:''}</h3>
      ${expandable(buttons,2,'张并列的牌','recap-cards')}`;
  }
  function themes(rows){
    const tags=e=>meaning(e.card,e.reversed)?.tags||[];
    const ranked=rank(rows,tags).filter(([,list])=>list.length>=2);
    const missing=rows.filter(e=>!tags(e).length).length;
    const buttons=ranked.map(([word,list])=>metric('tag-'+word,word,list,'recap-tag',
      `${esc(word)} <b>${list.length} 天</b>`));
    return `<h3>本月反复主题</h3>
      ${buttons.length?expandable(buttons,6,'个主题','recap-tags'):
        '<p class="recap-none">暂时没有重复出现的关键词。</p>'}
      <p>按当天牌的正逆位提取牌意图鉴关键词，列出出现至少 2 天的词。${missing?`有 ${missing} 天的牌意未载入。`:''}</p>`;
  }
  function distribution(rows){
    function bar(key,label,list){
      const ratio=list.length/rows.length;
      return metric(key,label,list,'recap-bar',
        `<span>${label}</span><i aria-hidden="true"><b style="width:${ratio*100}%"></b></i>
          <strong>${list.length} 天</strong><small>${percent.format(ratio)}</small>`);
    }
    return `<section><h3>正逆位分布</h3>
      ${bar('upright','正位',rows.filter(e=>!e.reversed))}
      ${bar('reversed','逆位',rows.filter(e=>e.reversed))}</section>
      <section><h3>牌组占比</h3>
      ${groups.slice(1).map(group=>bar(group,group,rows.filter(e=>card[e.card].group===group))).join('')}</section>`;
  }
  function show(target,focus){
    period=target;
    targets.clear();
    const rows=latest().filter(e=>e.date.startsWith(period));
    const title=monthName.format(dateOf(period+'-01'));
    const body=rows.length?`<div class="recap-columns">
      <div><section>${frequent(rows)}</section><section>${themes(rows)}</section></div>
      <div>${distribution(rows)}</div></div>`:
      `<div class="recap-empty"><img src="moon.svg" alt="" width="106" height="62">
        <h3>这个月还没有记录</h3><p>可以切换月份，或回到日历补记当天的牌。</p></div>`;
    pop('月度复盘',`<div id="recap-summary">${totals(rows)}${body}</div>
      <section id="recap-detail" hidden aria-labelledby="recap-label"></section>`,'recap');
    $('#dialogTitle').insertAdjacentHTML('afterend',`<div class="recap-nav">
      ${btn('recap-prev','CaretLeft','','round','上个月',period<='0001-01'?'disabled':'')}
      <time datetime="${period}" aria-live="polite">${title}</time>
      ${btn('recap-next','CaretRight','','round','下个月',period>=today().slice(0,7)?'disabled':'')}
    </div>${btn('recap-back','CaretLeft','返回月报','recap-back','','hidden')}`);
    if(focus){
      const button=$(`[data-do="${focus}"]`,modal);
      (button.disabled?$('[data-do="close"]',modal):button).focus({preventScroll:true});
    }
  }
  function drill(b){
    const {label,rows}=targets.get(b.dataset.metric);
    source=b;scroll=$('.modal-scroll',modal).scrollTop;
    $('#recap-summary').hidden=$('.recap-nav').hidden=true;
    $('.recap-back').hidden=$('#recap-detail').hidden=false;
    $('#recap-detail').innerHTML=`<p>${monthName.format(dateOf(period+'-01'))}</p>
      <h3 id="recap-label" aria-live="polite">${esc(label)}<small>${rows.length} 天</small></h3>
      ${recordList(rows)}`;
    $('.modal-scroll',modal).scrollTop=0;
    $('.recap-back').focus({preventScroll:true});
  }
  function back(){
    $('#recap-summary').hidden=$('.recap-nav').hidden=false;
    $('.recap-back').hidden=$('#recap-detail').hidden=true;
    $('#recap-detail').replaceChildren();
    $('.modal-scroll',modal).scrollTop=scroll;
    source.focus({preventScroll:true});
  }
  function act(b){
    const action=b.dataset.do;
    if(action==='recap-filter')return filter(b);
    if(action==='recap-open'){
      modal.addEventListener('close',()=>{if(!modal.open){source=null;targets.clear()}},{once:true});
      return show(month);
    }
    if(action==='recap-drill')return drill(b);
    if(action==='recap-back')return back();
    if(action==='recap-prev'||action==='recap-next'){
      const d=dateOf(period+'-01');
      d.setMonth(d.getMonth()+(action==='recap-prev'?-1:1));
      const target=iso(d).slice(0,7);
      if(target<=today().slice(0,7))show(target,action);
    }
  }
  return {act,stage,legend,filters,activeFilter};
})();
