// Exercise both screen sizes with a fresh Pages origin. No network or real diary.
'use strict';
const assert=require('node:assert/strict'), path=require('node:path');
const {chromium,webkit,devices}=require('playwright');
const web=path.resolve(__dirname,'../web'),url='https://review.github.io/morning-wind-tarot/';
const html=require('../tools/build-page.cjs')(web).replace(/window\.MW_CLOUD = [^;]*;/,
  'window.MW_CLOUD = {url:"https://abcdefghijklmnopqrst.supabase.co",key:"sb_publishable_123456789012345678901234567890"};');
async function check(browser,mobile){
  const ctx=await browser.newContext({...(mobile?devices['iPhone 15 Pro']:{viewport:{width:1280,height:870}}),
    timezoneId:'Asia/Shanghai',locale:'zh-CN',reducedMotion:'reduce',serviceWorkers:'block'});
  await ctx.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.pathname==='/auth/v1/settings')return r.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{external:{github:true}}});
    if(!u.href.startsWith(url))return r.abort();
    const file=u.pathname.slice(new URL(url).pathname.length);
    return file?r.fulfill({path:path.join(web,file)}):r.fulfill({contentType:'text/html',body:html});
  });
  const p=await ctx.newPage(),errors=[];
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  const tap=s=>p.locator(s)[mobile?'tap':'click']();
  const click=doWhat=>tap('[data-do="'+doWhat+'"]');
  const checkFit=async()=>assert.deepEqual(await p.evaluate(()=>[...document.querySelectorAll(
    'html,.journal,.datebar,.intro,.verdict,.markers,.review-tabs,.personal,.pick-foot,.settings')]
    .filter(e=>e.clientWidth+2<e.scrollWidth).map(e=>e.className)),[]);
  await p.clock.setFixedTime(new Date('2027-03-04T07:20:00+08:00'));
  await p.goto(url+'?v=48');
  const cover='.desk.day-cover .big-card[data-do="day-detail"]';
  await p.waitForSelector('.desk.day-cover .big-card.back[data-do="draw"]');
  await click('recoverDay');
  await p.waitForSelector('.mw-recover');
  await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.sent=text}}));
  await click('cloud-copy');
  assert.equal(await p.evaluate(()=>window.sent),url+'#sync/2027-03-04');
  await click('close');
  await click('choose');
  const command=()=>p.locator('[data-do=confirm]').innerText();
  await p.fill('#findCard','逆位月亮');
  assert.equal(await command(),'记录月亮 · 逆位');
  await p.fill('#findCard','星星');
  assert.equal(await command(),'记录星星 · 正位');
  await tap('[data-do="orient"][data-rev="1"]');
  await p.fill('#findCard','力量');
  assert.equal(await command(),'记录力量 · 逆位');
  await checkFit();
  await click('confirm');
  await p.waitForSelector('.day-cover #status');
  await tap(cover);
  await p.waitForSelector('.desk.day-compact #events');
  await click('am');
  await p.fill('#morning','这份期待 <先停下来> 再判断');
  await click('pm');
  assert.equal(await p.locator('.morning-quote span').textContent(),'这份期待 <先停下来> 再判断');
  await p.fill('#events','写下发生的事');
  await p.fill('#reflection','不一定相符');
  await tap('[data-value="miss"]');
  await click('pin');
  await click('save');
  await p.waitForFunction(()=>!busy&&!dirty());
  await p.reload();await p.waitForSelector(cover);
  await tap('.day-cover .primary[data-do="day-detail"]');
  await p.waitForSelector('.day-compact #events');
  assert.equal(await p.inputValue('#events'),'写下发生的事');
  assert.equal(await p.inputValue('#reflection'),'不一定相符');
  assert.equal(await p.getAttribute('[data-value="miss"]','aria-pressed'),'true');
  assert.equal(await p.getAttribute('[data-do="pin"]','aria-pressed'),'true');
  await p.waitForSelector('.big-card');
  await checkFit();
  if(mobile){
    assert.ok((await p.locator('.big-card').boundingBox()).width<=60);
    await click('day-cover');await p.waitForSelector(cover);
    assert.ok((await p.locator('.big-card').boundingBox()).width>90);
    await tap(cover);await p.waitForSelector('.day-compact #events');
  }
  await click('personal');
  const state=()=>p.evaluate(()=>api('state'));
  const save=p.locator('[data-do="personal-save"]');
  const expectSave=async(text,disabled)=>{
    await save.filter({hasText:text}).waitFor();
    assert.equal(await save.isDisabled(),disabled,text);
    assert.equal(await save.getAttribute('aria-busy'),String(text==='保存中…'));
    if(text==='已保存')assert.ok(await save.locator('svg').isVisible());
  };
  await expectSave('保存牌意',true);
  // Hold only the first write so the busy and retry states are deterministic.
  await p.evaluate(()=>{
    const original=window.api;
    window.api=(key,method,body)=>{
      if(key!=='insights/M08-1'||method!=='PUT')return original(key,method,body);
      window.api=original;
      return new Promise((_,reject)=>{window.failNote=()=>reject(Error('模拟保存失败'))});
    };
  });
  await p.fill('#my-keywords','关键、短语');
  await expectSave('保存牌意',false);
  const paint=()=>save.evaluate(b=>getComputedStyle(b).backgroundImage);
  const ready=await paint();
  assert.match(ready,/gradient/);
  await click('personal-save');await expectSave('保存中…',true);
  await p.evaluate(()=>window.failNote());
  await expectSave('重新保存',false);
  await click('personal-save');await expectSave('已保存',true);
  assert.notEqual(await paint(),ready);
  const keywordsOnly=(await state()).insights['M08-1'];
  assert.deepEqual([keywordsOnly.summary,keywordsOnly.keywords],['','关键、短语']);
  await p.fill('#my-summary','我的逆位理解');
  await expectSave('保存牌意',false);
  assert.equal(await paint(),ready);
  await expectSave('已保存',true); // Debounced write, no click or modal change.
  assert.equal((await state()).insights['M08-1'].summary,'我的逆位理解');
  await tap('[data-do="personal-filter"][data-key="miss"]');
  assert.equal(await p.locator('.personal .record').count(),1);
  await tap('[data-do="personal-side"][data-rev="0"]');
  await p.waitForFunction(()=>document.querySelector('#my-summary').value==='');
  assert.equal(await p.locator('.personal .record').count(),0);
  await p.fill('#my-summary','我的正位理解');
  await click('close');
  await p.waitForSelector('#modal',{state:'hidden'});
  const saved=await state();
  assert.equal(saved.insights['M08-0'].summary,'我的正位理解');
  assert.equal(saved.insights['M08-1'].summary,'我的逆位理解');
  assert.equal(saved.entries['2027-03-04'].verdict,'miss');
  await click('library');
  await tap('[data-id="M08"]');await tap('.note-link');
  assert.equal(await p.inputValue('#my-summary'),'我的逆位理解');
  await checkFit();
  // Race another local write. Closing cannot discard or overwrite either version.
  await p.evaluate(async()=>api('insights/M08-1','PUT',{...insights['M08-1'],summary:'另一个标签'}));
  await p.fill('#my-summary','未写入的版本');
  await click('close');
  await p.waitForSelector('#note-conflict h3');
  await expectSave('待核对',true);
  assert.equal((await state()).insights['M08-1'].summary,'另一个标签');
  assert.equal(await p.inputValue('#my-summary'),'未写入的版本');
  await click('personal-other');
  await expectSave('已保存',true);
  await click('personal-back');
  await p.waitForSelector('.details');
  await click('close');
  await click('history');
  await p.fill('#findText','先停下来');
  await tap('#timeline .record');
  await p.waitForSelector('.day-compact #events');
  assert.equal(new URL(p.url()).hash,'#2027-03-04');
  await p.reload();await p.waitForSelector('.day-compact #events');
  await tap('[data-value="miss"]');
  await click('pin');
  await click('editMorning');
  await p.fill('#morning','');
  await click('save');await p.waitForFunction(()=>!busy&&!dirty());
  const row=(await state()).entries['2027-03-04'];
  assert.deepEqual([row.verdict,row.morning,row.pinned],[undefined,undefined,undefined]);
  assert.equal(row.events,'写下发生的事');
  assert.equal(row.reflection,'不一定相符');
  assert.deepEqual(errors,[]);
  await ctx.close();
  console.log((mobile?'Phone':'Desktop')+' recovery, direction, morning/evening, pin, personal meanings, conflict and optional field removal passed');
}
(async()=>{
  const b=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{await check(b,false);await check(b,true)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
