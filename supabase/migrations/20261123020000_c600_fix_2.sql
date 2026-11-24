-- C600 fix round 2 (ruling EN1002; task-c600-fix-1-security-review.md, task-c600-fix-1-review.md). Bodies are the live ones after
-- 20261123010000_c600_fix_1.sql (private.conversation_message's from 20261017031025_conversations.sql) with the edits each item names;
-- CREATE OR REPLACE keeps every grant.
--  * Item 1 (I1, L1): a full GIN index on to_tsvector('simple', private.mask_amounts(body)) (messages_masked_search_idx). A caller who may
--    not read a row's figures (not the money power, and our own funding client or a flagged row) matches it through that index on its
--    masked words alone: the narrowing by the stored words and the read-in-full branch are gone, and with them the fullwidth-digit oracle
--    (the stored words could lack a word the masked ones show). mask_amounts is immutable (normalize, regexp_replace and replace are). An
--    index expression's function runs as the writer, so the service role (which stores messages) may now run mask_amounts; it has no use of
--    the private schema, so it can reach it only through the index.
--  * Item 2 (security 1, correctness L2): public.conversations.amounts_kept, set as a flagged message touches the conversation
--    (private.conversation_message) and never cleared (private.conversation_amounts_kept); members do not read it. The preview of a
--    conversation whose message is gone is masked when the client is ours OR that flag is set. Flagged once below.
--  * Item 3 (security 2): more shapes in private.mask_amounts (its comment names what stays out); messages flagged again with them.
--  * Item 4: the same shapes in src/lib/ai/amounts.ts (hasAmount), from one case table (supabase/tests/amount_shapes.test.sql).
--  * Item 5 (security 3): our funding clients' stored suggestions whose words the mask would change are deleted once.
--  * Item 6 (L4): the mask keeps U+200C, U+200D, U+FE0E and U+FE0F in the text it returns (emoji sequences, Persian and Indic words), and drops
--    them only where they touch a figure's digit or sign, so a figure split by one is still found.

-- ---------------------------------------------------------------- the mask (items 3, 6)

-- As in 20261123010000_c600_fix_1.sql, with the hyphen before a currency word, us, u.s., american and canadian before it, a decimal with m
-- or b attached or followed by mm, a range's lower bound when its other side is masked, and the joiners kept.
create or replace function private.mask_amounts(p_text text) returns text
language sql immutable strict parallel safe cost 1000 set search_path = ''
as $$
  select case when t.masked = t.folded then p_text else t.masked end
  from (
    select f.folded,
           regexp_replace(regexp_replace(regexp_replace(f.folded, s.shapes, '[amount]', 'gi'), s.lower_dash, '[amount]', 'gi'),
                          s.lower_between, '\1[amount]', 'gi') as masked
    from (select regexp_replace(regexp_replace(normalize(p_text, NFKC),
                                               '[­͏᠎​‎‏‪-‮⁠-⁤⁦-⁩︀-︍﻿\U000E0000-\U000E007F]', '', 'g'),
                                '(?<=[0-9$€£¥.,])[‌‍︎️]+|[‌‍︎️]+(?=[0-9$€£¥.,])', '', 'g') as folded) f
    cross join (
      select x.shapes, replace(x.lower_dash, '{num}', x.num) as lower_dash, replace(x.lower_between, '{num}', x.num) as lower_between
      from (
        select replace(replace(replace(replace(replace(replace(replace(replace(
          '{sym}\s*{num}{range}(?:(?:mm|bn|[kmb])\M|\s+{mw}\M|\s+grand\M)?(?:[\s-]*{cur}\M)?'
          '|\m{num}{range}\s*{sym}'
          '|\m{code}\s*{sym}?\s*{num}{range}(?:(?:mm|bn|[kmb])\M|\s+{mw}\M)?'
          '|\m{num}{range}(?:(?:k|mm|bn)\M|\s*{mw}\M)(?:[\s-]*{cur}\M)?'
          '|\m{num}{range}\s*grand\M(?!\s+{street}\M)'
          '|\m{num}{range}(?:[kmb]|mm|bn|\s*hundred)?[\s-]*{cur}\M'
          '|\m[0-9]+\.[0-9]+(?:[mb]|\s*mm)\M'
          '|\m[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?\M'
          '|\m(?:a[\s-]+)?{nw}(?:[\s-]+(?:and[\s-]+)?{nw})*[\s-]+(?:{cur}\M|grand\M(?!\s+{street}\M))',
          '{range}', '(?:\s*(?:-|–|—|to)\s*{sym}?\s*{num})?'),
          '{num}', '(?:[0-9]+(?:[ ,.][0-9]{3})*(?:[.,][0-9]+)?|[.,][0-9]+)'),
          '{sym}', '[$€£¥]'),
          '{code}', '(?:usd|cad|aud|mxn|eur|gbp)'),
          '{cur}', '(?:(?:us|u\.s\.?|american|canadian)\s*)?(?:dollars?|bucks|usd|cad|aud|mxn|eur|euros?|gbp|pesos?)'),
          '{mw}', '(?:thousand|million|mil|billion|bn)'),
          '{street}', '(?:ave|avenue|st|street|blvd|boulevard|rd|road|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|parkway|hwy|highway)'),
          '{nw}', '(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen'
                  '|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)') as shapes,
          '(?:[0-9]+(?:[ ,.][0-9]{3})*(?:[.,][0-9]+)?|[.,][0-9]+)' as num,
          '\m{num}\s*(?:-|–|—|to)\s*\[amount\]' as lower_dash,
          '(\mbetween\s+){num}\s+and\s+\[amount\]' as lower_between
      ) x
    ) s
  ) t;
$$;
comment on function private.mask_amounts(text) is
  'C600: each figure of money in a text becomes [amount] (the shapes: supabase/tests/amount_shapes.test.sql, and src/lib/ai/amounts.ts '
  'runs the same table). Stated limits, left as written: a bare 2M or 2 MM (no sign, decimal or currency word), a spaced 5 K, number words '
  'with no currency word or grand (fifty thousand, half a million, fifty k), "a" alone before a currency word (a dollar sign), other '
  'currencies'' words (yen, rupees, pounds), a figure in '
  'another script''s digits that NFKC does not fold. messages_masked_search_idx is built on this function: any later change to it must '
  'REINDEX INDEX public.messages_masked_search_idx in the same migration.';
grant execute on function private.mask_amounts(text) to service_role; -- the index's writes (no use of the private schema)

-- messages flagged again with the new shapes (their updated_at moves)
update public.messages m set amounts_kept = true
where not m.amounts_kept and private.own_funding_client(m.client_id)
  and (private.mask_amounts(m.body) is distinct from m.body or private.mask_amounts(m.subject) is distinct from m.subject);

-- ---------------------------------------------------------------- the index (item 1)

create index messages_masked_search_idx on public.messages using gin (to_tsvector('simple'::regconfig, private.mask_amounts(body)));

-- ---------------------------------------------------------------- the conversation's flag (item 2)

alter table public.conversations add column amounts_kept boolean not null default false;
comment on column public.conversations.amounts_kept is
  'C600 (EN1002): a flagged message (messages.amounts_kept) touched it; its preview stays masked for members without the money power for good.';

create function private.conversation_amounts_kept() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.amounts_kept then
    new.amounts_kept := true; -- never cleared
  end if;
  return new;
end;
$$;
revoke execute on function private.conversation_amounts_kept() from public, anon, authenticated, service_role;
create trigger conversation_amounts_kept before update of amounts_kept on public.conversations
  for each row execute function private.conversation_amounts_kept();

-- As in 20261017031025_conversations.sql, then the flag of a flagged message.
create or replace function private.conversation_message() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.conversation_touch(new.client_id, new.contact_id, new.created_at, new.direction, new.channel,
                                     private.conversation_preview(new.body, new.subject), new.direction = 'in');
  if new.amounts_kept then
    update public.conversations c set amounts_kept = true
    where c.client_id = new.client_id and c.contact_id = new.contact_id and not c.amounts_kept;
  end if;
  return null;
end;
$$;

-- once: every conversation with a flagged message, and our funding clients' whose stored preview holds a figure (its message may be gone)
update public.conversations c set amounts_kept = true
where not c.amounts_kept
  and (exists (select 1 from public.messages m where m.client_id = c.client_id and m.contact_id = c.contact_id and m.amounts_kept)
       or (private.own_funding_client(c.client_id) and private.mask_amounts(c.preview) is distinct from c.preview));

-- ---------------------------------------------------------------- the readers

-- As in 20261123010000_c600_fix_1.sql, with the conversation's flag in the branch for a message that is gone.
create or replace function public.conversation_previews(p_client_id bigint, p_ids bigint[]) returns table (id bigint, preview text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_money boolean;
  v_own boolean;
begin
  if cardinality(p_ids) > 1000 then
    raise exception 'at most 1,000 conversations at a time' using errcode = '22023';
  end if;
  if not coalesce(p_client_id = any (array(select private.accessible_client_ids())), false) then
    return;
  end if;
  v_money := private.money_reader(p_client_id);
  v_own := private.own_funding_client(p_client_id);
  return query
  select c.id,
         case when v_money or c.last_channel = 'call' then c.preview
              when n.found then
                case when v_own or n.amounts_kept then private.conversation_preview(private.mask_amounts(n.body), private.mask_amounts(n.subject)) else c.preview end
              when v_own or c.amounts_kept then
                -- the message is gone: the stored preview masked, and a cut one's last figure-like words too
                case when char_length(c.preview) >= 140
                     then regexp_replace(private.mask_amounts(c.preview), '\S*[0-9$€£¥]\S*(\s+\S+)?\s*$', '[amount]')
                     else private.mask_amounts(c.preview) end
              else c.preview end
  from public.conversations c
  left join lateral (
    -- the entry the stored preview came from: the newest message of the conversation (conversation_message's rows)
    select true as found, m.body, m.subject, m.amounts_kept
    from public.messages m
    where not v_money and c.last_channel <> 'call'
      and m.client_id = c.client_id and m.contact_id = c.contact_id and m.purpose is distinct from 'internal'
    order by m.created_at desc, m.id desc
    limit 1
  ) n on true
  where c.client_id = p_client_id and c.id = any (p_ids);
end;
$$;

-- As in 20261123010000_c600_fix_1.sql, but a row whose figures the caller may not read is matched through messages_masked_search_idx on its
-- masked words, for every query; the narrowing by the stored words and the read-in-full branch are gone (item 1). New p_snippets: null
-- gives every contact's words as before; an array gives them only for those contacts (null for the rest), so the inbox masks the words of
-- its page's rows alone, not of every contact that matched. The newest match per contact is chosen first, then its words are masked. A new
-- argument, so it is dropped and made again (grants restated).
drop function public.conversation_search_hits(bigint, text);
create function public.conversation_search_hits(p_client bigint, p_q text, p_snippets bigint[] default null)
returns table (contact_id bigint, body text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tsq tsquery;
  v_money boolean;
  v_own boolean;
begin
  perform private.require_client_access(p_client); -- membership and aal2 (private.accessible_client_ids), before anything else
  v_tsq := private.search_query(p_q);
  if v_tsq is null then
    return;
  end if;
  v_money := private.money_reader(p_client);
  v_own := private.own_funding_client(p_client);
  if v_money then
    return query
    select d.contact_id, case when p_snippets is null or d.contact_id = any (p_snippets) then d.body end
    from (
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
      order by h.contact_id, h.at desc
    ) d;
  elsif v_own then
    -- our own funding client: every message on its masked words
    return query
    select d.contact_id, case when p_snippets is null or d.contact_id = any (p_snippets) then case when d.masked then private.mask_amounts(d.body) else d.body end end
    from (
      select distinct on (h.contact_id) h.contact_id, h.body, h.masked
      from (
        select m.contact_id, m.body, true as masked, m.created_at as at
        from public.messages m
        where m.client_id = p_client and m.contact_id is not null and m.purpose is distinct from 'internal'
          and to_tsvector('simple'::regconfig, private.mask_amounts(m.body)) @@ v_tsq
        union all
        select v.contact_id, n.body, false, n.created_at
        from public.conversation_notes n
        join public.conversations v on v.id = n.conversation_id and v.client_id = p_client
        where n.client_id = p_client and n.deleted_at is null
          and to_tsvector('simple'::regconfig, n.body) @@ v_tsq
      ) h
      order by h.contact_id, h.at desc
    ) d;
  else
    -- any other client: its flagged rows on their masked words, the rest as stored
    return query
    select d.contact_id, case when p_snippets is null or d.contact_id = any (p_snippets) then case when d.masked then private.mask_amounts(d.body) else d.body end end
    from (
      select distinct on (h.contact_id) h.contact_id, h.body, h.masked
      from (
        select m.contact_id, m.body, false as masked, m.created_at as at
        from public.messages m
        where m.client_id = p_client and m.contact_id is not null and m.purpose is distinct from 'internal' and not m.amounts_kept
          and to_tsvector('simple'::regconfig, m.body) @@ v_tsq
        union all
        select m.contact_id, m.body, true, m.created_at
        from public.messages m
        where m.client_id = p_client and m.contact_id is not null and m.purpose is distinct from 'internal' and m.amounts_kept
          and to_tsvector('simple'::regconfig, private.mask_amounts(m.body)) @@ v_tsq
        union all
        select v.contact_id, n.body, false, n.created_at
        from public.conversation_notes n
        join public.conversations v on v.id = n.conversation_id and v.client_id = p_client
        where n.client_id = p_client and n.deleted_at is null
          and to_tsvector('simple'::regconfig, n.body) @@ v_tsq
      ) h
      order by h.contact_id, h.at desc
    ) d;
  end if;
end;
$$;
revoke execute on function public.conversation_search_hits(bigint, text, bigint[]) from public, anon;
grant execute on function public.conversation_search_hits(bigint, text, bigint[]) to authenticated;

-- As in 20261123000000_c600_amounts_read_time.sql, but the search's matching contacts come without words (p_snippets '{}'), and the words
-- of the page's rows alone are read after the page is chosen.
create or replace function public.conversation_list(p_client bigint, p_tab text default 'all', p_unread boolean default false, p_starred boolean default false,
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
    -- the contacts whose message or note text matches, through the GIN indexes (the helper checks the caller's reach first); only with a
    -- search, and without their words
    select h.contact_id from public.conversation_search_hits(p_client, p_q, '{}'::bigint[]) h
    where (select length(t.q) >= 2 from terms t)
  ), page as (
    select c.id, c.contact_id, c.last_at, c.last_direction, c.last_channel, c.unread, c.last_inbound_at, c.archived_at,
           k.first_name, k.last_name, k.phone, k.email, k.owner_user_id, k.tags,
           exists (select 1 from public.conversation_stars s where s.conversation_id = c.id and s.user_id = (select auth.uid())) as starred,
           c.inbound_seq, c.updated_at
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
  ), snippets as (
    -- the matched words of the page's rows only
    select s.contact_id, s.body from public.conversation_search_hits(p_client, p_q, array(select x.contact_id from page x)) s
    where (select length(t.q) >= 2 from terms t)
  )
  select p.id, p.contact_id, p.last_at, p.last_direction, p.last_channel, coalesce(v.preview, ''), p.unread, p.last_inbound_at, p.archived_at,
         p.first_name, p.last_name, p.phone, p.email, p.owner_user_id, p.tags, p.starred, p.inbound_seq, n.body, p.updated_at
  from page p
  left join public.conversation_previews(p_client, array(select x.id from page x)) v on v.id = p.id
  left join snippets n on n.contact_id = p.contact_id
  order by p.last_at desc, p.id desc;
$$;

-- ---------------------------------------------------------------- old suggestions (item 5)

-- once: our funding clients' stored suggestions whose words the mask would change (made before ai_suggestion_store refused them, AR005)
delete from public.conversation_suggestions s
where private.own_funding_client(s.client_id) and private.mask_amounts(s.body) is distinct from s.body;
