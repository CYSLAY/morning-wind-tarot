// Reopen a synthetic v51 journal with the current build. No old checkout, live
// account, existing browser profile or network access is needed.
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const web=path.resolve(__dirname,'../web');
const html=require('../tools/build-page.cjs')(web).replace(/window\.MW_CLOUD = [^;]*;/,'window.MW_CLOUD = null;');
const home='https://mw-spread-preservation.github.io/morning-wind-tarot/';
const name='morning-wind:/morning-wind-tarot/';
const updatedAt='2026-01-08T03:05:00.000Z';
const layout={name:'旧版三角',positions:[
  {x:0,y:5,label:'出发点'},{x:3,y:0,label:'当下'},{x:6,y:5,label:'可能的结果'}
]};
const complete={id:'a'.repeat(32),rev:8,updatedAt,time:'2026-01-08T11:05',querent:'小栀 <A>',
  question:'怎样安排阅读计划？',notes:'书单先精简。\n周末再回顾。',layout,
  cards:[{card:'M18',reversed:true},{card:'C02',reversed:false},{card:'P11',reversed:true}]};
const partial={id:'b'.repeat(32),rev:3,updatedAt,time:'2026-01-04T07:40',
  question:'旅行前要准备什么？',notes:'先查天气',layout:{name:'时间之流',positions:[
    {x:0,y:0,label:'过去'},{x:1,y:0,label:'现在'},{x:2,y:0,label:'未来趋势'}
  ]},cards:[null,{card:'W03',reversed:false},null]};
const draft={...partial,id:'c'.repeat(32),rev:0,time:'2026-01-07T17:50',question:'尚未保存的想法',notes:'只留在草稿里'};
// The saved spread owns its original layout even after the template changes.
const template={...layout,id:'d'.repeat(32),rev:9,updatedAt,name:'改名后的三角',
  positions:[...layout.positions,{x:2,y:4,label:'下一步'}]};
const removed={id:'e'.repeat(32),deleted:true,rev:12,updatedAt};
const rows={
  days:[{date:'2026-01-08',rev:6,updatedAt,card:'M18',reversed:true,events:'日记',reflection:'复盘',pinned:true}],
  insights:[{id:'M18-1',rev:2,updatedAt,summary:'个人牌意',keywords:'澄清'}],
  spreads:[complete,partial,removed],templates:[template],
  sync:{
    owner:'fixture/owner',
    bases:[complete,partial,removed].map(s=>({key:'spreads/'+s.id,localRev:s.rev,rev:s.rev+3,querentAware:true})),
    backup:{at:updatedAt,rows:[{key:'spreads/'+removed.id,at:updatedAt,rev:removed.rev,value:null}]}
  }
};

async function seed(p,single){
  await p.goto(home+'seed');
  await p.evaluate(({name,rows,draft,single})=>{
    const saved=single?{draft}:{drafts:{[draft.id]:draft}};
    sessionStorage.setItem(name+':spread-session',JSON.stringify({manual:true,...saved}));
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open(name,5);
      open.onupgradeneeded=()=>{
        const db=open.result;
        for(const key of ['days','spreads','templates','insights']){
          const store=db.createObjectStore(key,{keyPath:key==='days'?'date':'id'});
          for(const row of rows[key])store.add(row);
        }
        const sync=db.createObjectStore('sync');
        for(const [key,value] of Object.entries(rows.sync))sync.add(value,key);
      };
      open.onsuccess=()=>{open.result.close();resolve()};
      open.onerror=()=>reject(open.error);
    });
  },{name,rows,draft,single});
}

// Inspect raw stores, including tombstones and version metadata hidden by api('state').
const snapshot=p=>p.evaluate(async name=>{
  const read=req=>new Promise((resolve,reject)=>{
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  const db=await read(indexedDB.open(name));
  try{
    const keys=Array.from(db.objectStoreNames),tx=db.transaction(keys,'readonly');
    const data=await Promise.all(keys.map(async key=>{
      const store=tx.objectStore(key);
      return [key,...await Promise.all([read(store.getAllKeys()),read(store.getAll())])];
    }));
    const {manual,draft,drafts={}}=JSON.parse(sessionStorage.getItem(name+':spread-session'));
    // v51 also understands a single pre-map draft and can promote it to drafts on open.
    if(draft)drafts[draft.id]=draft;
    return {version:db.version,data,manual,drafts};
  }finally{db.close()}
},name);

async function test(browser,width){
  const ctx=await browser.newContext({viewport:{width,height:840},hasTouch:width<500,
    serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
  const errors=[];
  try{
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url()),file=url.pathname.slice(new URL(home).pathname.length);
      if(!url.href.startsWith(home)||file.includes('..')||route.request().method()!=='GET'){
        errors.push('Unexpected request '+url.origin);return route.abort();
      }
      if(file==='seed'||!file)return route.fulfill({contentType:'text/html',body:file?'<!doctype html>':html});
      return route.fulfill({path:path.join(web,file)});
    });
    const p=await ctx.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror',err=>errors.push(err.message));
    await seed(p,width<500);
    const before=await snapshot(p);
    await p.addInitScript(()=>window.addEventListener('mw-write',event=>{
      throw Error('Unexpected write during read-only navigation: '+event.detail.key);
    }));
    const unchanged=async step=>{
      assert.equal(before.version,5);
      assert.deepEqual(await snapshot(p),{...before,version:6},step);
      assert.deepEqual(errors,[],step);
    };
    const entries=p.locator('#sp-list .sp-entry');
    const search=async(text,row)=>{
      await p.fill('#sp-search',text);
      assert.equal(await entries.count(),1,text);
      assert.ok((await entries.innerText()).includes(row.question),text);
    };
    const open=async row=>{
      await p.locator('#sp-list [data-do="sp-open"]').first().click();
      assert.equal(await p.inputValue('#sp-question'),row.question);
      assert.equal(await p.inputValue('#sp-notes'),row.notes);
      await unchanged('open '+row.id);
    };
    await p.goto(home+'#spreads');await p.waitForSelector('#sp-list');
    assert.equal(await entries.count(),3);
    assert.equal(await p.locator('#sp-list [data-do="sp-new"]').count(),1);
    await unchanged('initial render');
    for(const [term,row] of [['小栀',complete],['逆位月亮',complete],['旧版三角',complete],
      ['先查天气',partial],['2026-01-04',partial],['尚未保存',draft]])await search(term,row);
    await unchanged('search');
    for(const row of [complete,partial]){
      await search(row.question,row);await open(row);
      await p.locator('[data-do="sp-history"]').click();await p.waitForSelector('#sp-list');
      await unchanged('return from '+row.id);
    }
    await p.reload();await p.waitForSelector('#sp-list');
    assert.equal(await entries.count(),3);
    await unchanged('reload');
    // Returning from an actual draft intentionally saves it in v51. Only inspect it.
    await search(draft.question,draft);await open(draft);
    console.log('v51 spread history, search, read-only opens, drafts and raw storage preserved at '+width+'px');
  }finally{await ctx.close()}
}

(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try{await test(browser,390);await test(browser,1280)}finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
