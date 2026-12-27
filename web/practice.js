'use strict';
// Each practice session owns a disposable pool. The library filters, the two
// journals and the positions of previously recorded cards never enter it.
const Practice=(()=>{
  const rounds=new WeakMap();
  const stack=()=>Pack.stack('洗牌并翻开第一张','practice-start');
  function open(){
    pop('记忆练习',`<div class="practice-body">
      <div class="practice-stage">${stack()}</div>
      <section class="practice-panel">
        <div class="practice-intro">
          <h3>看牌面，记象征</h3>
          <p>每轮 ${deck.length} 张不重复，正逆位随机。可手动切换方向，练习不会写入日记。</p>
        </div>
        <div class="practice-reading" hidden>
          <div class="practice-card">
            <h3 aria-live="polite"></h3>
            <div class="switch">${[false,true].map(r=>btn('practice-side',r?'ArrowDown':'ArrowUp',pos(r),'','',`data-rev="${+r}"`)).join('')}</div>
          </div>
          <div class="practice-symbols" aria-live="polite">
            <h4>${icon('Sparkle',18)}牌面象征</h4>
            <p></p>
            ${btn('practice-show','Eye','查看象征','secondary')}
          </div>
        </div>
        ${btn('practice-recall','','先回忆，再看象征','practice-recall','','role="switch" aria-checked="false"')}
        <div class="practice-actions">
          ${btn('practice-shuffle','ArrowsClockwise','洗牌开始','primary')}
          ${btn('practice-next','ArrowRight','下一张','primary','','hidden')}
        </div>
      </section>
    </div>`,'practice');
    $('#dialogTitle').insertAdjacentHTML('afterend','<span class="practice-count" role="status"></span>');
    const root=$('.practice-body',modal);
    rounds.set(root,{remaining:[],recall:false});
  }
  function symbol(root,s){
    const text=$('.practice-symbols p',root);
    const hidden=s.recall&&!s.revealed;
    text.textContent=hidden?'':meaning(s.id,s.reversed)?.symbol||'牌意暂时没能载入，请重新打开页面。';
    text.hidden=hidden;
    $('[data-do=practice-show]',root).hidden=!hidden;
    $('.practice-stage img.art',root).classList.toggle('reverse',s.reversed);
    $('.practice-stage img.art',root).alt=card[s.id].title+' '+pos(s.reversed);
    root.querySelectorAll('[data-do=practice-side]').forEach(b=>b.setAttribute('aria-pressed',String(!!+b.dataset.rev===s.reversed)));
  }
  function show(root,s){
    const pool=s.id&&s.remaining.length===deck.length?s.remaining.filter(c=>c.id!==s.id):s.remaining;
    const draw=drawFromDeck(pool);
    s.id=draw.card;
    s.reversed=draw.reversed;
    s.remaining=s.remaining.filter(c=>c.id!==s.id);
    s.revealed=false;
    const stage=$('.practice-stage',root);
    stage.style.cssText=Sky.color(s.id);
    stage.innerHTML=`<div class="practice-face">${art(s.id,s.reversed,false,true)}</div>`;
    // Show the cached thumbnail immediately, including when offline.
    const image=$('img',stage),full=new Image();
    full.onload=()=>{if(image.isConnected)image.src=full.src};
    full.src=cardUrl(s.id,true);
    $('.practice-intro',root).hidden=true;
    $('.practice-reading',root).hidden=false;
    $('.practice-card h3',root).textContent=card[s.id].title;
    symbol(root,s);
    const shuffle=$('[data-do=practice-shuffle]',root),next=$('[data-do=practice-next]',root);
    next.hidden=!s.remaining.length;
    shuffle.innerHTML=icon('ArrowsClockwise')+'重新洗牌';
    shuffle.className=next.hidden?'primary':'secondary';
    $('.practice-count',modal).textContent=(deck.length-s.remaining.length)+' / '+deck.length;
    $('.modal-scroll',modal).scrollTop=0;
    (next.hidden?shuffle:next).focus({preventScroll:true});
  }
  async function act(button){
    const root=button.closest('.practice-body'),s=rounds.get(root);
    if(!s||s.busy||!root.isConnected)return;
    switch(button.dataset.do){
      case 'practice-start':case 'practice-shuffle':{
        s.busy=true;
        const stage=$('.practice-stage',root);
        if(s.id)stage.innerHTML=stack();
        $('.practice-count',modal).textContent='洗牌中…';
        root.setAttribute('aria-busy','true');
        try{await Pack.shuffle($('.mw-pack',root))}
        finally{
          s.busy=false;
          root.removeAttribute('aria-busy');
        }
        if(!root.isConnected||!modal.open)return;
        s.remaining=deck.slice();
        show(root,s);
        break;
      }
      case 'practice-next':if(s.remaining.length)show(root,s);break;
      case 'practice-side':
        if(s.reversed===!!+button.dataset.rev)return;
        s.reversed=!!+button.dataset.rev;s.revealed=false;symbol(root,s);break;
      case 'practice-recall':
        s.recall=!s.recall;s.revealed=false;
        button.setAttribute('aria-checked',String(s.recall));
        if(s.id)symbol(root,s);
        break;
      case 'practice-show':
        s.revealed=true;symbol(root,s);
        $('.practice-actions .primary',root).focus({preventScroll:true});
        break;
    }
  }
  return {open,act};
})();
