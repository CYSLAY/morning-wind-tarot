// Fresh, intercepted Pages origin. Only synthetic entries are written to this isolated test store.
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium,webkit,devices}=require('playwright');
const web=path.resolve(__dirname,'../web');
const html=require('../tools/build-page.cjs')(web).replace(/window\.MW_CLOUD = [^;]*;/,'window.MW_CLOUD = null;');
const home='https://mw-recap.github.io/morning-wind-tarot/';
const jan=i=>'2027-01-'+String(i).padStart(2,'0');
const dec='2026-12-30';

async function run(browser,mobile){
  const context=await browser.newContext({
    ...(mobile?devices['iPhone 15 Pro']:{viewport:{width:1360,height:920}}),
    timezoneId:'Asia/Shanghai',locale:'zh-CN',reducedMotion:'reduce',serviceWorkers:'block'
  });
  try{
    await context.route('**/*',r=>{
      const url=new URL(r.request().url());
      if(!url.href.startsWith(home))return r.abort();
      const file=url.pathname.slice(new URL(home).pathname.length);
      return file?r.fulfill({path:path.join(web,file)}):r.fulfill({contentType:'text/html',body:html});
    });
    const p=await context.newPage(),errors=[];
    const click=selector=>p.locator(selector)[mobile?'tap':'click']();
    const dates=selector=>p.locator(selector+' .record').evaluateAll(all=>all.map(b=>b.dataset.day));
    const snap=async label=>{
      if(process.env.RECAP_DIR)await p.screenshot({path:path.join(process.env.RECAP_DIR,(mobile?'phone-':'pc-')+label+'.png'),scale:'css'});
    };
    const fits=async()=>assert.deepEqual(await p.evaluate(()=>
      [...document.querySelectorAll('html,.history,.review-legend,.review-filters,.recap,.recap .modal-top,.recap-bar')]
        .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)),[]);
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(5000);
    await p.clock.setFixedTime(new Date('2027-01-25T12:30:00+08:00'));
    await p.goto(home+'#history');
    await p.waitForSelector('.recap-open');
    await click('.recap-open');
    await p.waitForSelector('.recap-empty');
    assert.ok(await p.isDisabled('[data-metric=days]'));
    assert.ok(await p.isDisabled('[data-do=recap-next]'));
    await click('#modal [data-do=close]');
    const fixture=[
      [jan(1),'M18',{reversed:true}],
      [jan(2),'W01',{morning:'出发之前'}],
      [jan(3),'C03',{events:'一起庆祝'}],
      [jan(4),'S03',{reflection:'以前的理解',pinned:true}],
      [jan(5),'W01',{reversed:true,verdict:'match'}],
      [jan(6),'P02',{verdict:'unclear'}],
      [jan(7),'M18',{reversed:true,verdict:'miss',events:'新的消息'}],
      [dec,'M00',{pinned:true,events:'消息',reflection:'确认了细节'}]
    ];
    const original=await p.evaluate(async data=>{
      for(let d=1;d<=31;d++)data.push(['2026-10-'+pad(d),deck[d-1].id,{verdict:'match'}]);
      for(const [date,card,props] of data){
        await browserJournal.api('entries/'+date,'PUT',{card,reversed:false,rev:0,events:'',reflection:'',...props});
      }
      return (await browserJournal.api('state')).entries;
    },fixture);
    await p.reload();
    await p.waitForSelector('.calendar .recorded');
    await p.waitForFunction(()=>[...document.querySelectorAll('.calendar img')].every(img=>img.naturalWidth>0));
    await fits();
    await snap('calendar');
    for(const [key,days] of Object.entries({drawn:[1],reading:[3,2],check:[4],done:[7,6,5]})){
      assert.equal(await p.locator('.day-art .status-'+key).count(),days.length);
      await click('[data-filter="'+key+'"]');
      assert.deepEqual(await dates('#timeline'),days.map(jan));
    }
    assert.equal(await p.locator('#pending-count').textContent(),'5');
    await click('[data-filter=pending]');
    assert.deepEqual(await dates('#timeline'),[jan(4),jan(3),jan(2),jan(1),dec]);
    await p.fill('#findText','出发之前');
    assert.deepEqual(await dates('#timeline'),[jan(2)]);
    await p.fill('#findText','消息');
    assert.deepEqual(await dates('#timeline'),[dec]);
    await p.fill('#findText','');
    await click('[data-filter=pinned]');
    assert.deepEqual(await dates('#timeline'),[jan(4),dec]);
    await click('[data-filter=all]');
    await p.fill('#findText','月亮逆位');
    assert.deepEqual(await dates('#timeline'),[jan(7),jan(1)]);
    await click('.recap-open');
    await fits();
    await snap('summary');
    assert.equal(await p.locator('.recap-nav time').getAttribute('datetime'),'2027-01');
    assert.equal(await p.locator('.recap-card').count(),2);
    assert.equal(await p.locator('.recap-bar').count(),7);
    assert.equal(await p.locator('[data-metric=upright] small').innerText(),'57.1%');
    assert.equal(await p.locator('[data-metric="大阿卡纳"] small').innerText(),'28.6%');
    assert.ok((await p.innerText('#recap-summary')).includes('牌意图鉴'));
    for(const [key,days] of Object.entries({
      days:[7,6,5,4,3,2,1],verified:[7,6,5],pending:[4,3,2,1],match:[5],unclear:[6],miss:[7],
      'card-M18':[7,1],'card-W01':[5,2],'tag-迷雾渐散':[7,1],upright:[6,4,3,2],reversed:[7,5,1],
      大阿卡纳:[7,1],权杖:[5,2],圣杯:[3],宝剑:[4],星币:[6]
    })){
      await click('[data-metric="'+key+'"]');
      assert.deepEqual(await dates('#recap-detail'),days.map(jan),key);
      if(key==='days')await snap('detail');
      await click('[data-do=recap-back]');
      assert.equal(await p.evaluate(()=>document.activeElement.dataset.metric),key);
    }
    await p.evaluate(()=>theme('light'));
    for(const width of mobile?[320,375,430]:[700,901,1200]){
      await p.setViewportSize({width,height:800});
      await fits();
      if(width===320||width===1200)await snap('light');
    }
    await click('[data-do=recap-prev]');
    assert.equal(await p.getAttribute('.recap-nav time','datetime'),'2026-12');
    assert.ok(await p.isDisabled('[data-metric=verified]'),'older interpretations have no inferred verdict');
    assert.equal(await p.locator('.recap-tag').count(),0);
    await click('[data-do=recap-prev]');
    await p.waitForSelector('.recap-empty');
    await click('[data-do=recap-prev]');
    await click('#recap-summary details:first-of-type summary >> nth=0');
    assert.equal(await p.locator('.recap-card:visible').count(),31);
    await fits();
    await click('[data-do=recap-next]');
    await p.waitForSelector('.recap-empty');
    await click('[data-do=recap-next]');
    await click('[data-metric=pending]');
    await click('#recap-detail .record');
    await p.waitForSelector('.datebar time[datetime="'+dec+'"]');
    assert.equal(new URL(p.url()).hash,'#'+dec);
    assert.deepEqual(await p.evaluate(async()=>(await browserJournal.api('state')).entries),original);
    assert.deepEqual(errors,[]);
    console.log(mobile?'Mobile':'Desktop','calendar, monthly drill-downs, long and empty months passed');
  }finally{await context.close()}
}
(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{await run(browser,true);await run(browser,false)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
