// Temporary browser storage only. Serve the built page and all artwork locally.
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium,webkit,devices}=require('playwright');
const web=path.resolve(__dirname,'../web'),base='https://practice-test.github.io/morning-wind-tarot/';
const html=require('../tools/build-page.cjs')(web).replace(/window\.MW_CLOUD = [^;]*;/,'window.MW_CLOUD = null;');

async function check(browser,mobile){
  const ctx=await browser.newContext({...(mobile?devices['iPhone 15 Pro']:{viewport:{width:1280,height:860}}),
    locale:'zh-CN',serviceWorkers:'block',reducedMotion:'no-preference'});
  try{
    await ctx.route('**/*',r=>{
      const url=new URL(r.request().url());
      if(!url.href.startsWith(base))return r.abort();
      const file=url.pathname.slice(new URL(base).pathname.length);
      return file?r.fulfill({path:path.join(web,file)}):r.fulfill({contentType:'text/html',body:html});
    });
    const p=await ctx.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(7000);
    const tap=action=>p.locator('[data-do="'+action+'"]')[mobile?'tap':'click']();
    const state=()=>p.evaluate(()=>api('state'));
    const fit=()=>p.evaluate(()=>[...document.querySelectorAll('html,.practice,.practice .modal-scroll,.practice-panel')]
      .every(el=>el.scrollWidth<=el.clientWidth+1));
    const face=p.locator('.practice-face img'),tags=p.locator('.practice-tags span'),symbol=p.locator('.practice-symbols p');
    const hidden=async()=>{
      assert.equal(await symbol.isVisible(),false);
      assert.equal(await symbol.textContent(),'');
      assert.equal(await tags.count(),0);
      assert.equal(await p.locator('[data-do=practice-show]').isVisible(),true);
    };
    await p.goto(base+'#library');
    await p.waitForSelector('[data-do=practice]');
    await p.fill('#findCard','愚者');
    const before=await state();
    await tap('practice');
    assert.equal(await face.isVisible(),true,'opening the practice must deal the first card');
    assert.equal(await p.locator('.practice :is(.mw-pack,[data-do=practice-start],[data-do=practice-shuffle])').count(),0);
    assert.equal(await p.innerText('.practice-count'),'1 / 78');
    await tap('practice-next');
    assert.equal(await p.innerText('.practice-count'),'2 / 78');
    await tap('close');
    await p.waitForSelector('dialog',{state:'hidden'});
    // Keep the random card order, but deal known directions to catch a sticky
    // manual switch, a forced upright first draw, or a forced alternation.
    await p.evaluate(()=>{
      const draw=drawFromDeck;
      let index=0;
      drawFromDeck=pool=>({...draw(pool),reversed:index++%3===0});
    });
    await tap('practice');
    await p.waitForFunction(()=>document.querySelector('.practice-face img').naturalWidth>256);
    assert.equal(await p.innerText('.practice-count'),'1 / 78');
    // Before the redesign, the 393×659 mobile viewport showed a 135px card.
    assert.ok(await face.evaluate(el=>el.clientWidth)>(mobile?135:215),'the artwork should be larger');
    assert.equal(await tags.first().isVisible(),true);
    assert.equal(await symbol.isVisible(),true);
    assert.equal(await fit(),true);
    const width=await face.evaluate(el=>el.clientWidth),alt=await face.getAttribute('alt');
    await tap('practice-zoom');
    assert.ok(await face.evaluate(el=>el.clientWidth)>width);
    assert.equal(await symbol.isVisible(),false);
    await tap('practice-zoom');
    assert.equal(await face.getAttribute('alt'),alt);
    assert.equal(await p.innerText('.practice-count'),'1 / 78');
    assert.equal(await symbol.isVisible(),true);
    await p.emulateMedia({reducedMotion:'reduce'});
    const checks=await p.evaluate(()=>{
      const get=s=>document.querySelector('.practice '+s);
      const checkReading=(id,r)=>{
        const shown=[...get('.practice-tags').querySelectorAll('span')].map(el=>el.textContent);
        const {tags,symbol}=MEANINGS[id][r];
        if(!shown.length||JSON.stringify(shown)!==JSON.stringify(tags))throw Error(id+' keywords '+r);
        if(get('.practice-symbols p').textContent!==symbol)throw Error(id+' symbolism '+r);
      };
      const seen=[];
      for(let i=0;i<78;i++){
        const image=get('.practice-face img');
        const id=image.src.match(/([MCWSP]\d\d)\.webp/)[1];
        seen.push(id);
        if(get('.practice-card h3').textContent!==card[id].title)throw Error(id);
        const rev=i%3===0;
        if(image.classList.contains('reverse')!==rev||
          get('[data-do=practice-side][aria-pressed=true]').dataset.rev!==String(+rev))
          throw Error(id+' did not use the dealt orientation');
        checkReading(id,+rev);
        for(const r of [0,1]){
          get('[data-rev="'+r+'"]').click();
          if(image.classList.contains('reverse')!==!!r)throw Error(id+' orientation '+r);
          checkReading(id,r);
        }
        if(i<77)get('[data-do=practice-next]').click();
      }
      return new Set(seen).size;
    });
    assert.equal(checks,78);
    assert.equal(await p.innerText('.practice-count'),'78 / 78');
    assert.match(await p.innerText('[data-do=practice-next]'),/再练一轮/);
    await p.locator('[data-do=practice-side][data-rev="0"]').click();
    await tap('practice-recall');
    await hidden();
    await tap('practice-next');
    assert.equal(await p.innerText('.practice-count'),'1 / 78');
    assert.equal(await p.locator('.practice-face img.reverse').count(),1);
    await hidden();
    await tap('practice-show');
    assert.equal(await tags.first().isVisible(),true);
    assert.ok((await symbol.innerText()).length);
    await tap('practice-next');
    assert.equal(await p.locator('.practice-face img.reverse').count(),0);
    await hidden();
    if(mobile){
      await p.setViewportSize({width:320,height:568});
      await tap('practice-show');
      assert.equal(await fit(),true);
    }
    await tap('close');
    await p.waitForSelector('dialog',{state:'hidden'});
    assert.equal(await p.inputValue('#findCard'),'愚者');
    assert.deepEqual(await state(),before,'practice is read-only');
    assert.deepEqual(errors,[]);
    console.log((mobile?'Mobile':'Desktop')+' practice: direct open, larger art, 78 cards, 156 keyword sets and symbols, recall, restart, filters and unchanged records passed');
  }finally{await ctx.close()}
}

(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{await check(browser,false);await check(browser,true)}
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
