-- Grant intelligence Phase 3 Task 28b, fix round 3 (ruling T28b-c). 20261124100115 is unchanged; each function re-created here carries its
-- full body, security settings and revokes. The TypeScript twins are numberWordsOf and quoteHits (src/lib/grants/research/quote-rule.ts),
-- and tests/fixtures/grants/quote-cases.json holds the cases both answer alike (grants_p3_quote_rule.test.sql).
--  * private.grant_number_cardinals and private.grant_number_scales: the cardinals (the number words less QUANTIFIERS) and SCALES of
--    quote-rule.ts, held once, so the run reader and the matcher read the same runs.
--  * private.grant_numbers_of, re-created whole: the same runs as 20261124100115, read through the two helpers.
--  * private.grant_quote_at, re-created whole: a quote never starts or ends inside a number run. Its first word is refused when the word just
--    before it in the text joins the same run (a cardinal after a part of a run and one space, or after "<scale> and"; a scale word after
--    "a"; "and <cardinal>" after a scale word), and its last word when the next word goes on with the run (a part of a run before one space
--    and a cardinal; a scale word before "and <cardinal>"). So "hundred pages" is not found in "five hundred pages", nor "two thousand" in
--    "two thousand three hundred".

-- QUANTIFIERS (quote-rule.ts): the number words that never join a run
create function private.grant_number_cardinals() returns text
language sql immutable parallel safe set search_path = ''
as $f$
  select array_to_string(array(select x from unnest(string_to_array(private.grant_number_words(), '|')) with ordinality u (x, n)
                               where x <> all (array['most', 'majority', 'half', 'few', 'several', 'many', 'third', 'quarter']) order by n), '|');
$f$;
revoke execute on function private.grant_number_cardinals() from public, anon, authenticated, service_role;

-- SCALES (quote-rule.ts): the words a run may open with "a" before, or go on from with "and"
create function private.grant_number_scales() returns text
language sql immutable parallel safe set search_path = ''
as $f$
  select 'hundred|thousand|million|billion|dozen'::text;
$f$;
revoke execute on function private.grant_number_scales() from public, anon, authenticated, service_role;

-- As 20261124100115, with the two helpers. shortcut: \y counts any letter as a word character where JS's \b counts only ASCII ones, so a
-- number word glued to an accented letter can differ; no case in an English document is known.
create or replace function private.grant_numbers_of(t text) returns setof text
language sql immutable strict parallel safe set search_path = ''
as $f$
  select m[1] from regexp_matches(regexp_replace(t, '(?<=[0-9])[, \x00a0\x202f](?=[0-9]{3}(?![0-9]))', '', 'g'), '([0-9]+(?:\.[0-9]+)?)', 'g') m
  union
  select lower(m[1])
  from (select r.w, r.s, '(?:' || r.k || ')(?:-(?:' || r.w || '))*' as part -- a cardinal and the number words hyphenated to it
        from (select private.grant_number_words() as w, private.grant_number_cardinals() as k, private.grant_number_scales() as s) r) p,
       regexp_matches(t, '\y((?:a (?=(?:' || p.s || ')\y))?' || p.part || '(?:(?: |(?<=\y(?:' || p.s || ')) and )' || p.part || ')*'
                         || '|(?:' || p.w || ')(?:-(?:' || p.w || '))*)\y', 'gi') m;
$f$;
revoke execute on function private.grant_numbers_of(text) from public, anon, authenticated, service_role;

-- As 20261124100114; new: the run edges. The whitespace class is private.grant_fold's, code point for code point (JS \s, Task 15's scan),
-- written as escapes. Every character of the quote but letters, digits and spaces is escaped, so the quote is matched as written.
create or replace function private.grant_quote_at(p_text text, p_quote text) returns int
language sql immutable strict parallel safe set search_path = ''
as $f$
  select coalesce((
    select regexp_instr(
             lower(regexp_replace(private.grant_straighten(p_text), '[\t\n\v\f\r \x00a0\x1680\x2000-\x200a\x2028\x2029\x202f\x205f\x3000\xfeff]+', ' ', 'g')),
             '(?<![[:alnum:]])'
               || case when q ~ '^[0-9]' then '(?<![0-9][,.])' else '' end
               || case when q ~ '^[0-9]{3}([^0-9]|$)' then '(?<![0-9] )' else '' end
               || case when substring(q from '^[a-z]+') ~ ('^(?:' || n.w || ')$') then '(?<![[:alnum:]]-)' else '' end
               || case when q ~ ('^(?:' || n.k || ')\y') then '(?<!\y' || n.part || ' )(?<!\y(?:' || n.s || ') and )' else '' end
               || case when q ~ ('^(?:' || n.s || ')\y') then '(?<!\ya )' else '' end
               || case when q ~ ('^and (?:' || n.k || ')\y') then '(?<!\y(?:' || n.s || ') )' else '' end
               || regexp_replace(q, '([^[:alnum:][:space:]])', '\\\1', 'g')
               || '(?![[:alnum:]])'
               || case when q ~ '[0-9]$' then '(?![,.][0-9])(?! [0-9]{3}([^0-9]|$))' else '' end
               || case when substring(q from '[a-z]+$') ~ ('^(?:' || n.w || ')$') then '(?!-[[:alnum:]])' else '' end
               || case when q ~ ('(^|[^a-z0-9-])' || n.part || '$') or q ~ ('\y(?:' || n.s || ') and$') then '(?! (?:' || n.k || ')\y)' else '' end
               || case when q ~ ('\y(?:' || n.s || ')$') then '(?! and (?:' || n.k || ')\y)' else '' end)
    from (select private.grant_quote_clean(p_quote)) c (q),
         (select r.w, r.k, r.s, '(?:' || r.k || ')(?:-(?:' || r.w || '))*' as part
          from (select private.grant_number_words() as w, private.grant_number_cardinals() as k, private.grant_number_scales() as s) r) n
    where q <> ''), 0);
$f$;
revoke execute on function private.grant_quote_at(text, text) from public, anon, authenticated, service_role;
