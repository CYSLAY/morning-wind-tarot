// The browser revision and the server revision are independent counters.
// This adapter owns the bridge, never the daily editor's unsaved drafts.
'use strict';
const SyncStore = (() => {
  const journal=browserJournal;
  const assert=(ok,msg='记录已变化，请重新同步后再核对。')=>{
    if(!ok)throw Object.assign(new Error(msg),{safe:true});
  };
  const hasKey=k=>typeof k==='string'&&/^(entries\/\d{4}-\d{2}-\d{2}|(spreads|templates)\/[0-9a-f]{32}|insights\/(?:M(?:[01]\d|2[01])|[WCSP](?:0[1-9]|1[0-4]))-[01])$/.test(k);
  const validText=(v,max)=>typeof v==='string'&&Array.from(v).length<=max&&!/[\u0000\uD800-\uDFFF]/u.test(v);
  function normalize(key,data){
    assert(hasKey(key),'记录编号有误，已停止同步。');
    if(data===null)return null;
    assert(data&&typeof data==='object','收到无法识别的记录，已停止同步。');
    const [kind,id]=key.split('/');
    if(kind==='spreads')return journalStorage.spread(data);
    if(kind==='templates')return journalStorage.layout(data);
    if(kind==='insights'){
      const {summary,keywords}=data;
      assert(validText(summary,10000)&&validText(keywords,200),'个人牌意内容或字数有误。');
      return {summary,keywords};
    }
    const {card:code,reversed,events,reflection,morning='',verdict='',pinned=false}=data;
    assert(!id.startsWith('0000')&&Number.isFinite(Date.parse(id))&&new Date(id).toISOString().slice(0,10)===id
      &&typeof code==='string'&&Object.hasOwn(card,code)&&typeof reversed==='boolean'
      &&validText(events,50000)&&validText(reflection,50000)&&validText(morning,10000)
      &&['','match','unclear','miss'].includes(verdict)&&typeof pinned==='boolean','每日记录格式异常，已暂停合并。');
    // Empty optional fields must compare equal to records from earlier versions.
    return {card:code,reversed,events,reflection,...morning&&{morning},...verdict&&{verdict},...pinned&&{pinned}};
  }
  function parse(row){
    assert(hasKey(row?.key)&&Number.isSafeInteger(row.rev)&&row.rev>0&&Number.isFinite(Date.parse(row.at)),
      '无法验证云端版本，请稍后再试。');
    return {key:row.key,rev:row.rev,at:row.at,value:normalize(row.key,row.value)};
  }
  function localItem(key,row){
    return {key,rev:row.rev,at:row.updatedAt,value:normalize(key,row.deleted?null:row)};
  }
  // Use one transaction for the before-image, binding and initial snapshot.
  async function transaction(stores,mode,work){
    const db=await journal.open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(stores,mode);
      let result;
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(new Error('日记存储不可用'));
      const safely=fn=>{try{result=fn()}catch(e){reject(e);tx.abort()}};
      const get=(store,id,cb)=>{
        const r=id===undefined?tx.objectStore(store).getAll():tx.objectStore(store).get(id);
        r.onsuccess=()=>safely(()=>cb(r.result));
      };
      safely(()=>work(tx.objectStore('sync'),get,tx));
    });
  }
  const binding=()=>transaction(['sync'],'readonly',(_,get)=>get('sync','owner',v=>v));
  const backup=()=>transaction(['sync'],'readonly',(_,get)=>get('sync','backup',v=>v));
  const archived=()=>transaction(['sync'],'readonly',(_,get)=>get('sync','alternatives',v=>v||[]));
  function archive(identity,row){
    return transaction(['sync'],'readwrite',(meta,get)=>get('sync','owner',owner=>{
      assert(owner===identity);
      get('sync','alternatives',items=>{meta.put([row,...(items||[])],'alternatives')});
    }));
  }
  const checkOwner=(v,identity)=>assert(!v||v===identity,'账号与本机日记不符，请换回首次同步的 GitHub 账号。');
  function snapshot(identity,first=false){
    return transaction(['sync',...Object.values(journal.stores)],first?'readwrite':'readonly',(meta,get)=>{
      const rows=new Map(),bases=new Map();
      const all=Object.entries(journal.stores);
      get('sync','owner',owner=>{
        checkOwner(owner,identity);assert(owner||first);
        get('sync','bases',items=>{for(const b of items||[])bases.set(b.key,b)});
        for(const [kind,store] of all)get(store,undefined,items=>{
          for(const row of items){
            const key=kind+'/'+(kind==='entries'?row.date:row.id);
            rows.set(key,localItem(key,row));
          }
          if(store===all[all.length-1][1]&&!owner){
            meta.put(identity,'owner');
            meta.put({at:new Date().toISOString(),rows:[...rows.values()]},'backup');
          }
          return {rows,bases};
        });
      });
    });
  }
  // Validate both local and baseline revisions again after awaiting the network.
  // A newly edited local record can never be replaced by a late download.
  function commit(identity,changes){
    if(!changes.length)return;
    return transaction(['sync',...Object.values(journal.stores)],'readwrite',(meta,get,tx)=>{
      get('sync','owner',owner=>{
        assert(owner===identity);
        get('sync','bases',items=>{
          const bases=new Map((items||[]).map(b=>[b.key,b]));
          let remaining=changes.length,stale=false;
          for(const {remote,localRev,baseRev,download} of changes){
            const {key,rev,at,value}=remote,[kind,id]=key.split('/'),store=journal.stores[kind];
            get(store,id,prior=>{
              const current=prior?.rev||0,seen=bases.get(key);
              if((seen?.rev||0)!==baseRev||current!==localRev&&download){
                stale=true;
              }else{
                let acknowledged=localRev;
                if(download){
                  const address=kind==='entries'?{date:id}:{id};
                  acknowledged=current+1;
                  tx.objectStore(store).put({...address,rev:acknowledged,updatedAt:at,...(value||{deleted:true})});
                }
                if(current!==localRev)stale=true;
                bases.set(key,{key,rev,localRev:acknowledged,...kind==='entries'&&{reviewAware:true},
                  ...kind==='spreads'&&{querentAware:true,clarifiersAware:true,concealedAware:true}});
              }
              if(!--remaining){
                meta.put([...bases.values()],'bases');
                return stale;
              }
            });
          }
        });
      });
    });
  }
  return {assert,hasKey,normalize,parse,binding,checkOwner,snapshot,commit,backup,archive,archived};
})();
