// Exercise the bundled site with an empty local store. No live requests, accounts or diary.
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium,webkit,devices}=require('playwright');
const web=path.resolve(__dirname,'../web'),home='https://visual.github.io/morning-wind-tarot/';
const html=require('../tools/build-page.cjs')(web).replace(/window\.MW_CLOUD = [^;]*;/,'window.MW_CLOUD = null;');
const at=time=>new Date('2027-03-04T'+time+':00+08:00');

async function check(browser,mobile,theme){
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
    p.setDefaultTimeout(6000);
    p.on('pageerror',e=>errors.push(e.message));
    const tap=s=>p.locator(s)[mobile?'tap':'click']();
    const click=action=>tap('[data-do="'+action+'"]');
    const cover='.desk.day-cover .big-card[data-do="day-detail"]';
    const back='.desk.day-cover .big-card.back[data-do="draw"]';
    const fit=async()=>assert.deepEqual(await p.evaluate(()=>[...document.querySelectorAll(
      'html,.day-cover,.cover-actions,.journal,.datebar,.intro,.review-tabs,.verdict,.markers,.index,.filters,#grid')]
      .filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className||e.tagName)),[]);

    await p.clock.setFixedTime(at('07:20'));
    await p.goto(home);
    await p.waitForSelector(back);
    const palette=await p.evaluate(()=>Object.fromEntries(window.DECK.map(({id})=>{
      const style=document.createElement('i').style;
      style.cssText=Sky.color(id);
      const colors=['--aura','--echo'].map(k=>style.getPropertyValue(k).trim());
      return [id,colors.every(c=>CSS.supports('color',c))?colors:null];
    })));
    assert.equal(Object.keys(palette).length,78);
    assert.deepEqual(Object.keys(palette).filter(id=>!palette[id]),[]);
    await click('settings');await click(theme);await click('close');
    await fit();
    await click('choose');await tap('[data-id="M08"]');await click('confirm');
    await p.waitForSelector('.day-cover #status');
    await p.waitForSelector(cover);
    await click('library');
    await p.waitForSelector('[data-id="M08"] .in-journal');
    assert.equal(await p.locator('#grid .in-journal').count(),1);
    assert.equal(await p.locator('#grid .in-journal').textContent(),'1');
    await fit();
    await tap('#nav [data-do="day"]');await p.waitForSelector(cover);
    for(const [time,sky] of [['07:20','dawn'],['14:05','day'],['18:30','dusk'],['21:00','night']]){
      await p.clock.setFixedTime(at(time));
      await p.evaluate(()=>window.dispatchEvent(new Event('focus')));
      assert.equal(await p.getAttribute('html','data-sky'),sky,'on returning to the page');
      await p.reload();
      await p.waitForSelector('#app .desk.day-cover[data-face="M08"] .sky-card');
      assert.equal(await p.getAttribute('html','data-sky'),sky);
      assert.equal(await p.locator('html.dark').count(),Number(theme==='dark'));
      const aura=await p.locator('.desk[data-face="M08"] .sky-card').evaluate(el=>
        ['--aura','--echo'].map(k=>getComputedStyle(el).getPropertyValue(k).trim()));
      assert.deepEqual(aura,palette.M08,time);
      await fit();
      await tap(cover);
      await p.waitForSelector('.desk.day-compact #events');
      const stamp=['dawn','day'].includes(sky)?'.solar':'.lunar-mark';
      assert.ok(await p.locator('.intro .celestial-plate '+stamp).isVisible(),time);
      await fit();
      if(mobile){
        assert.ok((await p.locator('.big-card').boundingBox()).width<=60);
        await click('day-cover');
      }else await tap('#nav [data-do="day"]');
      await p.waitForSelector(cover);
      assert.ok((await p.locator(cover).boundingBox()).width>90);
      await fit();
    }

    // Observe insertions before tapping. A short-lived trail must also fail reduced motion.
    await p.evaluate(()=>new MutationObserver(changes=>{
      for(const change of changes)for(const node of change.addedNodes){
        if(node.matches?.('.star-trail')||node.querySelector?.('.star-trail'))window.sawTrail=true;
      }
    }).observe(document.body,{childList:true,subtree:true}));
    for(const [policy,date] of [['no-preference','2027-03-03'],['reduce','2027-03-02']]){
      await p.emulateMedia({reducedMotion:policy});
      await tap('#nav [data-do="history"]');
      await tap('.calendar [data-day="'+date+'"]');
      await p.waitForSelector(back);
      await p.evaluate(()=>{window.sawTrail=false});
      await tap(back);
      if(policy!=='reduce')await p.waitForFunction(()=>window.sawTrail);
      await p.waitForSelector(cover+' .art');
      await p.waitForSelector('.star-trail',{state:'detached'});
      assert.equal(await p.evaluate(()=>window.sawTrail),policy!=='reduce');
      await fit();
    }
    assert.deepEqual(errors,[]);
    console.log(mobile?'Phone':'Desktop',theme,'sky, aura, recorded card badge, layout and motion checks passed');
  }finally{await ctx.close()}
}
(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{for(const mobile of [false,true])for(const theme of ['dark','light'])await check(browser,mobile,theme)}
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
