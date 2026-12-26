'use strict';
// The time of day affects the sky only. The reader's paper choice is independent.
const Sky=(()=>{
  const root=document.documentElement;
  function clock(){
    const h=new Date().getHours();
    const phase=h<5||h>=20?'night':h<11?'dawn':h<17?'day':'dusk';
    if(root.dataset.sky!==phase)root.dataset.sky=phase;
  }
  // Key light and bounce, sampled from the illustrations and balanced for navy.
  // Keep the colors outside the art. No extra image fetches or canvas reads.
  const tones={
    sky:'63bcff',pearl:'b5caff',lapis:'548bff',aqua:'47cfdb',jade:'58c5ad',
    leaf:'9fcb72',sun:'f2c064',honey:'ffaf56',rose:'ef968f',ember:'ff7958',
    dusk:'b69bff',ice:'7aa1ce',wine:'dd667a'
  };
  const palette={};
  const assign=(a,b,ids)=>{
    for(const id of ids.split(' '))palette[id]=[tones[a],tones[b]];
  };
  assign('sky','sun','M00 M10 W01 C11 S11');
  assign('ember','jade','M01 W02 W12 P13');
  assign('dusk','pearl','M02 C07 S14 P05');
  assign('sun','leaf','M03 M12 P07 P09 P10');
  assign('honey','lapis','M04 M16 W03 W09 W10 W11 W14 P04 P08 P12');
  assign('rose','sun','M05 M06 M20 C03');
  assign('lapis','aqua','M07 W08 C01 C12 S12');
  assign('honey','jade','M08 M14 W06 C06 P06 P14');
  assign('ice','pearl','M09 S02 S09');
  assign('wine','sun','M11 S10');
  assign('ice','jade','M13 S04 S05');
  assign('wine','dusk','M15');
  assign('aqua','sun','M17 M19 C10 C13 C14 P01');
  assign('lapis','sun','M18 W05 C02 S01 S13');
  assign('dusk','aqua','M21');
  assign('leaf','sky','W04 W07 C04 P02 P11');
  assign('sun','ember','W13');
  assign('ice','rose','C05 C08 S06 S08');
  assign('dusk','honey','C09 S07 P03');
  assign('ice','wine','S03');
  function color(id){
    const pair=palette[id];
    return pair?'--aura:#'+pair[0]+';--echo:#'+pair[1]:'';
  }

  // Two short fans of light travel out from the hinge. Their lifetime is
  // shorter than the existing flip, so drawing is never held up by decoration.
  function trail(host,ms,small=false){
    if(!host||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const field=document.createElement('span');
    field.className='star-trail';
    field.setAttribute('aria-hidden','true');
    const count=small?8:18;
    for(let i=0;i<count;i++){
      const star=document.createElement('i');
      const side=i%2?1:-1,depth=(i*7%13)/13;
      star.style.cssText='--from:'+side*(16+depth*25)+'%;--to:'+side*(62+(i*13%41))+
        '%;--y:'+(9+(i*29%85))+'%;--rise:'+(-3-(i*11%20))+'%;--size:'+
        (i%5===0?6.9:1.35+depth*.95)+'%;animation-duration:'+Math.round(ms*.49)+
        'ms;animation-delay:'+Math.round(ms*(.30+depth*.2))+'ms';
      field.append(star);
    }
    host.append(field);
    setTimeout(()=>field.remove(),ms);
  }

  // Small engraved horizon used in the letterhead and on the undrawn page.
  function plate(){
    return `<svg class="celestial-plate" aria-hidden="true" viewBox="0 0 216 102" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round">
      <path d="M36 72A77 77 0 0 1 180 72M53 68A61 61 0 0 1 163 68" opacity=".52" stroke-width=".85"/>
      <path d="M46 65A68 68 0 0 1 170 65" opacity=".75" stroke-width="1.8" stroke-dasharray=".1 5"/>
      <g class="solar">
        <path d="M81 69a27 27 0 0 1 54 0Q108 75 81 69Z" fill="currentColor" fill-opacity=".66"/>
        ${Array.from({length:23},(_,i)=>`<path d="M108 38v-${i%2?13:6}" transform="rotate(${(i-11)*7.5} 108 69)"/>`).join('')}
      </g>
      <g class="lunar-mark">
        <path d="M117 22a24 24 0 1 0 19 33 27 27 0 0 1-19-33Z" fill="currentColor" fill-opacity=".54"/>
        <path d="M119 17a34 34 0 0 0 23 37" opacity=".7"/>
        <path d="M132 22q0 9 7 10-7 0-7 10-1-10-7-10 6-1 7-10Z" fill="currentColor"/>
        <circle cx="145" cy="43" r="1"/><circle cx="78" cy="44" r="1.5"/>
      </g>
      <path d="M5 73c34-1 45-12 80-3s61-7 86-2l40 5M23 80c34-5 41-7 68-2s59-8 87-3l18 4M54 85q35 6 68-1t48-2M85 94q11 1 26-2t26-3" stroke-width="1.5"/>
      <path d="M30 43q0 10 9 11-9 1-9 11-1-10-9-11 8-1 9-11Zm158-15q0 12 10 13-10 1-10 13-1-12-10-13 9-1 10-13Z" fill="currentColor"/>
      <path d="M108 1l4 7-4 7-4-7Z" fill="currentColor"/><circle cx="53" cy="28" r="1.8"/><circle cx="171" cy="48" r="1"/>
    </svg>`;
  }
  clock();
  return {clock,color,trail,plate};
})();
