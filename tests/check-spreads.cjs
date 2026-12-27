// Run with Playwright and Chromium or WEBKIT=1. All requests use local web/ files.
// The GitHub Pages hostname here only selects the browser-backed storage mode.
'use strict';
const {chromium,webkit}=require('playwright');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const base='https://cyslay.github.io/morning-wind-tarot/',web=path.resolve(__dirname,'../web');

async function run(test){
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  try{
    const c=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'}),errors=[];
    c.on('page',p=>{
      p.setDefaultTimeout(8000);
      p.on('pageerror',e=>errors.push(e.message));
      p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,148))});
    });
    await c.route('**/*',r=>{
      const u=new URL(r.request().url()),s=u.pathname.slice(new URL(base).pathname.length)||'index.html';
      if(!u.href.startsWith(base)||s.includes('..'))return r.abort();
      return r.fulfill({path:path.join(web,s)});
    });
    const p=await c.newPage();
    const click=(x,j=0)=>p.locator('[data-do="'+x+'"]').nth(j).click();
    const width=(w,h=860)=>p.setViewportSize({width:w,height:h});
    await test({p,c,click,width});
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
}

// Visible backs must not reveal the reserved face, even through the list,
// image URL, CSS orientation, modifier badges or accessibility label.
async function covered(p,indices){
  const slots=p.locator('#sp-table .sp-slot.is-down');
  assert.deepEqual(await slots.evaluateAll(nodes=>nodes.map(el=>Number(el.dataset.index))),indices);
  assert.equal(await slots.locator('img.art[src="twin-orbit-stars.webp"]').count(),indices.length);
  assert.equal(await slots.locator('img.reverse,.sp-orient,.sp-tags,img[src*="cards/"]').count(),0);
  for(const label of await slots.evaluateAll(nodes=>nodes.map(el=>el.getAttribute('aria-label')))){
    assert.ok(label);assert.doesNotMatch(label,/正位|逆位/);
  }
}

async function deal({p,click,width}){
  await p.emulateMedia({reducedMotion:'reduce'});
  await width(390,844);
  await p.goto(base+'#spreads');await click('sp-new');
  const wait=()=>p.waitForFunction(()=>!turning&&!Spreads.pending());
  const records=()=>p.evaluate(async()=>Object.values((await api('state')).spreads));
  const first=async()=>(await records())[0];
  const up=()=>p.locator('.sp-slot.is-up').count();
  await click('sp-deck');await wait();
  assert.match(await p.innerText('#sp-draw-prompt'),/已洗牌/);
  assert.equal(await p.locator('.sp-slot').count(),0);
  await click('sp-deck');await wait();
  assert.deepEqual(await records(),[],'shuffling reserves no reading until dealt');
  assert.deepEqual(await p.locator('.sp-stock button').evaluateAll(buttons=>buttons.map(b=>b.dataset.do)),['sp-deck','sp-next']);
  assert.equal((await p.innerText('[data-do=sp-next]')).trim(),'开始抽牌');
  await click('sp-next');await wait();
  const dealt=await first();
  assert.equal(dealt.rev,1,'one write for the entire spread');
  assert.deepEqual(dealt.cards,[null,null,null]);
  assert.deepEqual(dealt.concealed.map(c=>c.slot),[0,1,2]);
  assert.ok(dealt.concealed.every(c=>typeof c.reversed==='boolean'));
  assert.equal(new Set(dealt.concealed.map(c=>c.card)).size,3);
  assert.equal(await up(),0);
  assert.equal(await p.locator('.sp-stock,[data-do=sp-next],[data-do=sp-mode],[data-do=sp-add]').count(),0);
  await covered(p,[0,1,2]);
  await click('sp-view');await covered(p,[0,1,2]);
  await click('sp-history');await p.waitForSelector('#sp-list');
  const entry=p.locator('.sp-entry');
  assert.equal(await entry.locator('img[src*="cards/"]').count(),0);
  await click('sp-unfinished');assert.equal(await entry.count(),1);
  for(const {card} of dealt.concealed){
    await p.fill('#sp-search',card);assert.equal(await entry.count(),0,'no face leaked in search');
  }
  await p.reload();await click('sp-open');await p.waitForSelector('.sp-board');
  await covered(p,[0,1,2]);assert.deepEqual(await first(),dealt);

  // Tapping in any order reveals the stored identity and direction, never a new draw.
  const cards=dealt.cards.slice(),reserved=dealt.concealed;
  for(const j of [2,0,1]){
    await click('sp-slot',j);await wait();
    const {card,reversed}=reserved[j];
    cards[j]={card,reversed};
    const pending=reserved.filter(c=>!cards[c.slot]);
    const saved=await first();
    assert.deepEqual(saved.cards,cards);
    assert.equal(saved.rev,dealt.rev+3-pending.length);
    if(pending.length)assert.deepEqual(saved.concealed,pending);
    else assert.ok(!Object.hasOwn(saved,'concealed'));
    await covered(p,pending.map(c=>c.slot));
    const img=p.locator('.sp-slot.is-up[data-index="'+j+'"] img.art');
    assert.ok((await img.getAttribute('src')).includes('/'+card+'.webp'));
    assert.equal(await img.evaluate(el=>el.classList.contains('reverse')),reversed);
    if(j!==2)continue;
    await click('sp-slot',j);await click('inspectZoom');await p.waitForSelector('.zoom');
    const title=await p.innerText('#dialogTitle');
    await p.keyboard.press('ArrowRight');assert.equal(await p.innerText('#dialogTitle'),title);
    await click('close');await p.waitForSelector('.details');await click('close');
    await click('sp-slot',j);
    assert.equal(await p.locator('[data-do=sp-clarify]').count(),0);
    await click('sp-replace');
    assert.equal(await p.locator('.picker .tile').count(),78,'the picker must not reveal reserved cards by omission');
    await p.locator('.picker .tile[data-id="'+pending[0].card+'"]').click();
    await click('confirm');await wait();
    assert.deepEqual(await first(),saved,'a replacement cannot duplicate an unturned card');
    await click('close');
    await p.reload();await p.waitForSelector('.sp-entry');
    assert.equal(await entry.locator('img[src*="cards/"]').count(),1);
    await p.fill('#sp-search',pending[0].card);assert.equal(await entry.count(),0);
    await p.fill('#sp-search',card);assert.equal(await entry.count(),1);
    await click('sp-open');await p.waitForSelector('.sp-slot.is-up');
    await covered(p,[0,1]);assert.deepEqual(await first(),saved);
    await click('sp-view');await covered(p,[0,1]);
  }
  assert.equal(await up(),3);
  assert.equal((await records()).length,1);
  console.log('One saved deal, face-down privacy, arbitrary reveals, partial reload and duplicate prevention passed');
}

async function archive({p,click,width}){
  // Just past local midnight, while the UTC date is still January 3.
  await p.clock.setFixedTime(new Date('2027-01-04T00:30:00+08:00'));
  await width(390,844);
  await p.goto(base+'#spreads');await p.waitForSelector('#sp-list');
  const read=()=>p.evaluate(async()=>(await api('state')).spreads);
  await p.evaluate(async()=>{
    const layout={name:'单牌',positions:[{x:0,y:0,label:'当下'}]};
    const samples=[
      ['2026-12-27T23:40','月末回顾'],['2027-01-03T07:30','昨天早晨'],
      ['2027-01-04T00:05','今天凌晨'],['2026-12-04T09:00','月初回顾'],
      ['2027-01-03T23:59','昨天晚上'],['2026-12-28T00:05','七天前']
    ];
    for(const [i,[time,question]] of samples.entries()){
      await api('spreads/'+String(i+1).padStart(32,'0'),'PUT',{rev:0,layout,time,question,
        cards:[{card:'M18',reversed:false}],notes:question==='月末回顾'?'':'已解读'});
    }
  });
  const before=await read();
  await p.reload();await p.waitForSelector('#sp-list');
  const folds=p.locator('.sp-group button[data-do=sp-fold]');
  const yesterday=p.locator('[data-do=sp-fold][data-period="2027-01-03"]');
  const month=p.locator('[data-do=sp-fold][data-period="2026-12"]');
  const visible=()=>p.locator('.sp-entry:visible strong').allTextContents();
  const active=['今天凌晨','昨天晚上','昨天早晨'];
  assert.deepEqual(await folds.evaluateAll(nodes=>nodes.map(b=>b.dataset.period)),['2027-01-03','2026-12-28','2026-12']);
  assert.deepEqual(await visible(),['今天凌晨']);
  assert.equal(await yesterday.getAttribute('aria-expanded'),'false');
  await yesterday.press('Enter');
  assert.equal(await yesterday.getAttribute('aria-expanded'),'true');
  assert.deepEqual(await visible(),active);
  await p.locator('.sp-entry').filter({hasText:'昨天早晨'}).click();
  assert.equal(await p.inputValue('#sp-question'),'昨天早晨');
  await click('sp-history');await p.waitForSelector('#sp-list');
  assert.deepEqual(await visible(),active,'returning from details preserves expanded days');
  await p.fill('#sp-search','回顾');
  assert.deepEqual(await visible(),['月末回顾','月初回顾']);
  await p.fill('#sp-search','');assert.deepEqual(await visible(),active);
  await click('sp-unread');assert.deepEqual(await visible(),['月末回顾']);
  await click('sp-all');assert.deepEqual(await visible(),active);
  await yesterday.click();assert.deepEqual(await visible(),['今天凌晨']);
  await month.click();assert.deepEqual(await visible(),['今天凌晨','月末回顾','月初回顾']);
  for(const w of [320,1280]){
    await width(w);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await p.reload();await p.waitForSelector('#sp-list');
  assert.equal(await month.getAttribute('aria-expanded'),'false');
  assert.deepEqual(await visible(),['今天凌晨']);
  await width(390,580);
  await month.click();
  const firstOld=await p.locator('.sp-group .sp-entry:visible').first().boundingBox();
  assert.ok(firstOld.y+firstOld.height<=(await p.locator('#nav').boundingBox()).y,'newly shown entry clears the bottom nav');
  await month.click();
  await p.clock.setFixedTime(new Date('2027-01-05T00:00:01+08:00'));
  await p.evaluate(()=>refresh());
  await p.waitForSelector('[data-period="2027-01-04"]');
  assert.deepEqual(await visible(),[],'a new day rolls over without leaving the list');
  await click('sp-fold');assert.deepEqual(await visible(),['今天凌晨']);
  assert.deepEqual(await read(),before,'folding and browsing never rewrite readings');
  console.log('Local-day boundary, daily and monthly folds, search, filters, return, reload and read-only history passed');
}

async function flows({p,click,width}){
  const state=()=>p.evaluate(()=>api('state'));
  const wait=()=>p.waitForFunction(()=>!turning&&!Spreads.pending());
  const back=async()=>{await click("close");await p.waitForSelector('dialog',{state:'hidden'})};
  const slots=()=>p.locator('.sp-slot');
  const filled=()=>p.locator('.sp-slot.is-up').count();
  const fit=async()=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const openLatest=async()=>{
    const latest=p.locator('.sp-entry').first();
    if(!await latest.isVisible())await click('sp-fold');
    await latest.click();
  };
  await width(390,844);
  await p.goto(base+'#spreads');await p.waitForSelector('#sp-list');await fit();
  assert.equal(await slots().count(),0);
  await click('sp-new');await p.waitForSelector('#sp-table');
  assert.equal(await slots().count(),0);
  assert.equal(await p.locator('.sp-stock .mw-pack').count(),1);
  await click('sp-view');assert.equal(await slots().count(),3);
  assert.equal(await filled(),0);
  const ask='我该怎样安排下个月的学习计划？';
  await p.fill('#sp-time','2026-12-16T08:35');
  await p.fill('#sp-question',ask);
  const rapid=()=>p.evaluate(()=>{
    document.querySelector('.sp-slot[data-index="2"]').click();
    document.querySelector('.sp-slot[data-index="1"]')?.click();
    document.querySelector('.sp-slot[data-index="1"]')?.click();
  });
  await rapid();await wait();
  assert.equal(await p.locator('.sp-slot:disabled').count(),3,'empty list positions cannot deal cards');
  assert.equal(await p.locator('.sp-slot.is-down,.sp-slot.is-up').count(),0);
  await click('sp-next');await wait();
  await covered(p,[0,1,2]);
  await rapid();
  await wait();
  assert.equal(await filled(),1,'only one flip until the animation settles');
  await covered(p,[0,1]);
  assert.ok(await slots().nth(2).evaluate(el=>el.classList.contains('is-up')));
  await p.emulateMedia({reducedMotion:'reduce'});
  // Free two positions, then fill one manually and deal the other again.
  for(const i of [1,0]){
    await click('sp-slot',i);await wait();
    await click('sp-slot',i);await click('sp-clear');await click('sp-confirm-clear');await wait();
  }
  await click('sp-mode',1);await click('sp-slot',0);
  const pinned=(await slots().nth(2).locator('img').getAttribute('src')).split('/').pop().split('.')[0];
  assert.equal(await p.locator('#grid .tile').count(),77);
  assert.equal(await p.locator('#grid .tile[data-id="'+pinned+'"]').count(),0);
  const tarot=pinned==='M18'?'战车':'月亮';
  await p.fill('#findCard','逆位'+tarot);
  await click('confirm');await wait();
  assert.equal(await filled(),2);
  await click('sp-mode',0);assert.ok(await slots().nth(1).isDisabled());
  await click('sp-next');await wait();
  await covered(p,[1]);assert.equal(await filled(),2);
  await click('sp-slot',1);await wait();
  let read=Object.values((await state()).spreads)[0];
  assert.equal(new Set(read.cards.map(v=>v.card)).size,3);
  assert.equal(read.cards[0].reversed,true);
  assert.equal(read.time,'2026-12-16T08:35');
  assert.equal(read.question,ask);

  assert.equal(await p.innerText('#sp-status'),'仅存本机');
  // A status event should update the current spread, without touching the draft.
  const statuses=await p.evaluate(id=>{
    const original=Cloud.itemStatus;
    try{
      let label;
      Cloud.itemStatus=(key,work)=>key==='spreads/'+id&&work.id===id?label:'记录不匹配';
      return ['已存本机，待同步','已同步','两端待核对'].map(s=>{
        label=s;window.dispatchEvent(new Event('mw-status'));
        return document.querySelector('#sp-status').textContent;
      });
    }finally{Cloud.itemStatus=original;window.dispatchEvent(new Event('mw-status'))}
  },read.id);
  assert.deepEqual(statuses,['已存本机，待同步','已同步','两端待核对']);
  await click('sp-slot',0);await click('orient',0);await wait();
  assert.equal(await p.getAttribute('.preview img','alt'),tarot+' 正位');
  assert.equal(await p.innerText('[data-do="sp-orient"]'),'改为正位');
  await click('inspectZoom');assert.equal(await p.innerText('#dialogTitle'),tarot+' · 正位');
  await click('close');await p.waitForSelector('.details');
  await back();assert.deepEqual((await state()).spreads[read.id],read,'preview never writes');
  await click('sp-slot',0);await click('orient',0);await click('sp-orient');await wait();
  assert.equal(await p.innerText('[data-do="sp-orient"]'),'改为逆位');
  await back();
  const updated=(await state()).spreads[read.id];
  assert.equal(updated.rev,read.rev+1);
  assert.deepEqual(updated.cards,[{...read.cards[0],reversed:false},...read.cards.slice(1)]);
  await p.fill('#sp-notes','这是测试用的解读');await click('sp-save');await wait();
  await p.reload();await p.waitForSelector('#sp-list');
  assert.equal(await slots().count(),0);
  assert.ok((await p.textContent('#sp-list')).includes(ask));
  await openLatest();await p.waitForSelector('#sp-notes');assert.equal(await filled(),3);
  assert.equal(await p.inputValue('#sp-notes'),'这是测试用的解读');
  await click('sp-new');await click('sp-layout');await click('sp-create');
  await p.fill('#sp-template-name','晴雨 <夜>');for(const v of [11,22,26,38])await click('sp-cell',v);
  for(const [j,v] of ['想法','障碍','帮助','结果'].entries())await p.fill('[data-slot="'+j+'"]',v);
  await click('sp-store');await p.waitForSelector('.sp-title:has-text("晴雨")');
  await click('sp-view');assert.equal(await slots().count(),4);
  await p.fill('#sp-time','2026-12-18T09:52');
  await p.fill('#sp-question','自建测试');await click('sp-next');await wait();
  await covered(p,[0,1,2,3]);await click('sp-slot',1);await wait();
  await click('sp-new');await click('sp-layout');await click('sp-edit');await click('sp-drop');await click('sp-do-drop');
  await back();await click('sp-history');
  const rows=p.locator('.sp-entry');
  for(const term of ['学习计划','2026-12-16','12月16日','2026/12/16','时间之流','测试用的解读']){
    await p.fill('#sp-search',term);assert.equal(await rows.count(),1,term);
    assert.ok((await rows.innerText()).includes(ask));
  }
  await p.fill('#sp-search',tarot);
  assert.equal(await rows.filter({hasText:ask}).count(),1);
  await p.fill('#sp-search','晴雨 <夜>');assert.equal(await rows.count(),1);
  await click('sp-unfinished');assert.equal(await rows.count(),1);
  await p.fill('#sp-search','学习计划');assert.equal(await rows.count(),0);
  await click('sp-reset');assert.equal(await rows.count(),2);
  await click('sp-unfinished');assert.equal(await rows.count(),1);
  await click('sp-open');await click('sp-history');await p.waitForSelector('#sp-search');
  assert.equal(await rows.count(),1);
  await click('sp-unfinished');assert.equal(await rows.count(),2);
  await openLatest();
  await p.waitForSelector('.sp-title:has-text("晴雨")');
  assert.equal(await filled(),1);
  const snapshot=await state();
  assert.equal(Object.keys(snapshot.spreads).length,2);assert.equal(Object.keys(snapshot.templates).length,0);
  assert.deepEqual(snapshot.entries,{});
  await click('sp-new');await p.emulateMedia({reducedMotion:'reduce'});
  await click('sp-mode',1);
  // Leave the Celtic cross selected for the ten-card flow below.
  for(const j of [0,1,2,3,4,6,5]){
    await click('sp-layout');await click('sp-use',j);
    const n=[3,3,3,5,7,10,5][j];
    assert.equal(await slots().count(),n);
    await click('sp-view');assert.equal(await p.locator('.sp-positions .sp-slot').count(),n);
    await click('sp-view');assert.equal(await p.locator('.sp-board .sp-slot').count(),n);
    await fit();
  }
  await click('sp-view');
  assert.equal(await p.locator('.sp-positions .sp-slot').count(),10);
  await click('sp-mode',1);await click('sp-slot',0);await p.fill('#findCard','逆位星币骑士');
  await click('confirm');await wait();
  assert.equal(await slots().first().locator('.sp-name').innerText(),'星币骑士 · 逆位');
  await click('sp-mode',0);
  await click('sp-next');await wait();
  await covered(p,[1,2,3,4,5,6,7,8,9]);
  for(let j=1;j<10;j++){await click('sp-slot',j);await wait();assert.equal(await filled(),j+1)}
  const latest=Object.values((await state()).spreads).find(v=>v.cards.length===10);
  assert.equal(new Set(latest.cards.map(x=>x.card)).size,10);
  await width(320,710);await fit();
  assert.equal(await p.locator('.sp-positions .sp-name').evaluateAll(names=>
    names.every(el=>el.clientWidth>0&&el.scrollWidth<=el.clientWidth+1&&/[正逆]位/.test(el.textContent))),true);
  await click('sp-slot',0);await click('sp-clear');await click('sp-cancel-clear');await back();
  assert.deepEqual((await state()).spreads[latest.id],latest);
  await click('sp-slot',0);await click('sp-clear');await click('sp-confirm-clear');await wait();
  assert.deepEqual((await state()).spreads[latest.id].cards,[null,...latest.cards.slice(1)]);
  await click('sp-next');await wait();await covered(p,[0]);
  await click('sp-slot',0);await wait();assert.equal(await filled(),10);
  const full=(await state()).spreads[latest.id];
  await click('sp-view');assert.equal(await p.locator('.sp-celtic .sp-slot').count(),10);
  assert.deepEqual((await state()).spreads[latest.id],full);
  await width(1260,880);
  for(const w of [320,370,390,430,760,768,820,920,992,1111,1344]){
    await width(w,844);await fit();
    const navOK=await p.evaluate(()=>{const rect=t=>document.querySelector(t).getBoundingClientRect();return innerWidth<=760||rect('.brand').right<rect('#nav').left&&rect('#tools').left>rect('#nav').right});
    assert.ok(navOK,'nav '+w)
  }
  await click('settings');
  const file=p.waitForEvent('download');await click('export');
  const data=JSON.parse(fs.readFileSync(await (await file).path(),'utf8'));
  assert.equal(data.spreads.length,3);await back();
  await click('sp-delete');await click('sp-remove');await p.waitForSelector('#sp-list');
  assert.equal(await p.locator('.sp-entry').count(),2);
  await openLatest();await p.waitForSelector('#sp-table');
  await p.goBack();await p.waitForSelector('#sp-list');
  assert.equal(Object.keys((await state()).spreads).length,2);
  await click('day');await click('draw');await p.waitForSelector('.big-card .art:not([src*=orbit])');await click('history');
  await p.waitForSelector('.calendar img.art');await click('library');
  await p.waitForSelector('#grid .tile');assert.equal(await p.locator('#grid .tile').count(),78);
  await p.evaluate(()=>Promise.all([...document.querySelectorAll("#grid .tile img")].map(im=>{im.loading="eager";return im.decode()})));
  // Let the last content-visibility row take its actual height before tapping in WebKit.
  await p.locator('#grid .tile').last().scrollIntoViewIfNeeded();
  await click('info',77);await p.waitForSelector('.symbols');await back();
  const final=await state();
  assert.equal(Object.keys(final.spreads).length,2);assert.equal(Object.keys(final.entries).length,1);
  console.log('Search, unfinished filter, list draws, preview isolation, explicit changes, removal, status, export and 78 thumbnails verified');

}
async function names({p,click,width}){
  await width(320,760);
  await p.emulateMedia({reducedMotion:'reduce'});
  await p.goto(base+'#spreads');await click('sp-new');
  const field=p.getByLabel('问卜人',{exact:true}),rows=p.locator('.sp-entry');
  const wait=()=>p.waitForFunction(()=>!turning&&!Spreads.pending());
  const records=()=>p.evaluate(async()=>Object.values((await api('state')).spreads));
  const save=async()=>{await click('sp-save');await wait()};
  assert.equal(await field.inputValue(),'');
  assert.equal(await field.getAttribute('maxlength'),'80');
  assert.equal(await field.getAttribute('placeholder'),'输入姓名（选填）');
  await field.fill('　 ');assert.ok(await p.isDisabled('#sp-save'));
  await p.fill('#sp-question','模拟记录');await save();
  const [old]=await records();
  assert.ok(!Object.hasOwn(old,'querent'));
  await p.reload();await rows.first().click();
  assert.equal(await field.inputValue(),'');
  await field.fill('  ');await save();
  assert.deepEqual(await records(),[old],'blank name on a legacy record is not a change');

  const name='林 <b>Ada</b> "月"',raw='　'+name+' ';
  await field.fill(raw);await wait();
  assert.equal((await records())[0].querent,name);
  assert.equal(await field.inputValue(),raw,'autosave leaves the active input alone');
  await click('sp-layout');await click('sp-use',1);await wait();
  assert.equal((await records())[0].querent,name);
  await click('sp-next');await wait();
  const dealt=(await records())[0];
  assert.equal(dealt.concealed.length,3);
  await click('sp-layout');await click('sp-use',2);await click('sp-switch');await wait();
  assert.equal(await field.inputValue(),name);
  assert.deepEqual((await records()).map(s=>s.querent),[name,name]);
  assert.deepEqual((await records()).find(s=>s.id===dealt.id),dealt,'switching layouts keeps the untouched deal');
  const long='叶'.repeat(80);
  await field.fill(long);await save();
  await click('sp-history');await p.waitForSelector('#sp-list');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320);
  await p.fill('#sp-search','ada');assert.equal(await rows.count(),1);
  assert.equal(await rows.locator('.sp-who').textContent(),name);
  assert.equal(await rows.locator('.sp-who b').count(),0);
  await rows.click();assert.equal(await field.inputValue(),name);
  await click('sp-history');await p.fill('#sp-search','叶');await rows.click();
  assert.equal(await field.inputValue(),long);
  await width(1280);
  await field.fill('');await save();
  const cleared=(await records()).find(r=>r.id!==old.id);
  assert.ok(!Object.hasOwn(cleared,'querent'));
  // A competing name-only edit must not be mistaken for an identical retry.
  await field.fill('本页');
  await p.evaluate(r=>api('spreads/'+r.id,'PUT',{...r,querent:'另一页'}),cleared);
  await click('sp-save');await click('sp-remote');
  assert.equal(await field.inputValue(),'另一页');
  await click('sp-new');assert.equal(await field.inputValue(),'');
  assert.equal((await records()).length,2);
  console.log('Optional querent, legacy records, search, escaping, templates, autosave, clearing and conflict passed');
}
async function review({p,click,width}){
  await width(390,844);
  await p.goto(base+'#spreads');await click('sp-new');
  const wait=()=>p.waitForFunction(()=>!turning&&!Spreads.pending());
  const filled=()=>p.locator('.sp-slot.is-up').count();
  const next=p.locator('[data-do="sp-next"]'),notes=p.locator('#sp-notes');
  const saveText=async()=> (await p.innerText('#sp-save')).trim();
  await p.fill('#sp-question','本周的计划');
  await p.fill('#sp-querent','模拟问卜人');
  await click('sp-mode',1);await click('sp-next');
  await p.fill('#findCard','逆位月亮');
  assert.equal(await filled(),0,'manual mode waits for confirmation');
  await click('confirm');await wait();assert.equal(await filled(),1);
  await click('sp-mode',0);
  await next.evaluate(b=>{b.click();b.click()});
  await wait();assert.equal(await filled(),1,'double-tapping deal must not flip a card');
  await covered(p,[1,2]);
  await p.locator('.sp-slot.is-down').first().evaluate(b=>{b.click();b.click()});
  await wait();assert.equal(await filled(),2,'rapid taps reveal only one card during the flip');
  await click('sp-slot',2);await wait();assert.equal(await filled(),3);
  assert.ok(await next.isHidden());
  assert.ok(await p.locator('.sp-modes').isHidden());
  await click('sp-write');
  await p.waitForFunction(()=>document.activeElement?.id==='sp-notes');
  const initial=(await notes.boundingBox()).height;
  const long=Array.from({length:12},(_,j)=>'第 '+(j+1)+' 行解读').join('\n');
  await notes.fill(long);
  await p.waitForFunction(h=>document.querySelector('#sp-notes').getBoundingClientRect().height>h+4,initial);
  await click('sp-save');await wait();assert.equal(await saveText(),'已保存');
  await notes.fill(long+'，补充');assert.equal(await saveText(),'保存');
  await click('sp-history');await p.waitForSelector('#sp-list');

  // Reuse a real UI-created spread to seed a scrollable history in this test context.
  const saved=await p.evaluate(async()=>{
    const [row]=Object.values((await api('state')).spreads);
    for(let n=1;n<=20;n++){
      await api('spreads/'+String(n).padStart(32,'0'),'PUT',{
        rev:0,question:'回顾样本 '+n,querent:n<=3?'筛选姓名':'另一位',
        time:'2026-05-'+pad(n)+'T13:00',layout:row.layout,
        cards:n===3?[null,...row.cards.slice(1)]:row.cards,notes:n===1?'已解读':n===2?'　 ':''
      });
    }
    return row;
  });
  assert.equal(saved.notes,long+'，补充');
  assert.equal(saved.querent,'模拟问卜人');
  assert.deepEqual(saved.cards[0],{card:'M18',reversed:true});
  assert.equal(new Set(saved.cards.map(c=>c.card)).size,3);
  await p.reload();
  const rows=p.locator('.sp-entry');
  const excerpt=rows.filter({hasText:'本周的计划'}).locator('.sp-excerpt span');
  for(const size of [320,390,1280]){
    await width(size);
    const lines=await excerpt.evaluate(el=>el.clientHeight/parseFloat(getComputedStyle(el).lineHeight));
    assert.ok(Math.abs(lines-2)<0.1,'two lines of reading preview at '+size);
  }
  await width(390,844);
  await p.fill('#sp-search','筛选姓名');
  await click('sp-unread');assert.equal(await rows.count(),1);
  assert.ok((await rows.innerText()).includes('回顾样本 2'));
  await click('sp-all');assert.equal(await rows.count(),3);
  await click('sp-unfinished');assert.equal(await rows.count(),1);
  assert.ok((await rows.innerText()).includes('回顾样本 3'));
  await click('sp-unfinished');assert.equal(await rows.count(),3);
  await p.fill('#sp-search','回顾样本');await click('sp-unread');
  assert.equal(await rows.count(),18);
  const target=rows.filter({hasText:'回顾样本 11'});
  await target.evaluate(b=>b.scrollIntoView({block:'center'}));
  const y=(await target.boundingBox()).y;
  await target.click();
  assert.equal(await p.inputValue('#sp-question'),'回顾样本 11');
  await click('sp-history');await p.waitForSelector('#sp-search');
  assert.equal(await p.inputValue('#sp-search'),'回顾样本');
  assert.equal(await rows.count(),18);
  await p.waitForFunction(y=>{
    const row=[...document.querySelectorAll('.sp-entry')].find(b=>b.textContent.includes('回顾样本 11'));
    return row&&Math.abs(row.getBoundingClientRect().top-y)<8;
  },y);
  console.log('Mixed physical and dealt cards, notes, save state, combined filters and list position passed');
}
async function shortcuts({p,click,width}){
  await width(1260,820);
  await p.goto(base+'#spreads');
  await click('sp-start',2);
  assert.equal(await p.innerText('.sp-title span'),'关系牌阵');
  await click('sp-history');
  await p.waitForSelector('#sp-list');
  await click('sp-design');
  await p.fill('#sp-template-name','试用牌阵');
  await click('sp-cell',0);await click('sp-cell',1);await click('sp-store');
  await p.waitForSelector('.sp-title:has-text("试用牌阵")');
  await click('sp-history');await p.waitForSelector('#sp-list');
  assert.equal(await p.locator('.sp-entry').count(),0,'a template is not a reading');
  await p.locator('.sp-quick').filter({hasText:'试用牌阵'}).click();
  assert.equal(await p.locator('.sp-stock').count(),1);
  await click('sp-view');assert.equal(await p.locator('.sp-slot').count(),2);
  await click('sp-view');
  await width(390,844);
  const notes=p.locator('#sp-notes');
  await notes.fill('甲乙丙'.repeat(720));
  await notes.evaluate(el=>{
    el.scrollIntoView({block:'end'});
    el.selectionStart=el.selectionEnd=el.value.length;
    window.scrollBy(0,90);
  });
  await notes.press('Enter');await p.keyboard.insertText('末尾');
  const bottom=await notes.evaluate(el=>el.getBoundingClientRect().bottom);
  assert.ok(bottom>0&&bottom<790,'typing should keep long notes above mobile navigation');
  await click('sp-history');await click('sp-open');
  assert.ok((await notes.inputValue()).endsWith('末尾'));
  await click('sp-next');
  await p.goBack();
  await p.waitForSelector('#sp-list');
  const data=await p.evaluate(()=>api('state'));
  assert.equal(Object.keys(data.spreads).length,1);
  const [dealt]=Object.values(data.spreads);
  assert.deepEqual(dealt.cards,[null,null]);
  assert.deepEqual(dealt.concealed.map(c=>c.slot),[0,1]);
  await click('sp-open');await covered(p,[0,1]);
  await click('sp-slot',1);await p.goBack();await p.waitForSelector('#sp-list');
  const reopened=await p.evaluate(async()=>Object.values((await api('state')).spreads)[0]);
  assert.deepEqual(reopened.cards,[null,{card:dealt.concealed[1].card,reversed:dealt.concealed[1].reversed}]);
  assert.deepEqual(reopened.concealed,dealt.concealed.slice(0,1));
  console.log('Quick templates, empty draft safety, long notes and back during draw passed');
}
async function migration({p,c,click,width}){
  // Seed a v1 database in a temporary browser context. No real diaries used.
  await width(360,794);await p.goto(base+'moon.svg');
  const old=await p.evaluate(async()=>{
    const prior={date:'2025-01-04',card:'M08',rev:1,events:'旧日记',reflection:'解读',reversed:false,updatedAt:new Date().toISOString()};
    return new Promise((resolve,reject)=>{
      const r=indexedDB.open('morning-wind:/morning-wind-tarot/',1);
      r.onupgradeneeded=()=>r.result.createObjectStore('days',{keyPath:'date'}).put(prior);
      r.onsuccess=()=>{r.result.close();resolve(prior)};
      r.onerror=()=>reject(r.error);
    });
  });
  await p.goto(base+'#2025-01-04');await p.waitForSelector('#events');assert.equal(await p.inputValue('#events'),old.events);
  await p.waitForSelector('.big-card img');assert.ok((await p.locator('.big-card img').getAttribute('src')).includes('/M08.webp?v=3.5'));
  await click('spreads');await p.waitForSelector('#sp-list');await click('sp-new');await p.waitForSelector('#sp-question');
  await p.evaluate(()=>{
    const f=document.getElementById("sp-question");
    f.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
    f.value='中文上屏';
    f.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
    f.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));
  });
  await p.waitForFunction(()=>!Spreads.pending());
  const firstRead=await p.evaluate(async()=>Object.values((await api('state')).spreads)[0]);assert.equal(firstRead.question,'中文上屏');
  const q=await c.newPage();await q.goto(base+'#spreads');await q.waitForSelector('#sp-list');
  await p.fill('#sp-question','本页修改');
  await q.evaluate(async prev=>api('spreads/'+prev.id,'PUT',{...prev,question:'另一页修改'}),firstRead);
  await click('sp-save');await p.waitForSelector('[data-do="sp-duplicate"]');await click('sp-duplicate');await p.waitForFunction(()=>!Spreads.pending());
  const state=await p.evaluate(()=>api('state'));
  assert.deepEqual(Object.values(state.spreads).map(s=>s.question).sort(),['本页修改','另一页修改'].sort());
  assert.deepEqual(state.entries[old.date],old);
  await click('sp-new');await click('sp-layout');await click('sp-create');
  for(let j of [0,2,4,6,7,9,10,12,13,15,23,32,45,46,48])await click('sp-cell',j);
  await p.fill('#sp-template-name','十五星');
  const label='本周最值得优先采取的那一个具体行动';
  await p.fill('[data-slot="14"]',label);
  await click('sp-store');await p.waitForSelector('.sp-stock');
  await click('sp-view');
  const last=p.locator('.sp-positions .sp-position').last();
  assert.equal(await last.textContent(),'15'+label);
  assert.equal(await last.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1),true);
  const wait=()=>p.waitForFunction(()=>!turning&&!Spreads.pending());
  await p.emulateMedia({reducedMotion:'reduce'});await click('sp-next');await wait();
  await covered(p,Array.from({length:15},(_,i)=>i));
  await click('sp-slot',0);await wait();
  await p.reload();await p.locator('.sp-entry').filter({hasText:'十五星'}).click();await p.waitForSelector('.sp-slot.is-up');
  await covered(p,Array.from({length:14},(_,i)=>i+1));
  await click('sp-layout');await p.locator('[data-do="sp-use"][data-id="5"]').click();await click('sp-switch');await p.waitForSelector('.sp-stock');
  await click('sp-next');await wait();
  for(let j=0;j<10;j++){await click('sp-slot',j);await wait()}
  await click('settings');await click('light');await click('close');await width(320,710);
  await click('sp-slot',3);await p.waitForSelector('.sp-adjust');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320);
  const final=await p.evaluate(()=>api('state'));
  assert.deepEqual(final.entries[old.date],old);
  console.log('Migration v1, IME, multi-tab conflict, 15 positions, template, Celtic, light mode passed');

}
async function choices({p,click,width}){
  const wait=()=>p.waitForFunction(()=>!turning&&!Spreads.pending());
  const question='A 留任，B 转岗，怎么选？';
  await p.emulateMedia({reducedMotion:'reduce'});
  await width(1280);await p.goto(base+'#spreads');
  await p.locator('.sp-quick').filter({hasText:'二选一牌阵'}).click();
  await p.waitForSelector('.sp-stock');
  await click('sp-mode',1);
  await p.waitForSelector('.sp-board.sp-choice');
  assert.match(await p.getAttribute('#sp-question','placeholder'),/A.*B/);
  const labels=['取舍关键','A的优势','B的优势','A的劣势','B的劣势'];
  for(const w of [1280,390,320]){
    await width(w);
    const boxes=await p.locator('.sp-choice .sp-card').evaluateAll(nodes=>nodes.map(el=>{
      const {x,y,width,height}=el.getBoundingClientRect();
      return {x,y,width,height};
    }));
    const [center,a,b,c,d]=boxes;
    assert.ok(a.x===c.x&&b.x===d.x&&a.y===b.y&&c.y===d.y);
    assert.ok(a.x+a.width<center.x&&center.x+center.width<b.x);
    assert.ok(Math.abs(center.y-(a.y+c.y)/2)<1);
    assert.ok(a.y+a.height<c.y&&b.x+b.width<=w);
  }
  await p.fill('#sp-question',question);
  await click('sp-mode',1);await click('sp-next');await p.fill('#findCard','逆位月亮');
  await click('confirm');await wait();await click('sp-mode',0);
  await click('sp-next');await wait();await covered(p,[1,2,3,4]);
  for(let i=1;i<5;i++){
    assert.ok((await p.locator('.sp-slot .sp-position').nth(i).innerText()).includes(labels[i]));
    await click('sp-slot',i);await wait();
    assert.equal(await p.locator('.sp-slot.is-up').count(),i+1);
  }
  const read=()=>p.evaluate(async()=>Object.values((await api('state')).spreads)[0]);
  const saved=await read();
  assert.deepEqual(saved.layout.positions.map(p=>p.label),labels);
  assert.deepEqual(saved.cards[0],{card:'M18',reversed:true});
  assert.equal(new Set(saved.cards.map(x=>x.card)).size,5);
  await p.reload();await p.fill('#sp-search','转岗');await click('sp-open');
  await p.waitForSelector('.sp-board.sp-choice');
  assert.equal(await p.inputValue('#sp-question'),question);
  assert.deepEqual(await read(),saved);
  console.log('Two choices, paired layout, physical and random cards, search and reload passed');
}
async function clarifiers({p,click,width}){
  const wait=()=>p.waitForFunction(()=>!turning&&!Spreads.pending());
  const rows=()=>p.evaluate(async()=>Object.values((await api('state')).spreads));
  const first=async()=>(await rows())[0];
  const extra=()=>p.locator('.sp-extra');
  const addButton=p.locator('[data-do=sp-add]');
  async function add(){
    assert.equal(await extra().count(),0);
    assert.equal(await addButton.count(),1);
    await click('sp-add');await wait();
    assert.equal(await p.locator('dialog[open],#sp-target,.sp-extras').count(),0,'no target prompt or detached list');
    assert.equal(await extra().count(),1,'one click draws one card');
    assert.equal(await addButton.count(),0,'no second clarifier in this spread');
    const inGrid=p.locator('.sp-field .sp-board .sp-extra .sp-card img.art');
    assert.equal(await inGrid.count(),1);
    assert.ok(await inGrid.last().isVisible());
    const viewport=p.viewportSize();
    for(const w of [320,390,1280]){
      await width(w,w>760?860:659);
      const clear=await p.locator('.sp-board').evaluate(board=>{
        const art=[...board.querySelectorAll('.sp-card')].map(el=>el.getBoundingClientRect());
        const apart=art.every((a,i)=>art.slice(i+1).every(b=>
          Math.min(a.right,b.right)<=Math.max(a.left,b.left)+1||
          Math.min(a.bottom,b.bottom)<=Math.max(a.top,b.top)+1));
        const labels=[...board.querySelectorAll('.sp-position')];
        return apart&&document.documentElement.scrollWidth<=innerWidth+1&&
          labels.every(el=>el.scrollWidth<=el.clientWidth+1);
      });
      assert.ok(clear,'no overlap or clipping at '+w+'px');
      const hint=p.locator('.sp-below .sp-hint');
      if(await hint.count()){
        const row=await p.locator('.sp-below > *').evaluateAll(items=>items.map(el=>el.getBoundingClientRect()));
        assert.ok(Math.max(...row.map(r=>r.top))<Math.min(...row.map(r=>r.bottom)),
          'progress and reading stay visible on the same row at '+w+'px');
      }
    }
    await p.setViewportSize(viewport);
  }
  await p.emulateMedia({reducedMotion:'reduce'});
  await width(390,844);await p.goto(base+'#spreads');await click('sp-new');
  assert.equal(await p.locator('.sp-stock .mw-pack').count(),1);
  assert.equal(await p.locator('.sp-slot').count(),0);
  await click('sp-deck');
  await click('sp-deck');await wait();
  assert.deepEqual(await rows(),[]);
  await click('sp-next');await wait();
  await covered(p,[0,1,2]);
  const dealt=await first();
  await click('sp-slot',0);await wait();
  await add();
  const a=await first();
  assert.equal(a.cards.filter(Boolean).length,1);assert.equal(a.clarifiers[0].slot,null);
  assert.equal(typeof a.clarifiers[0].reversed,'boolean');
  assert.deepEqual(a.concealed,dealt.concealed.slice(1));
  assert.ok(!dealt.concealed.some(c=>c.card===a.clarifiers[0].card));
  await p.evaluate(()=>Spreads.act({dataset:{do:'sp-add'}},true));
  assert.deepEqual(await first(),a,'a stale second click cannot draw another clarifier');
  await click('sp-extra');await click('sp-replace');
  assert.equal(await p.locator('.picker .tile').count(),77);
  await p.locator('.picker .tile[data-id="'+a.concealed[0].card+'"]').click();
  await click('confirm');await wait();
  assert.deepEqual(await first(),a,'a physical clarifier cannot duplicate an unturned card');
  await click('close');
  await click('sp-slot',2);await wait();await click('sp-slot',1);await wait();
  assert.equal(await addButton.count(),0,'revealing the remaining cards does not reset the limit');
  assert.deepEqual((await first()).clarifiers,a.clarifiers);
  await click('sp-view');
  assert.equal(await addButton.count(),0);
  assert.equal(await p.locator('.sp-field .sp-positions .sp-extra').count(),1);
  await click('sp-extra');await click('sp-replace');
  assert.equal(await p.locator('.picker .tile').count(),75);
  const choose=async()=>{
    const tile=p.locator('.picker .tile[aria-pressed="false"]').first();
    const name=await tile.innerText(),id=await tile.getAttribute('data-id');
    await tile.click();await click('orient',1);await click('confirm');await wait();
    return {name,id};
  };
  const manual=await choose();
  const saved=await first();
  assert.deepEqual(saved.clarifiers,[{slot:null,card:manual.id,reversed:true}]);
  assert.equal(new Set(saved.cards.concat(saved.clarifiers).map(x=>x.card)).size,4);
  await p.reload();await p.fill('#sp-search',manual.name);await click('sp-open');
  await p.waitForSelector('.sp-extra');assert.equal(await extra().count(),1);
  assert.equal(await addButton.count(),0);
  assert.deepEqual(await first(),saved);
  await click('sp-extra');
  assert.equal(await p.locator('[data-do=sp-target-edit],#sp-target').count(),0);
  await click('sp-orient');await wait();await click('close');
  assert.deepEqual((await first()).clarifiers[0],{slot:null,card:manual.id,reversed:false});

  // Reopen a pre-change reading whose two clarifiers targeted specific slots.
  // Simply displaying or inspecting either card must preserve both links.
  const legacy=await p.evaluate(async original=>{
    const [reading]=Object.values((await api('state')).spreads);
    return api('spreads/'+reading.id,'PUT',{...reading,
      clarifiers:[{...original,slot:0},{...reading.clarifiers[0],slot:1}]});
  },a.clarifiers[0]);
  await p.reload();await click('sp-open');await p.waitForSelector('.sp-board .sp-extra');
  assert.equal(await extra().count(),2);
  assert.equal(await addButton.count(),0);
  await click('sp-extra');await click('close');
  assert.deepEqual(await first(),legacy);
  await click('sp-extra');await click('sp-replace');
  const newExtra=await p.locator('.picker .tile[aria-pressed="false"]').first().getAttribute('data-id');
  await p.locator('.picker .tile[data-id="'+newExtra+'"]').click();await click('confirm');await wait();
  assert.equal((await first()).clarifiers[0].card,newExtra);
  assert.equal((await first()).clarifiers[0].slot,0);
  const replace=async()=>{
    await click('sp-slot');await click('sp-replace');
    await p.locator('.picker .tile[aria-pressed="false"]').first().click();await click('confirm');
    await p.waitForSelector('[data-do=sp-confirm-replace]');
  };
  await replace();await click('close');assert.deepEqual((await first()).cards,saved.cards);
  await replace();await click('sp-confirm-replace');await wait();
  assert.deepEqual((await first()).clarifiers.map(x=>x.slot),[null,1]);
  await click('sp-slot',1);await click('sp-clear');await click('sp-confirm-clear');await wait();
  assert.deepEqual((await first()).clarifiers.map(x=>x.slot),[null,null]);
  for(let i=0;i<2;i++){
    assert.equal(await addButton.count(),0,'older readings must have no clarifiers left before drawing again');
    await click('sp-extra');await click('sp-clear');await click('sp-confirm-clear');await wait();
  }
  assert.equal(await extra().count(),0);assert.ok(!(await first()).clarifiers);
  assert.equal(await addButton.count(),1);
  await width(1280);
  for(let i=0;i<8;i++){
    await click('sp-new');await click('sp-layout');
    if(i===7){
      await click('sp-create');await p.fill('#sp-template-name','自建补牌');
      await click('sp-cell',12);await p.fill('[data-slot="0"]','单张');await click('sp-store');
    }else await p.locator('[data-do="sp-use"][data-id="'+i+'"]').click();
    await p.waitForSelector('.sp-stock');await click('sp-next');await wait();
    const n=[3,3,3,5,7,10,5,1][i];
    await covered(p,Array.from({length:n},(_,j)=>j));
    assert.equal(await p.locator('.sp-slot.is-up,[data-do=sp-add]').count(),0);
    await click('sp-slot',n-1);await wait();
    await add();
    assert.equal(await extra().count(),1);
    assert.equal(await p.locator('.sp-slot.is-up').count(),1);
  }
  assert.equal((await rows()).filter(x=>x.clarifiers?.length===1).length,8);
  await click('sp-slot');await click('sp-clear');await click('sp-confirm-clear');await wait();
  assert.equal(await extra().count(),0);
  assert.equal(await p.locator('.sp-stock').count(),1);
  await click('sp-mode',1);await click('sp-next');await choose();
  await add();
  assert.equal((await rows()).find(row=>row.layout.name==='自建补牌').clarifiers[0].slot,null);
  console.log('All seven presets and custom layout, one-click in-grid clarifiers, legacy links, exclusions, orientation, reload, replacement and removal passed');
}
run(archive).then(()=>run(deal)).then(()=>run(clarifiers)).then(()=>run(choices)).then(()=>run(flows)).then(()=>run(migration)).then(()=>run(names)).then(()=>run(review)).then(()=>run(shortcuts)).catch(e=>{console.error(e);process.exitCode=1});
