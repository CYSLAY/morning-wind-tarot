// Run in disposable browser contexts with all network requests intercepted.
'use strict';
const {chromium,webkit,devices}=require('playwright');
const assert=require('node:assert/strict'),path=require('node:path');
const web=path.resolve(__dirname,'../web'),html=require('../tools/build-page.cjs')(web);
const home='https://cyslay.github.io/morning-wind-tarot/';
const date='2025-01-01',name='morning-wind:'+new URL(home).pathname;
const rows={
  days:{date,card:'M18',reversed:true,events:'旧记录',reflection:'旧解读',rev:3},
  templates:{id:'a'.repeat(32),name:'我的牌阵',positions:[{label:'方向',x:0,y:0}],rev:1}
};
rows.spreads={id:'b'.repeat(32),question:'旧问题',time:date+'T08:20',notes:'',layout:rows.templates,cards:[null],rev:1};

async function check(browser,mode){
  const ctx=await browser.newContext({...devices['iPhone 15 Pro'],serviceWorkers:'block'});
  try{
    const scripts=[],errors=[];
    let truncate=mode==='incomplete';
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(!url.href.startsWith(home))return route.abort();
      const file=url.pathname.slice(new URL(home).pathname.length);
      if(!file)return route.fulfill({contentType:'text/html',body:truncate?html.slice(0,html.lastIndexOf('<script>')):html});
      if(/\.(css|js)$/.test(file)){scripts.push(file);return route.abort()}
      if(file==='seed')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
      return route.fulfill({path:path.join(web,file)});
    });
    const seed=await ctx.newPage();
    await seed.goto(home+'seed');
    await seed.evaluate(({name,rows})=>new Promise((resolve,reject)=>{
      const r=indexedDB.open(name,2);
      r.onupgradeneeded=()=>{
        for(const [key,row] of Object.entries(rows))
          r.result.createObjectStore(key,{keyPath:key==='days'?'date':'id'}).put(row);
      };
      r.onsuccess=()=>{window.held=r.result;resolve()};
      r.onerror=()=>reject(r.error);
    }),{name,rows});
    if(mode!=='blocked')await seed.close();
    const p=await ctx.newPage();
    p.setDefaultTimeout(15000);
    p.on('pageerror',e=>errors.push(e.message));
    await p.addInitScript(mode=>{
      if(sessionStorage.recovered)return;
      const open=IDBFactory.prototype.open,tx=IDBDatabase.prototype.transaction;
      let first=true;
      IDBFactory.prototype.open=function(...args){
        if(mode==='stuck'||(mode==='open-once'&&first)){first=false;return {}}
        return open.apply(this,args);
      };
      IDBDatabase.prototype.transaction=function(...args){
        if(mode==='read-once'&&first&&args[1]==='readonly'){
          first=false;
          return {objectStore:()=>({getAll:()=>({})}),abort(){}};
        }
        return tx.apply(this,args);
      };
    },mode);
    await p.goto(home+'?v=37#'+date);
    if(['stuck','blocked','incomplete'].includes(mode)){
      const retry=p.getByRole('button',{name:'重新打开'});
      await retry.waitFor();
      assert.match(await p.innerText('#app'),{blocked:/关闭其他/,stuck:/读取本机日记超时/,incomplete:/重新加载/}[mode]);
      await p.locator('.brand').click();
      await p.keyboard.press('Control+s');
      assert.equal(await p.locator('#nav button, #events, dialog[open]').count(),0);
      if(mode==='blocked')await seed.close();
      truncate=false;
      await p.evaluate(()=>{sessionStorage.recovered='yes'});
      await retry.click();
    }
    // A saved date link must still open its entry directly, including after a retry.
    await p.locator('.desk.day-compact #events').waitFor();
    assert.equal(await p.inputValue('#events'),rows.days.events);
    assert.equal(await p.locator('#nav button').count(),4);
    if(mode==='healthy'){
      await p.locator('[data-do=day-cover]').first().click();
      await p.locator('.desk.day-cover .big-card[data-do=day-detail] img.reverse').waitFor();
      await p.locator('.day-cover [data-do=zoom]').waitFor();
      await p.locator('.day-cover [data-do=day-detail].primary').waitFor();
      assert.equal(await p.locator('#events').isVisible(),false);
      await p.locator('[data-do=day-detail]').first().click();
      await p.locator('.day-compact #events').waitFor();
      assert.equal(await p.inputValue('#events'),rows.days.events);
      await p.locator('#nav [data-do=day]').click();
      await p.locator('.desk.day-cover .big-card.back[data-do=draw]').waitFor();
      await p.locator('.day-cover [data-do=choose]').waitFor();
    }
    const result=await p.evaluate(()=>api('state'));
    assert.deepEqual(result.entries,{[date]:rows.days});
    assert.deepEqual(result.templates,{[rows.templates.id]:rows.templates});
    assert.deepEqual(result.spreads,{[rows.spreads.id]:rows.spreads});
    assert.deepEqual(scripts,[]);
    assert.deepEqual(errors,[]);
    console.log(mode,'passed');
  }finally{await ctx.close()}
}
(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{
    await Promise.all(['healthy','blocked','open-once','read-once','stuck','incomplete'].map(m=>check(browser,m)));
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
