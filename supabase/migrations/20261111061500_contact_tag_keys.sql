-- Task QF-2 (QA-1 C1): a contact's tags are stored as keys. A tag typed as words ("Do not contact") was stored as typed, a different tag
-- from the pack's do_not_contact that reads the same, so the Tag filter, segments and workflow triggers missed it. Add contact, Edit contact
-- and Import CSV now store a typed tag as the client's key whose words match, and a new tag as a key (src/lib/contacts/tags.ts). Here:
--  * private.tag_words(text): a tag's words for matching, as tagWords does: runs of spaces, "_" and "-" as one space, trimmed, lower case.
--  * private.contact_tag_keys_map(): maps the tags already stored. A contact's tag that is not one of its client's tag options, but whose
--    words match one, becomes that option (the first in the client's list); repeats go and the order stays. Nothing else changes: a tag that
--    matches no option stays as it is, and no tag is removed. It counts first (a notice), then writes. Neither updated_at nor the engine's
--    tag event moves: a corrected spelling is not a tag added, so no workflow starts. Run once below, as backfill_stage_entered_at was.
--  * public.client_tags_in_use(p_client_id): the tags the client's contacts carry, so the Contacts Tag filter offers a new tag too (only
--    owners and admins add tag options).

create function private.tag_words(p_tag text) returns text
language sql immutable set search_path = ''
as $$
  select lower(btrim(regexp_replace(p_tag, '[[:space:]_-]+', ' ', 'g')));
$$;
revoke execute on function private.tag_words(text) from public, anon, authenticated, service_role;

create function private.contact_tag_keys_map() returns int
language plpgsql set search_path = ''
as $$
declare
  v_counted int;
  v_mapped int;
begin
  select count(*) into v_counted
  from public.contacts c
  join public.clients cl on cl.id = c.client_id
  where exists (select 1 from unnest(c.tags) t (tag)
                where t.tag <> all (cl.tag_options)
                  and exists (select 1 from unnest(cl.tag_options) o (key) where private.tag_words(o.key) = private.tag_words(t.tag)));
  raise notice 'contact tags as keys: % contacts carry a tag typed as the words of one of their client''s tags', v_counted;

  alter table public.contacts disable trigger engine_contact_tags;
  alter table public.contacts disable trigger set_updated_at;
  update public.contacts c
  set tags = array(
    select m.tag
    from (
      select coalesce(k.key, t.tag) as tag, min(t.n) as n
      from unnest(c.tags) with ordinality t (tag, n)
      left join lateral (
        select o.key
        from unnest(cl.tag_options) with ordinality o (key, n)
        where t.tag <> all (cl.tag_options) and private.tag_words(o.key) = private.tag_words(t.tag)
        order by o.n
        limit 1
      ) k on true
      group by 1
    ) m
    order by m.n)
  from public.clients cl
  where cl.id = c.client_id
    and exists (select 1 from unnest(c.tags) t (tag)
                where t.tag <> all (cl.tag_options)
                  and exists (select 1 from unnest(cl.tag_options) o (key) where private.tag_words(o.key) = private.tag_words(t.tag)));
  get diagnostics v_mapped = row_count;
  alter table public.contacts enable trigger set_updated_at;
  alter table public.contacts enable trigger engine_contact_tags;
  return v_mapped;
end;
$$;
revoke execute on function private.contact_tag_keys_map() from public, anon, authenticated, service_role;

select private.contact_tag_keys_map();

-- Security invoker: row-level security keeps it to the clients the caller reaches. At most 500 tags, A to Z.
-- ponytail: reads every contact of the client (one index range); fine at 50,000 contacts, an index on unnest(tags) if it ever is not.
create function public.client_tags_in_use(p_client_id bigint) returns text[]
language sql stable security invoker set search_path = ''
as $$
  select coalesce(array_agg(u.tag order by u.tag), '{}')
  from (select distinct t.tag from public.contacts c cross join lateral unnest(c.tags) t (tag) where c.client_id = p_client_id order by t.tag limit 500) u;
$$;
revoke execute on function public.client_tags_in_use(bigint) from public, anon;
grant execute on function public.client_tags_in_use(bigint) to authenticated;
