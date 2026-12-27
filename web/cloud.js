'use strict';
// GitHub Pages only. Cloud is opt-in per browser; no credentials in the page bundle.
const Cloud = (() => {
  const config=window.MW_CLOUD;
  const project=/^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(config?.url)?.[1];
  const configured=!!(browserJournal&&project&&/^sb_publishable_[a-zA-Z0-9_-]{20,}$/.test(config?.key));
  const {assert,parse}=SyncStore;
  const prefix=browserJournal?.name+':auth:'+project;
  let auth,account='',enabled=false,running,error='',last='',retryTimer,ready,auto=true,dirtyCloud=false;
  let enrolling=false,writeSeq=0;
  const creating=new Set();
  let conflicts=[],remote=new Map(),github,checking,starting=configured,verified=false;
  const current=()=>({configured,enabled,enrolling,last,auto,error,github,starting,verified,conflicts:conflicts.length,login:!!account,pending:dirtyCloud,busy:!!running});
  const changed=()=>window.dispatchEvent(new Event('mw-status'));
  const storage={
    getItem:k=>localStorage.getItem(k),removeItem:k=>localStorage.removeItem(k),
    setItem(k,v){
      // The GitHub provider token is not needed to run the journal.
      if(k===prefix){
        const obj=JSON.parse(v);delete obj.provider_token;delete obj.provider_refresh_token;
        v=JSON.stringify(obj);
      }
      localStorage.setItem(k,v);
    }
  };
  const message=e=>e?.safe?e.message:'暂时无法连接云端，本机记录已保留。请联网后重试。';
  const enabledKey=()=>prefix+':enabled:'+account;
  const consent=who=>assert(who===account&&['pending','yes'].includes(localStorage.getItem(enabledKey())),'同步已关闭。');
  function preferences(){
    const choice=localStorage.getItem(enabledKey());
    enabled=choice==='yes';
    enrolling=choice==='pending';
    last=localStorage.getItem(enabledKey()+':last')||'';
    auto=enrolling||localStorage.getItem(enabledKey()+':auto')!=='no';
  }
  function sessionChanged(session){
    const next=session?.user?.id?project+'/'+session.user.id:'';
    if(account===next)return;
    account=next;enabled=enrolling=false;verified=false;last='';conflicts=[];remote.clear();error='';dirtyCloud=false;
    if(account)preferences();
    changed();
  }
  async function init(){
    if(!configured)return;
    const revision=modalRevision;
    const here=new URL(location.href),code=here.searchParams.get('code');
    const intent=sessionStorage.getItem(prefix+':return')||'';
    const callback=intent.replace(/^sync:/,'');
    let authorized='';
    if(callback&&(code||here.searchParams.has('error')||here.hash.includes('error='))){
      // Remove the one-use code before displaying or loading more content.
      history.replaceState(null,'',here.pathname+(/^(#(spreads|history|library|(?:sync\/)?\d{4}-\d\d-\d\d))?$/.test(callback)?callback:''));
      sessionStorage.removeItem(prefix+':return');
    }
    try{
      const {AuthClient}=await import('./mw-auth.js?v=2.121.0');
      auth=new AuthClient({url:config.url+'/auth/v1',headers:{apikey:config.key},
        storageKey:prefix,storage,flowType:'pkce',detectSessionInUrl:false,
        persistSession:true,autoRefreshToken:true});
      if(code&&callback){
        const result=await auth.exchangeCodeForSession(code);
        assert(!result.error,'GitHub 登录未完成，请重新登录。');
        // Older sign-in links were for login only. Require an explicit sync
        // action from this tab and the same user after the code exchange.
        if(intent.startsWith('sync:')&&result.data?.user?.id)authorized=project+'/'+result.data.user.id;
      }
      const {data}=await auth.getSession();
      sessionChanged(data?.session);
      auth.onAuthStateChange((_event,s)=>{if((s?.user?.id?project+'/'+s.user.id:'')!==account){sessionChanged(s);schedule(250)}});
      if(enabled||enrolling)SyncStore.checkOwner(await SyncStore.binding(),account);
      if(callback&&!code&&(here.searchParams.has('error')||here.hash.includes('error=')))error='GitHub 登录未完成。';
    }catch(e){enabled=enrolling=false;error=message(e);authorized=''}
    starting=false;changed();
    if(callback&&revision===modalRevision&&document.querySelector('#nav button')&&!modal.open)settings();
    return authorized;
  }
  // Public Auth capability check. No session or diary data is sent.
  async function checkLogin(){
    if(!configured||account)return;
    if(checking)return checking;
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
    checking=(async()=>{
      try{
        const r=await fetch(config.url+'/auth/v1/settings',{credentials:'omit',cache:'no-store',
          headers:{apikey:config.key},signal:controller.signal,redirect:'error'});
        if(!r.ok)throw Error();
        github=(await r.json()).external?.github===true;
      }catch{github='offline'}
      finally{clearTimeout(timeout);checking=null;changed()}
    })();
    return checking;
  }
  async function login(){
    await ready;
    assert(configured&&auth&&github===true,'登录服务暂不可用，请联网后刷新。');
    sessionStorage.setItem(prefix+':return','sync:'+(location.hash||'#day'));
    const redirectTo=new URL('.',location.href).href;
    const {error}=await auth.signInWithOAuth({provider:'github',options:{redirectTo}});
    assert(!error,'GitHub 登录未完成，请重试。');
  }
  async function logout(){
    if(running)await running;
    localStorage.removeItem(enabledKey());clearTimeout(retryTimer);
    enabled=enrolling=false;
    try{await auth.signOut({scope:'local'})}finally{
      localStorage.removeItem(prefix);sessionChanged(null);changed();
    }
  }
  async function rpc(who,name,body={}){
    assert(who&&who===account,'请先登录原来的 GitHub 账号。');
    let deadline;
    const result=await Promise.race([auth.getSession(),new Promise((_,reject)=>{
      deadline=setTimeout(()=>reject(Error('session timed out')),15000);
    })]).finally(()=>clearTimeout(deadline));
    const session=result.data?.session;
    assert(session?.access_token&&project+'/'+session.user.id===who&&who===account,'登录已过期，请重新登录。');
    consent(who);
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
    try{
      const payload=JSON.stringify(body);
      const r=await fetch(config.url+'/rest/v1/rpc/mw_'+name+(name==='history'?'':'_v2'),{method:'POST',cache:'no-store',credentials:'omit',
        keepalive:name==='put'&&payload.length<16000,
        referrerPolicy:'no-referrer',redirect:'error',signal:controller.signal,
        headers:{'Content-Type':'application/json',apikey:config.key,Authorization:'Bearer '+session.access_token},
        body:payload});
      if(r.status===403&&who===account&&enrolling){
        if(localStorage.getItem(enabledKey())==='pending')localStorage.removeItem(enabledKey());
        enrolling=false;
      }
      assert(r.status!==403,'账号与本机日记不符，请使用原来的 GitHub 账号。');
      assert(r.status!==401,'登录已过期，请重新登录。');
      assert(r.ok,'云端暂时不可用，本机记录已保留。请稍后重试。');
      const result=await r.json();
      assert(who===account,'登录已变更，请重新同步。');
      return result;
    }finally{clearTimeout(timer)}
  }
  function equal(a,b){return JSON.stringify(a)===JSON.stringify(b)}
  async function put(who,key,rev,value,allowConflict=false){
    // Empty values explicitly clear optional fields. Older tabs omit them.
    const doc=key.startsWith('spreads/')&&value?{querent:'',clarifiers:[],concealed:[],...value}:value;
    const result=await rpc(who,'put',{p_key:key,p_rev:rev,p_value:doc});
    assert(typeof result?.ok==='boolean'&&result.row?.key===key,'无法核实云端写入，请重试。');
    const item=parse(result.row);
    // Another tab can finish the same upload before this response arrives.
    if(!result.ok&&!(item.rev===rev+1&&equal(item.value,value))){
      if(allowConflict)return null;
      assert(false,'云端已更新，请重新同步后核对。');
    }
    assert(item.rev>=rev&&equal(item.value,value),'无法核实云端写入，请重试。');
    return item;
  }
  // A fresh local day can be inserted before a slow pull. The server only
  // accepts revision zero if this date has never existed, even as a deletion.
  async function sendNewDay(who,key){
    const {rows,bases}=await SyncStore.snapshot(who);
    const row=rows.get(key);
    if(!row?.value||row.rev!==1||bases.has(key)||!auto||!enabled)return;
    const saved=await put(who,key,0,row.value,true);
    if(saved)await SyncStore.commit(who,[{localRev:row.rev,baseRev:0,remote:saved}]);
    // The regular merge below still checks for conflicts, intervening edits
    // and changes on other devices, even after a successful insert.
  }
  async function merge(who,first,sequence){
    SyncStore.checkOwner(await SyncStore.binding(),who);
    assert(who===account);
    if(first&&!enabled&&!enrolling){
      // Only an explicit opt-in for this account survives a lost first pull.
      localStorage.setItem(enabledKey(),'pending');
      enrolling=true;auto=true;
    }
    if(creating.size)await Promise.all(creating);
    const result=await rpc(who,'pull');
    assert(Array.isArray(result),'云端返回异常，请稍后重试。');
    const cloud=new Map();
    for(const data of result){
      const item=parse(data);assert(!cloud.has(item.key));cloud.set(item.key,item);
    }
    consent(who);
    const {rows,bases}=await SyncStore.snapshot(who,first);
    // A new day's insert may already be ahead of this pull. Start again
    // with fresh revisions rather than treating the old snapshot as a rollback.
    if(!first&&sequence!==writeSeq){dirtyCloud=true;return}
    for(const [key,base] of bases){
      assert(rows.has(key)&&cloud.get(key)?.rev>=base.rev,'部分记录缺失或版本回退，已停止合并。请先核对备份。');
    }
    consent(who);
    if(first){
      enabled=true;enrolling=false;auto=true;localStorage.setItem(enabledKey(),'yes');localStorage.removeItem(enabledKey()+':auto');
    }
    const pending=[],review=[],uploads=[];
    // Both sides are normalized with identical field order. Do not use wall clocks
    // for conflict decisions, especially after editing offline or travelling.
    for(const key of new Set([...rows.keys(),...cloud.keys()])){
      const l=rows.get(key),r=cloud.get(key),base=bases.get(key);
      const change={localRev:l?.rev||0,baseRev:base?.rev||0};
      // An old client may have acknowledged the same revision without seeing
      // new fields. Rehydrate untouched records and flag divergent edits.
      const unseen=[];
      if(base&&key.startsWith('spreads/')){
        if(!base.querentAware)unseen.push('querent');
        if(!base.clarifiersAware)unseen.push('clarifiers');
        if(!base.concealedAware)unseen.push('concealed');
      }
      if(base&&key.startsWith('entries/')&&!base.reviewAware)unseen.push('morning','verdict','pinned');
      const extended=unseen.some(field=>r?.value?.[field]);
      if(!r){
        // A deletion predating enrollment is not an instruction to delete elsewhere.
        if(l.value!==null)uploads.push({key,l,change});
      }else if(!l){
        pending.push({...change,remote:r,download:true});
      }else if(equal(l.value,r.value)){
        if(unseen.length||l.rev!==base?.localRev||r.rev!==base.rev)pending.push({...change,remote:r});
      }else if(l.rev===base?.localRev&&(r.rev>base.rev||extended&&r.rev===base.rev&&
          equal(l.value,Object.fromEntries(Object.entries(r.value).filter(([field])=>!unseen.includes(field)))))){
        pending.push({...change,remote:r,download:true});
      }else if(!extended&&r.rev===base?.rev&&l.rev>base.localRev){
        uploads.push({key,l,change});
      }else review.push({key,l,r,change});
    }
    let stale=await SyncStore.commit(who,pending);
    for(const {key,l,change} of uploads){
      const saved=await put(who,key,change.baseRev,l.value);
      stale=await SyncStore.commit(who,[{...change,remote:saved}])||stale;
      cloud.set(key,saved);
    }
    assert(account===who);
    remote=cloud;conflicts=review;
    dirtyCloud=!!stale||sequence!==writeSeq;
    if(!stale&&!dirtyCloud&&!review.length){
      verified=true;last=new Date().toISOString();localStorage.setItem(enabledKey()+':last',last);
    }
    await refresh();
  }
  // Only one merge per tab. IndexedDB guards other tabs; RPC CAS guards devices.
  async function sync(first=false){
    await ready;
    if(!configured||!account||(!enabled&&!first&&!enrolling))return false;
    if(running)return running;
    const who=account,sequence=writeSeq;
    clearTimeout(retryTimer);error='';
    running=merge(who,first||enrolling,sequence).then(()=>true).catch(e=>{
      if(account===who)error=message(e);
      return false;
    }).finally(()=>{running=null;changed();if(dirtyCloud&&(!error||sequence!==writeSeq))schedule(100)});
    changed();return running;
  }
  // Let an in-flight download populate the empty day before a tap can draw
  // again. Keep the local journal usable even when the connection stalls.
  async function waitForIncoming(){
    if(!configured||!navigator.onLine||(!starting&&!running))return;
    let timer;
    try{
      await Promise.race([
        (async()=>{await ready;if(running)await running})(),
        new Promise(resolve=>{timer=setTimeout(resolve,2500)})
      ]);
    }catch{}finally{clearTimeout(timer)}
  }
  const dayStatus=entry=>itemStatus('entries/'+entry.date,entry);
  function itemStatus(key,entry){
    if(!enabled&&!enrolling)return starting?'正在核对…':'仅存本机';
    if(conflicts.some(c=>c.key===key))return '两端待核对';
    const saved=remote.get(key)?.value;
    if(!error&&saved&&entry){
      try{if(equal(saved,SyncStore.normalize(key,entry)))return '已同步'}catch{}
    }
    return '已存本机，待同步';
  }
  function schedule(ms=1300){
    if((!enabled&&!enrolling)||!auto||!account)return;
    clearTimeout(retryTimer);
    retryTimer=setTimeout(()=>{if(auto&&(enabled||enrolling))sync()},ms);
  }
  function toggle(){
    auto=!auto;localStorage.setItem(enabledKey()+':auto',auto?'yes':'no');changed();
    if(auto)schedule(50);else clearTimeout(retryTimer);
  }
  async function versions(key){
    const who=account;
    assert(enabled&&remote.has(key));
    const data=await rpc(who,'history',{p_key:key});
    const items=data.map(parse);
    assert(items.every(item=>item.key===key)&&items[0]?.rev===remote.get(key).rev);
    return items;
  }
  async function resolve(choice,keepLocal){
    const who=account;
    assert(enabled&&!running&&conflicts.some(x=>x.key===choice.key&&x.l.rev===choice.l.rev&&x.r.rev===choice.r.rev));
    const {key,l,r,change}=choice;
    const {rows}=await SyncStore.snapshot(who);
    assert(rows.get(key)?.rev===l.rev);
    // Local alternatives never uploaded must remain available before replacement.
    if(!keepLocal)await SyncStore.archive(who,l);
    const next=keepLocal?await put(who,key,r.rev,l.value):r;
    assert(!await SyncStore.commit(who,[{...change,remote:next,download:!keepLocal}]));
    await sync();
  }
  async function restore(item,expected){
    const who=account,key=item.key;
    assert(enabled&&!running&&!conflicts.some(x=>x.key===key)&&expected===remote.get(key)?.rev);
    const {rows,bases}=await SyncStore.snapshot(who);
    const localRev=rows.get(key)?.rev||0,base=bases.get(key);
    assert(localRev===base?.localRev&&expected===base.rev);
    const saved=await put(who,key,expected,item.value);
    assert(!await SyncStore.commit(who,[{localRev,baseRev:expected,remote:saved,download:true}]));
    await sync();
  }
  function start(){
    if(!configured)return;
    ready=init();
    ready.then(authorized=>{
      if(authorized&&authorized===account&&!enabled)return sync(true);
      if((enabled||enrolling)&&auto)return sync();
    }).catch(e=>{starting=false;error=message(e);changed()});
    window.addEventListener('mw-write',event=>{
      // Notify sibling tabs without putting any journal content in Web Storage.
      try{localStorage.setItem(prefix+':change',Date.now()+'-'+Math.random())}catch{}
      if(!enabled&&!enrolling)return;
      writeSeq++;
      dirtyCloud=true;changed();
      const {key,rev}=event.detail||{};
      const newDay=rev===1&&key?.startsWith('entries/');
      if(newDay&&auto&&enabled&&verified&&!remote.has(key)){
        // A background pull must not delay an insert when the user closes
        // the page. On failure the normal merge still has the durable row.
        const job=sendNewDay(account,key).catch(()=>{}).finally(()=>creating.delete(job));
        creating.add(job);
      }
      if(auto&&(document.hidden||newDay))sync();else schedule(600);
    });
    window.addEventListener('storage',event=>{
      if(event.key===prefix+':change'&&(enabled||enrolling)){
        writeSeq++;dirtyCloud=true;changed();schedule(900);return;
      }
      if(!account||![enabledKey(),enabledKey()+':auto'].includes(event.key))return;
      preferences();verified=false;changed();schedule(650);
    });
    window.addEventListener('pagehide',()=>{if(dirtyCloud&&auto)sync()});
    window.addEventListener('online',()=>schedule(150));
    window.addEventListener('focus',()=>schedule(300));
    window.addEventListener('pageshow',e=>{if(e.persisted)schedule(50)});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule(200);else if(dirtyCloud&&auto)sync()});
    setInterval(()=>{if((enabled||enrolling)&&auto&&!document.hidden&&navigator.onLine&&!running)sync()},15000);
  }
  return {start,status:current,dayStatus,itemStatus,waitForIncoming,checkLogin,login,logout,toggle,sync,versions,resolve,restore,
    conflicts:()=>conflicts,rows:()=>[...remote.values()]};
})();
