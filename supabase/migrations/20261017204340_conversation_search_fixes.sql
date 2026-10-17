-- Task R4a-3 fix round 1 (review I-1, I-2, M-2).
--  * I-1 (Ruling EN265): under row-level security the planner may not use a GIN index for `to_tsvector(body) @@ q`, because neither
--    function is leakproof: a member's own search read every message of the client through the client_id index and tokenised each one
--    (99 ms at 28,500 messages, against 3 ms through the index). The two text lookups move into public.conversation_search_hits, a
--    definer (search_path ''): it checks the caller's reach first (private.require_client_access: membership and aal2, 42501 otherwise,
--    the same for a client that does not exist), then reads only p_client's rows, explicitly, through the two indexes. It lives in
--    public because authenticated has no USAGE on private, and conversation_list (an invoker) resolves names as its caller.
--  * private.search_query: the search text as a full-text query, moved unchanged out of conversation_list's terms: websearch_to_tsquery
--    ('simple', …) over every word but the last, the last word as a prefix when it has 3 or more characters and is not in a quoted
--    phrase, a "-word" or "or"; null under 2 characters.
--  * I-2: public.conversation_list (re-created from its newest body, 20261017204337_conversation_notes_search.sql; same signature and
--    return type, so create or replace; grants restated) calls the helper only when there is a search, behind a one-time filter on the
--    search text, so a list with no search reads no message and no note (every message was tokenised on each load before: 147 ms at
--    57,000 messages).
--  * M-2: private.note_body (newest body, the same migration) also checks the words as they will be stored: masking turns an SSN or a
--    card number into "[number removed]", so a note under 5,000 characters can exceed the table's check once masked. That is refused
--    with CV009 and its own words before the insert, never a raw 23514. Checking the masked text itself is exact; a check sized for the
--    worst case would have to follow every pattern of private.redact_text.

-- ---------------------------------------------------------------- the search query

create function private.search_query(p_q text) returns tsquery
language sql immutable set search_path = ''
as $$
  select case
           when length(q.q) < 2 then null
           when char_length(q.last_word) < 3 or q.last_word ~ '["()]|^-' or lower(q.last_word) = 'or'
                or (length(q.q) - length(replace(q.q, '"', ''))) % 2 = 1 or numnode(plainto_tsquery('simple', q.last_word)) = 0
             then websearch_to_tsquery('simple', q.q)
           when q.head = '' or numnode(websearch_to_tsquery('simple', q.head)) = 0
             then (plainto_tsquery('simple', q.last_word)::text || ':*')::tsquery
           else websearch_to_tsquery('simple', q.head) && (plainto_tsquery('simple', q.last_word)::text || ':*')::tsquery
         end
  from (select t.q, substring(t.q from '(\S+)$') as last_word, btrim(regexp_replace(t.q, '\S+$', '')) as head
        from (select left(btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g')), 100) as q) t) q;
$$;
revoke execute on function private.search_query(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the search helper (I-1)

-- The newest matching text per contact of p_client, from its messages (with a contact, never a staff notice) and its notes that are not
-- deleted, each found through its GIN index. The caller's reach comes first (42501 otherwise); no search, no rows and nothing read.
create function public.conversation_search_hits(p_client bigint, p_q text) returns table (contact_id bigint, body text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tsq tsquery;
begin
  perform private.require_client_access(p_client); -- membership and aal2 (private.accessible_client_ids), before anything else
  v_tsq := private.search_query(p_q);
  if v_tsq is null then
    return;
  end if;
  return query
  select distinct on (h.contact_id) h.contact_id, h.body
  from (
    select m.contact_id, m.body, m.created_at as at
    from public.messages m
    where m.client_id = p_client and m.contact_id is not null and m.purpose is distinct from 'internal'
      and to_tsvector('simple'::regconfig, m.body) @@ v_tsq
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
revoke execute on function public.conversation_search_hits(bigint, text) from public, anon;
grant execute on function public.conversation_search_hits(bigint, text) to authenticated;

-- ---------------------------------------------------------------- the list (I-1, I-2)

-- As in 20261017204337_conversation_notes_search.sql, but the text search is the helper's, called only when there is a search (the
-- one-time filter on the text: no search, no call and no message or note read), and terms keeps only what the name, phone and email
-- matching use.
create or replace function public.conversation_list(p_client bigint, p_tab text default 'all', p_unread boolean default false, p_starred boolean default false,
                                         p_awaiting boolean default false, p_channel text default null, p_tag text default null, p_q text default null,
                                         p_before timestamptz default null, p_before_id bigint default null, p_limit int default 50)
returns table (id bigint, contact_id bigint, last_at timestamptz, last_direction text, last_channel text, preview text, unread int,
               last_inbound_at timestamptz, archived_at timestamptz, first_name text, last_name text, phone text, email text,
               owner_user_id uuid, tags text[], starred boolean, inbound_seq bigint, match text)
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
  )
  select c.id, c.contact_id, c.last_at, c.last_direction, c.last_channel, c.preview, c.unread, c.last_inbound_at, c.archived_at,
         k.first_name, k.last_name, k.phone, k.email, k.owner_user_id, k.tags,
         exists (select 1 from public.conversation_stars s where s.conversation_id = c.id and s.user_id = (select auth.uid())),
         c.inbound_seq, h.body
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
  limit greatest(1, least(coalesce(p_limit, 50), 51));
$$;

revoke execute on function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int) from public, anon;
grant execute on function public.conversation_list(bigint, text, boolean, boolean, boolean, text, text, text, timestamptz, bigint, int) to authenticated;

-- ---------------------------------------------------------------- the note's words (M-2)

-- As in 20261017204337_conversation_notes_search.sql, plus the masked length: the words as private.redact_note will store them must fit
-- the table's 5,000 too (CV009, before the insert).
create or replace function private.note_body(p_body text) returns text
language plpgsql immutable set search_path = ''
as $$
begin
  if p_body is null or btrim(p_body) = '' or char_length(p_body) > 5000 then
    raise exception 'a note is 1 to 5,000 characters' using errcode = '22023';
  end if;
  if char_length(private.redact_text(p_body)) > 5000 then
    raise exception 'note too long once masked' using errcode = 'CV009';
  end if;
  return p_body;
end;
$$;
revoke execute on function private.note_body(text) from public, anon, authenticated, service_role;
