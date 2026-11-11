-- Task QF-4 (QA-2 SC1, SC3, SC4): Deals and Contacts at volume.
--  * public.pipeline_stage_totals(p_client_id, p_pipeline_id): each stage's deal count and value over every deal of the pipeline (one group
--    by stage). Deals read only the newest 500 deals of a pipeline, so with 1,500 every column's count and value were wrong (SC1).
--  * public.pipeline_board_cards(p_client_id, p_pipeline_id, p_stage_id, p_before, p_per_stage): each column's newest cards (20 by default,
--    at most 100), only the fields a card shows (contact_id and the contact's fields are null when the member cannot read the contact); one
--    column's next cards by keyset on the id (p_before: older than the last card shown), so every deal of a pipeline is reachable from the
--    board.
--  * public.search_contacts: newest first (created_at, then id) and paged by keyset (p_after: the next page starts after the last row
--    shown; p_before: the page before ends before the first row shown), with an index on that order; no offset (p_page goes). Its filters
--    and the one row more than the page stay. The old signature is dropped (no overload); grants restated.
--  * public.count_contacts(...): the list's total with the same filters but the search text, exact up to 10,000 and 10,001 past that (the
--    page then says "more than 10,000"), so a huge list never costs a full count.
-- All security invoker: row-level security (members with aal2, their own clients only) applies to every row read.

-- ---------------------------------------------------------------- Deals: the board's totals and cards

create function public.pipeline_stage_totals(p_client_id bigint, p_pipeline_id bigint)
returns table (stage_id bigint, deals bigint, value_cents bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select o.stage_id, count(*)::bigint, coalesce(sum(o.value_cents), 0)::bigint
  from public.opportunities o
  where o.client_id = p_client_id and o.pipeline_id = p_pipeline_id
  group by o.stage_id;
$$;

revoke execute on function public.pipeline_stage_totals(bigint, bigint) from public, anon;
grant execute on function public.pipeline_stage_totals(bigint, bigint) to authenticated;

-- each column reads its newest cards straight from this index, whatever the pipeline's size
create index opportunities_stage_newest_idx on public.opportunities (stage_id, id desc);
-- and the deals list pages a pipeline newest first by id, both ways (fix round 1, Minor 8)
create index opportunities_pipeline_newest_idx on public.opportunities (pipeline_id, id desc);

create function public.pipeline_board_cards(p_client_id bigint, p_pipeline_id bigint, p_stage_id bigint default null, p_before bigint default null,
                                            p_per_stage int default 20)
returns table (id bigint, name text, value_cents bigint, status text, stage_id bigint, stage_entered_at timestamptz, owner_user_id uuid,
               contact_id bigint, first_name text, last_name text, email text, phone text)
language sql
stable
security invoker
set search_path = ''
as $$
  select o.id, o.name, o.value_cents, o.status, o.stage_id, o.stage_entered_at, o.owner_user_id, k.id as contact_id,
         k.first_name, k.last_name, k.email, k.phone
  from public.pipeline_stages s
  cross join lateral (
    select d.id, d.name, d.value_cents, d.status, d.stage_id, d.stage_entered_at, d.owner_user_id, d.contact_id
    from public.opportunities d
    where d.client_id = p_client_id and d.stage_id = s.id and (p_before is null or d.id < p_before)
    order by d.id desc
    limit least(greatest(coalesce(p_per_stage, 20), 1), 100)
  ) o
  left join public.contacts k on k.client_id = p_client_id and k.id = o.contact_id
  where s.client_id = p_client_id and s.pipeline_id = p_pipeline_id and (p_stage_id is null or s.id = p_stage_id)
  order by s.position, s.id, o.id desc;
$$;

revoke execute on function public.pipeline_board_cards(bigint, bigint, bigint, bigint, int) from public, anon;
grant execute on function public.pipeline_board_cards(bigint, bigint, bigint, bigint, int) to authenticated;

-- ---------------------------------------------------------------- Contacts: newest first, by keyset, with a total

create index contacts_newest_idx on public.contacts (client_id, created_at desc, id desc);

-- The body of 20261015130447_contacts_leads_filter.sql with the order, the keyset and no offset. Two branches read the same rows: the
-- first newest first (a first page or the next one), the second oldest first from the cursor (the page before), each straight from
-- contacts_newest_idx; only one runs (the other's condition on p_before is false before it reads a row). Rows come newest first either way, one more than the page: after a
-- p_after or no cursor the last says another page follows; after a p_before the first says a page before that one follows. A cursor is
-- one of the client's contacts the member can read; any other reads nothing.
drop function public.search_contacts(bigint, text, text, int, uuid, boolean, timestamptz, timestamptz, text, boolean);
create function public.search_contacts(p_client_id bigint, p_q text, p_tag text, p_owner uuid default null, p_no_owner boolean default false,
                                       p_leads_from timestamptz default null, p_leads_to timestamptz default null, p_source_key text default null,
                                       p_no_source boolean default false, p_after bigint default null, p_before bigint default null)
returns table (id bigint, first_name text, last_name text, email text, phone text, source text, tags text[], owner_user_id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select t.q,
           replace(replace(replace(t.q, '\', '\\'), '%', '\%'), '_', '\_') as e, -- the text as a LIKE pattern of itself
           regexp_replace(t.q, '[^0-9]', '', 'g') as digits
    from (select left(btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g')), 100) as q) t
  ), terms as (
    select q.q, q.e, q.digits,
           split_part(q.e, ' ', 1) as first_term,
           nullif(substr(q.e, length(split_part(q.e, ' ', 1)) + 2), '') as rest_term
    from q
  ), cursor as (
    select k.created_at, k.id from public.contacts k where k.client_id = p_client_id and k.id = coalesce(p_after, p_before)
  ), found as not materialized ( -- inlined into each branch, so each reads the index in its own order and stops at its limit
    select c.id, c.first_name, c.last_name, c.email, c.phone, c.source, c.tags, c.owner_user_id, c.created_at
    from public.contacts c
    cross join terms t
    where c.client_id = p_client_id
      and (coalesce(p_tag, '') = '' or c.tags @> array[p_tag])
      and (p_owner is null or c.owner_user_id = p_owner)
      and (not coalesce(p_no_owner, false) or c.owner_user_id is null)
      and (p_leads_from is null and p_leads_to is null
           or c.imported_at is null and not ('test_lead' = any (c.tags))
              and (p_leads_from is null or c.created_at >= p_leads_from) and (p_leads_to is null or c.created_at < p_leads_to))
      and (p_source_key is null or left(encode(sha256(convert_to(nullif(btrim(c.source), ''), 'UTF8')), 'hex'), 16) = p_source_key)
      and (not coalesce(p_no_source, false) or nullif(btrim(c.source), '') is null)
      and (
        t.q = ''
        or c.first_name ilike '%' || t.e || '%'
        or c.last_name ilike '%' || t.e || '%'
        or c.email ilike '%' || t.e || '%'
        or c.phone ilike '%' || t.e || '%'
        or (length(t.digits) >= 3 and t.digits <> t.q and c.phone like '%' || t.digits || '%')
        or (t.rest_term is not null and c.first_name ilike '%' || t.first_term || '%' and c.last_name ilike '%' || t.rest_term || '%')
      )
      and (p_after is null or (c.created_at, c.id) < (select u.created_at, u.id from cursor u))
      and (p_before is null or (c.created_at, c.id) > (select u.created_at, u.id from cursor u))
  ), page as (
    (select * from found f where p_before is null order by f.created_at desc, f.id desc limit 51)
    union all
    (select * from found f where p_before is not null order by f.created_at, f.id limit 51)
  )
  select p.id, p.first_name, p.last_name, p.email, p.phone, p.source, p.tags, p.owner_user_id
  from page p
  order by p.created_at desc, p.id desc;
$$;

revoke execute on function public.search_contacts(bigint, text, text, uuid, boolean, timestamptz, timestamptz, text, boolean, bigint, bigint) from public, anon;
grant execute on function public.search_contacts(bigint, text, text, uuid, boolean, timestamptz, timestamptz, text, boolean, bigint, bigint) to authenticated;

create function public.count_contacts(p_client_id bigint, p_tag text, p_owner uuid default null, p_no_owner boolean default false,
                                      p_leads_from timestamptz default null, p_leads_to timestamptz default null, p_source_key text default null,
                                      p_no_source boolean default false)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*) from (
    select 1
    from public.contacts c
    where c.client_id = p_client_id
      and (coalesce(p_tag, '') = '' or c.tags @> array[p_tag])
      and (p_owner is null or c.owner_user_id = p_owner)
      and (not coalesce(p_no_owner, false) or c.owner_user_id is null)
      and (p_leads_from is null and p_leads_to is null
           or c.imported_at is null and not ('test_lead' = any (c.tags))
              and (p_leads_from is null or c.created_at >= p_leads_from) and (p_leads_to is null or c.created_at < p_leads_to))
      and (p_source_key is null or left(encode(sha256(convert_to(nullif(btrim(c.source), ''), 'UTF8')), 'hex'), 16) = p_source_key)
      and (not coalesce(p_no_source, false) or nullif(btrim(c.source), '') is null)
    limit 10001
  ) capped;
$$;

revoke execute on function public.count_contacts(bigint, text, uuid, boolean, timestamptz, timestamptz, text, boolean) from public, anon;
grant execute on function public.count_contacts(bigint, text, uuid, boolean, timestamptz, timestamptz, text, boolean) to authenticated;
