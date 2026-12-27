// Run node tests/check-cloud-db.cjs with @electric-sql/pglite installed.
// All identities and data are fixtures in an isolated PostgreSQL instance.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {PGlite} = require('@electric-sql/pglite');
const migration = fs.readFileSync(path.resolve(__dirname,
  '../supabase/migrations/20261226000100_morning_wind.sql'), 'utf8');
const owner = '00000000-0000-0000-0000-000000000001';
const other = '00000000-0000-0000-0000-000000000002';
const day = 'entries/2028-02-29';
const spread = 'spreads/' + 'a'.repeat(32);
const template = 'templates/' + 'b'.repeat(32);
const card = {card:'M18',reversed:true};
const entry = {...card,events:'碰到熟人',reflection:'月亮 🌛'};
const layout = {name:'双牌',positions:[{x:0,y:2,label:'现状'},{x:3,y:1,label:'建议'}]};
const reading = {layout,question:'明天如何安排？',notes:'',time:'2028-02-29T08:10',cards:[card,null]};

async function test(db) {
  const get = async (sql, values=[]) => (await db.query(sql, values)).rows[0].data;
  const pull = () => get('select public.mw_pull() as data');
  const history = k => get('select public.mw_history($1) as data',[k]);
  const put = (k,r,v) => get('select public.mw_put($1,$2,$3::jsonb) as data',
    [k,r,v === null ? null : JSON.stringify(v)]);
  const denied = action => assert.rejects(action,{code:'42501'});
  const invalid = action => assert.rejects(action,{code:'22023'});
  const login = id => db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec(`
    create role authenticated;
    create role anon;
    create schema auth;
    create table auth.users (id uuid primary key);
    create table auth.identities (user_id uuid, provider text, provider_id text);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid;
    $$;
    insert into auth.users values ('${owner}'), ('${other}');
    insert into auth.identities values ('${owner}', 'github', '284229043'),
      ('${other}', 'github', '111'), ('${other}', 'google', '284229043');
    -- Model permissive defaults on existing hosted projects.
    alter default privileges grant execute on functions to authenticated, anon;
    alter default privileges grant all on tables to authenticated, anon;
  `);
  await db.exec(migration);
  assert.equal(await get(`select relrowsecurity as data from pg_class
    where oid = 'mw_private.versions'::regclass`), true);
  assert.equal(await get(`select count(*)::int as data from pg_proc
    where pronamespace = 'public'::regnamespace and proname like 'mw_%' and prosecdef`), 0);
  // Foreign rows cannot be returned, even when the key matches our own.
  await db.exec(`insert into mw_private.versions(owner_id, key, rev, value)
    values ('${other}', '${day}', 1, '{"events":"other user"}');
    set role anon;`);
  await login(owner);
  await denied(pull);
  await denied(put(day,0,entry));
  await denied(history(day));
  await denied(get('select mw_private.account() as data'));
  await db.exec('set role authenticated');
  await login('');
  await denied(pull);
  await login(other);
  await denied(pull);
  await denied(history(day));
  await denied(put(day,0,entry));
  await denied(get('select mw_private.append_version($1,0,null) as data',[day]));
  await login(owner);
  await denied(db.exec('select * from auth.identities'));
  for (const statement of ['delete from','update','insert into']) {
    const suffix = statement === 'update' ? ' set rev=3' :
      statement === 'insert into' ? ' default values' : '';
    await denied(db.exec(statement + ' mw_private.versions' + suffix));
  }
  assert.deepEqual(await pull(),[]);
  assert.deepEqual(await history(day),[]);
  assert.deepEqual(await put(day,1,entry), {ok:false,row:null});
  const saved = await put(day,0,entry);
  assert.ok(Number.isFinite(Date.parse(saved.row.at)));
  assert.deepEqual(saved, {ok:true,row:{key:day,value:entry,rev:1,at:saved.row.at}});
  assert.deepEqual(await put(day,1,entry),saved);
  const newer = await put(day,1,{...entry,events:'补充'});
  assert.equal(newer.row.rev,2);
  assert.deepEqual(await put(day,1,{...entry,events:'旧端'}),{ok:false,row:newer.row});
  assert.deepEqual(await put(day,1,null),{ok:false,row:newer.row});
  const removed = await put(day,2,null);
  assert.equal(removed.row.rev,3);
  assert.equal(removed.row.value,null);
  assert.deepEqual(await pull(),[removed.row]);
  assert.deepEqual(await put(day,0,entry),{ok:false,row:removed.row});
  assert.deepEqual(await history(day),[removed.row,newer.row,saved.row]);
  const restored = await put(day,3,saved.row.value);
  assert.equal(restored.row.rev,4);
  assert.deepEqual(restored.row.value,entry);
  const savedLayout = await put(template,0,layout);
  const partial = await put(spread,0,reading);
  const removedLayout = await get('select mw_put($1,1,\'null\'::jsonb) as data',[template]);
  assert.equal(removedLayout.row.value,null);
  assert.deepEqual(await history(template),[removedLayout.row,savedLayout.row]);
  assert.deepEqual(await pull(),[restored.row,partial.row,removedLayout.row]);
  for (const [key, value] of [
    [null, entry],['entries/2026-02-29',entry],['bad/key',null],['spreads/1',reading],
    [day,{...entry,reversed:'false'}],[day,{...entry,events:'a'.repeat(50001)}],
    [day,{...entry,rev:4}],[day,{...entry,reflection:undefined}],
    [day,{...entry,card:'P15'}],[day,{...entry,card:'M22'}],[day,{}],[day,[]],
    [template,{...layout,positions:[layout.positions[0],layout.positions[0]]}],
    [template,{...layout,positions:[]}],[template,{...layout,name:' '}],
    [template,{...layout,positions:[{x:'2',y:6,label:'A'}]}],
    [spread,{...reading,cards:[card,card]}],[spread,{...reading,cards:[]}],
    [spread,{...reading,cards:[null,{}]}],[spread,{...reading,layout:undefined}],
    [spread,{...reading,time:'2026-02-29T00:00'}],[spread,{...reading,time:'2026-02-28T24:00'}]
  ]) await invalid(put(key,0,value));
  await invalid(put(day,-1,entry));
  await invalid(put(day,null,entry));
  assert.deepEqual(await pull(),[restored.row,partial.row,removedLayout.row]);
  for(let rev=1;rev<=51;rev++) {
    const change = await put(spread,rev,{...reading,notes:String(rev),cards:[card,{card:'P14',reversed:false}]});
    assert.equal(change.row.rev,rev+1);
  }
  assert.deepEqual((await history(spread)).map(row=>row.rev),Array.from({length:50},(_,i)=>52-i));
  assert.equal((await pull()).length,3);
  const originals=await pull(), prior=await history(day);
  await db.exec('reset role');
  await db.exec(fs.readFileSync(path.resolve(__dirname,
    '../supabase/migrations/20261226000200_review_insights.sql'),'utf8'));
  const all=()=>get('select mw_pull_v2() as data');
  const write=(k,r,v)=>get('select mw_put_v2($1,$2,$3::jsonb) as data',[k,r,JSON.stringify(v)]);
  await db.exec('set role anon');
  await denied(all);
  await denied(write(day,4,entry));
  await db.exec('set role authenticated');
  await login(other);
  await denied(all);
  await denied(write(day,4,entry));
  await login(owner);
  await denied(get("select mw_private.valid('entries/2028-02-29',null) as data"));
  assert.deepEqual(await all(),originals);
  assert.deepEqual(await history(day),prior);
  const expanded={...entry,morning:'清晨',verdict:'unclear',pinned:true};
  const newDay=await write(day,4,expanded);
  assert.equal(newDay.row.rev,5);
  await invalid(put(day,5,entry));
  await invalid(put(day,5,null));
  assert.deepEqual((await pull())[0].value,entry);
  const notes={summary:'留意感受',keywords:'直觉'}, key='insights/M18-1';
  for(const [k,v] of [[day,{...entry,morning:1}],[day,{...entry,verdict:'no'}],
      [day,{...entry,pinned:'false'}],[day,{...entry,morning:'a'.repeat(10001)}],
      [key,{...notes,extra:'x'}],[key,{...notes,keywords:'a'.repeat(201)}],
      ['insights/P15-0',notes],['insights/M22-1',notes],['insights/C00-0',notes],
      ['insights/M18-2',notes]])await invalid(write(k,0,v));
  const captured=await write(key,0,notes);
  assert.deepEqual(await history(key),[captured.row]);
  assert.deepEqual(await write(key,0,{...notes,summary:'修改'}),{ok:false,row:captured.row});
  assert.equal((await pull()).length,3);
  assert.deepEqual((await all()).slice(0,2),[newDay.row,captured.row]);
  assert.deepEqual((await write(day,5,entry)).row.value,entry);
  assert.deepEqual((await history(day)).slice(1),[newDay.row,...prior]);
  assert.equal((await write(key,1,null)).row.value,null);
  // Upgrade populated journals without rewriting existing versions.
  const before=await all(), oldVersions=await history(spread);
  await db.exec('reset role');
  await db.exec(fs.readFileSync(path.resolve(__dirname,
    '../supabase/migrations/20261226000300_spread_querent.sql'),'utf8'));
  await db.exec('set role anon');
  await denied(write(spread,52,reading));
  await db.exec('set role authenticated');
  await login(other);
  await denied(write(spread,52,reading));
  await login(owner);
  await denied(get("select mw_private.valid('spreads/a',null) as data"));
  await denied(get("select mw_private.valid_before_querent('spreads/a',null) as data"));
  assert.deepEqual(await all(),before);
  assert.deepEqual(await history(spread),oldVersions);
  const named={...reading,querent:'小雨'};
  const firstName=await write(spread,52,{...named,querent:'　小雨  '});
  assert.equal(firstName.row.rev,53);
  assert.deepEqual(firstName.row.value,named);
  assert.deepEqual(await write(spread,53,reading),firstName);
  assert.deepEqual(await write(spread,52,{...reading,querent:''}),{ok:false,row:firstName.row});
  for(const querent of [null,12,[],{},'长'.repeat(81),'a\nb','x\ry','\u2028','\u2029'])
    await invalid(write(spread,53,{...reading,querent}));
  await invalid(write(spread,53,{...named,extra:1}));
  await invalid(write(spread,53,{...named,cards:[card,card]}));
  await invalid(write(day,6,{...entry,querent:'小雨'}));
  const edit={...reading,notes:'改动'};
  assert.deepEqual((await put(spread,53,edit)).row.value,{...edit,querent:named.querent});
  const renamed=await write(spread,54,{...edit,querent:'𠮷'.repeat(80)});
  assert.equal(renamed.row.value.querent,'𠮷'.repeat(80));
  const cleared=await write(spread,55,{...edit,querent:''});
  assert.deepEqual(cleared.row.value,edit);
  assert.deepEqual(await write(spread,56,{...edit,querent:'  '}),cleared);
  assert.deepEqual((await history(spread)).slice(0,2),[cleared.row,renamed.row]);
  assert.equal((await write(spread,56,null)).row.value,null);
  assert.deepEqual((await write(spread,57,firstName.row.value)).row.value,named);
  assert.deepEqual((await all()).find(row=>row.key===spread).value,named);
  await write(day,6,expanded);
  await invalid(put(day,7,entry));

  const baseline=await all(), namedHistory=await history(spread);
  await db.exec('reset role');
  await db.exec(fs.readFileSync(path.resolve(__dirname,
    '../supabase/migrations/20261227091437_spread_clarifiers.sql'),'utf8'));
  const extra={slot:null,card:'W07',reversed:true};
  const linked={slot:0,card:'S02',reversed:false};
  const clarified={...named,clarifiers:[extra,linked]};
  await db.exec('set role anon');
  await denied(write(spread,58,clarified));
  await db.exec('set role authenticated');
  await login(other);
  await denied(write(spread,58,clarified));
  await login(owner);
  await denied(get("select mw_private.valid('spreads/a',null) as data"));
  await denied(get("select mw_private.valid_before_clarifiers('spreads/a',null) as data"));
  assert.deepEqual(await all(),baseline);
  assert.deepEqual(await history(spread),namedHistory);
  await invalid(put(day,7,entry));
  await invalid(write(day,7,{...expanded,clarifiers:[]}));
  await invalid(write(template,2,{...layout,clarifiers:[extra]}));
  for(const clarifiers of [null,{},0,'', [null],[false],[{}],[card],[{...extra,card:'M22'}],
      [{...extra,reversed:1}],[{...extra,extra:true}],[{...extra,card:card.card}],
      [extra,{...extra,reversed:false}],...[1,2,15,-1,0.5,'0',{},[],false].map(slot=>[{...extra,slot}])])
    await invalid(write(spread,58,{...named,clarifiers}));
  await invalid(write(spread,58,{...clarified,querent:'bad\nname'}));
  await invalid(write(spread,58,{...clarified,cards:[card,card]}));
  await invalid(write(spread,58,{...named,cards:[null,null],clarifiers:[extra]}));
  assert.deepEqual(await all(),baseline);
  const firstExtra=await write(spread,58,{...clarified,querent:' 小雨 '});
  assert.equal(firstExtra.row.rev,59);
  assert.deepEqual(firstExtra.row.value,clarified);
  assert.deepEqual(await put(spread,59,reading),firstExtra);
  assert.deepEqual(await write(spread,58,{...reading,clarifiers:[]}),{ok:false,row:firstExtra.row});
  await invalid(put(spread,59,{...reading,cards:[{...card,card:'P14'},null]}));
  await invalid(write(spread,59,{...reading,cards:[null,card]}));
  await invalid(write(spread,59,{...reading,cards:[card,{card:extra.card,reversed:false}]}));
  const flipped={...reading,cards:[{...card,reversed:false},null],notes:'补充说明'};
  const legacy=await put(spread,59,flipped);
  assert.deepEqual(legacy.row.value,{...clarified,...flipped});
  const clearedExtras=await write(spread,60,{...flipped,clarifiers:[]});
  assert.deepEqual(clearedExtras.row.value,{...flipped,querent:named.querent});
  assert.deepEqual(await write(spread,61,{...flipped,clarifiers:[]}),clearedExtras);
  assert.deepEqual((await history(spread)).slice(0,3),[clearedExtras.row,legacy.row,firstExtra.row]);
  const remaining=Array.from('MWCSP').flatMap(suit=>Array.from({length:suit==='M'?22:14},(_,i)=>
    suit+String(suit==='M'?i:i+1).padStart(2,'0'))).filter(id=>id!==card.card)
    .map(id=>({...linked,card:id}));
  await invalid(write(spread,61,{...named,clarifiers:remaining}));
  const full={...reading,clarifiers:remaining.slice(0,76)};
  assert.deepEqual((await write(spread,61,{...full,querent:''})).row.value,full);
  assert.equal((await write(spread,62,null)).row.value,null);
  assert.deepEqual((await write(spread,63,firstExtra.row.value)).row.value,clarified);

  const beforeDeal=await all(), beforeDealHistory=await history(spread);
  await db.exec('reset role');
  await db.exec(fs.readFileSync(path.resolve(__dirname,
    '../supabase/migrations/20261227093151_spread_concealed.sql'),'utf8'));
  const deal='spreads/'+'c'.repeat(32);
  const second={card:'P14',reversed:false}, left={slot:0,...card}, right={slot:1,...second};
  const empty={...reading,cards:[null,null]};
  const dealt={...empty,concealed:[left,right]};
  await db.exec('set role anon');
  await denied(write(deal,0,dealt));
  await db.exec('set role authenticated');
  await login(other);
  await denied(write(deal,0,dealt));
  await login(owner);
  await denied(get("select mw_private.valid('spreads/a',null) as data"));
  await denied(get("select mw_private.valid_before_concealed('spreads/a',null) as data"));
  assert.deepEqual(await all(),beforeDeal);
  assert.deepEqual(await history(spread),beforeDealHistory);
  await invalid(write(day,7,{...expanded,concealed:[]}));
  await invalid(write(template,2,{...layout,concealed:[left]}));
  for(const concealed of [null,{},0,'',[null],[false],[{}],[card],[{...left,unknown:1}],
      [{...left,reversed:1}],[{...left,card:'P15'}],[right,left],[left,{...right,slot:0}],
      [left,{...right,card:card.card}],[left,right,extra],
      ...[2,15,-1,0.5,'0',null,{},[],false].map(slot=>[{...left,slot}])])
    await invalid(write(deal,0,{...empty,concealed}));
  await invalid(write(deal,0,{...reading,concealed:[{...right,slot:0}]}));
  await invalid(write(deal,0,{...reading,concealed:[{...left,slot:1}]}));
  await invalid(write(deal,0,{...dealt,clarifiers:[extra]}));
  await invalid(write(deal,0,{...reading,concealed:[right],clarifiers:[{...linked,slot:1}]}));
  await invalid(write(deal,0,{...reading,concealed:[right],clarifiers:[{...extra,...second}]}));
  assert.deepEqual(await all(),beforeDeal);
  const faceDown=await write(deal,0,{...dealt,querent:'',clarifiers:[]});
  assert.deepEqual(faceDown.row.value,dealt);
  // Prior clients may edit notes but cannot overwrite or reuse an unseen card.
  const annotated=await put(deal,1,{...empty,notes:'准备翻牌'});
  assert.deepEqual(annotated.row.value,{...dealt,notes:'准备翻牌'});
  await invalid(put(deal,2,reading));
  await invalid(write(deal,2,{...reading,querent:'',clarifiers:[]}));
  const partialDeal={...named,cards:[null,second],concealed:[left],clarifiers:[{...linked,slot:1}]};
  const firstReveal=await write(deal,2,partialDeal);
  assert.deepEqual(firstReveal.row.value,partialDeal);
  assert.deepEqual(await write(deal,2,{...empty,concealed:[]}),{ok:false,row:firstReveal.row});
  assert.deepEqual(await put(deal,3,{...empty,cards:[null,second]}),firstReveal);
  await invalid(write(deal,3,{...partialDeal,clarifiers:[{...extra,...card}]}));
  await invalid(put(deal,3,{...reading,cards:[null,card]}));
  const revealed={...partialDeal,cards:[card,second]};
  delete revealed.concealed;
  const lastReveal=await write(deal,3,{...revealed,concealed:[]});
  assert.deepEqual(lastReveal.row.value,revealed);
  assert.deepEqual((await history(deal)),[lastReveal.row,firstReveal.row,annotated.row,faceDown.row]);
  assert.equal((await write(deal,4,null)).row.value,null);
  assert.deepEqual((await write(deal,5,dealt)).row.value,dealt);
  assert.deepEqual((await write(deal,6,{...empty,concealed:[]})).row.value,empty);
  // Custom layouts can reserve all 15 slots, including index 14.
  const positions=remaining.slice(0,15).map((_,i)=>({label:String(i),x:i%7,y:Math.floor(i/7)}));
  const large={...empty,layout:{...layout,positions},cards:positions.map(()=>null),
    concealed:remaining.slice(0,15).map((c,slot)=>({...c,slot}))};
  assert.deepEqual((await write(deal,7,large)).row.value,large);
  await db.exec(`reset role; delete from auth.identities where user_id='${owner}'; set role authenticated;`);
  await denied(pull);
  await denied(put(day,4,null));
  await denied(history(day));
  console.log('Passed PostgreSQL migration, account isolation, RLS, clarifiers, concealed deals, reveals, legacy writes, revision conflicts, deletion and recovery.');
}

(async () => {
  const db = new PGlite();
  try { await test(db); } finally { await db.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });
