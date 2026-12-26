// Isolated Pages build, synthetic journal, no live accounts or external requests.
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium,webkit,devices}=require('playwright');
const web=path.resolve(__dirname,'../web'),home='https://daily-home.github.io/morning-wind-tarot/';
const html=require('../tools/build-page.cjs')(web).replace(/window\.MW_CLOUD = [^;]*;/,'window.MW_CLOUD = null;');
const today='2027-03-04',previous='2027-03-03';

async function check(browser,mobile){
  const ctx=await browser.newContext({...(mobile?devices['iPhone SE']:{viewport:{width:1280,height:800}}),
    serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
  const errors=[];
  try{
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url()),file=url.pathname.slice(new URL(home).pathname.length);
      if(!url.href.startsWith(home)||file.includes('..')||route.request().method()!=='GET'){
        errors.push('Unexpected request '+url.origin);return route.abort();
      }
      return file?route.fulfill({path:path.join(web,file)}):route.fulfill({contentType:'text/html',body:html});
    });
    const p=await ctx.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror',e=>errors.push(e.message));
    await p.clock.setFixedTime(new Date(today+'T07:20:00+08:00'));
    const tap=selector=>p.locator(selector).first()[mobile?'tap':'click']();
    const entries=()=>p.evaluate(async()=>(await browserJournal.api('state')).entries);
    const front='.big-card[data-do="day-detail"]',primary='.primary[data-do="day-detail"]';
    const back='.big-card.back[data-do="draw"]',cover=p.locator('.desk.day-cover');
    const editor=()=>p.waitForSelector('.desk.day-compact #events');
    async function firstScreen(hasCard){
      const controls=hasCard?[front,primary,'[data-do="zoom"]','#status']:[back,'.tap-hint span','[data-do="choose"]'];
      await cover.locator(controls[0]).first().waitFor();
      await p.waitForFunction(()=>!turning&&!busy);
      await cover.locator('.stage .big-card .art').first().evaluate(img=>img.decode());
      assert.equal(await cover.locator('.stage .orbit').count(),1);
      assert.equal(await p.locator('#events').isVisible(),false);
      const bounds=await p.evaluate(()=>{
        const nav=document.querySelector('#nav');
        return {right:innerWidth,bottom:getComputedStyle(nav).position==='fixed'?nav.getBoundingClientRect().top:innerHeight,
          overflow:document.documentElement.scrollWidth-innerWidth};
      });
      assert.ok(bounds.overflow<=1,'cover has horizontal overflow');
      for(const selector of controls){
        const target=cover.locator(selector).first();
        assert.ok(await target.isVisible(),selector+' should be visible on the cover');
        const {x,y,width,height}=await target.boundingBox();
        assert.ok(x>=-1&&y>=-1&&x+width<=bounds.right+1&&y+height<=bounds.bottom+1,
          selector+' clipped or covered by navigation '+JSON.stringify({x,y,width,height,bounds}));
      }
    }
    async function sameFace(row){
      const face=cover.locator(front+' .art').first();
      assert.ok((await face.getAttribute('src')).includes('/'+row.card+'.webp'));
      assert.equal(await face.evaluate(img=>img.classList.contains('reverse')),row.reversed);
    }

    await p.goto(home);await firstScreen(false);
    assert.deepEqual(await entries(),{});
    if(mobile)await tap(back);
    else{
      await tap('[data-do="choose"]');await p.fill('#findCard','逆位月亮');
      await tap('[data-do="confirm"]');
    }
    await firstScreen(true);
    const drawn=await entries(),row=drawn[today];
    assert.deepEqual(Object.keys(drawn),[today]);
    if(!mobile)assert.deepEqual([row.card,row.reversed],['M18',true]);
    await sameFace(row);
    await tap('.day-cover [data-do="zoom"]');await p.waitForSelector('dialog.zoom[open]');
    await tap('[data-do="close"]');await p.waitForSelector('dialog',{state:'hidden'});
    assert.ok(await cover.isVisible());
    assert.deepEqual(await entries(),drawn,'zoom must not redraw the card');

    // Leave immediately, before the text debounce. Both exits must flush to the same day.
    await tap(front);await editor();
    assert.ok(await p.locator('[data-do="detail"]').isVisible());
    if(!await p.locator('#morning').isVisible())await tap('[data-do="am"]');
    await p.fill('#morning','先静下来');await p.fill('#events','午后收到回信');
    await tap('[data-do="day-cover"]');await firstScreen(true);
    const written=(await entries())[today];
    assert.deepEqual([written.morning,written.events],['先静下来','午后收到回信']);
    await tap(primary);await editor();
    assert.equal(await p.inputValue('#morning'),written.morning);
    assert.equal(await p.inputValue('#events'),written.events);
    await p.fill('#reflection','与第一印象有呼应');
    await p.goBack();await firstScreen(true);
    const saved=await entries();
    assert.deepEqual(Object.keys(saved),[today]);
    assert.deepEqual([saved[today].card,saved[today].reversed,saved[today].morning,saved[today].events,saved[today].reflection],
      [row.card,row.reversed,written.morning,written.events,'与第一印象有呼应']);
    await p.goForward();await editor();
    assert.equal(await p.inputValue('#reflection'),saved[today].reflection);
    await p.reload();await firstScreen(true);await sameFace(row);
    assert.deepEqual(await entries(),saved,'reloading the cover must not create a revision');

    const older=await p.evaluate(date=>browserJournal.api('entries/'+date,'PUT',{
      rev:0,card:'M08',reversed:false,events:'昨天的记录',reflection:'昨天的解读'
    }),previous);
    await p.goto(home+'?history=1#'+previous);await editor();
    assert.equal(await p.inputValue('#events'),older.events);
    await tap('[data-do="day-cover"]');await firstScreen(true);await sameFace(older);
    await tap('#nav [data-do="day"]');await firstScreen(true);await sameFace(row);
    await tap('.datebar [data-do="prev"]');await firstScreen(true);await sameFace(older);
    await tap('.datebar [data-do="next"]');await firstScreen(true);await sameFace(row);
    assert.deepEqual(await entries(),{...saved,[previous]:older});
    assert.deepEqual(errors,[]);
    console.log(mobile?'Phone draw':'Desktop physical card','cover, zoom, details, both exits, reload and dated link passed');
  }finally{await ctx.close()}
}

(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try{await check(browser,true);await check(browser,false)}finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
