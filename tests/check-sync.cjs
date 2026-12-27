// Run with Playwright and Chromium. All URLs are intercepted, including Auth and RPC.
// Two fresh browser profiles use synthetic sessions and an in-memory version log.
'use strict';
const {chromium,webkit}=require('playwright');
const path=require('node:path'),assert=require('node:assert/strict');
const web=path.resolve(__dirname,'../web');
const base='https://cyslay.github.io/morning-wind-tarot/';
const project='abcdefghijklmnopqrst';
const config={url:'https://'+project+'.supabase.co',key:'sb_publishable_123456789012345678901234567890'};
const page=require('../tools/build-page.cjs')(web)
  .replace(/window\.MW_CLOUD = [^;]*;/,'window.MW_CLOUD = '+JSON.stringify(config)+';');
const db='morning-wind:'+new URL(base).pathname,authKey=db+':auth:'+project;
const date='2026-01-01',daily='entries/'+date;
const spreadID='a'.repeat(32),templateID='b'.repeat(32);
const layout={name:'今天的方向',positions:[{x:0,y:1,label:'现状'},{x:1,y:0,label:'建议'}]};
const reading={time:date+'T08:20',question:'应当留意什么？',notes:'',layout,cards:[{card:'W03',reversed:true},null]};
const day={card:'M18',reversed:true,events:'早晨',reflection:'待确认'};
const old={rev:4,updatedAt:date+'T01:00:00.000Z'};

function session(n){
  const id='00000000-0000-4000-8000-00000000000'+n,exp=Math.floor(Date.now()/1000)+3600;
  const encode=body=>Buffer.from(JSON.stringify(body)).toString('base64url');
  const provider=n===1?'284229043':'999999999';
  const user={id,role:'authenticated',aud:'authenticated',app_metadata:{provider:'github',providers:['github']},
    identities:[{provider:'github',id:provider,identity_data:{sub:provider}}]};
  const token=[encode({alg:'HS256',typ:'JWT'}),encode({sub:id,exp,role:user.role,app_metadata:user.app_metadata}),encode('fixture')].join('.');
  return {user,access_token:token,refresh_token:'fake-refresh-'+n,token_type:'bearer',expires_in:3600,expires_at:exp};
}
const owner=session(1),other=session(2);

function mock(){
  const logs=new Map(),errors=[],calls=[];
  const latest=key=>logs.get(key)?.at(-1)||null;
  async function handle(route,device){
    const req=route.request(),url=new URL(req.url());
    if(url.href.startsWith(base)){
      const file=url.pathname.slice(new URL(base).pathname.length)||'index.html';
      if(file==='index.html')return route.fulfill({contentType:'text/html',body:page});
      if(!file.includes('..'))return route.fulfill({path:path.join(web,file)});
    }
    if(url.origin!==config.url){errors.push('unexpected origin '+url.origin);return route.abort()}
    if(device.offline)return route.abort('internetdisconnected');
    const headers={'access-control-allow-origin':new URL(base).origin,'access-control-allow-methods':'GET, POST, OPTIONS',
      'access-control-allow-headers':'authorization, apikey, content-type, x-client-info, x-supabase-api-version'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    const send=(json,status=200)=>route.fulfill({status,json,headers});
    if(url.pathname==='/auth/v1/settings'){
      assert.equal(req.headers().apikey,config.key);
      assert.equal(req.headers().authorization,undefined);
      return send({external:{github:!device.disabled}});
    }
    if(url.pathname==='/auth/v1/authorize'){
      assert.equal(url.searchParams.get('provider'),'github');
      assert.equal(url.searchParams.get('code_challenge_method').toLowerCase(),'s256');
      device.challenge=url.searchParams.get('code_challenge');
      const back=new URL(url.searchParams.get('redirect_to'));
      assert.equal(back.origin+back.pathname,base);
      back.searchParams.set('code','test-oauth-code');
      return route.fulfill({contentType:'text/html',body:'<script>location.replace('+JSON.stringify(back.href)+')</script>'});
    }
    if(url.pathname==='/auth/v1/token'){
      assert.equal(url.searchParams.get('grant_type'),'pkce');
      const {auth_code,code_verifier}=req.postDataJSON();
      assert.equal(auth_code,'test-oauth-code');
      assert.equal(require('node:crypto').createHash('sha256').update(code_verifier).digest('base64url'),device.challenge);
      return send({...owner,provider_token:'synthetic',provider_refresh_token:'synthetic'});
    }
    const token=req.headers().authorization;
    const account=[owner,other].find(s=>'Bearer '+s.access_token===token);
    if(!account||req.headers().apikey!==config.key){
      errors.push('incorrect authentication headers');return send({},401);
    }
    if(url.pathname==='/auth/v1/user')return send(account.user);
    if(url.pathname==='/auth/v1/logout'){
      assert.equal(url.searchParams.get('scope'),'local','sign out only this device');
      return route.fulfill({status:204,headers});
    }
    const proc=url.pathname.slice('/rest/v1/rpc/'.length).replace(/_v2$/,'');
    assert.equal(url.pathname,'/rest/v1/rpc/'+proc+(proc==='mw_history'?'':'_v2'));
    assert.equal(req.method(),'POST');
    const {p_key:key,p_rev:rev,p_value:value}=req.postDataJSON()||{};
    calls.push({device,proc,account,key,rev});
    if(account!==owner)return send({code:'42501',message:'not allowed'},403);
    if(proc==='mw_pull'){
      if(device.failNextPull){
        device.failNextPull=false;
        return send({message:'temporary outage'},503);
      }
      if(device.holdPull){
        device.pullHeld=true;
        await device.holdPull;
        if(device.closed)return; // The page was intentionally closed with the request in flight.
      }
      return send([...logs.keys()].filter(key=>key!==device.omit).map(latest));
    }
    if(proc==='mw_history')return send([...(logs.get(key)||[])].reverse());
    assert.equal(proc,'mw_put');
    const current=latest(key);
    if((current?.rev||0)!==rev)return send({ok:false,row:current});
    assert.notEqual(value,undefined);
    for(const field of ['date','id','rev','updatedAt','deleted'])assert.ok(!Object.hasOwn(value||{},field));
    if(key.startsWith('spreads/')&&value!==null){
      // An explicit empty string clears the name. Stored rows and RPC responses omit it.
      assert.equal(typeof value.querent,'string','v51 always supplies querent on spread writes');
      if(value.querent==='')delete value.querent;
      assert.ok(Array.isArray(value.clarifiers),'clarifiers are always explicit on new-client spread writes');
      if(!value.clarifiers.length)delete value.clarifiers;
      assert.ok(Array.isArray(value.concealed),'the deal must be explicit on new-client spread writes');
      if(!value.concealed.length)delete value.concealed;
    }else assert.ok(!Object.hasOwn(value||{},'querent'));
    const row={key,rev:rev+1,value,at:new Date().toISOString()};
    if(!logs.has(key))logs.set(key,[]);
    logs.get(key).push(row);
    if(device.hold===key)await new Promise(resolve=>{device.release=resolve});
    return send({ok:true,row});
  }
  return {handle,latest,errors,calls,logs};
}

async function client(browser,server,width,rows,signedIn=true,schema=2){
  const ctx=await browser.newContext({viewport:{width,height:840},hasTouch:width<500,serviceWorkers:'block',timezoneId:'Asia/Shanghai'});
  const device={offline:false};
  await ctx.route('**/*',r=>server.handle(r,device).catch(err=>{
    server.errors.push(err.message);return r.abort().catch(()=>{});
  }));
  const p=await ctx.newPage();
  p.setDefaultTimeout(8500);
  p.on('pageerror',e=>server.errors.push(e.message));
  // Seed the exact previous browser schema before any new application code runs.
  await p.goto(base+'moon.svg');
  await p.evaluate(({db,rows,authKey,owner,signedIn,schema,project})=>{
    if(signedIn)localStorage.setItem(authKey,JSON.stringify(owner));
    return new Promise((resolve,reject)=>{
      const r=indexedDB.open(db,schema);
      r.onupgradeneeded=()=>{
        for(const name of schema===1?['days']:['days','spreads','templates']){
          const store=r.result.createObjectStore(name,{keyPath:name==='days'?'date':'id'});
          for(const row of rows[name]||[])store.put(row);
        }
        if(schema>=3){
          const sync=r.result.createObjectStore('sync');
          if(rows.bases){
            sync.put(project+'/'+owner.user.id,'owner');
            sync.put(rows.bases,'bases');
          }
        }
        if(schema>=4)r.result.createObjectStore('insights',{keyPath:'id'});
      };
      r.onsuccess=()=>{r.result.close();resolve()};
      r.onerror=()=>reject(r.error);
    });
  },{db,rows,authKey,owner,signedIn,schema,project});
  await p.goto(base+'#spreads');
  await p.waitForSelector('#sp-list');
  const click=action=>p.locator('[data-do="'+action+'"]').first().click();
  const state=()=>p.evaluate(()=>api('state'));
  const sync=()=>p.evaluate(async()=>{await Cloud.sync();return Cloud.status()});
  const write=(key,body,method='PUT')=>p.evaluate(([k,b,m])=>api(k,m,b),[key,body,method]);
  const settings=async()=>{
    if(!await p.locator('dialog.settings[open]').count()){
      if(await p.locator('dialog[open]').count())await click('close');
      await click('settings');
    }
  };
  const close=async()=>{if(await p.locator('dialog[open]').count())await click('close')};
  const enable=async()=>{
    await settings();
    await p.waitForSelector('[data-do="cloud-enable"]');
    assert.equal(server.calls.filter(c=>c.device===device).length,0,'no RPC before consent');
    await click('cloud-enable');
    await p.waitForFunction(()=>Cloud.status().enabled&&Cloud.status().last);
    await close();
  };
  const offline=async value=>{device.offline=value;await ctx.setOffline(value)};
  return {p,click,state,sync,write,settings,close,enable,offline,device};
}

async function run(browser,server){
  const pc=await client(browser,server,1280,{
    days:[{...old,date,...day}],spreads:[{...old,id:spreadID,...reading}],templates:[{...old,id:templateID,...layout}]
  },false);
  const second='2025-11-21';
  const phone=await client(browser,server,375,{days:[{...old,date:second,...day,events:'手机旧记录'}]});
  pc.device.disabled=true;await pc.settings();
  await pc.p.waitForSelector('[data-do="cloud-check"]');
  assert.equal(await pc.p.locator('[data-do="cloud-login"]').count(),0);
  pc.device.disabled=false;await pc.click('cloud-check');
  await pc.p.getByRole('button',{name:'使用 GitHub 登录并同步'}).waitFor();
  assert.equal(server.calls.length,0,'no RPC before consent');
  await pc.click('cloud-login');
  await pc.p.waitForSelector('#sync-state.synced');
  assert.equal(pc.p.url(),base+'#spreads');
  assert.equal(await pc.p.locator('#sp-list').count(),1);
  const clean=await pc.p.evaluate(k=>JSON.parse(localStorage.getItem(k)),authKey);
  assert.equal(clean.provider_token,undefined);assert.equal(clean.provider_refresh_token,undefined);
  await pc.close();
  assert.equal(server.logs.size,3);
  assert.deepEqual(server.latest(daily).value,day);
  assert.deepEqual(server.latest('spreads/'+spreadID).value,reading);
  assert.deepEqual(server.latest('templates/'+templateID).value,layout);
  await phone.click('syncSettings');
  await phone.p.waitForSelector('[data-do="cloud-enable"]');
  assert.equal(server.calls.filter(c=>c.device===phone.device).length,0,'prior login still needs explicit opt-in');
  await phone.click('cloud-enable');
  await phone.p.waitForFunction(()=>Cloud.status().verified&&!Cloud.status().busy);
  assert.equal(await phone.p.innerText('#record-totals'),'每日记录 2 天，牌阵 1 次。');
  await phone.close();
  assert.equal(server.logs.size,4);
  await pc.sync();
  assert.equal((await pc.state()).entries[second].events,'手机旧记录');
  const copy=await phone.state();
  assert.equal(copy.entries[date].reflection,day.reflection);
  assert.deepEqual(copy.templates[templateID].positions,layout.positions);
  assert.deepEqual(copy.spreads[spreadID].cards,reading.cards);
  assert.equal(server.calls.filter(c=>c.proc==='mw_put').length,4,'no redundant pushes');
  const before=await phone.p.evaluate(()=>SyncStore.backup());
  assert.deepEqual(before.rows.map(r=>r.key),['entries/'+second],'backup precedes the first merge');
  // A partial response must neither delete local data nor blindly create replacements.
  pc.device.omit=daily;
  assert.ok((await pc.sync()).error);
  assert.deepEqual((await pc.state()).entries[date],{...old,date,...day});
  assert.equal(server.calls.filter(c=>c.proc==='mw_put').length,4);
  delete pc.device.omit;
  assert.equal((await pc.sync()).error,'');
  await phone.p.reload();await phone.p.waitForSelector('#sp-list');
  await phone.p.getByText(reading.question,{exact:true}).first().waitFor();
  assert.equal(await phone.p.locator('#sp-table').count(),0);

  // The local copy must stay usable through a disconnect and flush by itself on reconnect.
  await phone.offline(true);
  const cards=[reading.cards[0],{card:'M07',reversed:false}];
  await phone.write('spreads/'+spreadID,{...copy.spreads[spreadID],cards,notes:'离线续抽'});
  await phone.write('templates/'+templateID,{...copy.templates[templateID],name:'手机重命名'});
  assert.deepEqual((await phone.state()).spreads[spreadID].cards,cards);
  assert.equal(server.latest('spreads/'+spreadID).value.notes,'');
  await phone.offline(false);
  await waitUntil(()=>server.latest('spreads/'+spreadID).value.notes==='离线续抽'&&
    server.latest('templates/'+templateID).value.name==='手机重命名','automatic retry');
  await pc.sync();
  assert.deepEqual((await pc.state()).spreads[spreadID].cards,cards);
  assert.equal((await pc.state()).templates[templateID].name,'手机重命名');

  // Delay a completed upload. A second edit must survive the old acknowledgement.
  const key='entries/'+second;
  pc.device.hold=key;
  const first=await pc.write(key,{...(await pc.state()).entries[second],events:'第一次修改'});
  await waitUntil(()=>pc.device.release,'auto-sync upload');
  await pc.write(key,{...first,events:'第二次修改'});
  pc.device.hold=null;pc.device.release();
  await waitUntil(()=>server.latest(key).value.events==='第二次修改','new edit survives delayed acknowledgement');
  await phone.sync();
  assert.equal((await phone.state()).entries[second].events,'第二次修改');
  assert.deepEqual(await phone.p.evaluate(()=>SyncStore.backup()),before);

  for(const choice of ['local','remote']){
    await phone.offline(true);
    await phone.write(daily,{...(await phone.state()).entries[date],events:'手机'+choice});
    await pc.write(daily,{...(await pc.state()).entries[date],events:'电脑'+choice});
    await pc.sync();
    await phone.offline(false);
    await phone.p.waitForFunction(()=>Cloud.status().conflicts===1);
    assert.equal(server.latest(daily).value.events,'电脑'+choice);
    assert.equal((await phone.state()).entries[date].events,'手机'+choice);
    await phone.settings();await phone.click('cloud-review');await phone.click('cloud-'+choice);
    await phone.p.waitForFunction(()=>Cloud.status().conflicts===0);
    await phone.close();await phone.sync();await pc.sync();
    const winning=choice==='local'?'手机local':'电脑remote';
    assert.equal(server.latest(daily).value.events,winning);
    for(const d of [phone,pc])assert.equal((await d.state()).entries[date].events,winning);
  }
  const archived=await phone.p.evaluate(()=>SyncStore.archived());
  assert.ok(archived.some(row=>row.key===daily&&row.value.events==='手机remote'));

  await pc.write(daily,{rev:(await pc.state()).entries[date].rev},'DELETE');
  await pc.sync();await phone.sync();
  assert.equal(server.latest(daily).value,null);
  assert.equal((await phone.state()).entries[date],undefined);
  await phone.settings();await phone.click('cloud-history');
  await phone.p.locator('[data-do="cloud-versions"][data-key="'+daily+'"]').click();
  await phone.p.locator('[data-do="cloud-restore"][data-rev="1"]').click();
  await phone.click('cloud-apply');
  await waitUntil(()=>server.latest(daily).value?.events===day.events,'restore historical version');
  await phone.close();await pc.sync();
  assert.equal((await pc.state()).entries[date].events,day.events);
  assert.ok(server.logs.get(daily).some(row=>row.value===null),'restoring does not erase history');

  await phone.settings();await phone.click('cloud-logout');
  await phone.p.waitForFunction(k=>!localStorage.getItem(k),authKey);
  await phone.close();
  await phone.write(daily,{...(await phone.state()).entries[date],events:'仅本机修改'});
  const attempts=server.calls.filter(c=>c.proc==='mw_put').length;
  await phone.sync();
  assert.equal(server.latest(daily).value.events,day.events);
  await phone.p.evaluate(([k,s])=>localStorage.setItem(k,JSON.stringify(s)),[authKey,other]);
  await phone.p.reload();await phone.p.waitForSelector('#sp-list');
  await phone.settings();await phone.click('cloud-enable');
  await phone.p.waitForFunction(()=>/账号/.test(Cloud.status().error)&&!Cloud.status().enabled);
  assert.equal(server.calls.filter(c=>c.proc==='mw_put').length,attempts,'wrong account cannot receive local data');
  assert.equal((await phone.state()).entries[date].events,'仅本机修改');
  assert.equal(server.latest(daily).value.events,day.events);
  assert.deepEqual(server.errors,[]);
  console.log('Two browser profiles, simulated RPC: v2 merge, offline replay, conflicts, deletion, recovery and account isolation passed');
}

async function upgradeAndInsights(browser){
  const server=mock(),legacy={
    days:[{...old,date,...day}],spreads:[{...old,id:spreadID,...reading}],templates:[{...old,id:templateID,...layout}]
  };
  const pc=await client(browser,server,1280,legacy,true,3);
  const phone=await client(browser,server,390,{},true,3);
  const up='insights/M18-0',down='insights/M18-1';
  const value=({id,date,rev,updatedAt,...v})=>v;
  const prior=await pc.state();
  assert.equal(await pc.p.evaluate(async()=>(await browserJournal.open()).version),7);
  assert.deepEqual(prior.entries[date],legacy.days[0]);
  assert.deepEqual(prior.spreads[spreadID],legacy.spreads[0]);
  assert.deepEqual(prior.templates[templateID],legacy.templates[0]);
  assert.deepEqual(prior.insights,{});
  await pc.enable();await phone.enable();
  const first={...day,morning:'今天先听听直觉',pinned:true,verdict:'unclear'};
  const upright={summary:'正位的第一版',keywords:'想象、直觉'};
  const reversed={summary:'逆位的个人理解',keywords:'澄清、看清'};
  await pc.write(daily,{...prior.entries[date],...first});
  await pc.write(up,{...upright,rev:0,id:'M18-0'});
  await pc.sync();await phone.sync();
  const received=await phone.state();
  assert.deepEqual(value(received.entries[date]),first);
  assert.deepEqual(value(received.insights['M18-0']),upright);
  assert.equal(received.insights['M18-1'],undefined);
  // The previous RPC returned the correct revision but omitted review fields.
  // Unmodified legacy rows may hydrate. A divergent legacy edit must pause.
  const strip=edited=>phone.p.evaluate(async({date,edited})=>{
    const db=await browserJournal.open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['sync','days'],'readwrite');
      const meta=tx.objectStore('sync'),days=tx.objectStore('days');
      const b=meta.get('bases'),row=days.get(date);
      b.onsuccess=()=>{
        const bases=b.result;
        delete bases.find(b=>b.key==='entries/'+date).reviewAware;
        meta.put(bases,'bases');
      };
      row.onsuccess=()=>{
        const {morning,pinned,verdict,...legacy}=row.result;
        if(edited){legacy.rev++;legacy.events='旧端另一份修改'}
        days.put(legacy);
      };
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
    });
  },{date,edited});
  await strip(false);
  assert.equal((await phone.sync()).conflicts,0);
  assert.deepEqual(value((await phone.state()).entries[date]),first);
  await strip(true);
  assert.equal((await phone.sync()).conflicts,1);
  assert.deepEqual(server.latest(daily).value,first);
  await phone.p.evaluate(()=>Cloud.resolve(Cloud.conflicts()[0],false));
  received.entries[date]=(await phone.state()).entries[date];
  const mobileDay={...first,morning:'手机离线填写的直觉',verdict:'match'};
  const pcDay={...first,morning:'电脑修改的直觉',verdict:'miss'};
  const mobileUp={...upright,summary:'手机离线的正位解读'};
  const pcUp={...upright,summary:'电脑修改的正位解读'};
  await phone.offline(true);
  await phone.write(daily,{...received.entries[date],...mobileDay});
  await phone.write(up,{...received.insights['M18-0'],...mobileUp});
  await phone.write(down,{...reversed,rev:0,id:'M18-1'});
  const desktop=await pc.state();
  await pc.write(daily,{...desktop.entries[date],...pcDay});
  await pc.write(up,{...desktop.insights['M18-0'],...pcUp});
  await pc.sync();
  assert.equal(server.latest(down),null);
  assert.equal((await phone.state()).insights['M18-1'].summary,reversed.summary);
  await phone.offline(false);
  await phone.p.waitForFunction(()=>Cloud.status().conflicts===2&&!Cloud.status().busy);
  const conflicts=await phone.p.evaluate(()=>Object.fromEntries(Cloud.conflicts().map(c=>[c.key,[c.l.value,c.r.value]])));
  assert.deepEqual(conflicts,{[daily]:[mobileDay,pcDay],[up]:[mobileUp,pcUp]});
  assert.deepEqual(server.latest(down).value,reversed,'the other orientation syncs independently');
  // Keep the mobile day and the desktop interpretation. Both losing versions must survive.
  await phone.p.evaluate(async key=>Cloud.resolve(Cloud.conflicts().find(c=>c.key===key),true),daily);
  await phone.p.evaluate(async key=>Cloud.resolve(Cloud.conflicts().find(c=>c.key===key),false),up);
  const archived=await phone.p.evaluate(()=>SyncStore.archived());
  assert.deepEqual(archived.find(row=>row.key===up).value,mobileUp);
  await pc.sync();
  const verify=async(device,entry,insight)=>{
    const copy=await device.state();
    assert.deepEqual(value(copy.entries[date]),entry);
    assert.deepEqual(value(copy.insights['M18-0']),insight);
    assert.deepEqual(value(copy.insights['M18-1']),reversed);
    assert.deepEqual(value(copy.spreads[spreadID]),reading);
    assert.deepEqual(value(copy.templates[templateID]),layout);
  };
  for(const device of [pc,phone])await verify(device,mobileDay,pcUp);
  const versions=key=>pc.p.evaluate(async k=>(await Cloud.versions(k)).map(row=>row.value),key);
  assert.deepEqual(await versions(daily),[mobileDay,pcDay,first,day]);
  assert.deepEqual(await versions(up),[pcUp,upright]);
  for(const [key,rev] of [[daily,2],[up,1]]){
    await pc.p.evaluate(async([key,rev])=>{
      const rows=await Cloud.versions(key);
      await Cloud.restore(rows.find(row=>row.rev===rev),rows[0].rev);
    },[key,rev]);
  }
  await phone.sync();
  for(const device of [pc,phone])await verify(device,first,upright);
  assert.deepEqual(await versions(down),[reversed]);
  assert.deepEqual(server.errors,[]);
  await pc.p.context().close();await phone.p.context().close();
  console.log('v3 → v7 upgrade, daily metadata, separate orientations, offline conflicts, archive and historical restore passed');
}

async function spreadQuerent(browser){
  const server=mock(),pc=await client(browser,server,1280,{});
  const editedID='c'.repeat(32),key='spreads/'+spreadID,editedKey='spreads/'+editedID;
  const named={...reading,querent:'小栀'},edited={...reading,querent:'小禾'};
  await pc.enable();
  const local=await pc.write(key,{...named,rev:0});
  assert.equal(local.querent,named.querent);
  await pc.write(editedKey,{...edited,rev:0});
  await pc.sync();
  assert.deepEqual(server.latest(key).value,named);
  assert.deepEqual(server.latest(editedKey).value,edited);

  // A v4 phone acknowledged these exact cloud revisions but could not persist names.
  // It edited one reading before upgrading. That edit is not a request to remove the name.
  const notes='旧手机补写的解读';
  const phone=await client(browser,server,390,{
    spreads:[{...old,id:spreadID,...reading},{...old,id:editedID,...reading,rev:old.rev+1,notes}],
    bases:[key,editedKey].map(k=>({key:k,rev:server.latest(k).rev,localRev:old.rev}))
  },true,4);
  assert.equal(await phone.p.evaluate(async()=>(await browserJournal.open()).version),7);
  assert.equal((await phone.state()).spreads[spreadID].querent,undefined);
  await phone.settings();await phone.click('cloud-enable');
  await phone.p.waitForFunction(()=>Cloud.status().enabled&&!Cloud.status().busy);
  await phone.close();
  const received=(await phone.state()).spreads;
  assert.equal(received[spreadID].querent,named.querent,'unmodified v4 row hydrates even at equal remote revision');
  assert.equal(received[editedID].notes,notes);
  assert.deepEqual(await phone.p.evaluate(()=>Cloud.conflicts().map(c=>c.key)),[editedKey]);
  assert.equal(server.calls.filter(c=>c.device===phone.device&&c.proc==='mw_put').length,0);
  assert.deepEqual(server.latest(editedKey).value,edited);
  await phone.p.evaluate(()=>Cloud.resolve(Cloud.conflicts()[0],false));
  assert.equal((await phone.state()).spreads[editedID].querent,edited.querent);
  assert.equal((await phone.p.evaluate(()=>SyncStore.archived())).find(row=>row.key===editedKey).value.notes,notes);
  const aware=await phone.p.evaluate(async keys=>{
    const {bases}=await SyncStore.snapshot(await SyncStore.binding());
    return keys.map(k=>bases.get(k)?.querentAware);
  },[key,editedKey]);
  assert.deepEqual(aware,[true,true]);

  // Current clients can change and then deliberately clear the name in both directions.
  const renamed=await phone.write(key,{...received[spreadID],querent:'小栀（复盘）'});
  await phone.sync();await pc.sync();
  const remote=(await pc.state()).spreads[spreadID];
  assert.equal(remote.querent,renamed.querent);
  const cleared=await pc.write(key,{...remote,querent:''});
  assert.ok(!Object.hasOwn(cleared,'querent'));
  await pc.sync();await phone.sync();
  assert.deepEqual(server.latest(key).value,reading);
  assert.ok(!Object.hasOwn((await phone.state()).spreads[spreadID],'querent'));
  assert.deepEqual(server.logs.get(key).map(r=>r.value.querent),[named.querent,renamed.querent,undefined]);
  assert.deepEqual(server.errors,[]);
  await pc.p.context().close();await phone.p.context().close();
  console.log('v4 → v7 spread names, legacy hydration, conflict protection, rename and explicit clearing passed');
}

async function spreadClarifiers(browser){
  const server=mock(),pc=await client(browser,server,1280,{});
  const key='spreads/'+spreadID,editedID='e'.repeat(32),editedKey='spreads/'+editedID;
  const named={...reading,querent:'原问卜人'};
  const targeted={slot:0,card:'C01',reversed:true},whole={slot:null,card:'S02',reversed:false};
  const clarifiers=[targeted,whole];
  await pc.enable();
  for(const extras of [null,{},[null],[reading.cards[0]],[{...targeted,card:'W03'}],[targeted,targeted],
    [{...targeted,other:1}],[{...targeted,card:'W15'}],[{...whole,reversed:0}],
    ...[1,2,-1,0.5,false,'0'].map(slot=>[{...targeted,slot}])]){
    await assert.rejects(pc.write(key,{...named,rev:0,clarifiers:extras}));
  }
  await assert.rejects(pc.write(key,{...named,rev:0,cards:[null,null],clarifiers:[whole]}));
  const local=await pc.write(key,{...named,rev:0,clarifiers});
  await pc.write(editedKey,{...named,rev:0,clarifiers});
  await pc.sync();
  assert.deepEqual(server.latest(key).value,{...named,clarifiers});
  assert.deepEqual(await pc.write(key,{...named,rev:local.rev}),local,'legacy no-op preserves extras');
  for(const cards of [[null,reading.cards[0]],[{card:'S03',reversed:false},null],[reading.cards[0],whole]]){
    await assert.rejects(pc.write(key,{...named,cards,rev:local.rev}));
  }
  assert.deepEqual((await pc.state()).spreads[spreadID],local);

  // A v5 phone understood the name but not the extra cards on a synced row.
  const phone=await client(browser,server,390,{
    spreads:[{...old,id:spreadID,...named},{...old,id:editedID,...named,rev:old.rev+1,notes:'补写'}],
    bases:[key,editedKey].map(k=>({key:k,rev:server.latest(k).rev,localRev:old.rev,querentAware:true}))
  },true,5);
  await phone.settings();await phone.click('cloud-enable');
  await phone.p.waitForFunction(()=>Cloud.status().enabled&&!Cloud.status().busy);
  await phone.close();
  const rows=(await phone.state()).spreads;
  assert.deepEqual(rows[spreadID].clarifiers,clarifiers);
  assert.equal(rows[spreadID].querent,named.querent);
  assert.equal(rows[editedID].notes,'补写');
  assert.deepEqual(await phone.p.evaluate(()=>Cloud.conflicts().map(c=>c.key)),[editedKey]);
  assert.equal(server.calls.filter(c=>c.device===phone.device&&c.proc==='mw_put').length,0);
  await phone.p.evaluate(()=>Cloud.resolve(Cloud.conflicts()[0],false));
  assert.deepEqual((await phone.state()).spreads[editedID].clarifiers,clarifiers);
  const changed=[{...targeted,reversed:false},whole];
  await phone.write(key,{...rows[spreadID],clarifiers:changed});await phone.sync();await pc.sync();
  const received=(await pc.state()).spreads[spreadID];
  assert.deepEqual(received.clarifiers,changed);
  const cleared=await pc.write(key,{...received,clarifiers:[]});
  assert.ok(!Object.hasOwn(cleared,'clarifiers'));
  assert.equal(cleared.rev,received.rev+1);
  assert.deepEqual(await pc.write(key,{...cleared,clarifiers:[]}),cleared);
  await pc.sync();await phone.sync();
  assert.deepEqual(server.latest(key).value,named);
  assert.ok(!Object.hasOwn((await phone.state()).spreads[spreadID],'clarifiers'));
  const [latest,prior]=await phone.p.evaluate(key=>Cloud.versions(key),key);
  await phone.p.evaluate(([row,rev])=>Cloud.restore(row,rev),[prior,latest.rev]);
  await pc.sync();
  assert.deepEqual((await pc.state()).spreads[spreadID].clarifiers,changed);
  assert.deepEqual(server.errors,[]);
  await pc.p.context().close();await phone.p.context().close();
  console.log('v5 → v7 spread clarifiers, validation, hydration, editing, clearing and restore passed');
}

async function concealedDeal(browser){
  const server=mock(),pc=await client(browser,server,1280,{});
  const key='spreads/'+spreadID,editedID='f'.repeat(32),editedKey='spreads/'+editedID;
  const first=reading.cards[0],second={card:'M21',reversed:false},extra={slot:1,card:'P12',reversed:true};
  const pair=[{slot:0,...first},{slot:1,...second}];
  const empty={...reading,cards:[null,null],querent:'甲'},dealt={...empty,concealed:pair};
  await pc.enable();
  for(const concealed of [null,{},[null],[first],[{...pair[1],other:1}],[pair[1],pair[0]],
    [pair[0],{...pair[1],slot:0}],[pair[0],{slot:1,...first}],[{...pair[0],card:'S15'}],
    [{...pair[0],reversed:1}],...[null,-1,2,0.5,false,'0'].map(slot=>[{...pair[1],slot}])]){
    await assert.rejects(pc.write(key,{...empty,rev:0,concealed}));
  }
  await assert.rejects(pc.write(key,{...dealt,rev:0,clarifiers:[{...extra,slot:null}]}));
  const saved=await pc.write(key,{...dealt,rev:0});
  await pc.write(editedKey,{...dealt,rev:0});await pc.sync();
  assert.deepEqual(server.latest(key).value,dealt);
  assert.deepEqual(await pc.write(key,{...empty,rev:saved.rev}),saved);
  await assert.rejects(pc.write(key,{...reading,rev:saved.rev}),'legacy writes must not overwrite a dealt card');

  // A v6 device could accept the same cloud revision without understanding concealed.
  const phone=await client(browser,server,390,{
    spreads:[{...old,id:spreadID,...empty},{...old,id:editedID,...empty,rev:old.rev+1,notes:'离线编辑'}],
    bases:[key,editedKey].map(k=>({key:k,rev:server.latest(k).rev,localRev:old.rev,querentAware:true,clarifiersAware:true}))
  },true,6);
  assert.equal(await phone.p.evaluate(async()=>(await browserJournal.open()).version),7);
  await phone.settings();await phone.click('cloud-enable');
  await phone.p.waitForFunction(()=>Cloud.status().enabled&&!Cloud.status().busy);
  const rows=(await phone.state()).spreads;
  assert.deepEqual(rows[spreadID].concealed,pair);
  assert.equal(rows[editedID].notes,'离线编辑');
  assert.deepEqual(await phone.p.evaluate(()=>Cloud.conflicts().map(c=>c.key)),[editedKey]);
  assert.equal(server.calls.filter(c=>c.device===phone.device&&c.proc==='mw_put').length,0);
  await phone.click('cloud-review');
  const preview=await phone.p.locator('.cloud-log').innerText();
  assert.match(preview,/待翻开/);assert.doesNotMatch(preview,/世界|M21|权杖三|W03/);
  await phone.close();await phone.p.evaluate(()=>Cloud.resolve(Cloud.conflicts()[0],false));
  assert.deepEqual((await phone.state()).spreads[editedID].concealed,pair);

  // Reveal the second slot offline. Neither a supplemental card nor an older
  // client can overwrite the remaining face-down card or expose its identity.
  const partial={...rows[spreadID],cards:[null,second],concealed:[pair[0]],clarifiers:[extra]};
  for(const bad of [{...extra,slot:0},{...extra,card:first.card},{...extra,card:second.card}]){
    await assert.rejects(phone.write(key,{...partial,clarifiers:[bad]}));
  }
  await phone.offline(true);
  const opened=await phone.write(key,partial);
  assert.deepEqual(await phone.write(key,{...empty,cards:opened.cards,rev:opened.rev}),opened);
  await assert.rejects(phone.write(key,{...empty,cards:[first,second],rev:opened.rev}));
  assert.deepEqual(server.latest(key).value,dealt);
  await phone.offline(false);await phone.sync();await pc.sync();
  const received=(await pc.state()).spreads[spreadID];
  assert.deepEqual(received.concealed,[pair[0]]);
  assert.deepEqual(received.clarifiers,[extra]);
  const done=await pc.write(key,{...received,cards:[first,second],concealed:[]});
  assert.ok(!Object.hasOwn(done,'concealed'));
  assert.deepEqual(await pc.write(key,{...done,concealed:[]}),done);
  await pc.sync();await phone.sync();
  assert.ok(!Object.hasOwn((await phone.state()).spreads[spreadID],'concealed'));
  assert.deepEqual(server.latest(key).value.cards,[first,second]);
  const [latest,prior]=await phone.p.evaluate(key=>Cloud.versions(key),key);
  await phone.p.evaluate(([row,rev])=>Cloud.restore(row,rev),[prior,latest.rev]);
  await pc.sync();assert.deepEqual((await pc.state()).spreads[spreadID].concealed,[pair[0]]);
  assert.deepEqual(server.errors,[]);
  await pc.p.context().close();await phone.p.context().close();
  console.log('v6 → v7 deal validation, hydration, masked conflicts, offline reveals, clearing and restore passed');
}

async function sameDay(browser){
  const server=mock(),pc=await client(browser,server,1280,{}),phone=await client(browser,server,390,{});
  await pc.enable();await phone.enable();
  const date='2025-01-25',key='entries/'+date;
  // Neither browser uses the manual sync action. Start with an empty day on both.
  await pc.p.goto(base+'?v=38#'+date);
  await pc.p.waitForSelector('#sync-state.synced');
  await pc.write(key,{...day,rev:0});
  await waitUntil(()=>server.latest(key)?.value?.events===day.events,'upload on save');
  await phone.p.goto(base+'?v=38#'+date);
  await phone.p.waitForSelector('#sync-state.synced');
  assert.equal(await phone.p.inputValue('#events'),day.events);
  assert.equal(await phone.p.inputValue('#reflection'),day.reflection);
  assert.equal(await phone.p.getByRole('button',{name:'放大月亮逆位'}).count(),1);
  await phone.click('history');
  await phone.p.locator('#month .recorded[data-day="'+date+'"] img.reverse').waitFor();
  await phone.p.locator('#month .recorded[data-day="'+date+'"]').click();
  await phone.p.fill('#reflection','另一端新写的解读');
  await phone.click('save');
  await waitUntil(()=>server.latest(key).value.reflection==='另一端新写的解读','return upload');
  await pc.p.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await pc.p.waitForFunction(()=>document.querySelector('#reflection')?.value==='另一端新写的解读');
  assert.equal(await pc.p.inputValue('#events'),day.events);
  assert.equal(server.logs.size,1);
  assert.deepEqual(server.errors,[]);
  console.log('Automatic desktop → phone deep link, reversed calendar thumbnail and foreground return edit passed');
}

async function retryEnrollment(browser){
  const server=mock(),date='2025-12-26',key='entries/'+date;
  const legacy={...old,date,...day,events:'26 日旧版记录'};
  const pc=await client(browser,server,1280,{days:[legacy]},false,1);
  const phone=await client(browser,server,390,{days:[{...old,date:'2025-12-25',...day}]});
  // A session alone is not consent, even after a reload and a network change.
  await phone.p.reload();
  await phone.p.waitForFunction(()=>Cloud.status().login&&!Cloud.status().starting);
  await phone.p.evaluate(()=>window.dispatchEvent(new Event('online')));
  pc.device.failNextPull=true;
  await pc.settings();
  await pc.p.getByRole('button',{name:'使用 GitHub 登录并同步'}).click();
  await waitUntil(()=>!pc.device.failNextPull,'first authorized pull');
  await pc.p.waitForFunction(()=>Cloud.status().login&&!Cloud.status().busy);
  assert.deepEqual((await pc.state()).entries[date],legacy);
  // Lose the original callback tab's JS state. No second click or manual sync.
  await pc.p.reload();
  await pc.p.waitForSelector('#sync-state.synced');
  assert.ok(server.calls.filter(c=>c.device===pc.device&&c.proc==='mw_pull').length>=2);
  assert.equal(server.logs.get(key)?.length,1,'the legacy day must upload exactly once');
  assert.deepEqual(server.latest(key).value,{...day,events:legacy.events});
  assert.deepEqual((await pc.p.evaluate(()=>SyncStore.backup())).rows.map(r=>r.key),[key]);
  assert.equal(server.calls.filter(c=>c.device===phone.device).length,0,'no implicit enrollment on a second device');
  await phone.enable();
  await phone.p.goto(base+'?v=45#'+date);
  await phone.p.waitForSelector('#sync-state.synced');
  assert.equal(await phone.p.inputValue('#events'),legacy.events);
  assert.equal(await phone.p.getByRole('button',{name:'放大月亮逆位'}).count(),1);
  assert.equal(server.logs.get(key).length,1);
  assert.deepEqual(server.errors,[]);
  await pc.p.context().close();await phone.p.context().close();
  console.log('One failed first pull, v1 day recovery after reload and independent phone consent passed');
}

async function daySyncLink(browser){
  const server=mock(),date='2025-12-26',empty='2025-12-25',key='entries/'+date;
  const record={...day,events:'私密事件026',reflection:'私密解读026'};
  const chat=await client(browser,server,390,{days:[{...old,date,...record}]},false,1);
  const phone=await client(browser,server,390,{});
  const summary=async(device,expected)=>{
    const panel=device.p.locator('dialog.settings[open] #cloud-day');
    await panel.waitFor();
    assert.equal(await device.p.getAttribute('.datebar time','datetime'),expected);
    assert.equal(await panel.locator('strong').innerText(),'2025年12月'+expected.slice(-2)+'日');
    assert.doesNotMatch(await panel.innerHTML(),/私密事件026|私密解读026/);
    return panel.innerText();
  };
  await chat.p.goto(base+'?v=47#sync/'+date);
  await chat.p.locator('[data-do="cloud-login"]').waitFor();
  const local=await summary(chat,date);
  assert.match(local,/月亮\s*·\s*逆位\s+仅存本机/);
  assert.equal(server.calls.length,0,'opening the link grants no permission to read or publish a diary');
  await phone.enable();
  await chat.click('cloud-login');
  await chat.p.waitForSelector('#sync-state.synced');
  assert.match(await summary(chat,date),/月亮\s*·\s*逆位\s+已同步/);
  assert.deepEqual(server.latest(key)?.value,record);
  await phone.p.goto(base+'?v=46#'+date);
  await phone.p.waitForSelector('#sync-state.synced');
  await phone.p.getByRole('button',{name:'放大月亮逆位'}).waitFor();
  assert.equal(await phone.p.inputValue('#events'),record.events);
  assert.equal(await phone.p.inputValue('#reflection'),record.reflection);
  await phone.p.goto(base+'?v=47#sync/'+empty);
  await phone.p.waitForSelector('#sync-state.synced');
  assert.match(await summary(phone,empty),/没有/);
  assert.equal((await phone.state()).entries[empty],undefined);
  assert.equal(await phone.p.locator('.big-card.back').count(),1);
  assert.deepEqual(server.calls.filter(c=>c.proc==='mw_put').map(c=>c.key),[key]);
  assert.deepEqual(server.errors,[]);
  await chat.p.context().close();await phone.p.context().close();
  console.log('Date-specific sync link, private note summary, login return and empty-day safety passed');
}

async function drawAndClose(browser,pulling=false){
  const server=mock(),date='2025-12-26',key='entries/'+date;
  const pc=await client(browser,server,1280,{}),phone=await client(browser,server,390,{});
  await pc.enable();await phone.enable();
  await pc.p.goto(base+'?v=45#'+date);
  await pc.p.waitForSelector('#sync-state.synced');
  // Playwright's intercepted network request does not expose the Fetch keepalive flag.
  // Observe just that option at the page boundary, leaving all HTTP handling in mock().
  await pc.p.evaluate(()=>{
    const original=window.fetch;
    window.putKeepalive=[];
    window.fetch=function(input,init){
      if(String(input?.url||input).endsWith('/rpc/mw_put_v2')){
        window.putKeepalive.push(init?.keepalive??input?.keepalive??false);
      }
      return original.call(this,input,init);
    };
  });
  let release;
  pc.device.holdPull=new Promise(resolve=>{release=resolve});
  let drawn;
  try{
    if(pulling){
      await pc.p.evaluate(()=>{void Cloud.sync()});
      await waitUntil(()=>pc.device.pullHeld,'desktop pull in flight');
    }
    await pc.p.locator('.big-card.back').click();
    await waitUntil(()=>server.latest(key),'draw must upload without waiting for a full pull',4000);
    drawn=(await pc.state()).entries[date];
    const {card,reversed}=drawn;
    assert.deepEqual(server.latest(key).value,{card,reversed,events:'',reflection:''});
    const puts=server.calls.filter(c=>c.device===pc.device&&c.proc==='mw_put');
    assert.deepEqual(puts.map(c=>[c.key,c.rev]),[[key,0]],'the newly drawn card is a create only');
    assert.deepEqual(await pc.p.evaluate(()=>window.putKeepalive),[true]);
    await pc.p.close();
    pc.device.closed=true;
  }finally{release()}
  // On the first run, tap while the phone still has an empty local day.
  if(!pulling)phone.device.holdPull=new Promise(resolve=>{release=resolve});
  try{
    await phone.p.goto(base+'?v=45#'+date);
    if(!pulling){
      await waitUntil(()=>phone.device.pullHeld,'phone initial pull in flight');
      await phone.p.evaluate(()=>{drawFromDeck=()=>{throw Error('a downloaded day must not be redrawn')}});
      await phone.p.locator('.big-card.back').tap();
      await new Promise(resolve=>setTimeout(resolve,200));
      assert.equal((await phone.state()).entries[date],undefined,'wait for the original card before drawing');
    }
  }finally{if(!pulling)release()}
  await phone.p.waitForSelector('#sync-state.synced');
  await phone.p.locator('.big-card:not(.back) .art').waitFor();
  const received=(await phone.state()).entries[date];
  assert.equal(received.card,drawn.card);assert.equal(received.reversed,drawn.reversed);
  assert.equal(await phone.p.locator('.big-card .art.reverse').count(),Number(drawn.reversed));
  assert.equal(await phone.p.innerText('#status'),'已同步');
  assert.equal(server.calls.filter(c=>c.device===phone.device&&c.proc==='mw_put').length,0);
  assert.equal(server.logs.get(key).length,1,'the receiving device must not duplicate the draw');
  assert.deepEqual(server.errors,[]);
  await pc.p.context().close();await phone.p.context().close();
  console.log('Keepalive draw and close, '+(pulling?'desktop pull already running':'phone tap during initial pull')+' passed');
}

async function competingDraw(browser){
  const server=mock(),date='2025-12-26',key='entries/'+date;
  const pc=await client(browser,server,1280,{}),phone=await client(browser,server,390,{});
  await pc.enable();await phone.enable();
  await pc.p.goto(base+'?v=45#'+date);
  await pc.p.waitForSelector('#sync-state.synced');
  // The desktop still shows a blank day when the phone commits a different card.
  await phone.write(key,{...day,rev:0});
  await waitUntil(()=>server.latest(key),'phone draw before desktop draw');
  // Keep this test deterministic without altering the app's random draw in drawAndClose().
  await pc.p.evaluate(id=>{
    const random=drawFromDeck;
    drawFromDeck=()=>random(deck.filter(c=>c.id!==id));
  },day.card);
  await pc.p.locator('.big-card.back').click();
  await pc.p.locator('.big-card:not(.back) .art').waitFor();
  const drawn=(await pc.state()).entries[date];
  assert.notEqual(drawn.card,day.card);
  await pc.p.waitForFunction(()=>!Cloud.status().busy&&Cloud.status().conflicts===1);
  assert.equal(await pc.p.innerText('#status'),'两端待核对');
  await pc.settings();await pc.click('cloud-review');
  await pc.p.locator('dialog.cloud-log .compare').nth(1).waitFor();
  const [conflict]=await pc.p.evaluate(()=>Cloud.conflicts());
  assert.equal(conflict.key,key);assert.equal(conflict.l.value.card,drawn.card);
  assert.deepEqual(conflict.r.value,day);
  assert.deepEqual((await pc.state()).entries[date],drawn);
  const attempts=server.calls.filter(c=>c.device===pc.device&&c.proc==='mw_put');
  assert.deepEqual(attempts.map(c=>[c.key,c.rev]),[[key,0]],'only an insert with revision zero may be attempted');
  assert.deepEqual(server.latest(key).value,day);
  assert.equal(server.logs.get(key).length,1,'a different draw must never overwrite the first card silently');
  assert.deepEqual(server.errors,[]);
  await pc.p.context().close();await phone.p.context().close();
  console.log('Competing draws retained on both devices until an explicit choice passed');
}

async function siblingTabs(browser){
  const server=mock(),pc=await client(browser,server,1280,{});
  await pc.enable();
  const other=await pc.p.context().newPage();
  await other.goto(base+'#'+date);
  await other.waitForSelector('#sync-state.synced');
  await pc.p.evaluate(()=>Cloud.toggle());
  await other.waitForFunction(()=>!Cloud.status().auto);
  await pc.write(daily,{...day,rev:0});
  await other.waitForFunction(()=>Cloud.status().pending);
  await other.evaluate(()=>refresh());
  await other.waitForSelector('#status');
  assert.equal(await other.innerText('#status'),'已存本机，待同步');
  assert.equal(server.logs.size,0,'a manual-only setting applies to both tabs');
  await other.evaluate(()=>Cloud.toggle());
  await other.waitForSelector('#sync-state.synced');
  assert.equal(await other.innerText('#status'),'已同步');
  assert.equal(server.logs.get(daily).length,1);
  assert.deepEqual(server.errors,[]);
  await pc.p.context().close();
  console.log('Sibling tabs distinguish pending and synced days and respect manual-only mode');
}

async function waitUntil(condition,label,timeout=10000){
  const start=Date.now();
  while(!condition()){
    if(Date.now()-start>timeout)assert.fail(label+' timed out');
    await new Promise(resolve=>setTimeout(resolve,60));
  }
}

(async()=>{
  const browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  const server=mock();
  try{
    await run(browser,server);await upgradeAndInsights(browser);await spreadQuerent(browser);await spreadClarifiers(browser);
    await concealedDeal(browser);await sameDay(browser);
    await retryEnrollment(browser);await daySyncLink(browser);
    await drawAndClose(browser);await drawAndClose(browser,true);await competingDraw(browser);
    await siblingTabs(browser);
  }
  catch(error){if(server.errors.length)console.error(server.errors);throw error}
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
