'use strict';
// All rotations and navigation live in this preview, never in a saved draw.
function createPreview(items,startId){
  const count=items.length;
  let index=items.findIndex(item=>item.id===startId);
  const current=(offset=0)=>items[(index+offset+count)%count];
  const stepButton=(action,arrow,label)=>count>1?btn(action,arrow,'','round',label):'';
  pop('',`<button type="button" data-do="turnZoom" class="zoom-image" aria-label="旋转预览">
      <span class="zoom-track"></span>
    </button>
    <div class="zoom-foot">
      ${stepButton('zoomPrev','CaretLeft','上一张牌')}
      ${btn('turnZoom','ArrowClockwise','旋转预览')}
      ${stepButton('zoomNext','CaretRight','下一张牌')}
    </div>`,'zoom');
  const title=$('#dialogTitle',modal),stage=$('.zoom-image',modal),track=$('.zoom-track',stage);
  title.setAttribute('aria-live','polite');
  if(count>1)title.insertAdjacentHTML('afterend','<span class="zoom-position"></span>');
  const counter=$('.zoom-position',modal);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let animation,drag,suppressTap=false;
  function caption(){
    const {id,r}=current();
    title.textContent=card[id].title+' · '+pos(r);
    if(counter)counter.textContent=(index+1)+' / '+count;
    const image=$('img',track);
    image.alt=card[id].title+' '+pos(r);
    image.classList.toggle('reverse',r);
  }
  function paint(){
    const {id,r}=current();
    track.innerHTML=art(id,r,false,true);
    caption();
    // Only warm the two neighboring thumbnails. Decode the full face offscreen
    // and promote it only if its own slide is still the current one.
    if(count>1)for(const direction of [-1,1]){
      const item=current(direction),side=document.createElement('span');
      side.className='zoom-side'+(item.r?' reverse':'');
      side.setAttribute('aria-hidden','true');
      side.style.left=direction*100+'%';
      side.style.backgroundImage='url("'+cardUrl(item.id)+'")';
      track.append(side);
    }
    const image=$('img',track),full=new Image();
    full.src=cardUrl(id,true);
    full.decode().then(()=>{if(image.isConnected)image.src=full.src},()=>{
      if(image.isConnected)memo('原图未能载入，当前显示缩略图。');
    });
  }
  const shiftBy=x=>'translateX('+x+'px)';
  function settle(offset){
    animation?.cancel();
    track.style.transform='';
    stage.classList.remove('sliding');
    if(!offset||reduced.matches||!track.animate)return;
    stage.classList.add('sliding');
    animation=track.animate([{transform:shiftBy(offset)},{transform:shiftBy(0)}],
      {duration:220,easing:'cubic-bezier(.2,.75,.25,1)'});
    animation.onfinish=()=>stage.classList.remove('sliding');
  }
  function move(direction,offset=0){
    if(count<2||drag)return;
    const width=stage.clientWidth;
    index=(index+direction+count)%count;
    paint();settle(offset+direction*width);
  }
  function rotate(){
    if(drag)return;
    current().r=!current().r;
    caption();
  }
  function cancel(){
    if(!drag)return;
    const {dx}=drag;
    drag=null;suppressTap=true;settle(dx);
  }
  stage.addEventListener('pointerdown',e=>{
    if(!e.isPrimary){cancel();return}
    if(e.button!==0)return;
    suppressTap=false;
    settle(0);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,dx:0,width:stage.clientWidth};
    stage.setPointerCapture(e.pointerId);
  });
  function trackPointer(e){
    if(drag?.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!suppressTap){
      if(Math.max(Math.abs(dx),Math.abs(dy))<8)return;
      if(count<2||Math.abs(dx)<Math.abs(dy)*1.2){cancel();return}
      suppressTap=true;
      stage.classList.add('sliding');
    }
    drag.dx=Math.max(-drag.width,Math.min(drag.width,dx));
    track.style.transform=shiftBy(drag.dx);
  }
  stage.addEventListener('pointermove',trackPointer);
  stage.addEventListener('pointerup',e=>{
    trackPointer(e);
    if(drag?.id!==e.pointerId)return;
    const {dx,width}=drag;
    drag=null;
    if(Math.abs(dx)>=Math.max(30,Math.min(64,width*.15)))move(dx<0?1:-1,dx);
    else settle(dx);
  });
  for(const type of ['pointercancel','lostpointercapture']){
    stage.addEventListener(type,e=>{if(e.pointerId===drag?.id)cancel()});
  }
  // A mouse drag, or a short touch swipe, can also synthesize a click.
  stage.addEventListener('click',e=>{
    if(suppressTap&&e.detail){e.preventDefault();e.stopPropagation()}
  });
  paint();
  return {current,move,rotate};
}
