-- Clarifiers are part of their spread revision. No rewrite of saved readings,
-- history, grants or row policies. Existing clients may omit the new field.
begin;
alter function mw_private.valid(text,jsonb) rename to valid_before_clarifiers;
create function mw_private.valid(k text,v jsonb) returns boolean
language plpgsql immutable security invoker set search_path = '' as $$
declare
  item jsonb;
  used text[];
begin
  if k like 'spreads/%' and jsonb_typeof(v) = 'object' and v ? 'clarifiers' then
    if jsonb_typeof(v->'clarifiers') <> 'array'
       or mw_private.valid_before_clarifiers(k,v - 'clarifiers') is not true then
      return false;
    end if;
    -- Reserve one distinct card per unfilled main position as well.
    if jsonb_array_length(v->'clarifiers') not between 1 and 78 - jsonb_array_length(v->'cards') then
      return false;
    end if;
    select array_agg(c->>'card') into used from jsonb_array_elements(v->'cards') c
      where c <> 'null'::jsonb;
    if used is null then return false; end if;
    for item in select jsonb_array_elements(v->'clarifiers') loop
      if jsonb_typeof(item) <> 'object' then return false; end if;
      if mw_private.card_ok(item) is not true or (item->>'card') = any(used)
         or not (item ? 'slot') or item - array['slot','card','reversed'] <> '{}'::jsonb then
        return false;
      end if;
      -- A JSON null targets the spread. An integer targets a filled main slot.
      if item->'slot' <> 'null'::jsonb then
        if (item->'slot')::text !~ '^([0-9]|1[0-4])$' then return false; end if;
        if jsonb_typeof(v->'cards'->((item->>'slot')::integer)) is distinct from 'object' then
          return false;
        end if;
      end if;
      used := array_append(used,item->>'card');
    end loop;
    return true;
  end if;
  return mw_private.valid_before_clarifiers(k,v);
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
    if p_rev > 0 and not (doc ?& array['querent','clarifiers']) then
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
  end if;
  return mw_private.append_version(p_key,p_rev,doc);
end;
$$;
notify pgrst, 'reload schema';
commit;
