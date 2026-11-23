-- Grant intelligence Phase 3 Task 28b, fix round 2 (ruling T28b-b). 20261124000114 is unchanged; the function re-created here carries its full
-- body, security settings and revokes. Its TypeScript twin is numberWordsOf (src/lib/grants/research/quote-rule.ts), and
-- tests/fixtures/grants/quote-cases.json holds the cases both answer alike (grants_p3_quote_rule.test.sql).
--  * private.grant_numbers_of, re-created whole: a run of number words is one number. Cardinals joined by spaces ("five hundred", "two
--    thousand three hundred"), opened by "a" before a scale word ("a hundred") or going on with "and" after one ("one hundred and fifty")
--    are one token, so a statement saying "a hundred" no longer stands on a quote saying "five hundred". The quantifiers (most, majority,
--    half, few, several, many, third, quarter) never join a run, so "at most five" is still "most" and "five". Nothing is converted: "a
--    hundred" is not "one hundred". private.grant_claim_numbers_in, which compares the claim's tokens with the quote's, is unchanged.

-- As 20261124000114; new: number word runs. The QUANTIFIERS and SCALES of quote-rule.ts are the array and the s string below. shortcut: \y
-- counts any letter as a word character where JS's \b counts only ASCII ones, so a number word glued to an accented letter can differ; no
-- case in an English document is known.
create or replace function private.grant_numbers_of(t text) returns setof text
language sql immutable strict parallel safe set search_path = ''
as $f$
  select m[1] from regexp_matches(regexp_replace(t, '(?<=[0-9])[, \x00a0\x202f](?=[0-9]{3}(?![0-9]))', '', 'g'), '([0-9]+(?:\.[0-9]+)?)', 'g') m
  union
  select lower(m[1])
  from (select r.w, r.s,
               '(?:' || r.c || ')(?:-(?:' || r.w || '))*' as part -- a cardinal and the number words hyphenated to it
        from (select private.grant_number_words() as w,
                     array_to_string(array(select x from unnest(string_to_array(private.grant_number_words(), '|')) x
                                           where x <> all (array['most', 'majority', 'half', 'few', 'several', 'many', 'third', 'quarter'])), '|') as c,
                     'hundred|thousand|million|billion|dozen'::text as s) r) p,
       regexp_matches(t, '\y((?:a (?=(?:' || p.s || ')\y))?' || p.part || '(?:(?: |(?<=\y(?:' || p.s || ')) and )' || p.part || ')*'
                         || '|(?:' || p.w || ')(?:-(?:' || p.w || '))*)\y', 'gi') m;
$f$;
revoke execute on function private.grant_numbers_of(text) from public, anon, authenticated, service_role;
