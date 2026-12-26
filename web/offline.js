// Cache public journal assets only. Never store requests to Auth, the Data API,
// third-party URLs, callback parameters, or the user's journal in Cache Storage.
'use strict';
const base=self.registration.scope;
const name='morning-wind:'+base+':public-v36';
const href=file=>new URL(file,base).href;
const core=['','nebula.webp','twin-orbit-stars.webp','paper.svg','moon.svg','sunrise.svg','orbit.svg',
  'mw-auth.js?v=2.121.0'];
const ids=['M','C','W','S','P'].flatMap(suit=>Array.from({length:suit==='M'?22:14},
  (_,i)=>suit+String(i+(suit==='M'?0:1)).padStart(2,'0')));
const thumb=id=>'cards/thumb/'+id+'.webp?v=3.5';
async function install(){
  const cache=await caches.open(name);
  const page=await fetch(base,{cache:'reload',credentials:'omit'});
  if(!page.ok)throw new Error('Page unavailable');
  const html=await page.clone().text();
  const scripts=[...html.matchAll(/(?:src|href)="([a-z0-9.-]+\.(?:js|css)(?:\?v=[a-z0-9.-]+)?)"/gi)].map(m=>m[1]);
  const files=[...core.slice(1),...scripts,...ids.map(thumb)];
  const jobs=async()=>{
    while(files.length)await cache.add(new Request(href(files.pop()),{credentials:'omit'}));
  };
  await Promise.all(Array.from({length:5},jobs));
  await cache.put(base,page);
}
self.addEventListener('install',e=>e.waitUntil(install()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const key of await caches.keys()){
    if(key.startsWith('morning-wind:'+base+':public-v')&&key!==name)await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET'||!req.url.startsWith(base)||req.headers.has('authorization'))return;
  const rel=req.url.slice(base.length).split('#')[0];
  const page=rel===''||rel==='index.html';
  const image=/^cards\/(thumb\/)?([MCWSP][0-9]{2})\.webp\?v=3\.5$/.exec(rel);
  if(!page&&!image&&!core.includes(rel)&&!/^[a-z0-9.-]+\.(?:js|css)(?:\?v=[a-z0-9.-]+)?$/i.test(rel))return;
  e.respondWith((async()=>{
    const cache=await caches.open(name);
    if(image?.[1]){
      const hit=await cache.match(req);
      if(hit)return hit;
    }
    // Prefer the published version. A full-sized face falls back to its thumbnail.
    try{
      const res=await fetch(req);
      if(res.ok&&!image&&!res.redirected)await cache.put(page?base:req,res.clone()).catch(()=>{});
      if(res.ok||res.status<500)return res;
    }catch{}
    return await cache.match(image?href(thumb(image[2])):page?base:req)||Response.error();
  })());
});
