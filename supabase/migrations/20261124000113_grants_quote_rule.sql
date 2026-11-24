-- Grant intelligence Phase 3 Task 28b (Gate 3B fixes, part 2; rulings T19-c, T22 M-3, T20 M-11; spec §6.2, §8): one quote rule for SQL
-- and TypeScript. The TypeScript side is src/lib/grants/research/quote-rule.ts (verifyQuotes, Phase 1's checkQuotes and quoteSection use
-- it); tests/fixtures/grants/quote-cases.json holds the cases both answer alike, offset included (grants_p3_quote_rule.test.sql).
--  * private.grant_straighten: the twin of straighten (split.ts): NFC, curly quotes straight, soft hyphens gone.
--  * private.grant_quote_clean: the twin of cleanQuote: "<" sent back escaped (its JSON escape, a backslash and u003c, or &lt;) read as "<", straightened, folded (private.grant_fold).
--  * private.grant_quote_at(text, quote) returns int: the twin of quoteAt, plus one (0: not found). The text is read straightened, each
--    whitespace run one space and lower-cased, never trimmed, so on a stored section's normalized text the position is the text's own. A
--    hit counts only with the text's edge or a character that is neither a letter nor a digit on each side, and never where a number at the
--    quote's edge goes on through "," or "." ("500" inside "1,500", T19-c).
--  * private.grant_ai_quote_in, re-created whole: grant_quote_at > 0. Its callers (private.grant_ai_rule_cite, grant_profile_item_add) are
--    unchanged by it, and now also read straightened quotes, an escaped "<" and the number rule above.
--  * private.grant_numbers_of and private.grant_claim_numbers_in: the twin of verifyQuotes' number rule (ruling T19-b; T20 M-11): every
--    number (thousands separators read away) and number word a statement writes is written in its quote. Nothing is converted.
--  * grant_profile_item_add, re-created whole from 20261124000058: the quote is cleaned as the rule cleans it; its offset is the matcher's own
--    (grant_quote_at), never a strpos that can land inside "Ineligible" (T22 M-3); a statement saying a number or number word its quote does
--    not write is refused (22023). The action sends the quote as the statement's words, so only a direct call can meet that refusal.
-- private.grant_sensitive_kind has no 8-digit rule, so the dollar-amount exemption of holdsId (quote-check.ts) has nothing to mirror here.

create function private.grant_straighten(t text) returns text
language sql immutable strict parallel safe set search_path = ''
as $f$
  select translate(normalize(t, nfc), U&'\2018\2019\201A\201B\201C\201D\201E\201F\00AD', repeat(chr(39), 4) || repeat('"', 4));
$f$;
revoke execute on function private.grant_straighten(text) from public, anon, authenticated, service_role;

create function private.grant_quote_clean(p_quote text) returns text
language sql immutable strict parallel safe set search_path = ''
as $f$
  select private.grant_fold(private.grant_straighten(replace(replace(p_quote, chr(92) || 'u003c', '<'), '&lt;', '<')));
$f$;
revoke execute on function private.grant_quote_clean(text) from public, anon, authenticated, service_role;

-- The whitespace class is private.grant_fold's, code point for code point (JS \s, Task 15's scan), written as escapes. Every character of
-- the quote but letters, digits and spaces is escaped, so the quote is matched as written.
create function private.grant_quote_at(p_text text, p_quote text) returns int
language sql immutable strict parallel safe set search_path = ''
as $f$
  select coalesce((
    select regexp_instr(
             lower(regexp_replace(private.grant_straighten(p_text), '[\t\n\v\f\r \x00a0\x1680\x2000-\x200a\x2028\x2029\x202f\x205f\x3000\xfeff]+', ' ', 'g')),
             '(?<![[:alnum:]])' || case when q ~ '^[0-9]' then '(?<![0-9][,.])' else '' end
               || regexp_replace(q, '([^[:alnum:][:space:]])', '\\\1', 'g')
               || '(?![[:alnum:]])' || case when q ~ '[0-9]$' then '(?![,.][0-9])' else '' end)
    from (select private.grant_quote_clean(p_quote)) c (q)
    where q <> ''), 0);
$f$;
revoke execute on function private.grant_quote_at(text, text) from public, anon, authenticated, service_role;

-- As 20261124000050, now the one rule's answer.
create or replace function private.grant_ai_quote_in(p_text text, p_quote text) returns boolean
language sql immutable strict parallel safe set search_path = ''
as $f$
  select private.grant_quote_at(p_text, p_quote) > 0;
$f$;
revoke execute on function private.grant_ai_quote_in(text, text) from public, anon, authenticated, service_role;

-- The numbers a text writes, thousands separators (comma, space, NBSP, narrow NBSP) read away, and its number words, lower-cased: numbersOf
-- and numberWordsOf in claims.ts. shortcut: \y counts any letter as a word character where JS's \b counts only ASCII ones, so a number word
-- glued to an accented letter can differ; no case in an English document is known.
-- NUMBER_WORDS, then CARDINALS (claims.ts)
create function private.grant_numbers_of(t text) returns setof text
language sql immutable strict parallel safe set search_path = ''
as $f$
  select m[1] from regexp_matches(regexp_replace(t, '(?<=[0-9])[, \x00a0\x202f](?=[0-9]{3}(?![0-9]))', '', 'g'), '([0-9]+(?:\.[0-9]+)?)', 'g') m
  union
  select lower(m[1]) from regexp_matches(t, '\y(most|majority|half|few|several|many|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|third|quarter|zero|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)\y', 'gi') m;
$f$;
revoke execute on function private.grant_numbers_of(text) from public, anon, authenticated, service_role;

-- Whether every number and number word of p_claim is written in p_quote, read as the rule reads a quote.
create function private.grant_claim_numbers_in(p_claim text, p_quote text) returns boolean
language sql immutable strict parallel safe set search_path = ''
as $f$
  select not exists (select n from private.grant_numbers_of(p_claim) n except select n from private.grant_numbers_of(private.grant_quote_clean(p_quote)) n);
$f$;
revoke execute on function private.grant_claim_numbers_in(text, text) from public, anon, authenticated, service_role;

-- As 20261124000058; new (Task 28b): the quote is cleaned by private.grant_quote_clean, so its length and words are those the matcher reads;
-- a statement whose words state a number or number word its quote does not write is refused (22023); and the quote's position is the one
-- private.grant_quote_at found, word-bounded, never strpos's first plain hit (T22 M-3). A statement the worker missed, quoted from an
-- official document (§8.3 step 2). p: part, text, quote, section_id, value (optional object). The section is of the grant's own document or
-- one of its funder or an ancestor, shared or this agency's, in the item's current version, and not replaced, revoked, excluded, a sample or
-- reported (test data only for test research). The quote is at least 30 characters and 4 words and found by the one quote rule in the stored
-- section text (GR031); where no text is stored it is kept as the staff member wrote it with support 'staff'. Its document's licence must
-- allow quoting it (GR032). The item belongs to the caller's agency. Any staff member. Returns the item's id.
create or replace function public.grant_profile_item_add(p_profile_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_quote text := private.grant_quote_clean(p ->> 'quote');
  v_section public.grant_knowledge_sections;
  v_item public.grant_knowledge_items;
  v_at int;
  v_start int;
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in ('part', 'text', 'quote', 'section_id', 'value'))
     or p ->> 'section_id' is null or char_length(p ->> 'quote') > 2000 or (p ? 'value' and jsonb_typeof(p -> 'value') not in ('object', 'null')) then
    raise exception 'A statement takes its part, its words, and the quote and section it comes from.' using errcode = '22023';
  end if;
  if private.grant_sensitive_kind(p ->> 'text') is not null or private.grant_sensitive_kind(p ->> 'quote') is not null
     or exists (select 1 from private.json_strings(p -> 'value') s (value) where private.grant_sensitive_kind(s.value) is not null) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  if coalesce(char_length(v_quote) < 30 or cardinality(string_to_array(v_quote, ' ')) < 4, true) then
    raise exception 'A quote is at least 30 characters and 4 words. Copy the whole sentence as it is written.' using errcode = 'GR031';
  end if;
  if not private.grant_claim_numbers_in(p ->> 'text', p ->> 'quote') then
    raise exception 'Every number and number word in the statement must be written in its quote.' using errcode = '22023';
  end if;

  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for update; -- one change at a time, and none during an approval
  select s.* into v_section
  from public.grant_knowledge_sections s
  join public.grant_knowledge_items i on i.id = s.item_id and i.current_version_id = s.version_id
  join public.grant_knowledge_versions v on v.id = s.version_id
  where s.id = (p ->> 'section_id')::bigint
    and i.superseded_by is null and i.revoked_at is null and i.licence_status <> 'excluded' and i.doc_type <> 'sample_application'
    and i.evidence_label <> 'reported' and (i.owner_agency_id is null or i.owner_agency_id = v_agency)
    and (i.opportunity_id = v_prof.opportunity_id
         or (i.opportunity_id is null and i.scope in ('global', 'funder') and i.funder_id = any (public.grant_funder_chain(v_prof.funder_id))))
    and (v_prof.data_origin <> 'live' or (i.data_origin = 'live' and v.data_origin = 'live'));
  if not found then
    raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
  end if;
  select i.* into v_item from public.grant_knowledge_items i where i.id = v_section.item_id;
  -- carry 2: the licence lets us quote it, within its word limit (none recorded: no limit; a link-only document: 0). The case is in
  -- parentheses: an IF condition ends at its first THEN outside them.
  if not private.grant_knowledge_allows(v_item, 'quote')
     or cardinality(string_to_array(v_quote, ' '))
        > (case when v_item.licence_status = 'link_only' then coalesce(v_item.max_quote_words, 0) else v_item.max_quote_words end) then
    raise exception 'This document''s licence does not let us quote these words.' using errcode = 'GR032';
  end if;
  if v_section.text is not null then
    -- the matcher's own position: the section text is normalized, so it is the text's own and the cleaned quote lines up with it
    v_at := private.grant_quote_at(v_section.text, p ->> 'quote');
    if v_at = 0 then
      raise exception 'These words were not found in the official document. Copy the sentence exactly as it is written.' using errcode = 'GR031';
    end if;
  end if;
  v_start := case when v_at > 0 then v_section.char_start + v_at - 1 else v_section.char_start end;

  insert into public.grant_profile_items (profile_id, position, owner_agency_id, origin, part, claim_type, text, value, section_id, quote,
                                          char_start, char_end, page, support)
  values (v_prof.id,
          (select coalesce(max(i.position), -1) + 1 from public.grant_profile_items i
           where i.profile_id = v_prof.id and (i.owner_agency_id is null or i.owner_agency_id = v_agency)), v_agency, 'staff',
          p ->> 'part', 'official_requirement', btrim(p ->> 'text'), nullif(p -> 'value', 'null'::jsonb), v_section.id,
          case when v_at > 0 then substr(v_section.text, v_at, char_length(v_quote)) else btrim(p ->> 'quote') end,
          v_start, case when v_at > 0 then v_start + char_length(v_quote) else v_section.char_end end,
          case when v_at > 0 then greatest(1, (select count(*)::int from public.grant_knowledge_versions v, unnest(v.page_starts) x
                                               where v.id = v_section.version_id and x <= v_start))
               else v_section.page_from end,
          case when v_section.text is not null then 'code' else 'staff' end)
  returning id into v_id;
  update public.grant_profile_reviews r set approved_by = null, approved_at = null, changed_at = clock_timestamp()
  where r.owner_agency_id = v_agency and r.profile_id = v_prof.id;
  perform private.audit(v_agency, null, 'grant_profile_item.add', 'grant_profile_item', v_id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', p ->> 'part', 'section_id', v_section.id,
                       'support', case when v_section.text is not null then 'code' else 'staff' end), (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function public.grant_profile_item_add(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_profile_item_add(bigint, jsonb) to authenticated;
