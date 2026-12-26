-- Function-only upgrade. Keep stored history, revision numbers, RLS and the
-- owner check untouched. Old tabs can still sync the three original formats.
begin;
alter function mw_private.valid(text,jsonb) rename to valid_before_review;
create function mw_private.valid(k text,v jsonb) returns boolean
language plpgsql immutable security invoker set search_path = '' as $$
begin
  if k ~ '^insights/(M([01][0-9]|2[01])|[WCSP](0[1-9]|1[0-4]))-[01]$' then
    return v is null or (jsonb_typeof(v) = 'object'
      and jsonb_typeof(v->'summary') = 'string' and length(v->>'summary') <= 10000
      and jsonb_typeof(v->'keywords') = 'string' and length(v->>'keywords') <= 200
      and v - array['summary','keywords'] = '{}'::jsonb);
  end if;
  if k like 'entries/%' and jsonb_typeof(v) = 'object' then
    return mw_private.valid_before_review(k, v - array['morning','verdict','pinned'])
      and octet_length(v::text) <= 640000
      and (not (v ? 'morning') or (jsonb_typeof(v->'morning') = 'string' and length(v->>'morning') <= 10000))
      and (not (v ? 'verdict') or (jsonb_typeof(v->'verdict') = 'string' and v->>'verdict' in ('','match','unclear','miss')))
      and (not (v ? 'pinned') or jsonb_typeof(v->'pinned') = 'boolean');
  end if;
  return mw_private.valid_before_review(k,v);
end;
$$;
revoke execute on function mw_private.valid(text,jsonb) from public,anon,authenticated;

create function public.mw_pull_v2() returns jsonb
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
create function public.mw_put_v2(p_key text,p_rev integer,p_value jsonb) returns jsonb
language sql volatile security invoker set search_path = '' as $$
  select mw_private.append_version(p_key,p_rev,p_value);
$$;

create or replace function public.mw_pull() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  who uuid := mw_private.account();
begin
  return (select coalesce(jsonb_agg(r order by r.key), '[]'::jsonb) from (
    select distinct on (key) key, rev,
      case when key like 'entries/%' then value - array['morning','verdict','pinned'] else value end as value, at
    from mw_private.versions
    where owner_id = who and key not like 'insights/%' order by key, rev desc
  ) r);
end;
$$;
-- An old client cannot submit or erase fields it cannot display. Check exactly
-- the revision the old tab is replacing. A concurrent write still fails CAS.
create or replace function public.mw_put(p_key text,p_rev integer,p_value jsonb) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  who uuid := mw_private.account();
begin
  if p_key like 'insights/%' or (p_key like 'entries/%' and exists (
    select 1 from mw_private.versions where owner_id = who and key = p_key and rev = p_rev
      and value ?| array['morning','verdict','pinned']
  )) then
    raise exception 'Please reload the journal to edit this record' using errcode='22023';
  end if;
  return mw_private.append_version(p_key,p_rev,p_value);
end;
$$;
revoke execute on function public.mw_pull_v2(),public.mw_put_v2(text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.mw_pull_v2(),public.mw_put_v2(text,integer,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
