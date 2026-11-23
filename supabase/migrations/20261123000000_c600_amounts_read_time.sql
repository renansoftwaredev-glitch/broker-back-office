-- C600 (rulings EN994, EN998): Release 10.16 (F2-P, ruling EN970 lift 4) lets our own agency's funding client's stored invoice, estimate and
-- text-to-pay copies keep the real amount, while EN970 keeps the money permission on funding and EN966 gates funding money figures to it. So
-- a member without the money grant reads "[amount]" for each figure in a stored message, at read time, on every path:
--  * private.mask_amounts: each figure of money in a text becomes "[amount]", the word the send path stored before F2-P. That path replaces
--    the one value it rendered (one-off.ts maskValues), which a stored row no longer knows, so this reads the figure's shape: the shapes of
--    AMOUNT in src/lib/ai/step.ts (a $, € or £ figure, with k, m or b or "million" and the like after it; a figure with USD, dollars, bucks
--    or euros after it; USD, EUR or GBP then a figure), each taken whole. Bare numbers (a time, a phone number, a room) stay.
--  * private.amounts_hidden: our own agency's funding client (private.own_funding_client) and a caller without its money power
--    (private.money_client_ids: owners and admins, and staff with the money grant, at aal2). Every other client, another agency's funding
--    client and our own credit repair client (their stored copies still say "[amount]") read as stored.
--  * Members read messages on every column but subject and body, and conversations on every column but preview (column grants, as
--    connections and signing_copies; Realtime sends only the columns a role may read). The words come through two definers that check
--    the caller's reach as the select policies do (private.accessible_client_ids) and mask when amounts_hidden: public.message_texts
--    (a message's subject and body, by id) and public.conversation_previews (a conversation's preview, by id). At most 1,000 ids a call (the
--    API's page), else 22023.
--  * public.conversation_list (made again from its newest body, 20261017204340_conversation_search_fixes.sql): the page is chosen as
--    before, then its previews read through conversation_previews (once per page, after the limit). It also returns updated_at, which the
--    inbox's live updates compare now that Realtime no longer sends the preview (src/components/conversations/live.ts), so it is dropped and
--    made again; same arguments and grants.
--  * public.conversation_search_hits (re-created from the same file): a message's words come back masked for such a caller, and a message
--    matches only when its masked words match too, so a search for the figure finds nothing. Notes are staff's own words, as before.
-- A new column of messages or conversations is not readable by members until it is granted here.

-- ---------------------------------------------------------------- the mask and who gets it

create function private.mask_amounts(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select regexp_replace(
           regexp_replace(
             regexp_replace(p_text, '[$€£]\s?\d[\d,]*(\.\d+)?([kmb]\M|\s(million|thousand|billion|grand)\M)?', '[amount]', 'gi'),
             '\d[\d,]*(\.\d+)?\s*(usd|dollars?|bucks|euros?)\M', '[amount]', 'gi'),
           '\m(usd|eur|gbp)\s?\d[\d,]*(\.\d+)?', '[amount]', 'gi');
$$;
revoke execute on function private.mask_amounts(text) from public, anon, authenticated, service_role;

-- Called only inside the definers below (own_funding_client has no API grant).
create function private.amounts_hidden(p_client_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select private.own_funding_client(p_client_id) and not coalesce(p_client_id = any (array(select private.money_client_ids())), false);
$$;
revoke execute on function private.amounts_hidden(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the words, read through definers

-- A message's subject and body, for the ids of the client the caller reaches (others are left out, as the select policy leaves them out).
create function public.message_texts(p_client_id bigint, p_ids bigint[]) returns table (id bigint, subject text, body text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_hidden boolean;
begin
  if cardinality(p_ids) > 1000 then
    raise exception 'at most 1,000 messages at a time' using errcode = '22023';
  end if;
  if not coalesce(p_client_id = any (array(select private.accessible_client_ids())), false) then
    return;
  end if;
  v_hidden := private.amounts_hidden(p_client_id);
  return query
  select m.id,
         case when v_hidden then private.mask_amounts(m.subject) else m.subject end,
         case when v_hidden then private.mask_amounts(m.body) else m.body end
  from public.messages m
  where m.client_id = p_client_id and m.id = any (p_ids);
end;
$$;
revoke execute on function public.message_texts(bigint, bigint[]) from public, anon;
grant execute on function public.message_texts(bigint, bigint[]) to authenticated;

-- A conversation's preview, for the ids of the client the caller reaches.
create function public.conversation_previews(p_client_id bigint, p_ids bigint[]) returns table (id bigint, preview text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_hidden boolean;
begin
  if cardinality(p_ids) > 1000 then
    raise exception 'at most 1,000 conversations at a time' using errcode = '22023';
  end if;
  if not coalesce(p_client_id = any (array(select private.accessible_client_ids())), false) then
    return;
  end if;
  v_hidden := private.amounts_hidden(p_client_id);
  return query
  select c.id, case when v_hidden then private.mask_amounts(c.preview) else c.preview end
  from public.conversations c
  where c.client_id = p_client_id and c.id = any (p_ids);
end;
$$;
revoke execute on function public.conversation_previews(bigint, bigint[]) from public, anon;
grant execute on function public.conversation_previews(bigint, bigint[]) to authenticated;

-- ---------------------------------------------------------------- column grants

revoke select on public.messages from authenticated;
grant select (id, client_id, contact_id, enrollment_id, step_run_id, channel, direction, purpose, kind, status, provider, provider_id, error_code,
              sent_at, created_at, updated_at, request_id, sent_by, client_number, cc, bcc, ai_assist, ai_nonce, ai_sources, check_id, mailbox_id,
              address_source, reply_label, label_by, content_sha256, bounced_at, bounce_code, waits_until, answered_id)
  on public.messages to authenticated;
revoke select on public.conversations from authenticated;
grant select (id, client_id, contact_id, last_at, last_direction, last_channel, unread, inbound_seq, last_inbound_at, archived_at, created_at,
              updated_at, ai_pause, ai_paused_at)
  on public.conversations to authenticated;

-- ---------------------------------------------------------------- search

-- As in 20261017204340_conversation_search_fixes.sql, with the mask for a caller amounts_hidden names.
create or replace function public.conversation_search_hits(p_client bigint, p_q text) returns table (contact_id bigint, body text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tsq tsquery;
  v_hidden boolean;
begin
  perform private.require_client_access(p_client); -- membership and aal2 (private.accessible_client_ids), before anything else
  v_tsq := private.search_query(p_q);
  if v_tsq is null then
    return;
  end if;
  v_hidden := private.amounts_hidden(p_client);
  return query
  select distinct on (h.contact_id) h.contact_id, h.body
  from (
    select m.contact_id, case when v_hidden then private.mask_amounts(m.body) else m.body end as body, m.created_at as at
    from public.messages m
    where m.client_id = p_client and m.contact_id is not null and m.purpose is distinct from 'internal'
      and to_tsvector('simple'::regconfig, m.body) @@ v_tsq
      and (not v_hidden or to_tsvector('simple'::regconfig, private.mask_amounts(m.body)) @@ v_tsq)
    union all
    select v.contact_id, n.body, n.created_at
    from public.conversation_notes n
    join public.conversations v on v.id = n.conversation_id and v.client_id = p_client
    where n.client_id = p_client and n.deleted_at is null
      and to_tsvector('simple'::regconfig, n.body) @@ v_tsq
  ) h
  order by h.contact_id, h.at desc;
end;
$$;

-- ---------------------------------------------------------------- the list

-- As in 20261017204340_conversation_search_fixes.sql, but the page is chosen first (without the preview, which members no longer read from
-- the table), its previews come from conversation_previews, once for the page, and each row says when it last changed (updated_at).
drop function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int);
create function public.conversation_list(p_client bigint, p_tab text default 'all', p_unread boolean default false, p_starred boolean default false,
                                         p_awaiting boolean default false, p_channel text default null, p_tag text default null, p_q text default null,
                                         p_before timestamptz default null, p_before_id bigint default null, p_limit int default 50)
returns table (id bigint, contact_id bigint, last_at timestamptz, last_direction text, last_channel text, preview text, unread int,
               last_inbound_at timestamptz, archived_at timestamptz, first_name text, last_name text, phone text, email text,
               owner_user_id uuid, tags text[], starred boolean, inbound_seq bigint, match text, updated_at timestamptz)
language sql stable security invoker set search_path = ''
as $$
  with q as (
    select t.q,
           replace(replace(replace(t.q, '\', '\\'), '%', '\%'), '_', '\_') as e, -- the text as a LIKE pattern of itself
           regexp_replace(t.q, '[^0-9]', '', 'g') as digits
    from (select left(btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g')), 100) as q) t
  ), terms as (
    select q.q, q.e, q.digits, split_part(q.e, ' ', 1) as first_term, nullif(substr(q.e, length(split_part(q.e, ' ', 1)) + 2), '') as rest_term
    from q
  ), hits as (
    -- the message and note text that matches, through the GIN indexes (the helper checks the caller's reach first); only with a search
    select h.contact_id, h.body from public.conversation_search_hits(p_client, p_q) h
    where (select length(t.q) >= 2 from terms t)
  ), page as (
    select c.id, c.contact_id, c.last_at, c.last_direction, c.last_channel, c.unread, c.last_inbound_at, c.archived_at,
           k.first_name, k.last_name, k.phone, k.email, k.owner_user_id, k.tags,
           exists (select 1 from public.conversation_stars s where s.conversation_id = c.id and s.user_id = (select auth.uid())) as starred,
           c.inbound_seq, h.body as match, c.updated_at
    from public.conversations c
    join public.contacts k on k.client_id = c.client_id and k.id = c.contact_id
    cross join terms t
    left join hits h on h.contact_id = c.contact_id
    where c.client_id = p_client
      and p_tab in ('mine', 'unassigned', 'all', 'archived')
      and (case when p_tab = 'archived' then c.archived_at is not null else c.archived_at is null end)
      and (p_tab <> 'mine' or k.owner_user_id = (select auth.uid()))
      and (p_tab <> 'unassigned' or k.owner_user_id is null)
      and (not coalesce(p_unread, false) or c.unread > 0)
      and (not coalesce(p_starred, false)
           or exists (select 1 from public.conversation_stars s where s.conversation_id = c.id and s.user_id = (select auth.uid())))
      and (not coalesce(p_awaiting, false) or c.last_direction = 'in')
      and (p_channel is null or c.last_channel = p_channel)
      and (p_tag is null or k.tags @> array[p_tag])
      and (
        t.q = ''
        or h.contact_id is not null
        or k.first_name ilike '%' || t.e || '%'
        or k.last_name ilike '%' || t.e || '%'
        or k.email ilike '%' || t.e || '%'
        or k.phone ilike '%' || t.e || '%'
        or (length(t.digits) >= 3 and t.digits <> t.q and k.phone like '%' || t.digits || '%')
        or (t.rest_term is not null and k.first_name ilike '%' || t.first_term || '%' and k.last_name ilike '%' || t.rest_term || '%')
      )
      and (p_before is null or (c.last_at, c.id) < (p_before, coalesce(p_before_id, 9223372036854775807)))
    order by c.last_at desc, c.id desc
    limit greatest(1, least(coalesce(p_limit, 50), 51))
  )
  select p.id, p.contact_id, p.last_at, p.last_direction, p.last_channel, coalesce(v.preview, ''), p.unread, p.last_inbound_at, p.archived_at,
         p.first_name, p.last_name, p.phone, p.email, p.owner_user_id, p.tags, p.starred, p.inbound_seq, p.match, p.updated_at
  from page p
  left join public.conversation_previews(p_client, array(select x.id from page x)) v on v.id = p.id
  order by p.last_at desc, p.id desc;
$$;
revoke execute on function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int) from public, anon;
grant execute on function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int) to authenticated;
