-- C600 fix round 1 (ruling EN999; task-c600-security-review.md H1, L1-L4; task-c600-review.md M2, M3). Bodies are the live ones after
-- 20261123000000_c600_amounts_read_time.sql (ai_suggestion_store's from 20261020000632_ai_replies.sql) with the edits each item names; CREATE OR
-- REPLACE keeps every grant.
--  * L3 (fail closed): public.messages.amounts_kept, set as a row is stored (private.message_amounts_kept, before insert or update of its
--    words, after redact_message) when our own funding client's subject or body holds a figure; an update never clears it. Rows stored
--    before this are flagged once below. Members do not read the column (no grant). A member without the money power reads a row masked
--    when the client is our own funding client OR the row is flagged, so unsetting own_agency_id or moving the client never shows them.
--    private.money_reader(client) is the money power alone; private.amounts_hidden (client only) is dropped.
--  * L1, M3: private.mask_amounts takes private.funding_offer_match's shapes (20261122032353_funding_f2_n_fix_2.sql): NFKC and its hidden
--    characters first; a $, €, £ or ¥ figure (with any spacing, "$.50" and "$ 5 000" too) and one with the sign after ("5000$"); a code
--    (usd, cad, aud, mxn, eur, gbp) before; a figure with k, mm or bn attached, or thousand, million, mil, billion or bn after, with or
--    without a currency word after that; "5 grand" (not "1234 Grand Avenue"); a figure with a currency word (dollars, bucks, the codes,
--    euros, pesos) after; a bare comma-grouped figure (50,000); a range taken whole ("$5-10k", "5 to 10k"); European grouping
--    ("EUR 5.000,00", "1.200.000 dollars"); a figure in words with a currency word or grand ("fifty thousand dollars", "five grand"). "k"
--    counts only attached ("50k"), so "1234 K Street" stays. Each becomes "[amount]". A text with no figure comes back exactly as stored.
--  * H1: public.conversation_search_hits matches a row a caller may not read the figures of only on its masked words, never the stored ones,
--    so a negative term ("invoice -400.00") or an "or" names no hidden figure. The stored words' GIN index narrows those rows first by the
--    query's positive part (querytree) only when it is a conjunction (no "or"): every masked match then meets it (masking only takes a
--    figure's words away), so the narrowing never turns on a hidden figure. With an "or", or no positive part, those rows are read in full.
--    conversation_list's search goes through it; its other matching (a contact's name, email and phone) is unchanged.
--  * L2, M2: public.conversation_previews builds such a caller's preview from the conversation's newest message, masked first and then cut
--    (private.conversation_preview), so a cut never leaves part of a figure; a call's preview is as stored; with the message gone (kept 13
--    months), the stored preview masked and, when it was cut, its last figure-like words too.
--  * public.message_texts: the same rule per row.
--  * L4: public.ai_suggestion_store refuses (AR005) a suggestion for our own funding client whose words hold a figure in those shapes;
--    the auto-suggestion then stores nothing (src/lib/conversations/autopilot.ts).

-- ---------------------------------------------------------------- the mask (L1, M3)

-- As in 20261123000000_c600_amounts_read_time.sql, with the shapes above.
create or replace function private.mask_amounts(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select case when t.masked = t.folded then p_text else t.masked end
  from (
    select f.folded, regexp_replace(f.folded, s.shapes, '[amount]', 'gi') as masked
    from (select regexp_replace(normalize(p_text, NFKC),
                                '[­͏᠎​-‏‪-‮⁠-⁤⁦-⁩︀-️﻿\U000E0000-\U000E007F]', '', 'g') as folded) f
    cross join (
      select replace(replace(replace(replace(replace(replace(replace(replace(
        'SYM\s*NUMRANGE(?:(?:mm|bn|[kmb])\M|\s+MW\M|\s+grand\M)?(?:\s*WORD\M)?'
        '|\mNUMRANGE\s*SYM'
        '|\mCODE\s*SYM?\s*NUMRANGE(?:(?:mm|bn|[kmb])\M|\s+MW\M)?'
        '|\mNUMRANGE(?:(?:k|mm|bn)\M|\s*MW\M)(?:\s*WORD\M)?'
        '|\mNUMRANGE\s*grand\M(?!\s+STREET\M)'
        '|\mNUMRANGE(?:[kmb]|mm|bn|\s*hundred)?\s*WORD\M'
        '|\m[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?\M'
        '|\mNW(?:[\s-]+(?:and[\s-]+)?NW)*\s+(?:WORD\M|grand\M(?!\s+STREET\M))',
        'RANGE', '(?:\s*(?:-|–|—|to)\s*SYM?\s*NUM)?'),
        'NUM', '(?:[0-9]+(?:[ ,.][0-9]{3})*(?:[.,][0-9]+)?|[.,][0-9]+)'),
        'SYM', '[$€£¥]'),
        'CODE', '(?:usd|cad|aud|mxn|eur|gbp)'),
        'WORD', '(?:dollars?|bucks|usd|cad|aud|mxn|eur|euros?|gbp|pesos?)'),
        'MW', '(?:thousand|million|mil|billion|bn)'),
        'STREET', '(?:ave|avenue|st|street|blvd|boulevard|rd|road|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|parkway|hwy|highway)'),
        'NW', '(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen'
              '|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|a)') as shapes
    ) s
  ) t;
$$;

-- ---------------------------------------------------------------- the flag (L3)

alter table public.messages add column amounts_kept boolean not null default false;
comment on column public.messages.amounts_kept is
  'C600 (EN999): stored on our own agency''s funding client with a figure in its words; read masked by members without the money power for good.';

create function private.message_amounts_kept() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.amounts_kept then
    new.amounts_kept := true; -- never cleared
  elsif (tg_op = 'INSERT' or new.body is distinct from old.body or new.subject is distinct from old.subject)
        and private.own_funding_client(new.client_id)
        and (private.mask_amounts(new.body) is distinct from new.body or private.mask_amounts(new.subject) is distinct from new.subject) then
    new.amounts_kept := true;
  end if;
  return new;
end;
$$;
revoke execute on function private.message_amounts_kept() from public, anon, authenticated, service_role;
-- after redact_message (triggers of a kind fire by name), so it reads the words as they are kept
create trigger redact_message_amounts before insert or update on public.messages
  for each row execute function private.message_amounts_kept();

-- the rows stored before this on our own funding clients (their updated_at moves)
update public.messages m set amounts_kept = true
where not m.amounts_kept and private.own_funding_client(m.client_id)
  and (private.mask_amounts(m.body) is distinct from m.body or private.mask_amounts(m.subject) is distinct from m.subject);

-- The caller's money power on the client (owners and admins, and staff with the money grant, at aal2).
create function private.money_reader(p_client_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(p_client_id = any (array(select private.money_client_ids())), false);
$$;
revoke execute on function private.money_reader(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the readers

-- As in 20261123000000, with the row's flag (L3).
create or replace function public.message_texts(p_client_id bigint, p_ids bigint[]) returns table (id bigint, subject text, body text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_money boolean;
  v_own boolean;
begin
  if cardinality(p_ids) > 1000 then
    raise exception 'at most 1,000 messages at a time' using errcode = '22023';
  end if;
  if not coalesce(p_client_id = any (array(select private.accessible_client_ids())), false) then
    return;
  end if;
  v_money := private.money_reader(p_client_id);
  v_own := private.own_funding_client(p_client_id);
  return query
  select m.id,
         case when not v_money and (v_own or m.amounts_kept) then private.mask_amounts(m.subject) else m.subject end,
         case when not v_money and (v_own or m.amounts_kept) then private.mask_amounts(m.body) else m.body end
  from public.messages m
  where m.client_id = p_client_id and m.id = any (p_ids);
end;
$$;

-- As in 20261123000000, with the row's flag (L3) and the preview cut from masked words (L2, M2).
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
              when v_own then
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

-- ---------------------------------------------------------------- search (H1)

-- As in 20261123000000, but a row whose figures the caller may not read is matched on its masked words only (see the header).
create or replace function public.conversation_search_hits(p_client bigint, p_q text) returns table (contact_id bigint, body text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tsq tsquery;
  v_money boolean;
  v_own boolean;
  v_pos text;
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
    return;
  end if;
  -- the query's positive part, when it is a conjunction: a masked match meets it in the stored words too
  v_pos := nullif(querytree(v_tsq), 'T');
  if strpos(v_pos, '|') > 0 then
    v_pos := null;
  end if;
  if v_pos is not null then
    return query
    select distinct on (h.contact_id) h.contact_id, h.body
    from (
      -- rows nobody masks (not ours, nothing kept): their stored words, as before
      select m.contact_id, m.body, m.created_at as at
      from public.messages m
      where not v_own and m.client_id = p_client and m.contact_id is not null and m.purpose is distinct from 'internal' and not m.amounts_kept
        and to_tsvector('simple'::regconfig, m.body) @@ v_tsq
      union all
      -- the rest: narrowed through the index by the positive part, matched on the masked words only
      select m.contact_id, private.mask_amounts(m.body), m.created_at
      from public.messages m
      where m.client_id = p_client and m.contact_id is not null and m.purpose is distinct from 'internal' and (v_own or m.amounts_kept)
        and to_tsvector('simple'::regconfig, m.body) @@ v_pos::tsquery
        and to_tsvector('simple'::regconfig, private.mask_amounts(m.body)) @@ v_tsq
      union all
      select v.contact_id, n.body, n.created_at
      from public.conversation_notes n
      join public.conversations v on v.id = n.conversation_id and v.client_id = p_client
      where n.client_id = p_client and n.deleted_at is null
        and to_tsvector('simple'::regconfig, n.body) @@ v_tsq
    ) h
    order by h.contact_id, h.at desc;
  else
    -- shortcut: an "or" or a negative-only search reads every such row of the client in full; narrow it if a client's search slows
    return query
    select distinct on (h.contact_id) h.contact_id, h.body
    from (
      select m.contact_id, m.body, m.created_at as at
      from public.messages m
      where not v_own and m.client_id = p_client and m.contact_id is not null and m.purpose is distinct from 'internal' and not m.amounts_kept
        and to_tsvector('simple'::regconfig, m.body) @@ v_tsq
      union all
      select m.contact_id, private.mask_amounts(m.body), m.created_at
      from public.messages m
      where m.client_id = p_client and m.contact_id is not null and m.purpose is distinct from 'internal' and (v_own or m.amounts_kept)
        and to_tsvector('simple'::regconfig, private.mask_amounts(m.body)) @@ v_tsq
      union all
      select v.contact_id, n.body, n.created_at
      from public.conversation_notes n
      join public.conversations v on v.id = n.conversation_id and v.client_id = p_client
      where n.client_id = p_client and n.deleted_at is null
        and to_tsvector('simple'::regconfig, n.body) @@ v_tsq
    ) h
    order by h.contact_id, h.at desc;
  end if;
end;
$$;

drop function private.amounts_hidden(bigint);

-- ---------------------------------------------------------------- the auto-suggestion (L4)

-- As in 20261020000632_ai_replies.sql, with the amount check first.
create or replace function public.ai_suggestion_store(p_client_id bigint, p_conversation_id bigint, p_body text, p_nonce uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if private.own_funding_client(p_client_id) and private.mask_amounts(p_body) is distinct from p_body then
    raise exception 'the suggestion holds an amount' using errcode = 'AR005';
  end if;
  if not exists (select 1 from public.conversations v where v.id = p_conversation_id and v.client_id = p_client_id) then
    raise exception 'conversation not found' using errcode = 'CV001';
  end if;
  insert into public.conversation_suggestions as s (conversation_id, client_id, body, nonce)
  values (p_conversation_id, p_client_id, p_body, p_nonce)
  on conflict (conversation_id) do update set body = excluded.body, nonce = excluded.nonce, created_at = now();
  update public.conversations v set updated_at = now() where v.id = p_conversation_id;
end;
$$;
