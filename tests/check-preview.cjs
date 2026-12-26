// Simulate the shipped page, without any live accounts or journal data.
'use strict';
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict'),path=require('node:path');
const web=path.resolve(__dirname,'../web'),html=require('../tools/build-page.cjs')(web);
const home='https://cyslay.github.io/morning-wind-tarot/';
(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{
    const ctx=await browser.newContext({viewport:{width:390,height:695},serviceWorkers:'block'});
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url()),file=url.pathname.slice(new URL(home).pathname.length);
      if(!url.href.startsWith(home)||file.includes('..'))return route.abort();
      return file?route.fulfill({path:path.join(web,file)}):route.fulfill({contentType:'text/html',body:html});
    });
    const p=await ctx.newPage(),errors=[];
    p.setDefaultTimeout(6000);
    p.on('pageerror',e=>errors.push(e.message));
    const click=(action,i=0)=>p.locator('[data-do="'+action+'"]').nth(i).click();
    const press=key=>p.keyboard.press(key);
    const state=()=>p.evaluate(()=>api('state'));
    const check=async(title,position)=>{
      assert.equal(await p.textContent('#dialogTitle'),title);
      assert.equal(await p.textContent('.zoom-position'),position);
      assert.equal(await p.getAttribute('.zoom-image img','alt'),title.replace(' · ',' '));
    };
    const drag=async(dx,dy=0)=>{
      const rect=await p.locator('.zoom-image').boundingBox();
      const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
      await p.mouse.move(x,y);await p.mouse.down();
      await p.mouse.move(x+dx,y+dy,{steps:5});await p.mouse.up();
    };
    await p.goto(home+'#library');
    await click('info');await click('inspectZoom');
    await check('愚者 · 正位','1 / 78');
    await drag(-105);await check('魔术师 · 正位','2 / 78');
    await drag(8,95);await drag(20);await check('魔术师 · 正位','2 / 78');
    await drag(110);await check('愚者 · 正位','1 / 78');
    await press('ArrowLeft');await check('星币国王 · 正位','78 / 78');
    await press('ArrowRight');await click('zoomNext');await click('turnZoom');
    await check('魔术师 · 逆位','2 / 78');
    await press('Escape');await p.waitForSelector('.details');
    assert.ok((await p.textContent('#dialogTitle')).includes('魔术师'));
    await click('close');
    await p.emulateMedia({reducedMotion:'reduce'});
    await click('group',1);await click('info',21);await click('inspectZoom');
    await check('世界 · 正位','22 / 22');await click('zoomNext');
    await check('愚者 · 正位','1 / 22');await click('close');await click('close');
    await p.fill('#findCard','逆位月亮');await click('info');await click('inspectZoom');
    await press('ArrowRight');await drag(-99);
    assert.equal(await p.textContent('#dialogTitle'),'月亮 · 逆位');
    assert.equal(await p.locator('.zoom-foot .round').count(),0);
    await click('close');await click('close');

    await click('day');await p.waitForSelector('.desk.day-cover .big-card.back');
    await click('choose');await p.fill('#findCard','逆位太阳');await click('confirm');
    await p.waitForSelector('.desk.day-cover .big-card[data-do="day-detail"]');
    await p.waitForFunction(()=>!busy&&!dirty());
    const before=await state();
    await click('zoom');await check('太阳 · 逆位','20 / 78');
    await click('turnZoom');await drag(-105);
    await check('审判 · 正位','21 / 78');await click('close');
    assert.equal(await p.getAttribute('.day-cover .big-card img','alt'),'太阳 逆位');
    await click('day-detail');await p.waitForSelector('.desk.day-compact #events');
    await click('detail');await click('inspectZoom');await click('zoomPrev');await click('close');
    assert.ok((await p.textContent('#dialogTitle')).includes('太阳'));
    await click('close');assert.deepEqual(await state(),before);

    await click('spreads');await click('sp-new');await click('sp-mode',1);
    for(const [slot,name] of [[0,'星星正位'],[2,'逆位世界']]){
      await click('sp-slot',slot);await p.fill('#findCard',name);await click('confirm');
      await p.waitForFunction(()=>!Spreads.pending());
    }
    const spread=await state();
    await click('sp-slot');await click('inspectZoom');await drag(-113);
    await check('世界 · 逆位','2 / 2');await click('turnZoom');await click('close');
    assert.ok((await p.textContent('#dialogTitle')).includes('世界未来趋势'));
    assert.equal(await p.getAttribute('.preview img','alt'),'世界 逆位');
    await click('close');assert.deepEqual(await state(),spread);
    assert.deepEqual(errors,[]);
    console.log('Preview drag, tap, keyboard, wrap, filters, daily and spread isolation passed');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
