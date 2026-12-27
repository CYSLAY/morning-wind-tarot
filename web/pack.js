'use strict';
// One back design and the same two-packet cut for study and spreads.
const Pack=(()=>{
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function skin(){
    const layers=Array.from({length:6},(_,i)=>
      `<span class="mw-leaf" style="--depth:${6-i}"></span>`).join('');
    return layers+`<span class="turn-card">
      <span class="card-side cover"><img class="art" src="twin-orbit-stars.webp" alt="" draggable="false"></span>
      <span class="card-side reveal"></span></span>`;
  }
  function stack(label,action){
    return btn(action,'',skin(),'mw-pack',label);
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
    const stop=()=>effects.forEach(a=>a.cancel());
    document.addEventListener('visibilitychange',stop);
    reduced.addEventListener('change',stop);
    try{await Promise.allSettled(effects.map(a=>a.finished))}
    finally{
      document.removeEventListener('visibilitychange',stop);
      reduced.removeEventListener('change',stop);
      pack.classList.remove('is-mixing');
    }
  }
  return {stack,skin,shuffle};
})();
