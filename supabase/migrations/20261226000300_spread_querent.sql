-- The optional name lives with the spread. No data rewrite or new API grants.
begin;
alter function mw_private.valid(text,jsonb) rename to valid_before_querent;
create function mw_private.valid(k text,v jsonb) returns boolean
language plpgsql immutable security invoker set search_path = '' as $$
begin
  if k like 'spreads/%' and jsonb_typeof(v) = 'object' and v ? 'querent' then
    return jsonb_typeof(v->'querent') = 'string'
      and length(v->>'querent') between 1 and 80
      and v->>'querent' !~ E'[\r\n\u2028\u2029]'
      and mw_private.valid_before_querent(k,v - 'querent');
  end if;
  return mw_private.valid_before_querent(k,v);
end;
$$;
revoke execute on function mw_private.valid(text,jsonb) from public,anon,authenticated;

-- A blank name explicitly clears it. If an older browser omits the key,
-- preserve the name at the exact revision being edited. A concurrent change
-- still fails the revision check in append_version.
create or replace function public.mw_put_v2(p_key text,p_rev integer,p_value jsonb) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  doc jsonb := p_value;
  name_text text;
begin
  if p_key like 'spreads/%' and jsonb_typeof(doc) = 'object' then
    if doc ? 'querent' then
      if jsonb_typeof(doc->'querent') = 'string' then
        name_text := btrim(doc->>'querent', E' \t\u000b\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000\ufeff');
        doc := case when name_text = '' then doc - 'querent'
                    else jsonb_set(doc, '{querent}', to_jsonb(name_text)) end;
      end if;
    elsif p_rev > 0 then
      select value->>'querent' into name_text from mw_private.versions
        where owner_id = mw_private.account() and key = p_key and rev = p_rev;
      if name_text is not null then
        doc := jsonb_set(doc, '{querent}', to_jsonb(name_text));
      end if;
    end if;
  end if;
  return mw_private.append_version(p_key,p_rev,doc);
end;
$$;

-- Route the original RPC through the same spread handling, retaining its
-- existing restrictions for daily reviews and personal meanings.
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
  return public.mw_put_v2(p_key,p_rev,p_value);
end;
$$;
notify pgrst, 'reload schema';
commit;
