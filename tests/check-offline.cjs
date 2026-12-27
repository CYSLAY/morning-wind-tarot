// Isolated static origin. Simulate Pages on localhost; never start the real journal.
'use strict';
const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const web=path.resolve(__dirname,'../web');
const page=require('../tools/build-page.cjs')(web)
  .replace(/window\.MW_CLOUD = [^;]*;/,'window.MW_CLOUD = null;')
  .replace("location.hostname.endsWith('.github.io')","location.hostname==='127.0.0.1'");
let slow=false;
const types={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.html':'text/html'};
const server=http.createServer((req,res)=>{
  const route=new URL(req.url,'http://localhost').pathname;
  const file=path.resolve(web,route.slice(1)||'index.html');
  if(!file.startsWith(web+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return}
  res.setHeader('content-type',types[path.extname(file)]||'application/octet-stream');
  if(route.startsWith('/cards/'))res.setHeader('x-served-path',req.url);
  if(route==='/'){
    if(slow){res.flushHeaders();setTimeout(()=>res.end(page),10000).unref()}
    else res.end(page);
  }else fs.createReadStream(file).pipe(res);
});
(async()=>{
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  try{
    const c=await browser.newContext({viewport:{width:360,height:790},reducedMotion:'reduce'});
    const p=await c.newPage();
    const click=action=>p.locator('[data-do="'+action+'"]').first().click();
    const openDetail=async()=>{
      await p.waitForSelector('.desk.day-cover .big-card[data-do=day-detail]');
      assert.equal(await p.locator('#events').isVisible(),false);
      await click('day-detail');
      await p.waitForSelector('.desk.day-compact #events');
    };
    p.setDefaultTimeout(10000);
    const url='http://127.0.0.1:'+server.address().port+'/';
    const cachePrefix='morning-wind:'+url+':public-v';
    const revised={M14:'3.5.1',W10:'3.5.2',C03:'3.5.3'};
    for(const id of ['C08','C14','S02','S04','S07','S11','S12','W05'])revised[id]='3.5.4';
    const updated={W10:'3.5.2',M16:'3.5',W05:'3.5.4',C03:'3.5.3',C11:'3.5',S01:'3.5'};
    for(const id of Object.keys(updated))revised[id]='3.5.5';
    revised.M10='3.5.6';
    updated.M14=revised.M14;
    revised.M14='3.5.7';
    // Simulate a previous app shell and older thumbnails.
    await p.goto(url+'moon.svg');
    await p.evaluate(async ([prefix,versions])=>{
      const cache=await caches.open(prefix+'43');
      for(const [id,v] of Object.entries(versions))await cache.put('/cards/thumb/'+id+'.webp?v='+v,new Response('obsolete'));
      const previous=await caches.open(prefix+'44');
      await previous.put('/cards/thumb/M10.webp?v=3.5',new Response('obsolete'));
      const priorShell=await caches.open(prefix+'69');
      await priorShell.put('/cards/thumb/M14.webp?v=3.5.1',new Response('obsolete'));
      await priorShell.put('/',new Response('obsolete'));
    },[cachePrefix,updated]);
    await p.goto(url+'#spreads');
    await p.waitForFunction(()=>navigator.serviceWorker.controller);
    assert.deepEqual(await p.evaluate(()=>caches.keys()),[cachePrefix+'70']);
    const cached=await p.evaluate(async()=>{
      const cache=await caches.open((await caches.keys())[0]);return (await cache.keys()).map(r=>r.url);
    });
    assert.equal(cached.filter(s=>s.includes('cards/thumb/')).length,78);
    assert.ok(cached.every(s=>s.startsWith(url)&&!s.includes('code=')));
    const faces=await p.evaluate(()=>deck.map(({id})=>[id,cardUrl(id),cardUrl(id,true)]));
    assert.equal(faces.length,78);
    for(const [id,small,full] of faces){
      const file=id+'.webp?v='+(revised[id]||'3.5');
      assert.equal(small,'cards/thumb/'+file);
      assert.equal(full,'cards/'+file);
      assert.ok(cached.includes(url+small));
    }
    const requests=[],online=[],offline=[];
    for(const [id,latest] of Object.entries(revised)){
      for(const version of new Set(['3.5',updated[id]||'3.5',latest])){
        for(const folder of ['/cards/','/cards/thumb/']){
          requests.push(folder+id+'.webp?v='+version);
          online.push(folder+id+'.webp?v='+latest);
          offline.push('/cards/thumb/'+id+'.webp?v='+latest);
        }
      }
    }
    const served=()=>p.evaluate(paths=>Promise.all(paths.map(async path=>{
      const response=await fetch(path);
      const bitmap=await createImageBitmap(await response.blob());
      bitmap.close();
      return response.headers.get('x-served-path');
    })),requests);
    assert.deepEqual(await served(),online);
    // Other cards' revisions, future versions and extra query fields must bypass the worker.
    for(const path of ['cards/W10.webp?v=3.5.3','cards/thumb/M16.webp?v=3.5.6','cards/M16.webp?v=3.5.6',
      'cards/M10.webp?v=3.5.7','cards/M14.webp?v=3.5.6','cards/thumb/M14.webp?v=3.5.8','cards/W05.webp?v=3.5.4&extra=1']){
      const response=p.waitForResponse(url+path);
      await p.evaluate(path=>fetch(path,{cache:'no-store'}).then(r=>r.ok),path);
      assert.equal((await response).fromServiceWorker(),false,path);
    }
    slow=true;
    await p.goto(url+'?v=44#spreads',{timeout:7000});
    await p.waitForSelector('#sp-list');
    slow=false;
    await c.setOffline(true);await p.reload();await p.waitForSelector('#sp-list');
    assert.deepEqual(await served(),offline);
    await click('sp-new');await p.fill('#sp-question','离线测试');await click('sp-next');
    await p.waitForFunction(()=>!turning&&!Spreads.pending()&&document.querySelectorAll('.sp-slot.is-down').length===3);
    const dealt=await p.evaluate(async()=>Object.values((await api('state')).spreads)[0].concealed);
    assert.equal(dealt.length,3);
    await p.reload();await click('sp-open');
    await p.waitForFunction(()=>document.querySelector('.sp-slot.is-down img')?.naturalWidth);
    assert.equal(await p.locator('.sp-slot.is-down').count(),3);
    await p.locator('.sp-slot[data-index="2"]').click();
    await p.waitForFunction(()=>!Spreads.pending()&&document.querySelector('.sp-slot.is-up img')?.naturalWidth);
    const partial=await p.evaluate(async()=>Object.values((await api('state')).spreads)[0]);
    assert.deepEqual(partial.concealed,dealt.slice(0,2));
    assert.deepEqual(partial.cards[2],{card:dealt[2].card,reversed:dealt[2].reversed});
    await p.reload();await p.getByText('离线测试',{exact:true}).waitFor();
    await click('day');
    await p.locator('.desk.day-cover .big-card.back[data-do=draw]').click();
    await p.waitForFunction(()=>document.querySelector('.day-cover .big-card[data-do=day-detail] img')?.naturalWidth===256);
    await openDetail();
    if(!await p.locator('#morning').isVisible())await click('am');
    await p.fill('#morning','离线第一印象');await click('pm');
    await p.fill('#events','离线日记');await click('verdict');await click('pin');await click('save');
    await click('personal');await p.fill('#my-summary','离线牌意');await click('close');
    await p.waitForFunction(()=>!busy&&!dirty());await p.reload();
    await openDetail();
    assert.equal(await p.inputValue('#events'),'离线日记');
    assert.equal(await p.inputValue('#morning'),'离线第一印象');
    assert.equal(await p.locator('.verdict [aria-pressed=true]').innerText(),'有呼应');
    await click('personal');assert.equal(await p.inputValue('#my-summary'),'离线牌意');await click('close');
    // Eviction of the public page must leave a working recovery link and the journal intact.
    await p.evaluate(async url=>{
      const cache=await caches.open((await caches.keys())[0]);
      await cache.delete(url);
    },url);
    assert.equal((await p.reload()).status(),503);
    await c.setOffline(false);
    await p.getByRole('link',{name:'重新打开'}).click();
    await openDetail();
    assert.equal(await p.inputValue('#events'),'离线日记');
    console.log('v70 cache upgrade, M14 and legacy/current images, unknown query bypass, slow response, offline restart, 78 thumbnails, daily cover, draw, note, partial spread and cache eviction passed');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
