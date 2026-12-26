// Isolated static origin. Simulate Pages on localhost; never start the real journal.
'use strict';
const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const web=path.resolve(__dirname,'../web');
const types={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.html':'text/html'};
const server=http.createServer((req,res)=>{
  const route=new URL(req.url,'http://localhost').pathname;
  const file=path.resolve(web,route.slice(1)||'index.html');
  if(!file.startsWith(web+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return}
  res.setHeader('content-type',types[path.extname(file)]||'application/octet-stream');
  if(route==='/browser-journal.js'){
    res.end(fs.readFileSync(file,'utf8').replace("!location.hostname.endsWith('.github.io')","location.hostname!=='127.0.0.1'"));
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
    await p.goto(url+'#spreads');
    await p.waitForFunction(()=>navigator.serviceWorker.controller);
    const cached=await p.evaluate(async()=>{
      const cache=await caches.open((await caches.keys())[0]);return (await cache.keys()).map(r=>r.url);
    });
    assert.equal(cached.filter(s=>s.includes('cards/thumb/')).length,78);
    assert.ok(cached.every(s=>s.startsWith(url)&&!s.includes('code=')));
    await c.setOffline(true);await p.reload();await p.waitForSelector('#sp-list');
    await click('sp-new');await p.fill('#sp-question','离线测试');await click('sp-slot');
    await p.waitForFunction(()=>!Spreads.pending()&&document.querySelector('.sp-slot.is-up img')?.naturalWidth);
    await p.reload();await p.getByText('离线测试',{exact:true}).waitFor();
    await click('day');await click('draw');
    await p.waitForFunction(()=>document.querySelector('.big-card img:not([src*=orbit])')?.naturalWidth===256);
    await p.fill('#events','离线日记');await click('save');
    await p.waitForFunction(()=>!busy&&!dirty());await p.reload();
    await p.waitForSelector('#events');assert.equal(await p.inputValue('#events'),'离线日记');
    console.log('Offline restart, 78 thumbnails, daily draw, note and partial spread passed');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
