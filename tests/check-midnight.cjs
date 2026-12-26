// Isolated mobile contexts, simulated local time and no traffic to Pages or Auth.
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium,webkit,devices}=require('playwright');
const web=path.resolve(__dirname,'../web');
const html=require('../tools/build-page.cjs')(web).replace(/window\.MW_CLOUD = [^;]*;/,'window.MW_CLOUD = null;');
const home='https://mw-midnight.github.io/morning-wind-tarot/';
const first='2026-12-26',second='2026-12-27',end='2026-12-31',next='2027-01-01';
const stamp=(date,time)=>new Date(date+'T'+time+'+08:00');
const back='.desk.day-cover .big-card.back[data-do=draw]';
const face='.desk.day-cover .big-card[data-do=day-detail]';

async function check(browser,start,fn,hash=''){
  const ctx=await browser.newContext({...devices['iPhone 15 Pro'],serviceWorkers:'block',
    locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
  try{
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(!url.href.startsWith(home))return route.abort();
      const file=url.pathname.slice(new URL(home).pathname.length);
      return file?route.fulfill({path:path.join(web,file)}):route.fulfill({contentType:'text/html',body:html});
    });
    const p=await ctx.newPage(),errors=[];
    p.setDefaultTimeout(8000);
    p.on('pageerror',e=>errors.push(e.message));
    await p.clock.setFixedTime(stamp(start,'23:57:00'));
    await p.goto(home+hash,{waitUntil:'domcontentloaded'});
    await p.waitForSelector('#nav button');
    const tap=selector=>p.locator(selector).first().tap();
    const jump=date=>p.clock.setFixedTime(stamp(date,'00:00:01'));
    const shown=()=>p.getAttribute('.datebar time','datetime');
    const rows=()=>p.evaluate(async()=>(await browserJournal.api('state')).entries);
    const refresh=async()=>{
      await p.evaluate(()=>refresh());
      await p.waitForFunction(()=>!refreshing);
    };
    const resume=async date=>{
      await jump(date);
      await p.evaluate(()=>{
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
      });
      await p.waitForFunction(()=>!refreshing);
    };
    const draw=async()=>{
      await tap(back);
      await p.waitForSelector(face);
      await p.waitForSelector('.day-cover #status');
      assert.equal(await p.locator('#events').isVisible(),false);
    };
    await fn({p,tap,jump,shown,rows,refresh,resume,draw});
    assert.deepEqual(errors,[]);
  }finally{await ctx.close()}
}

(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{
    await check(browser,first,async({p,tap,draw,shown,resume,refresh,rows})=>{
      await draw();
      const original=await rows();
      await tap('#nav [data-do=history]');
      await resume(second);
      assert.equal(await p.getAttribute('.calendar .is-today','data-day'),second);
      assert.equal(await p.isDisabled('[data-day="'+second+'"]'),false);
      assert.equal(await p.isDisabled('[data-day="2026-12-28"]'),true);
      await tap('.calendar [data-day="'+first+'"].recorded');
      await refresh();
      assert.equal(await shown(),first);
      assert.equal(new URL(p.url()).hash,'#'+first);
      await p.waitForSelector('.day-compact #events');
      assert.equal(await p.locator('.big-card:not(.back)').count(),1);
      assert.deepEqual(await rows(),original);
      await tap('#nav [data-do=history]');
      await tap('.calendar [data-day="'+second+'"]');
      await resume(end);
      assert.equal(await shown(),second,'an explicit selection stays pinned even when initially today');
      assert.equal(await p.isEnabled('[data-do=next]'),true);
      await tap('.datebar [data-do=today]');
      await resume(next);
      assert.equal(await shown(),next);
      assert.equal(await p.isDisabled('[data-do=next]'),true);
    });
    await check(browser,end,async({p,tap,resume,refresh})=>{
      await tap('#nav [data-do=history]');
      await p.fill('#findText','月亮');
      await resume(next);
      assert.equal(await p.innerText('#visible-month'),'2027年1月');
      assert.equal(await p.inputValue('#findText'),'月亮');
      assert.equal(await p.getAttribute('.calendar .is-today','data-day'),next);
      assert.equal(await p.isDisabled('[data-do=nextMonth]'),true);
      await tap('[data-do=prevMonth]');
      await resume('2027-02-01');
      assert.equal(await p.innerText('#visible-month'),'2026年12月','do not move an earlier month');
      await p.evaluate(()=>browserJournal.api('entries/2026-12-26','PUT',{
        rev:0,card:'M18',reversed:true,events:'',reflection:''
      }));
      await refresh();
      await p.waitForSelector('.calendar .recorded[data-day="2026-12-26"] img.reverse');
    });
    await check(browser,first,async({p,tap,shown,resume,rows,refresh})=>{
      await p.waitForSelector(back);
      await p.waitForSelector('.day-cover .tap-hint span');
      await tap('[data-do=choose]');
      await tap('[data-id=M18]');
      await resume(second);
      await tap('[data-do=confirm]');
      await p.waitForSelector(face);
      await p.waitForFunction(()=>!busy&&!!document.querySelector('.day-cover #status'));
      await refresh();
      assert.equal(await shown(),first);
      assert.equal((await rows())[first].card,'M18');
      assert.equal((await rows())[second],undefined);
    });
    await check(browser,first,async({p,draw,shown,resume,tap,refresh,rows})=>{
      await draw();
      await tap('[data-do=day-detail]');
      await p.waitForSelector('.day-compact #events');
      await p.fill('#events','跨日编辑中的文字');
      await resume(second);
      assert.equal(await shown(),first);
      assert.equal(await p.inputValue('#events'),'跨日编辑中的文字');
      await tap('[data-do=save]');
      await refresh();
      assert.equal((await rows())[first].events,'跨日编辑中的文字');
      assert.equal(await shown(),first);
    });
    await check(browser,first,async({jump,draw,rows,shown,refresh})=>{
      await jump(second); // One tap before the first foreground poll.
      await draw();
      await refresh();
      assert.equal(await shown(),second);
      assert.deepEqual(Object.keys(await rows()),[second]);
    });
    await check(browser,first,async({shown,resume})=>{
      assert.equal(await shown(),first,'a future hash cannot select tomorrow');
      await resume(second);
      assert.equal(await shown(),second);
    },'#'+second);
    await check(browser,first,async({shown,resume})=>{
      await resume(second);
      assert.equal(await shown(),first,'an explicit calendar link stays on the requested date');
    },'#'+first);
    await check(browser,end,async({p,tap,resume})=>{
      await tap('#nav [data-do=library]');
      await resume(next);
      await tap('#nav [data-do=history]');
      assert.equal(await p.innerText('#visible-month'),'2027年1月');
      assert.equal(await p.getAttribute('.calendar .is-today','data-day'),next);
    });
    await check(browser,first,async({p,tap,draw,shown,jump,rows})=>{
      await draw();
      const original=await rows();
      await jump(second);
      await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
      await p.waitForFunction(()=>!refreshing);
      assert.equal(await shown(),second);
      await p.waitForSelector(back);
      await tap('.datebar [data-do=prev]');
      assert.equal(await shown(),first);
      assert.equal(await p.locator('.big-card:not(.back)').count(),1);
      assert.deepEqual(await rows(),original);
    });
    console.log('Midnight, year boundary, date links, editing and redraw checks passed');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
