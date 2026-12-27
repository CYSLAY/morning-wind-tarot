// Fresh in-memory browser profiles only. All requests are intercepted.
'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const web=path.resolve(__dirname,'../web'),base='https://fixture.github.io/backup/';
const page=require('../tools/build-page.cjs')(web)
  .replace(/window\.MW_CLOUD = [^;]*;/,'window.MW_CLOUD = null;');
const date='2024-03-01',id='d'.repeat(32),data={name:'晨风塔罗',entries:[]};
const original={date,card:'M18',reversed:true,events:'原文',reflection:'观察',rev:1};
const added={...original,date:'2024-03-02',morning:'清晨',verdict:'unclear',pinned:true,
  rev:99,updatedAt:'invalid',cardName:'不应写入',owner:'ignored'};
const layout={id,name:'<img src=x onerror=alert()>',positions:[{label:'过去',x:0,y:0}]};
const spread={id,question:'测试',time:date+'T12:00',notes:'',layout,cards:[{card:'P14',reversed:true}]};
const clarifiers=[{slot:null,card:'S02',reversed:true},{slot:0,card:'C12',reversed:false}];
const concealed=[{slot:1,card:'M21',reversed:true}];
const partial={...spread,cards:[...spread.cards,null],concealed,clarifiers,
  layout:{...layout,positions:[...layout.positions,{label:'现在',x:1,y:0}]}};
const querent='小<b>星</b>𠮷',legacyId='e'.repeat(32);
const insight={id:'M08-0',summary:'个人牌意',keywords:'耐心'};
const full={...data,schemaVersion:2,spreads:[{...partial,querent:'　'+querent+' '},{...spread,id:legacyId}],
  templates:[layout],insights:[insight],
  entries:[original,added,{...original,date:'2024-03-03'},{...original,date:'2024-03-04'}]};

async function run(browser){
  const errors=[];
  const context=await browser.newContext({viewport:{width:360,height:760},serviceWorkers:'block'});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(!url.href.startsWith(base)){errors.push('Unexpected request '+url.origin);return route.abort()}
    const file=url.pathname.slice(new URL(base).pathname.length);
    if(!file)return route.fulfill({contentType:'text/html',body:page});
    return route.fulfill({path:path.join(web,file)});
  });
  const p=await context.newPage();
  p.setDefaultTimeout(7000);
  p.on('pageerror',e=>errors.push(e.message));
  const locator=action=>p.locator('[data-do="'+action+'"]');
  const click=action=>locator(action).click();
  const state=()=>p.evaluate(()=>api('state'));
  async function load(value){
    const chooser=p.waitForEvent('filechooser');
    await click('backup-open');
    await (await chooser).setFiles({name:'日记.json',mimeType:'application/json',
      buffer:Buffer.from(typeof value==='string'?value:JSON.stringify(value))});
  }
  async function preview(value){
    await load(value);
    await p.locator('dialog.backup').waitFor();
    assert.ok(await p.locator('dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  }
  async function download(action){
    const event=p.waitForEvent('download');
    await click(action);
    const stream=await (await event).createReadStream(),chunks=[];
    for await(const part of stream)chunks.push(part);
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  await p.goto(base+'#'+added.date);
  await locator('settings').waitFor();
  await p.evaluate(async original=>{
    const put=(date,events)=>api('entries/'+date,'PUT',{...original,date,events,rev:0});
    await put(original.date,original.events);
    await put('2024-03-03','本机编辑');
    await put('2024-03-04','已删除');
    await api('entries/2024-03-04','DELETE',{rev:1});
    window.imports=0;
    addEventListener('mw-write',()=>window.imports++);
  },original);
  const before=await state();
  await click('settings');
  await preview(full);
  assert.deepEqual(await p.locator('.backup tbody tr:first-child td').allTextContents(),['1','1','1','1']);
  assert.equal(await p.locator('.backup img').count(),0);
  assert.ok((await p.locator('.backup').textContent()).includes(layout.name));
  assert.equal(await p.locator('.backup li b').count(),0);
  assert.ok((await p.locator('.backup').textContent()).includes(' · '+querent));
  assert.match(await p.locator('.backup').textContent(),/2 张补牌/);
  assert.match(await p.locator('.backup').textContent(),/1 张待翻开/);
  assert.doesNotMatch(await p.locator('.backup').textContent(),/世界|M21/);
  assert.deepEqual(await state(),before);
  await click('backup-cancel');
  assert.deepEqual(await state(),before);
  await preview(full);
  await click('backup-confirm');
  await p.locator('dialog').waitFor({state:'hidden'});
  await p.waitForFunction(()=>entry.morning==='清晨'&&insights['M08-0']?.summary==='个人牌意');
  const after=await state(),saved=after.entries[added.date];
  assert.equal(await p.evaluate(()=>window.imports),1);
  assert.equal(saved.rev,1);
  assert.equal(saved.pinned,true);
  assert.equal(saved.verdict,'unclear');
  assert.equal(saved.cardName,undefined);
  assert.equal(saved.owner,undefined);
  assert.equal(after.entries['2024-03-04'],undefined);
  assert.deepEqual(after.entries['2024-03-03'],before.entries['2024-03-03']);
  assert.equal(after.templates[id].name,layout.name);
  assert.equal(after.spreads[id].cards[0].card,'P14');
  assert.equal(after.spreads[id].querent,querent);
  assert.deepEqual(after.spreads[id].clarifiers,clarifiers);
  assert.deepEqual(after.spreads[id].concealed,concealed);
  assert.ok(!Object.hasOwn(after.spreads[legacyId],'concealed'));
  assert.ok(!Object.hasOwn(after.spreads[legacyId],'clarifiers'));
  assert.ok(!Object.hasOwn(after.spreads[legacyId],'querent'));
  assert.equal(after.insights[insight.id].keywords,insight.keywords);
  await click('settings');
  const prior=await download('backup-previous');
  assert.deepEqual(prior.entries,Object.values(before.entries));
  assert.deepEqual(prior.insights,[]);
  assert.equal(prior.schemaVersion,2);
  const exported=await download('export');
  assert.equal(exported.schemaVersion,2);
  assert.deepEqual(exported.insights,Object.values(after.insights));
  assert.equal(exported.spreads.find(r=>r.id===id).querent,querent);
  assert.deepEqual(exported.spreads.find(r=>r.id===id).clarifiers,clarifiers);
  assert.deepEqual(exported.spreads.find(r=>r.id===id).concealed,concealed);
  await preview({...data,spreads:[{...spread,querent}]});
  assert.deepEqual(await p.locator('.backup tbody tr:nth-child(2) td').allTextContents(),['0','0','1','0']);
  await click('backup-cancel');
  for(const value of [full,exported,prior,{...data,entries:[original]}]){
    await preview(value);
    assert.equal(await locator('backup-confirm').count(),0);
    await click('backup-cancel');
  }
  assert.equal(await p.evaluate(()=>window.imports),1);
  assert.deepEqual(await state(),after);
  for(const invalid of ['{',{}, {...data,schemaVersion:3},{...data,entries:[original,original]},
    {...data,entries:[{...original,date:'2024-02-30'}]},{...data,entries:[{...added,deleted:true}]},
    {...full,entries:[{...added,pinned:'yes'}]},{...full,insights:[{...insight,id:'M22-1'}]},
    ...[null,'甲\n乙','甲\0乙','𠮷'.repeat(81)].map(querent=>({...full,spreads:[{...spread,querent}]})),
    ...[null,[null],[{slot:0,...spread.cards[0]}],[...clarifiers,clarifiers[0]],
      [{...clarifiers[0],slot:1}],[{...clarifiers[0],reversed:'no'}]].map(clarifiers=>({...full,spreads:[{...spread,clarifiers}]})),
    ...[null,[null],[{...concealed[0],slot:0}],[{...concealed[0],card:'S02'}],concealed.concat(concealed)]
      .map(concealed=>({...full,spreads:[{...partial,concealed}]})),
    {...full,spreads:[{...spread,cards:[]}]},{...full,templates:[{...layout,id:'__proto__'}]}]){
    await load(invalid);
    await p.locator('#dialog-message').waitFor();
    assert.equal(await locator('backup-confirm').count(),0);
    await click('close');await click('settings');
  }
  assert.deepEqual(await state(),after);
  // Insert the last proposed key from a second writer just after preview. A
  // transaction may have queued the first add but must abort it and its snapshot.
  const first={...original,date:'2024-03-05'},last={...original,date:'2024-03-06'};
  await preview({...data,entries:[first,last]});
  await p.evaluate(row=>api('entries/'+row.date,'PUT',{...row,rev:0,events:'并发写入'}),last);
  await click('backup-confirm');
  await p.locator('#dialog-message').waitFor();
  const race=await state();
  assert.equal(race.entries[first.date],undefined);
  assert.equal(race.entries[last.date].events,'并发写入');
  await click('backup-cancel');
  assert.deepEqual(await download('backup-previous'),prior);
  await preview({...data,entries:[first]});
  await p.evaluate(async()=>{
    const db=await browserJournal.open();
    const tx=db.transaction('sync','readwrite');
    tx.objectStore('sync').put('another-fixture','owner');
    return new Promise(resolve=>tx.oncomplete=()=>resolve());
  });
  await click('backup-confirm');
  await p.locator('#dialog-message').waitFor();
  assert.deepEqual(await state(),race);
  assert.deepEqual(errors,[]);
  await context.close();
}
(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{await run(browser);console.log('Backup preview, validation, atomic import, snapshot and races passed.')}
  finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
