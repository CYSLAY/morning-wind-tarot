// Offline, with a fresh browser store per viewport. Set WEBKIT=1 for WebKit.
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium,webkit,devices}=require('playwright');
const web=path.resolve(__dirname,'../web'),home='https://ritual.github.io/morning-wind-tarot/';
const html=require('../tools/build-page.cjs')(web).replace(/window\.MW_CLOUD = [^;]*;/,'window.MW_CLOUD = null;');

async function check(browser,mobile){
  const ctx=await browser.newContext({...(mobile?devices['iPhone 15 Pro']:{viewport:{width:1280,height:870}}),
    timezoneId:'Asia/Shanghai',locale:'zh-CN',reducedMotion:'no-preference',serviceWorkers:'block'});
  try{
    await ctx.route('**/*',r=>{
      const url=new URL(r.request().url());
      if(!url.href.startsWith(home))return r.abort();
      const file=url.pathname.slice(new URL(home).pathname.length);
      return file?r.fulfill({path:path.join(web,file)}):r.fulfill({contentType:'text/html',body:html});
    });
    const p=await ctx.newPage(),errors=[];
    p.setDefaultTimeout(8000);
    p.on('pageerror',e=>errors.push(e.message));
    const tap=s=>p.locator(s)[mobile?'tap':'click']();
    const click=action=>tap('[data-do="'+action+'"]');
    const back='.day-cover .big-card.back[data-do="draw"]',face='.day-cover .big-card[data-do="day-detail"] img.art';
    const slot=i=>'.sp-board .sp-slot[data-index="'+i+'"]',next='[data-do="sp-next"]';
    await p.clock.setFixedTime(new Date('2027-03-04T07:20:00+08:00'));
    await p.goto(home);
    await p.waitForSelector(back);
    // Catch even transient overlays on manual entry, replay and reduced motion.
    await p.evaluate(()=>{
      window.ritualCount=0;
      new MutationObserver(changes=>{
        for(const change of changes)for(const node of change.addedNodes)
          if(node.matches?.('.draw-ritual')||node.querySelector?.('.draw-ritual'))window.ritualCount++;
      }).observe(document.body,{childList:true,subtree:true});
    });
    let expected=0;
    async function clean(){
      await p.waitForSelector('.draw-ritual,.star-trail',{state:'detached'});
      assert.equal(await p.evaluate(()=>window.ritualCount),expected,'one overlay per animated draw only');
    }
    async function draw(trigger,result){
      await tap(trigger);
      await p.waitForFunction(()=>document.querySelector('.draw-ritual .star-trail')?.childElementCount>0);
      const overlay=await p.locator('.draw-ritual').evaluate((el,retry)=>{
        // Dispatch immediately so Playwright cannot defer the extra clicks until after the flip.
        document.querySelector(retry)?.click();
        document.querySelector('.sp-slot:not(.is-up)')?.click();
        return [el.getAttribute('aria-hidden'),getComputedStyle(el).pointerEvents,!!el.querySelector('.turn-card')];
      },trigger);
      assert.deepEqual(overlay,['true','none',true]);
      expected++;
      // On WebKit the foil layer once exposed the mirror image on the back.
      const sides=await p.evaluate(async()=>{
        const frame=document.querySelector('.draw-ritual .turn-card');
        const seen=new Set();
        while(frame.isConnected){
          const z=new DOMMatrix(getComputedStyle(frame).transform).m33;
          const opacity=side=>Number(getComputedStyle(frame.querySelector(side)).opacity);
          if(Math.abs(z)>.75)seen.add([Math.sign(z),opacity('.cover'),opacity('.reveal')].join('/'));
          await new Promise(requestAnimationFrame);
        }
        return [...seen];
      });
      assert.deepEqual(sides,['1/1/0','-1/0/1'],'only the facing side can be exposed');
      await p.waitForSelector(result);
      await clean();
    }
    async function progress(n){
      assert.equal((await p.innerText('.sp-progress')).replace(/\s/g,''),n+'/3张');
      const cards=await p.locator('.sp-slot.is-up .sp-card img.art').evaluateAll(imgs=>imgs.map(img=>img.src));
      assert.equal(cards.length,n);
      assert.equal(new Set(cards).size,n,'no repeated card in a spread');
      await clean();
      return cards;
    }
    async function emptyDay(date){
      await tap('#nav [data-do="history"]');
      await tap('.calendar [data-day="'+date+'"]');
      await p.waitForSelector(back);
    }

    await draw(back,face);
    const daily=await p.getAttribute(face,'alt');
    await tap('#nav [data-do="spreads"]');
    await click('sp-new');await progress(0);
    assert.equal(await p.locator('.sp-slot').count(),0);
    await click('sp-deck');
    await p.waitForSelector('.sp-stack .is-mixing');
    assert.equal(await p.locator('.sp-stock button:disabled').count(),2);
    await p.evaluate(()=>document.querySelectorAll('.sp-stock button').forEach(b=>b.click()));
    await p.waitForFunction(()=>document.querySelector('#sp-draw-prompt')?.textContent.includes('已洗牌'));
    assert.equal(await p.locator('.sp-slot').count(),0);
    assert.equal(await p.locator('.sp-stock button:enabled').count(),2);
    await progress(0);
    await tap(next);
    await p.waitForFunction(()=>document.querySelectorAll('.sp-slot.is-down').length===3);
    const deal=await p.evaluate(()=>{
      const cards=[...document.querySelectorAll('.sp-slot.is-down .sp-card')];
      const flights=cards.map(c=>c.getAnimations().some(a=>a.effect.getKeyframes().some(f=>f.transform?.includes('translate'))));
      cards[0].closest('button').click();
      return flights;
    });
    assert.deepEqual(deal,[true,true,true]);
    await p.waitForFunction(()=>!turning&&!Spreads.pending());
    await progress(0);
    assert.equal(await p.locator('.sp-slot .cover img[src="twin-orbit-stars.webp"]').count(),3);
    assert.equal(await p.locator('.sp-slot .reveal img').count(),0);
    assert.ok(await p.locator(next).isHidden());
    let saved;
    for(const [n,i] of [2,0,1].entries()){
      await draw(slot(i)+'.is-down',slot(i)+'.is-up');
      saved=await progress(n+1);
      assert.equal(await p.locator('.sp-slot.is-down').count(),2-n);
    }
    assert.ok(await p.locator(next).isHidden());
    await draw('[data-do="sp-add"]','.sp-board .sp-extra');
    assert.equal(await p.locator('dialog[open]').count(),0);
    assert.ok(await p.locator('.sp-extra .sp-card').evaluate(el=>Math.abs(new DOMMatrix(getComputedStyle(el).transform).b)>.05));
    assert.equal(await p.locator('.sp-extra').count(),1);
    assert.deepEqual(await progress(3),saved);
    await click('sp-history');await click('sp-open');
    assert.deepEqual(await progress(3),saved);
    await tap('#nav [data-do="day"]');
    assert.equal(await p.getAttribute(face,'alt'),daily);
    await clean();

    await emptyDay('2027-03-03');
    await click('choose');await tap('[data-id="M08"]');await click('confirm');
    await p.waitForSelector(face);await clean();
    await tap('#nav [data-do="spreads"]');
    await click('sp-new');await tap('[data-do="sp-mode"][data-kind="pick"]');
    await tap(next);await tap('[data-id="M08"]');await click('confirm');
    await p.waitForSelector(slot(0)+'.is-up');await progress(1);
    await tap('[data-do="sp-mode"][data-kind="draw"]');
    await tap(next);await p.waitForFunction(()=>!turning&&!Spreads.pending());
    assert.equal(await p.locator('.sp-slot.is-down').count(),2);
    await tap(slot(1));await p.waitForSelector('.draw-ritual');expected++;
    await p.emulateMedia({reducedMotion:'reduce'});
    await p.waitForSelector(slot(1)+'.is-up');await progress(2);
    await tap(slot(2));await p.waitForSelector(slot(2)+'.is-up');await progress(3);
    await emptyDay('2027-03-02');
    await tap(back);await p.waitForSelector(face);await clean();
    assert.deepEqual(errors,[]);
    console.log(mobile?'Phone':'Desktop','daily and spread draw effects, replay, manual and reduced motion passed');
  }finally{await ctx.close()}
}
(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{for(const mobile of [false,true])await check(browser,mobile)}
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
