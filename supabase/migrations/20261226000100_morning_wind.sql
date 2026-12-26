-- Keep mw_private outside the Data API's exposed schemas. Only the three
-- public RPCs are entry points. Replace the numeric GitHub ID for another owner.
begin;
create schema mw_private;
revoke all on schema mw_private from public, anon, authenticated;
grant usage on schema mw_private to authenticated;

-- auth.identities is managed by Supabase Auth. Don't use editable user metadata.
create function mw_private.account() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  who uuid := auth.uid();
begin
  if who is null or not exists (
    select 1 from auth.identities
     where user_id = who and provider = 'github' and provider_id = '284229043'
  ) then
    raise exception 'GitHub account not authorized' using errcode = '42501';
  end if;
  return who;
end;
$$;

-- Append-only. The last revision is authoritative, including null tombstones.
create table mw_private.versions (
  owner_id uuid not null references auth.users(id) on delete cascade,
  key text not null,
  rev integer not null check (rev > 0),
  value jsonb,
  at timestamptz not null default clock_timestamp(),
  primary key (owner_id, key, rev)
);
alter table mw_private.versions enable row level security;
revoke all on mw_private.versions from public, anon, authenticated;
grant select on mw_private.versions to authenticated;
create policy read_own_versions on mw_private.versions for select to authenticated
  using (owner_id = (select mw_private.account()));

create function mw_private.card_ok(c jsonb) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select c->>'card' ~ '^(M([01][0-9]|2[01])|[WCSP](0[1-9]|1[0-4]))$'
     and jsonb_typeof(c->'reversed') = 'boolean';
$$;

-- Validate the same document shapes as the browser, including partial readings.
create function mw_private.valid(k text, v jsonb) returns boolean
language plpgsql immutable security invoker set search_path = '' as $$
declare
  daily boolean := k ~ '^entries/[0-9]{4}-[0-9]{2}-[0-9]{2}$';
  spread boolean := k ~ '^spreads/[0-9a-f]{32}$';
  layout jsonb;
  item jsonb;
  used text[] := '{}';
  cell text;
begin
  if k is null or not (daily or spread or k ~ '^templates/[0-9a-f]{32}$') then
    return false;
  end if;
  if daily then perform split_part(k, '/', 2)::date; end if;
  if v is null then return true; end if;
  if jsonb_typeof(v) <> 'object' or octet_length(v::text) > 640000 then return false; end if;
  if daily then
    return mw_private.card_ok(v)
       and jsonb_typeof(v->'events') = 'string' and length(v->>'events') <= 50000
       and jsonb_typeof(v->'reflection') = 'string' and length(v->>'reflection') <= 50000
       and v - array['card','reversed','events','reflection'] = '{}'::jsonb;
  end if;
  layout := case when spread then v->'layout' else v end;
  if (jsonb_typeof(layout) = 'object'
      and jsonb_typeof(layout->'name') = 'string' and length(layout->>'name') <= 32
      and layout->>'name' ~ '[^[:space:]]'
      and jsonb_typeof(layout->'positions') = 'array'
      and layout - array['name','positions'] = '{}'::jsonb) is not true then return false; end if;
  if jsonb_array_length(layout->'positions') not between 1 and 15 then return false; end if;
  for item in select jsonb_array_elements(layout->'positions') loop
    if (jsonb_typeof(item->'label') = 'string' and length(item->>'label') <= 24
        and item->>'label' ~ '[^[:space:]]'
        and (item->'x')::text ~ '^[0-6]$' and (item->'y')::text ~ '^[0-6]$'
        and item - array['label','x','y'] = '{}'::jsonb) is not true then return false; end if;
    cell := (item->>'x') || (item->>'y');
    if cell = any(used) then return false; end if;
    used := array_append(used, cell);
  end loop;
  if not spread then return true; end if;
  if (jsonb_typeof(v->'question') = 'string' and length(v->>'question') <= 500
      and jsonb_typeof(v->'notes') = 'string' and length(v->>'notes') <= 10000
      and v->>'time' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]$'
      and jsonb_typeof(v->'cards') = 'array'
      and v - array['question','notes','time','cards','layout'] = '{}'::jsonb) is not true then return false; end if;
  perform left(v->>'time', 10)::date;
  if jsonb_array_length(v->'cards') <> jsonb_array_length(layout->'positions') then return false; end if;
  used := '{}';
  for item in select jsonb_array_elements(v->'cards') loop
    if item = 'null'::jsonb then continue; end if;
    if mw_private.card_ok(item) is not true or item - array['card','reversed'] <> '{}'::jsonb
       or (item->>'card') = any(used) then return false; end if;
    used := array_append(used, item->>'card');
  end loop;
  return true;
exception when datetime_field_overflow or invalid_datetime_format then
  return false;
end;
$$;

create function public.mw_pull() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  who uuid := mw_private.account();
begin
  return (select coalesce(jsonb_agg(r order by r.key), '[]'::jsonb) from (
    select distinct on (key) key, rev, value, at from mw_private.versions
     where owner_id = who order by key, rev desc
  ) r);
end;
$$;

create function public.mw_history(p_key text) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  who uuid := mw_private.account();
begin
  return (select coalesce(jsonb_agg(r order by r.rev desc), '[]'::jsonb) from (
    select key, rev, value, at from mw_private.versions
     where owner_id = who and key = p_key order by rev desc limit 50
  ) r);
end;
$$;

-- No client grants for INSERT/UPDATE/DELETE. Both the owner and revision are
-- computed here. Concurrent writers can never both win the same primary key.
create function mw_private.append_version(p_key text, p_rev integer, p_value jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  who uuid := mw_private.account();
  doc jsonb := nullif(p_value, 'null'::jsonb);
  item mw_private.versions;
  ok boolean;
begin
  if p_rev is null or p_rev < 0 or mw_private.valid(p_key, doc) is not true then
    raise exception 'Invalid journal revision or document' using errcode = '22023';
  end if;
  select * into item from mw_private.versions
   where owner_id = who and key = p_key order by rev desc limit 1;
  ok := coalesce(item.rev, 0) = p_rev;
  if ok and (item.rev is null or item.value is distinct from doc) then
    insert into mw_private.versions(owner_id, key, rev, value)
      values (who, p_key, p_rev + 1, doc)
      on conflict do nothing returning * into item;
    if not found then
      ok := false;
      select * into item from mw_private.versions
       where owner_id = who and key = p_key order by rev desc limit 1;
    end if;
  end if;
  return jsonb_build_object('ok', ok, 'row',
    case when item.rev is not null then to_jsonb(item) - 'owner_id' end);
end;
$$;

create function public.mw_put(p_key text, p_rev integer, p_value jsonb) returns jsonb
language sql volatile security invoker set search_path = '' as $$
  select mw_private.append_version(p_key, p_rev, p_value);
$$;

revoke execute on all functions in schema mw_private from public, anon, authenticated;
grant execute on function mw_private.account(), mw_private.append_version(text, integer, jsonb)
  to authenticated;
revoke execute on function public.mw_pull(), public.mw_history(text), public.mw_put(text, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.mw_pull(), public.mw_history(text), public.mw_put(text, integer, jsonb)
  to authenticated;
notify pgrst, 'reload schema';
commit;
