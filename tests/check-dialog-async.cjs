// Disposable Pages origins, with no real login, network traffic or diary data.
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium,webkit,devices}=require('playwright');
const web=path.resolve(__dirname,'../web'),url='https://dialog-test.github.io/morning-wind-tarot/';
const html=require('../tools/build-page.cjs')(web).replace(/window\.MW_CLOUD = [^;]*;/,'window.MW_CLOUD = null;');

async function check(browser,mobile){
  const ctx=await browser.newContext({...(mobile?devices['iPhone 15 Pro']:{viewport:{width:1280,height:870}}),
    locale:'zh-CN',reducedMotion:'reduce',serviceWorkers:'block'});
  try{
    await ctx.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(!u.href.startsWith(url))return route.abort();
      const file=u.pathname.slice(new URL(url).pathname.length);
      return file?route.fulfill({path:path.join(web,file)}):route.fulfill({contentType:'text/html',body:html});
    });
    const p=await ctx.newPage(),errors=[];
    p.setDefaultTimeout(6000);
    p.on('pageerror',e=>errors.push(e.message));
    const tap=selector=>p.locator(selector)[mobile?'tap':'click']();
    const tapFirst=selector=>p.locator(selector).first()[mobile?'tap':'click']();
    const close=()=>tap('#modal .modal-top [data-do=close]');
    const hidden=()=>p.locator('#modal').waitFor({state:'hidden'});
    const detail=()=>tap('#app [data-do=info][data-id=M08]');
    await p.goto(url);
    await p.waitForSelector('#nav button');

    // Do not let locator.tap scroll the X into view for us. Hit its outer
    // edge in viewport coordinates after scrolling the actual content.
    if(mobile)await p.setViewportSize({width:375,height:667});
    async function closeAfterScroll(cls,back){
      const dialog='#modal.'+cls+'[open]';
      await p.waitForSelector(dialog);
      const target=await p.locator(dialog).evaluate(async d=>{
        const content=d.querySelector('.modal-scroll,.detail-body,.grid')||d;
        content.scrollTop=content.scrollHeight;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const button=d.querySelector('.modal-top [data-do=close]');
        const r=button.getBoundingClientRect(),box=d.getBoundingClientRect();
        const x=r.right-4,y=r.top+r.height/2;
        return {x,y,right:box.right-r.right,w:r.width,h:r.height,hit:button.contains(document.elementFromPoint(x,y)),stack:document.elementsFromPoint(x,y).map(e=>e.tagName+'.'+e.className)};
      });
      assert.ok(target.w>=44&&target.h>=44&&target.right<=32&&target.hit,cls+' '+JSON.stringify(target));
      if(mobile)await p.touchscreen.tap(target.x,target.y);
      else await p.mouse.click(target.x,target.y);
      if(back)await p.waitForSelector('#modal.'+back+'[open]');
      else await hidden();
    }
    await tap('[data-do=settings]');
    // Simulate login availability arriving while a finger is over the X.
    const loginDelta=await p.evaluate(()=>{
      const panel=document.querySelector('#cloud-panel');
      const button=modal.querySelector('.modal-top [data-do=close]');
      const before=button.getBoundingClientRect().top;
      const status=Cloud.status;
      Cloud.status=()=>({...status(),configured:true,github:true});
      window.dispatchEvent(new Event('mw-status'));
      const after=button.getBoundingClientRect().top;
      Cloud.status=status;
      return {moved:Math.abs(after-before),expanded:!!panel.querySelector('[data-do=cloud-login]')};
    });
    assert.ok(loginDelta.expanded&&loginDelta.moved<1,JSON.stringify(loginDelta));
    await closeAfterScroll('settings');
    await tap('[data-do=choose]');await closeAfterScroll('picker');
    await tap('#nav [data-do=history]');await tap('.recap-open');await closeAfterScroll('recap');
    await tap('#nav [data-do=spreads]');await tapFirst('[data-do=sp-new]');
    await tap('[data-do=sp-layout]');await closeAfterScroll('sp-dialog');
    await tap('[data-do=sp-layout]');await tap('[data-do=sp-create]');await closeAfterScroll('sp-designer');
    await tap('#nav [data-do=library]');await detail();
    await tap('.note-link');await closeAfterScroll('personal');
    await detail();
    await tap('[data-do=inspectZoom]');await closeAfterScroll('zoom','details');
    await closeAfterScroll('details');

    // Saved and synced, switched to reversed inside the editor, opened from
    // the card library. The X should dismiss the actual dialog in one tap.
    const seven=async()=>{
      await tap('[data-do=info][data-id=W07]');
      await tap('.note-link');
      await tap('[data-do=personal-side][data-rev="1"]');
      await p.waitForSelector('.note-cover img.reverse');
    };
    await p.fill('#findCard','权杖七');
    await seven();
    await p.fill('#my-summary','练习笔记');
    await p.fill('#my-keywords','练习关键词');
    await tap('[data-do=personal-save]');
    await p.waitForSelector('[data-do=personal-save][data-state=saved]');
    await p.evaluate(()=>{
      const original=Cloud.itemStatus;
      Cloud.itemStatus=(key,...args)=>key==='insights/W07-1'?'已同步':original(key,...args);
      window.dispatchEvent(new Event('mw-status'));
    });
    const readSeven=()=>p.evaluate(async()=>(await api('state')).insights['W07-1']);
    const note=await readSeven();
    assert.equal(await p.innerText('#note-status'),'已同步');
    await close();await hidden();
    await seven();
    assert.equal(await p.inputValue('#my-summary'),'练习笔记');
    await tap('[data-do=personal-back]');
    await p.waitForSelector('#modal.details .preview img.reverse');
    await tap('.note-link');
    assert.equal(await p.inputValue('#my-keywords'),'练习关键词');
    await tap('[data-do=personal-done]');await hidden();
    assert.deepEqual(await readSeven(),note,'closing a saved note must not write another revision');
    assert.equal(await p.evaluate(async()=>(await api('state')).insights['W07-0']),undefined);
    await p.fill('#findCard','');

    // Hold the cloud read itself. Await its UI handler after releasing it so
    // that closing the dialog cannot pass merely because the reply is late.
    await p.evaluate(()=>{
      const status=Cloud.status,act=CloudUI.act;
      Cloud.status=()=>({...status(),configured:true,login:true,enabled:true,verified:true});
      Cloud.sync=()=>new Promise(resolve=>{window.finishHistory=resolve});
      CloudUI.act=b=>{
        const action=act(b);
        if(b.dataset.do==='cloud-history')window.historyAction=action;
        return action;
      };
    });
    async function startHistory(){
      await tap('[data-do=settings]');
      await tap('[data-do=cloud-history]');
      await p.waitForFunction(()=>typeof window.finishHistory==='function');
      // Real sync events replace the buttons inside #cloud-panel.
      await p.evaluate(()=>window.dispatchEvent(new Event('mw-status')));
    }
    const finishHistory=()=>p.evaluate(async()=>{
      window.finishHistory(true);
      window.finishHistory=null;
      await window.historyAction;
    });
    await startHistory();
    await finishHistory();
    await p.waitForSelector('#modal.cloud-log[open]');
    await close();await hidden();
    await startHistory();
    await close();await hidden();
    await finishHistory();
    assert.equal(await p.locator('#modal[open]').count(),0,'late history must not reopen a closed dialog');
    await startHistory();
    await close();await hidden();
    await detail();
    await p.waitForSelector('#modal.details[open]');
    await finishHistory();
    assert.equal(await p.locator('#modal.details[open]').count(),1,'late history must not replace card details');

    // A competing save after the editor opened makes its first write stale.
    // The first X offers reconciliation. The second keeps the draft and exits.
    await tap('.note-link');
    await p.waitForSelector('#my-summary');
    const saved=await p.evaluate(()=>api('insights/M08-0','PUT',{rev:0,summary:'另一页保存的理解',keywords:'勇气'}));
    const stored=()=>p.evaluate(async()=>(await api('state')).insights['M08-0']);
    await p.fill('#my-summary','我这次的草稿');
    await close();
    await p.waitForSelector('#note-conflict h3');
    assert.equal(await p.inputValue('#my-summary'),'我这次的草稿');
    assert.deepEqual(await stored(),saved);
    await close();await hidden();await detail();
    await tap('.note-link');
    assert.equal(await p.inputValue('#my-summary'),'我这次的草稿','reopening restores the unsaved version');
    assert.deepEqual(await stored(),saved,'dismissing a conflict must not change the saved version');
    // A failed or hanging save must not trap the user, or update a
    // different editor when its response eventually arrives.
    await p.evaluate(()=>{
      const original=window.api;
      window.api=(key,method,...args)=>{
        if(key==='insights/M08-0'&&method==='PUT'){
          if(!window.triedSave){window.triedSave=true;return Promise.reject(new Error('write failed'))}
          return new Promise((resolve,reject)=>{window.endSave=()=>reject({status:409,current:null})});
        }
        return original(key,method,...args);
      };
    });
    await p.fill('#my-summary','保存失败时的草稿');
    await close();await hidden();await detail();
    await tap('.note-link');
    assert.equal(await p.inputValue('#my-summary'),'保存失败时的草稿');
    await p.fill('#my-summary','等待时的编辑');
    await p.keyboard.press('Escape');
    await hidden();await detail();
    await tap('.note-link');
    await p.evaluate(()=>window.endSave());
    assert.equal(await p.inputValue('#my-summary'),'等待时的编辑');
    assert.equal(await p.locator('#note-conflict').isVisible(),false);
    assert.deepEqual(await stored(),saved);
    await p.evaluate(()=>{
      const set=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){
        if(key.includes('mw-insight-'))throw new Error('quota');
        return set.call(this,key,value);
      };
      const original=window.api;
      window.api=(key,method,...args)=>key==='insights/M08-0'&&method==='PUT'
        ?Promise.reject(new Error('write failed')):original(key,method,...args);
    });
    await p.fill('#my-summary','存储已满时也能找回的草稿');
    await close();await hidden();
    assert.match(await p.innerText('#toast'),/暂存在本页/);
    await detail();
    await tap('.note-link');
    assert.equal(await p.inputValue('#my-summary'),'存储已满时也能找回的草稿');
    assert.deepEqual(await stored(),saved);
    assert.deepEqual(errors,[]);
    console.log((mobile?'Phone':'Desktop')+' scrolled close targets, nested dialogs, late history, conflict, failed and stalled saves passed');
  }finally{await ctx.close()}
}

(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{await check(browser,false);await check(browser,true)}
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
