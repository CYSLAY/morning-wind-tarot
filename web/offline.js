// Cache public journal assets only. Never store requests to Auth, the Data API,
// third-party URLs, callback parameters, or the user's journal in Cache Storage.
'use strict';
const base=self.registration.scope;
const name='morning-wind:'+base+':public-v70';
const href=file=>new URL(file,base).href;
const core=['','nebula.webp','twin-orbit-stars.webp','paper.svg','moon.svg','sunrise.svg','orbit.svg',
  'mw-auth.js?v=2.121.0'];
const ids=['M','C','W','S','P'].flatMap(suit=>Array.from({length:suit==='M'?22:14},
  (_,i)=>suit+String(i+(suit==='M'?0:1)).padStart(2,'0')));
const cardVersions={M14:'3.5.1',W10:'3.5.2',C03:'3.5.3'};
for(const id of ['C08','C14','S02','S04','S07','S11','S12','W05'])cardVersions[id]='3.5.4';
const previousVersions={...cardVersions};
for(const id of ['W10','M16','W05','C03','C11','S01'])cardVersions[id]='3.5.5';
cardVersions.M10='3.5.6';
cardVersions.M14='3.5.7';
const cardUrl=(id,full=false)=>`cards/${full?'':'thumb/'}${id}.webp?v=${cardVersions[id]||'3.5'}`;
async function install(){
  const cache=await caches.open(name);
  const page=await fetch(base,{cache:'reload',credentials:'omit'});
  if(!page.ok)throw new Error('Page unavailable');
  const html=await page.clone().text();
  const scripts=[...html.matchAll(/(?:src|href)="([a-z0-9.-]+\.(?:js|css)(?:\?v=[a-z0-9.-]+)?)"/gi)].map(m=>m[1]);
  const files=[...core.slice(1),...scripts,...ids.map(id=>cardUrl(id))];
  const jobs=async()=>{
    while(files.length)await cache.add(new Request(href(files.pop()),{credentials:'omit'}));
  };
  await Promise.all(Array.from({length:5},jobs));
  await cache.put(base,page);
  await self.skipWaiting();
}
self.addEventListener('install',e=>e.waitUntil(install()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const key of await caches.keys()){
    if(key.startsWith('morning-wind:'+base+':public-v')&&key!==name)await caches.delete(key);
  }
  await self.clients.claim();
})()));
const cached=key=>caches.match(key,{cacheName:name}).catch(()=>undefined);
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function unavailable(){
  return new Response('<!doctype html><html lang="zh-CN"><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>晨风塔罗</title><body style="background:#080e22;color:#fff4dc;padding:32px 20px">'+
    '<h2>晨风塔罗</h2><p>页面暂时无法加载，请检查网络后重试。无需清除浏览器数据。</p>'+
    '<a style="color:#f4ce94" href="">重新打开</a></body></html>',
    {status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
}
self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET'||!req.url.startsWith(base)||req.headers.has('authorization'))return;
  const rel=req.url.slice(base.length).split('#')[0];
  const page=/^(?:index\.html)?(?:\?v=\d+)?$/.test(rel);
  const image=/^cards\/(thumb\/)?([MCWSP][0-9]{2})\.webp\?v=(3\.5(?:\.\d+)?)$/.exec(rel);
  if(!page&&!image&&!core.includes(rel)&&!/^[a-z0-9.-]+\.(?:js|css)(?:\?v=[a-z0-9.-]+)?$/i.test(rel))return;
  if(image){
    const [,small,id,version]=image;
    // Only redirect versions actually released for this card.
    if(!ids.includes(id)||!['3.5',previousVersions[id],cardVersions[id]].includes(version))return;
    const path=cardUrl(id,!small);
    const target=rel===path?req:href(path);
    e.respondWith((async()=>{
      const hit=small&&await Promise.race([cached(target),delay(500)]);
      if(hit)return hit;
      const res=await fetch(target).catch(()=>null);
      if(res?.ok)return res;
      return await cached(href(cardUrl(id)))||res||Response.error();
    })());
    return;
  }
  // Cache Storage can be slow or unavailable on mobile. Always start the
  // network independently, and never hold a good response for a cache write.
  const key=page?base:req;
  const controller=new AbortController();
  const network=fetch(req,{signal:controller.signal}).then(async res=>{
    if(!res.ok)return null;
    // Include the body in the deadline, even if headers arrived immediately.
    if(page)await res.clone().arrayBuffer();
    return res;
  }).catch(()=>null);
  e.waitUntil(network.then(async res=>{
    if(res&&!res.redirected){
      const copy=res.clone();
      await (await caches.open(name)).put(key,copy);
    }
  }).catch(()=>{}));
  const load=async()=>{
    const first=page?await Promise.race([network,delay(3000)]):await network;
    if(first)return first;
    const fallback=cached(key);
    return await Promise.race([fallback,network])||await network||await fallback;
  };
  e.respondWith((async()=>{
    if(!page)return await load()||Response.error();
    // The OS may have evicted the cached page. Bound the whole navigation too.
    const result=await Promise.race([load(),delay(12000)]);
    if(result)return result;
    controller.abort();
    return unavailable();
  })());
});
