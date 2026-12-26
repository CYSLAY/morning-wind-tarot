'use strict';
// The presentation borrows the back and the chosen face. Selection and saving
// always belong to the two journals, even if the animation is interrupted.
const Ritual=(()=>{
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const out=getComputedStyle(document.documentElement).getPropertyValue('--ease-out').trim()||'cubic-bezier(.23,1,.32,1)';
  const glide='cubic-bezier(.77,0,.175,1)';
  const ratio=916/1717;

  // Gold tracery echoes the compass engraved on the back. Two independent
  // rings keep the dial legible when the card is seen edge on.
  const copies=(n,shape)=>Array.from({length:n},(_,i)=>
    `<g transform="rotate(${360*i/n})">${shape}</g>`).join('');
  const jewel=`<path d="M0-16 3-3 12 0 3 3 0 16-3 3-12 0-3-3Z" fill="#fff0bc" stroke="none"/>
    <circle r="8" stroke-width=".8"/><circle r="2.5" fill="white"/>`;
  const dial=`<svg class="ritual-rim" viewBox="-300 -300 600 600" fill="none" stroke="currentColor">
    <circle r="247" stroke-dasharray="1 5" stroke-width="2"/>
    <circle r="230"/><circle r="216" opacity=".55"/>
    ${copies(8,`<path d="M-79-229A242 242 0 0 1 79-229M-54-251A257 257 0 0 1 54-251"/>
      <path d="m-45-226 32-16L0-271 13-242 45-226M-88-212l88-16 88 16" opacity=".8"/>
      <path d="M-64-218A227 227 0 0 1 64-218" stroke-width="6" stroke-dasharray="1 6"/>
      <g transform="translate(0 -242)">${jewel}</g>
      <path d="M-3-273 0-280 3-273 0-266Z" fill="#ffdb86"/>`)}
  </svg>
  <svg class="ritual-rose" viewBox="-300 -300 600 600" fill="none" stroke="currentColor">
    <circle r="187"/><circle r="182" stroke-dasharray="2 6"/>
    <circle r="128" opacity=".65"/>
    ${copies(8,`<path d="M-132-132 0-208 132-132M-187 0 0-187 187 0" opacity=".6"/>
      <path d="M0-182 10-151 0-86-10-151Z" fill="currentColor" fill-opacity=".13"/>
      <path d="M0-182V-86M-8-191 0-202 8-191" stroke-width="1.3"/>
      <g transform="translate(0 -149) scale(.7)">${jewel}</g>`)}
  </svg>`;
  const orbit=i=>`<div class="ritual-orbit orbit-${i}"><svg viewBox="-300 -300 600 600" fill="none">
    <defs><linearGradient id="comet-${i}" x1="0" y1="0" x2="1" y2="0">
      <stop stop-color="currentColor" stop-opacity="0"/><stop offset="1" stop-color="currentColor"/>
    </linearGradient></defs>
    ${copies(2,`<path d="M-265 0A265 265 0 0 1 0-265" stroke="url(#comet-${i})" stroke-width="2.4"/>
      <path d="M-220-151A267 267 0 0 1 0-267" stroke="url(#comet-${i})" stroke-width="1"/>
      <g transform="translate(0 -265)" stroke="currentColor">${jewel}</g>`)}
    </svg></div>`;
  function stage(back,choice,spread){
    const host=document.createElement('div');
    host.className='draw-ritual';
    host.setAttribute('aria-hidden','true');
    const w=innerWidth,h=innerHeight;
    const width=spread?Math.min(w*.58,h*.59*ratio,286):Math.min(back.width*1.075,h*.79*ratio,w*.82);
    const cx=spread?w/2:back.left+back.width/2;
    const cy=spread?h*.48:Math.max(width/ratio/2+8,back.top+back.height*.47);
    host.style.cssText=Sky.color(choice.card)+`;--size:${width}px;--cx:${cx}px;--cy:${cy}px`;
    host.innerHTML=`<div class="ritual-veil"></div>
      <div class="ritual-sky">
        <div class="ritual-nebula"></div><div class="ritual-sun"></div>
        ${dial}${orbit(1)}${orbit(2)}
        <div class="ritual-beam"></div>
      </div>
      <div class="ritual-flight"></div>
      <div class="ritual-sky star-trail"></div>`;
    return host;
  }
  function anchor(flight,card){
    const a=flight.getBoundingClientRect(),b=card.getBoundingClientRect();
    return `translate(${b.left+b.width/2-a.left-a.width/2}px,${b.top+b.height/2-a.top-a.height/2}px) scale(${b.width/a.width})`;
  }
  // Decode during the lift. Only the daily view needs full-size artwork.
  // Keep the thumbnail if the large image is slow or unavailable.
  async function prepare(front,choice,spread){
    front.innerHTML=art(choice.card,choice.reversed,!spread,true);
    const img=front.firstElementChild;
    const decoded=img.decode().then(()=>true,()=>false);
    const delay=ms=>new Promise(resolve=>setTimeout(()=>resolve(false),ms));
    if(spread)return Promise.race([decoded,delay(700)]);
    if(await Promise.race([decoded,delay(400)]))return true;
    const thumb=img.cloneNode();
    thumb.src=cardUrl(choice.card);
    const small=thumb.decode().then(()=>true,()=>false);
    await Promise.race([decoded.then(ok=>ok||small),small.then(ok=>ok||decoded),delay(1400)]);
    if(!img.naturalWidth&&thumb.naturalWidth){
      img.replaceWith(thumb);
      decoded.then(ok=>{if(ok)thumb.replaceWith(img)});
    }
    return !!front.firstElementChild.naturalWidth;
  }

  // Each mote has a tiny local surface. The first wave gathers toward the
  // hinge, the second peels away from it as the illustrated side catches light.
  function sparks(field,play,inward,ms,start=0){
    const size=field.getBoundingClientRect().width;
    const count=inward?22:38;
    for(let i=0;i<count;i++){
      const star=document.createElement('i'),bright=i%5===0;
      const a=i*2.4,depth=(i*13%31)/31;
      const x=Math.cos(a)*size,y=Math.sin(a)*size;
      const r=.31+.26*depth;
      const d=bright?size*(.014+.017*depth):1.6+depth*2.1;
      star.style.cssText=`width:${d}px;left:calc(50% - ${d/2}px);top:calc(50% - ${d/2}px)`;
      if(bright)star.className='spark';
      field.append(star);
      const at=(radius,sweep)=>`translate(${x*radius-y*sweep}px,${y*radius+x*sweep}px)`;
      const duration=ms*(.60+.22*depth),delay=start+ms*(.15*(i%7)/7);
      play(star,[
        {opacity:0,transform:inward?at(r,.05):at(.09,0)},
        {opacity:1,offset:.23},
        {opacity:.87,offset:.53},
        {opacity:0,transform:inward?at(.13,-.12):at(r,.09)}
      ],duration,'linear',delay);
    }
  }

  async function reveal(source,choice,place,signal){
    const spread=!!place;
    if(reduced.matches||document.hidden||!source?.animate||!source.isConnected||signal?.aborted||modal.open)return;
    const origin=source.getBoundingClientRect();
    if(!origin.width)return;
    const host=stage(origin,choice,spread);
    const part=name=>host.querySelector('.ritual-'+name);
    const flight=part('flight'),frame=source.querySelector('.turn-card').cloneNode(true);
    const front=frame.querySelector('.reveal');
    flight.append(frame);
    const stars=host.querySelector('.star-trail');
    const effects=[];
    function play(el,frames,duration,easing='linear',delay=0){
      const anim=el.animate(frames,{duration,easing,delay,fill:'both'});
      effects.push(anim);
      return anim;
    }
    const lift=spread?250:350,flip=spread?650:900,hold=spread?200:300,settle=spread?250:300;
    const still='translate(0px,0px) scale(1)';
    const tilt=11,poise=`rotateX(5deg) rotateY(-${tilt}deg) rotateZ(-3deg)`;
    const facing='rotateX(0deg) rotateY(180deg) rotateZ(0deg)';
    const stop=new AbortController();
    const interrupted=new Promise(done=>stop.signal.addEventListener('abort',done));
    const cancel=()=>stop.abort();
    const listen=(target,event)=>target?.addEventListener(event,cancel,{signal:stop.signal});
    let target=source;
    try{
      listen(document,'visibilitychange');listen(window,'pagehide');listen(window,'popstate');
      listen(window,'resize');listen(window,'wheel');listen(window,'touchmove');
      listen(reduced,'change');listen(signal,'abort');
      const ready=prepare(front,choice,spread);
      const sheen=()=>{const foil=document.createElement('span');foil.className='foil';return foil};
      frame.querySelector('.cover').append(sheen());
      front.append(sheen());
      document.body.append(host);
      const start=anchor(flight,source);
      source.classList.add('draw-source');
      // Lift, gather and light the compass before exposing the front.
      const lifted=play(part('veil'),[{opacity:0},{opacity:1}],lift,out);
      play(flight,[{transform:start},{transform:still}],lift,out);
      play(frame,[{transform:'rotateX(0deg) rotateY(0deg) rotateZ(0deg)'},{transform:poise}],lift,out);
      play(part('sky'),[{opacity:0,transform:'scale(.91)'},{opacity:1,transform:'scale(1)'}],lift,out);
      play(part('rim'),[{transform:'rotate(-28deg)'},{transform:'rotate(28deg)'}],lift+flip+hold+settle);
      play(part('rose'),[{transform:'rotate(36deg)'},{transform:'rotate(-54deg)'}],lift+flip+hold+settle);
      host.querySelectorAll('.ritual-orbit svg').forEach((el,i)=>{
        play(el,[{transform:'rotate(0deg)'},{transform:'rotate(225deg)'}],lift+flip+hold, 'linear',i*50);
      });
      play(frame.querySelector('.cover .foil'),[{transform:'translateX(-100%)'},{transform:'translateX(100%)'}],lift+flip*.42);
      sparks(stars,play,true,lift+flip*.48);
      const loaded=await Promise.race([Promise.all([ready,lifted.finished]),interrupted]);
      if(!loaded?.[0]||stop.signal.aborted||modal.open||!source.isConnected)return;
      sparks(stars,play,false,flip*.62+hold,flip*.42);
      // WebKit can composite the front through the back while foil moves.
      // Switch at exactly 90 degrees on the same eased timeline as the hinge.
      const spin=play(frame,[{transform:poise},{transform:facing}],flip,glide);
      const edge=(90+tilt)/(180+tilt);
      for(const [side,start] of [[frame.querySelector('.cover'),1],[front,0]]){
        play(side,[{opacity:start},{opacity:start,offset:edge},{opacity:1-start,offset:edge},{opacity:1-start}],flip,glide);
      }
      play(part('sun'),[{opacity:0,transform:'scale(.91)'},{opacity:.9,offset:.49},{opacity:0,transform:'scale(1.12)'}],flip);
      play(part('beam'),[{opacity:0,transform:'scale(.92)'},{opacity:1,offset:.46},{opacity:0,transform:'scale(1.1)'}],flip*.48,'linear',flip*.28);
      play(part('nebula'),[{opacity:.54},{opacity:1,offset:.5},{opacity:.65}],flip+hold);
      play(front.querySelector('.foil'),[{transform:'translateX(-100%)'},{transform:'translateX(100%)'}],flip*.72,'linear',flip*.49);
      await Promise.race([spin.finished,interrupted]);
      if(stop.signal.aborted||modal.open)return;
      // The last spread draw removes the mode picker. Measure after that reflow.
      target=spread?place():source;
      target.classList.add('draw-source');
      const end=anchor(flight,target);
      const landing=play(flight,[{transform:still},{transform:end}],settle,glide,hold);
      play(part('sky'),[{opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(1.06)'}],settle+hold,out);
      play(part('veil'),[{opacity:1},{opacity:0}],settle+hold,out);
      await Promise.race([landing.finished,interrupted]);
      if(!stop.signal.aborted)return front.querySelector('img');
    }finally{
      stop.abort();
      source.classList.remove('draw-source');
      target?.classList.remove('draw-source');
      host.remove();
      for(const effect of effects)effect.cancel();
    }
  }

  // Newly dealt backs fan into the actual grid, including custom layouts.
  // Animate the inner skin only so tapping the target never has to wait.
  function deal(){
    const board=document.querySelector('.sp-board');
    if(!board||reduced.matches||!board.animate)return;
    const base=board.getBoundingClientRect();
    const items=Array.from(board.querySelectorAll('.turn-card'),el=>[el,el.getBoundingClientRect()]);
    for(const [j,[el,box]] of items.entries()){
      const dx=base.left+base.width/2-box.left-box.width/2;
      const dy=base.top+base.height/2-box.top-box.height/2;
      el.animate([
        {opacity:0,transform:`translate(${dx}px,${dy}px) rotate(-8deg) scale(.93)`},
        {opacity:1,offset:.3},
        {opacity:1,transform:'translate(0,0) rotate(0deg) scale(1)'}
      ],{duration:300,delay:Math.min(j,7)*40,easing:out,fill:'backwards'});
    }
  }
  function glow(card,delay=0){
    if(!card?.animate||reduced.matches||document.hidden)return;
    const halo=document.createElement('span');
    halo.className='landing-light';
    card.append(halo);
    const effect=halo.animate([{opacity:0,transform:'scale(.98)'},{opacity:1,offset:.26},
      {opacity:0,transform:'scale(1.09)'}],{duration:500,delay,fill:'both'});
    effect.onfinish=effect.oncancel=()=>halo.remove();
  }
  return {reveal,deal,glow};
})();
