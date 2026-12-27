'use strict';
// A practice round is independent of the journal, spreads and library filters.
const Practice=(()=>{
  const rounds=new WeakMap();
  function open(){
    pop('记忆练习',`<div class="practice-body">
      <div class="practice-stage">
        <button type="button" class="practice-face" data-do="practice-zoom" aria-label="放大牌面">
          <span class="practice-art"></span>
          <span class="practice-lens">${icon('MagnifyingGlassPlus',19)}</span>
        </button>
      </div>
      <section class="practice-panel">
        <div class="practice-card">
          <h3 aria-live="polite"></h3>
          <div class="switch" role="group" aria-label="牌面方向">${[false,true].map(r=>btn('practice-side',r?'ArrowDown':'ArrowUp',pos(r),'','',`data-rev="${+r}"`)).join('')}</div>
        </div>
        <div class="practice-symbols" aria-live="polite">
          <div class="practice-tags" role="group" aria-label="关键词"></div>
          <p aria-label="牌面象征"></p>
          ${btn('practice-show','Eye','查看关键词与象征','secondary')}
        </div>
        <div class="practice-actions">
          ${btn('practice-recall','','先回忆','practice-recall','先回忆，再看关键词与象征','role="switch" aria-checked="false"')}
          ${btn('practice-next','ArrowRight','下一张','primary')}
        </div>
      </section>
    </div>`,'practice');
    $('#dialogTitle').insertAdjacentHTML('afterend','<span class="practice-count" role="status"></span>');
    const root=$('.practice-body',modal),s={remaining:[],recall:false};
    rounds.set(root,s);
    show(root,s);
  }
  function symbol(root,s){
    const text=$('.practice-symbols p',root),tags=$('.practice-tags',root);
    const hidden=s.recall&&!s.revealed,m=meaning(s.id,s.reversed);
    tags.innerHTML=hidden?'':keywords(m);
    text.textContent=hidden?'':m?.symbol||'牌意暂时没能载入，请重新打开页面。';
    tags.hidden=text.hidden=hidden;
    $('[data-do=practice-show]',root).hidden=!hidden;
    const image=$('.practice-face img',root);
    image.classList.toggle('reverse',s.reversed);
    image.alt=card[s.id].title+' '+pos(s.reversed);
    $('.practice-face',root).setAttribute('aria-label','放大牌面 · '+image.alt);
    root.querySelectorAll('[data-do=practice-side]').forEach(b=>b.setAttribute('aria-pressed',String(!!+b.dataset.rev===s.reversed)));
  }
  function show(root,s){
    if(!s.remaining.length)s.remaining=deck.slice();
    const pool=s.id&&s.remaining.length===deck.length?s.remaining.filter(c=>c.id!==s.id):s.remaining;
    const draw=drawFromDeck(pool);
    s.id=draw.card;
    s.reversed=draw.reversed;
    s.remaining=s.remaining.filter(c=>c.id!==s.id);
    s.revealed=false;
    const stage=$('.practice-stage',root);
    stage.style.cssText=Sky.color(s.id);
    $('.practice-art',root).innerHTML=art(s.id,s.reversed,false,true);
    // Keep the thumbnail visible until the full-size artwork is ready.
    const image=$('img',stage),full=new Image();
    full.onload=()=>{if(image.isConnected)image.src=full.src};
    full.src=cardUrl(s.id,true);
    $('.practice-card h3',root).textContent=card[s.id].title;
    symbol(root,s);
    const next=$('[data-do=practice-next]',root);
    next.innerHTML=s.remaining.length?icon('ArrowRight')+'下一张':icon('ArrowsClockwise')+'再练一轮';
    $('.practice-count',modal).textContent=(deck.length-s.remaining.length)+' / '+deck.length;
    $('.modal-scroll',modal).scrollTop=0;
  }
  function act(button){
    const root=button.closest('.practice-body'),s=rounds.get(root);
    if(!s||!root.isConnected)return;
    switch(button.dataset.do){
      case 'practice-next':show(root,s);break;
      case 'practice-zoom':{
        const zoom=modal.classList.toggle('practice-expanded');
        button.setAttribute('aria-label',(zoom?'缩小':'放大')+'牌面 · '+$('img',button).alt);
        $('.practice-lens',button).innerHTML=icon(zoom?'MagnifyingGlassMinus':'MagnifyingGlassPlus',19);
        $('.modal-scroll',modal).scrollTop=0;
        break;
      }
      case 'practice-side':
        if(s.reversed===!!+button.dataset.rev)return;
        s.reversed=!!+button.dataset.rev;s.revealed=false;symbol(root,s);break;
      case 'practice-recall':
        s.recall=!s.recall;s.revealed=false;
        button.setAttribute('aria-checked',String(s.recall));
        symbol(root,s);
        break;
      case 'practice-show':
        s.revealed=true;symbol(root,s);
        $('[data-do=practice-next]',root).focus({preventScroll:true});
        break;
    }
  }
  return {open,act};
})();
