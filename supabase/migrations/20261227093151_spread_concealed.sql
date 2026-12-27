-- A deal reserves its face-down cards and orientations in the same revision
-- as the visible spread. Existing records and their history need no rewrite.
begin;
alter function mw_private.valid(text,jsonb) rename to valid_before_concealed;
create function mw_private.valid(k text,v jsonb) returns boolean
language plpgsql immutable security invoker set search_path = '' as $$
declare
  item jsonb;
  used text[];
  idx integer;
  last_idx integer := -1;
begin
  if k like 'spreads/%' and jsonb_typeof(v) = 'object' and v ? 'concealed' then
    -- Validate the visible slots first: only a revealed card may be clarified.
    if jsonb_typeof(v->'concealed') <> 'array'
       or mw_private.valid_before_concealed(k,v - 'concealed') is not true then
      return false;
    end if;
    if jsonb_array_length(v->'concealed') not between 1 and jsonb_array_length(v->'cards') then
      return false;
    end if;
    used := array(select c->>'card' from jsonb_array_elements(
      (v->'cards') || coalesce(v->'clarifiers','[]'::jsonb)) c where c <> 'null'::jsonb);
    for item in select jsonb_array_elements(v->'concealed') loop
      if jsonb_typeof(item) <> 'object' then return false; end if;
      if mw_private.card_ok(item) is not true or (item->>'card') = any(used)
         or item - array['slot','card','reversed'] <> '{}'::jsonb
         or ((item->'slot')::text ~ '^([0-9]|1[0-4])$') is not true then
        return false;
      end if;
      idx := (item->>'slot')::integer;
      if idx <= last_idx or (v->'cards'->idx) is distinct from 'null'::jsonb then
        return false;
      end if;
      last_idx := idx;
      used := array_append(used,item->>'card');
    end loop;
    return true;
  end if;
  return mw_private.valid_before_concealed(k,v);
end;
$$;
revoke execute on function mw_private.valid(text,jsonb) from public,anon,authenticated;

-- The original mw_put delegates here. Inspect only the revision being edited;
-- append_version still arbitrates concurrent changes and handles tombstones.
create or replace function public.mw_put_v2(p_key text,p_rev integer,p_value jsonb) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  doc jsonb := p_value;
  prior jsonb;
  name_text text;
  target integer;
begin
  if p_key like 'spreads/%' and jsonb_typeof(doc) = 'object' then
    if p_rev > 0 and not (doc ?& array['querent','clarifiers','concealed']) then
      select value into prior from mw_private.versions
        where owner_id = mw_private.account() and key = p_key and rev = p_rev;
    end if;
    if doc ? 'querent' then
      if jsonb_typeof(doc->'querent') = 'string' then
        name_text := btrim(doc->>'querent', E' \t\u000b\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000\ufeff');
        doc := case when name_text = '' then doc - 'querent'
                    else jsonb_set(doc, '{querent}', to_jsonb(name_text)) end;
      end if;
    elsif prior ? 'querent' then
      doc := jsonb_set(doc,'{querent}',prior->'querent');
    end if;
    if doc->'clarifiers' = '[]'::jsonb then
      doc := doc - 'clarifiers';
    elsif not (doc ? 'clarifiers') and prior ? 'clarifiers' then
      -- Old clients can edit notes or flip a card, but cannot silently
      -- transfer its clarification to an unrelated replacement.
      for target in select (c->>'slot')::integer from jsonb_array_elements(prior->'clarifiers') c
        where c->'slot' <> 'null'::jsonb loop
        if prior->'cards'->target->'card' is distinct from doc->'cards'->target->'card' then
          raise exception 'Please reload the journal to edit this record' using errcode='22023';
        end if;
      end loop;
      doc := jsonb_set(doc,'{clarifiers}',prior->'clarifiers');
    end if;
    -- Older clients only see empty slots. Carry forward their unseen cards.
    -- The validator rejects a collision with one of those reserved slots or IDs.
    if doc->'concealed' = '[]'::jsonb then
      doc := doc - 'concealed';
    elsif not (doc ? 'concealed') and prior ? 'concealed' then
      doc := jsonb_set(doc,'{concealed}',prior->'concealed');
    end if;
  end if;
  return mw_private.append_version(p_key,p_rev,doc);
end;
$$;
notify pgrst, 'reload schema';
commit;
