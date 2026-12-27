'use strict';
// Back design and two-packet cut for spread draws.
const Pack=(()=>{
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function back(){
    return `<span class="turn-card">
      <span class="card-side cover"><img class="art" src="twin-orbit-stars.webp" alt="" draggable="false"></span>
      <span class="card-side reveal"></span></span>`;
  }
  function skin(){
    const layers=Array.from({length:6},(_,i)=>
      `<span class="mw-leaf" style="--depth:${6-i}"></span>`).join('');
    return layers+back();
  }
  function stack(label,action){
    return btn(action,'',skin(),'mw-pack',label);
  }
  async function play(effects,signal){
    const stop=()=>effects.forEach(a=>a.cancel());
    document.addEventListener('visibilitychange',stop);
    reduced.addEventListener('change',stop);
    signal?.addEventListener('abort',stop);
    try{await Promise.allSettled(effects.map(a=>a.finished))}
    finally{
      document.removeEventListener('visibilitychange',stop);
      reduced.removeEventListener('change',stop);
      signal?.removeEventListener('abort',stop);
    }
  }
  async function shuffle(pack){
    if(!pack?.animate||reduced.matches||document.hidden||!pack.isConnected)return;
    const effects=Array.from(pack.children,(leaf,i)=>{
      const sign=i%2?1:-1;
      const offset=sign*(42+i*3);
      const rest=getComputedStyle(leaf).transform;
      return leaf.animate([
        {transform:rest},
        {transform:`translate(${offset}%,${sign*5}%) rotate(${sign*(7+i)}deg)`,offset:.42},
        {transform:`translate(${-sign*8}%,${sign*2}%) rotate(${-sign*4}deg)`,offset:.78},
        {transform:rest}
      ],{duration:500,delay:i*16,easing:'cubic-bezier(.77,0,.175,1)'});
    });
    pack.classList.add('is-mixing');
    try{await play(effects)}
    finally{pack.classList.remove('is-mixing')}
  }
  // The actual face-down cards travel from a single stack to the measured
  // layout. Cancelling the motion simply leaves the saved deal in place.
  async function deal(origin,targets,signal){
    if(!targets[0]?.animate||reduced.matches||document.hidden||signal.aborted)return;
    const boxes=targets.map(el=>el.getBoundingClientRect());
    const start=origin||boxes[0];
    const x=start.left+start.width/2,y=start.top+start.height/2;
    const gap=Math.min(65,250/Math.max(1,targets.length-1));
    const effects=targets.map((el,i)=>{
      const box=boxes[i],dx=x-box.left-box.width/2,dy=y-box.top-box.height/2;
      return el.animate([
        {transform:`translate(${dx}px,${dy}px) scale(${start.width/box.width}) rotate(${(i%5-2)*2}deg)`},
        {transform:'translate(0,0) scale(1) rotate(0)'}
      ],{duration:250,delay:i*gap,easing:'cubic-bezier(.77,0,.175,1)',fill:'backwards'});
    });
    await play(effects,signal);
  }
  return {stack,skin,back,shuffle,deal};
})();
