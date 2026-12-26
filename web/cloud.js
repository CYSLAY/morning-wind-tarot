'use strict';
// GitHub Pages only. Cloud is opt-in per browser; no credentials in the page bundle.
const Cloud = (() => {
  const config=window.MW_CLOUD;
  const project=/^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(config?.url)?.[1];
  const configured=!!(browserJournal&&project&&/^sb_publishable_[a-zA-Z0-9_-]{20,}$/.test(config?.key));
  const {assert,parse}=SyncStore;
  const prefix=browserJournal?.name+':auth:'+project;
  let auth,account='',enabled=false,running,error='',last='',retryTimer,ready,auto=true,dirtyCloud=false;
  let conflicts=[],remote=new Map(),github,checking,starting=configured,verified=false;
  const current=()=>({configured,enabled,last,auto,error,github,starting,verified,conflicts:conflicts.length,login:!!account,pending:dirtyCloud,busy:!!running});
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
  function sessionChanged(session){
    const next=session?.user?.id?project+'/'+session.user.id:'';
    if(account===next)return;
    account=next;enabled=false;verified=false;last='';conflicts=[];remote.clear();error='';dirtyCloud=false;
    if(account){
      enabled=localStorage.getItem(enabledKey())==='yes';
      last=localStorage.getItem(enabledKey()+':last')||'';
      auto=localStorage.getItem(enabledKey()+':auto')!=='no';
    }
    changed();
  }
  async function init(){
    if(!configured)return;
    const here=new URL(location.href),code=here.searchParams.get('code');
    const intent=sessionStorage.getItem(prefix+':return')||'';
    const callback=intent.replace(/^sync:/,'');
    let authorized='';
    if(callback&&(code||here.searchParams.has('error')||here.hash.includes('error='))){
      // Remove the one-use code before displaying or loading more content.
      history.replaceState(null,'',here.pathname+(/^(#(spreads|history|library|\d{4}-\d\d-\d\d))?$/.test(callback)?callback:''));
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
      if(enabled)SyncStore.checkOwner(await SyncStore.binding(),account);
      if(callback&&!code&&(here.searchParams.has('error')||here.hash.includes('error=')))error='GitHub 登录未完成。';
    }catch(e){enabled=false;error=message(e);authorized=''}
    starting=false;changed();
    if(callback&&document.querySelector('#nav button')&&!modal.open)settings();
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
    enabled=false;
    try{await auth.signOut({scope:'local'})}finally{
      localStorage.removeItem(prefix);sessionChanged(null);changed();
    }
  }
  async function rpc(who,name,body={}){
    assert(who&&who===account,'请先登录原来的 GitHub 账号。');
    const session=(await auth.getSession()).data?.session;
    assert(session?.access_token&&project+'/'+session.user.id===who&&who===account,'登录已过期，请重新登录。');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
    try{
      const r=await fetch(config.url+'/rest/v1/rpc/mw_'+name,{method:'POST',cache:'no-store',credentials:'omit',
        referrerPolicy:'no-referrer',redirect:'error',signal:controller.signal,
        headers:{'Content-Type':'application/json',apikey:config.key,Authorization:'Bearer '+session.access_token},
        body:JSON.stringify(body)});
      assert(r.status!==403,'账号与本机日记不符，请使用原来的 GitHub 账号。');
      assert(r.status!==401,'登录已过期，请重新登录。');
      assert(r.ok,'云端暂时不可用，本机记录已保留。请稍后重试。');
      const result=await r.json();
      assert(who===account,'登录已变更，请重新同步。');
      return result;
    }finally{clearTimeout(timer)}
  }
  function equal(a,b){return JSON.stringify(a)===JSON.stringify(b)}
  async function put(who,key,rev,value){
    const result=await rpc(who,'put',{p_key:key,p_rev:rev,p_value:value});
    assert(result?.ok&&result.row?.key===key,'云端已更新，请重新同步后核对。');
    const item=parse(result.row);
    assert(item.rev>=rev&&equal(item.value,value),'无法核实云端写入，请重试。');
    return item;
  }
  async function merge(who,first){
    SyncStore.checkOwner(await SyncStore.binding(),who);
    const result=await rpc(who,'pull');
    assert(Array.isArray(result),'云端返回异常，请稍后重试。');
    const cloud=new Map();
    for(const data of result){
      const item=parse(data);assert(!cloud.has(item.key));cloud.set(item.key,item);
    }
    const {rows,bases}=await SyncStore.snapshot(who,first);
    for(const [key,base] of bases){
      assert(rows.has(key)&&cloud.get(key)?.rev>=base.rev,'部分记录缺失或版本回退，已停止合并。请先核对备份。');
    }
    assert(who===account);
    if(first){enabled=true;auto=true;localStorage.setItem(enabledKey(),'yes');localStorage.removeItem(enabledKey()+':auto')}
    const pending=[],review=[],uploads=[];
    // Both sides are normalized with identical field order. Do not use wall clocks
    // for conflict decisions, especially after editing offline or travelling.
    for(const key of new Set([...rows.keys(),...cloud.keys()])){
      const l=rows.get(key),r=cloud.get(key),base=bases.get(key);
      const change={localRev:l?.rev||0,baseRev:base?.rev||0};
      if(!r){
        // A deletion predating enrollment is not an instruction to delete elsewhere.
        if(l.value!==null)uploads.push({key,l,change});
      }else if(!l){
        pending.push({...change,remote:r,download:true});
      }else if(equal(l.value,r.value)){
        if(l.rev!==base?.localRev||r.rev!==base.rev)pending.push({...change,remote:r});
      }else if(l.rev===base?.localRev&&r.rev>base.rev){
        pending.push({...change,remote:r,download:true});
      }else if(r.rev===base?.rev&&l.rev>base.localRev){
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
    if(stale){dirtyCloud=true;schedule(500)}
    if(!stale&&!dirtyCloud&&!review.length){
      verified=true;last=new Date().toISOString();localStorage.setItem(enabledKey()+':last',last);
    }
    await refresh();
  }
  // Only one merge per tab. IndexedDB guards other tabs; RPC CAS guards devices.
  async function sync(first=false){
    await ready;
    if(!configured||!account||(!enabled&&!first))return false;
    if(running)return running;
    const who=account;
    error='';dirtyCloud=false;
    running=merge(who,first).then(()=>true).catch(e=>{
      if(account===who)error=message(e);
      return false;
    }).finally(()=>{running=null;changed();if(dirtyCloud&&!error)schedule(750)});
    changed();return running;
  }
  function schedule(ms=1300){
    if(!enabled||!auto||!account)return;
    clearTimeout(retryTimer);
    retryTimer=setTimeout(()=>{if(auto&&enabled)sync()},ms);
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
      if(enabled&&auto)return sync();
    }).catch(e=>{starting=false;error=message(e);changed()});
    window.addEventListener('mw-write',()=>{
      if(!enabled)return;
      dirtyCloud=true;changed();
      if(auto&&document.hidden)sync();else schedule(600);
    });
    window.addEventListener('online',()=>schedule(150));
    window.addEventListener('focus',()=>schedule(300));
    window.addEventListener('pageshow',e=>{if(e.persisted)schedule(50)});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule(200);else if(dirtyCloud&&auto)sync()});
    setInterval(()=>{if(enabled&&auto&&!document.hidden&&navigator.onLine&&!running)sync()},15000);
  }
  return {start,status:current,checkLogin,login,logout,toggle,sync,versions,resolve,restore,
    conflicts:()=>conflicts,rows:()=>[...remote.values()]};
})();
