'use strict';
const Backup=(()=>{
  const labels={entries:'每日记录',spreads:'牌阵记录',templates:'自建牌阵',insights:'我的牌意'};
  const kinds=Object.keys(labels);
  const snapshotKey='before-import';
  const plans=new WeakMap();
  const problem=message=>Object.assign(new Error(message),{backup:true});
  const stale=()=>problem('预览后记录或账号发生了变化。此次未导入，请重新选择文件核对。');
  const address=(kind,id)=>kind==='entries'?{date:id}:{id};
  const button=(name,text,cls='secondary',glyph='',attrs='')=>btn('backup-'+name,glyph,text,cls,'',attrs);
  function controls(){
    if(!browserJournal&&!local)return '';
    // A first-time user has no snapshot to download. Check only for its key.
    previous(true).then(exists=>{
      const link=$('[data-do="backup-previous"]',modal);
      if(exists&&link)link.hidden=false;
    }).catch(()=>{});
    return button('open','导入日记','secondary','UploadSimple')+
      '<input hidden id="backup-file" type="file" accept=".json,application/json" aria-label="选择日记备份">'+
      button('previous','下载上次导入前的快照','backup-previous','ClockCounterClockwise','hidden');
  }

  function validate(data){
    if(data?.name!=='晨风塔罗'||![undefined,1,2].includes(data.schemaVersion)||!Array.isArray(data.entries))
      throw problem('请选择晨风塔罗导出的 JSON 日记文件。');
    const seen=new Set(),rows=[];
    for(const kind of kinds){
      if(data[kind]===undefined)continue;
      if(!Array.isArray(data[kind]))throw problem(labels[kind]+'格式有误。');
      for(const [i,row] of data[kind].entries()){
        const id=kind==='entries'?row?.date:row?.id;
        const invalid=()=>problem(labels[kind]+'的第 '+(i+1)+' 条内容有误，请检查备份。');
        if(typeof id!=='string'||(row.deleted!==undefined&&row.deleted!==false))throw invalid();
        const key=kind+'/'+id;
        if(seen.has(key))throw problem(labels[kind]+'中有重复的日期或编号，请检查备份。');
        seen.add(key);
        let value;
        try{value=SyncStore.normalize(key,row)}catch{throw invalid()}
        rows.push({kind,id,key,value});
      }
    }
    return rows;
  }
  function fileData(rows){
    const data={name:'晨风塔罗',schemaVersion:2,entries:[],spreads:[],templates:[],insights:[]};
    for(const {kind,id,value} of rows)data[kind].push({...address(kind,id),...value});
    return data;
  }

  // Always reread all stores, the sync binding and baselines under one lock.
  // The imported file never supplies local revisions, sync state or deletions.
  async function browserPlan(rows,commit=false,expectedOwner){
    const {stores}=browserJournal,db=await browserJournal.open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['sync',...Object.values(stores)],commit?'readwrite':'readonly');
      const meta=tx.objectStore('sync'),owner=meta.get('owner'),bases=meta.get('bases');
      const reads=kinds.map(kind=>tx.objectStore(stores[kind]).getAll());
      tx.oncomplete=()=>resolve({rows,owner:owner.result});
      tx.onabort=()=>reject(problem('本机空间不足或存储不可用。此次未导入，请保留备份后重试。'));
      reads.at(-1).onsuccess=()=>{
        try{
          if(commit&&owner.result!==expectedOwner)throw stale();
          const known=new Set((bases.result||[]).map(b=>b.key));
          const before={name:'晨风塔罗',schemaVersion:2,exportedAt:new Date().toISOString()};
          const current=new Map();
          kinds.forEach((kind,i)=>{
            if(commit)before[kind]=reads[i].result.filter(r=>!r.deleted);
            for(const r of reads[i].result)current.set(kind+'/'+(kind==='entries'?r.date:r.id),r);
          });
          for(const row of rows){
            const {kind,id,key,value}=row,prior=current.get(key);
            if(commit){
              if(prior||known.has(key))throw stale();
              tx.objectStore(stores[kind]).add({...address(kind,id),...value,rev:1,updatedAt:before.exportedAt});
            }else if(prior?.deleted)row.status='deleted';
            else if(!prior)row.status=known.has(key)?'different':'add';
            else row.status=JSON.stringify(SyncStore.normalize(key,prior))===JSON.stringify(value)?'same':'different';
          }
          if(commit)meta.put(before,snapshotKey);
        }catch(e){tx.abort();reject(e)}
      };
    });
  }

  function describe({kind,id,value:v}){
    if(kind==='entries')return id+' · '+card[v.card].title+' '+pos(v.reversed);
    if(kind==='spreads')return [v.time.replace('T',' '),v.layout.name,v.querent,
      v.concealed?.length&&v.concealed.length+' 张待翻开',
      v.clarifiers?.length&&v.clarifiers.length+' 张补牌'].filter(Boolean).join(' · ');
    if(kind==='insights')return '我的牌意 · '+card[id.slice(0,3)].title+' '+pos(id.endsWith('-1'));
    return '自建牌阵 · '+v.name;
  }
  function show({rows,owner}){
    const additions=rows.filter(r=>r.status==='add');
    const names={add:'将补入',same:'已存在',different:'有差异',deleted:'已删除'};
    const heading=['类别',...Object.values(names)].map(n=>'<th scope="col">'+n+'</th>').join('');
    const report=kinds.map(k=>{
      const items=rows.filter(r=>r.kind===k);
      const counts=Object.keys(names).map(s=>'<td>'+items.filter(r=>r.status===s).length+'</td>').join('');
      return '<tr><th scope="row">'+labels[k]+'</th>'+counts+'</tr>';
    }).join('');
    const details=Object.entries(names).map(([s,label])=>{
      const items=rows.filter(r=>r.status===s);
      if(!items.length)return '';
      return '<details><summary>'+label+' · '+items.length+' 条</summary><ul>'+
        items.map(r=>'<li>'+esc(describe(r))+'</li>').join('')+'</ul></details>';
    }).join('');
    const count=additions.length;
    pop('导入预览','<p>共 '+rows.length+' 条，'+(count?'将补入 <strong>'+count+' 条</strong>。':'没有需要补入的记录。')+
      '只补本机缺少的记录，已有和已删除的内容都保持原样。</p>'+
      '<table><thead><tr>'+heading+'</tr></thead><tbody>'+report+'</tbody></table>'+details+
      (count?'<p class="muted">导入前会自动保留一份本机快照，替换上次的快照。'+
        (browserJournal?'开启云同步后，新记录也会参与同步。':'')+'</p>':'')+
      '<div class="actions">'+button('cancel',count?'取消':'返回设置')+
      (count?button('confirm','确认补入 '+count+' 条','primary'):'')+'</div>','backup');
    if(count)plans.set($('[data-do="backup-confirm"]',modal),{additions,owner});
  }

  async function choose(input,trigger){
    const file=input.files[0];
    if(!file)return;
    trigger.disabled=true;
    try{
      if(file.size>16*1024*1024)throw problem('请选择不超过 16 MB 的日记备份。');
      let data;
      try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))}
      catch{throw problem('文件无法读取，请选择完整的 JSON 日记备份。')}
      if(!modal.open||!input.isConnected)return;
      const rows=validate(data);
      const preview=browserJournal?await browserPlan(rows):{rows:await api('backup/preview','POST',fileData(rows))};
      if(modal.open&&input.isConnected)show(preview);
    }catch(e){
      if(modal.open&&input.isConnected)memo(e.backup||e.status===400?e.message:'无法核对备份，未导入任何内容。');
    }finally{trigger.disabled=false}
  }
  async function confirm(trigger){
    const plan=plans.get(trigger);
    if(!plan||!trigger.isConnected||!modal.open)return;
    plans.delete(trigger);
    trigger.disabled=true;
    const {additions,owner}=plan;
    try{
      if(browserJournal){
        await browserPlan(additions,true,owner);
        window.dispatchEvent(new CustomEvent('mw-write',{detail:{}}));
      }else await api('backup/import','POST',fileData(additions));
    }catch(e){
      memo(e.backup?e.message:e.status===409?stale().message:'未能确认导入结果，请保留文件并重新预览。');
      return;
    }
    if(trigger.isConnected)close();
    await refresh();
    memo('已补入 '+additions.length+' 条记录。导入前的快照可在设置中下载。',4500);
  }
  async function previous(checkOnly=false){
    if(!browserJournal)return api(checkOnly?'backup/available':'backup/previous');
    const db=await browserJournal.open();
    return new Promise((resolve,reject)=>{
      const store=db.transaction('sync').objectStore('sync');
      const req=checkOnly?store.getKey(snapshotKey):store.get(snapshotKey);
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(new Error('暂时无法读取快照，请稍后重试。'));
    });
  }
  async function act(b){
    switch(b.dataset.do){
      case 'backup-open':{
        const input=$('#backup-file',modal);
        input.value='';
        input.onchange=()=>choose(input,b);
        input.click();
        break;
      }
      case 'backup-previous':{
        const data=await previous();
        if(!data)return memo('尚未导入过日记，目前没有快照。');
        const a=document.createElement('a');
        a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
        a.download='晨风塔罗-导入前-'+data.exportedAt.slice(0,10)+'.json';
        a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);break;
      }
      case 'backup-confirm':return confirm(b);
      case 'backup-cancel':return settings();
    }
  }
  return {controls,act};
})();
