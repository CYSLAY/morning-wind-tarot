// Isolated static origin. Simulate Pages on localhost; never start the real journal.
'use strict';
const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const web=path.resolve(__dirname,'../web');
const page=require('../tools/build-page.cjs')(web)
  .replace("!location.hostname.endsWith('.github.io')","location.hostname!=='127.0.0.1'");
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
    p.setDefaultTimeout(10000);
    const url='http://127.0.0.1:'+server.address().port+'/';
    const cachePrefix='morning-wind:'+url+':public-v';
    const revised={M14:'3.5.1',W10:'3.5.2',C03:'3.5.3'};
    const updated=['C08','C14','S02','S04','S07','S11','S12','W05'];
    for(const id of updated)revised[id]='3.5.4';
    const current=Object.entries(revised).flatMap(([id,version])=>[
      '/cards/thumb/'+id+'.webp?v='+version,'/cards/'+id+'.webp?v='+version
    ]);
    const legacy=current.map(path=>path.replace(/\?v=.*/,'?v=3.5'));
    // Simulate all eight stale thumbnails from the previous cache.
    await p.goto(url+'moon.svg');
    await p.evaluate(async ([name,ids])=>{
      const cache=await caches.open(name);
      for(const id of ids)await cache.put('/cards/thumb/'+id+'.webp?v=3.5',new Response('obsolete'));
    },[cachePrefix+'42',updated]);
    await p.goto(url+'#spreads');
    await p.waitForFunction(()=>navigator.serviceWorker.controller);
    assert.deepEqual(await p.evaluate(()=>caches.keys()),[cachePrefix+'43']);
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
    const served=()=>p.evaluate(paths=>Promise.all(paths.map(async path=>{
      const response=await fetch(path);
      const bitmap=await createImageBitmap(await response.blob());
      bitmap.close();
      return response.headers.get('x-served-path');
    })),[...current,...legacy]);
    assert.deepEqual(await served(),[...current,...current]);
    slow=true;
    await p.goto(url+'?v=37#spreads',{timeout:7000});
    await p.waitForSelector('#sp-list');
    slow=false;
    await c.setOffline(true);await p.reload();await p.waitForSelector('#sp-list');
    const thumbnails=current.map(path=>path.replace(/^\/cards\/(?!thumb\/)/,'/cards/thumb/'));
    assert.deepEqual(await served(),[...thumbnails,...thumbnails]);
    await click('sp-new');await p.fill('#sp-question','离线测试');await click('sp-slot');
    await p.waitForFunction(()=>!Spreads.pending()&&document.querySelector('.sp-slot.is-up img')?.naturalWidth);
    await p.reload();await p.getByText('离线测试',{exact:true}).waitFor();
    await click('day');await click('draw');
    await p.waitForFunction(()=>document.querySelector('.big-card img:not([src*=orbit])')?.naturalWidth===256);
    await p.fill('#events','离线日记');await click('save');
    await p.waitForFunction(()=>!busy&&!dirty());await p.reload();
    await p.waitForSelector('#events');assert.equal(await p.inputValue('#events'),'离线日记');
    // Eviction of the public page must leave a working recovery link and the journal intact.
    await p.evaluate(async url=>{
      const cache=await caches.open((await caches.keys())[0]);
      await cache.delete(url);
    },url);
    assert.equal((await p.reload()).status(),503);
    await c.setOffline(false);
    await p.getByRole('link',{name:'重新打开'}).click();
    assert.equal(await p.inputValue('#events'),'离线日记');
    console.log('v43 cache upgrade, 11 legacy/current card pairs, slow response, offline restart, 78 thumbnails, daily draw, note, partial spread and cache eviction passed');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
