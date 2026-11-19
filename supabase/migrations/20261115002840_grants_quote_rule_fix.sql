-- Grant intelligence Phase 3 Task 28b, fix round 1 (task-28b-review.md; ruling T28b-a). 20261115002830 is unchanged; each function re-created
-- here carries its full body, security settings and revokes. The TypeScript twins are in src/lib/grants/research/quote-rule.ts, and
-- tests/fixtures/grants/quote-cases.json holds the cases both answer alike (grants_p3_quote_rule.test.sql).
--  * private.grant_number_words: the number word alternation, NUMBER_WORDS then CARDINALS, read by both functions below.
--  * private.grant_numbers_of, re-created whole (I-1): a hyphenated run of number words ("twenty-five", "one-third") is one token, so a
--    statement saying "five" no longer stands on a quote saying "twenty-five".
--  * private.grant_quote_at, re-created whole: a number word at the quote's edge must not go on through "-" into a letter or digit ("five"
--    inside "twenty-five", I-1); a number at its edge must not go on through a space that unsep reads as a thousands separator, a space
--    between a digit and exactly three digits not followed by another ("500" inside "1 500", I-2; NBSP and narrow NBSP are spaces in the hay).
--  * private.grant_knowledge_superseded_guard and its trigger (review M-5): an item is marked replaced only once its successor is in force
--    (its effective_date unset, or not after today), so a page never calls a guide still in force replaced. The seed (private.grant_knowledge_seed)
--    is the only writer of superseded_by and now meets the refusal (23514); any later writer meets it too.

-- NUMBER_WORDS, then CARDINALS (quote-rule.ts)
create function private.grant_number_words() returns text
language sql immutable parallel safe set search_path = ''
as $f$
  select 'most|majority|half|few|several|many|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|third|quarter|zero|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion'::text;
$f$;
revoke execute on function private.grant_number_words() from public, anon, authenticated, service_role;

-- As 20261115002830; new (I-1): a number word token runs on through "-" while the next part is a number word too. shortcut: \y counts any
-- letter as a word character where JS's \b counts only ASCII ones, so a number word glued to an accented letter can differ; no case in an
-- English document is known.
create or replace function private.grant_numbers_of(t text) returns setof text
language sql immutable strict parallel safe set search_path = ''
as $f$
  select m[1] from regexp_matches(regexp_replace(t, '(?<=[0-9])[, \x00a0\x202f](?=[0-9]{3}(?![0-9]))', '', 'g'), '([0-9]+(?:\.[0-9]+)?)', 'g') m
  union
  select lower(m[1]) from (select private.grant_number_words()) w (w), regexp_matches(t, '\y((?:' || w.w || ')(?:-(?:' || w.w || '))*)\y', 'gi') m;
$f$;
revoke execute on function private.grant_numbers_of(text) from public, anon, authenticated, service_role;

-- As 20261115002830; new: the space-group refusal (I-2) and the hyphenated number word refusal (I-1), at both edges. The whitespace class is
-- private.grant_fold's, code point for code point (JS \s, Task 15's scan), written as escapes. Every character of the quote but letters,
-- digits and spaces is escaped, so the quote is matched as written.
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
               || regexp_replace(q, '([^[:alnum:][:space:]])', '\\\1', 'g')
               || '(?![[:alnum:]])'
               || case when q ~ '[0-9]$' then '(?![,.][0-9])(?! [0-9]{3}([^0-9]|$))' else '' end
               || case when substring(q from '[a-z]+$') ~ ('^(?:' || n.w || ')$') then '(?!-[[:alnum:]])' else '' end)
    from (select private.grant_quote_clean(p_quote)) c (q), (select private.grant_number_words()) n (w)
    where q <> ''), 0);
$f$;
revoke execute on function private.grant_quote_at(text, text) from public, anon, authenticated, service_role;

-- M-5: the successor of a replaced item is in force. A trigger, so every writer of superseded_by meets it, the seed's link step included.
create function private.grant_knowledge_superseded_guard() returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_from date;
begin
  if tg_op = 'UPDATE' and new.superseded_by is not distinct from old.superseded_by then
    return new;
  end if;
  select i.effective_date into v_from from public.grant_knowledge_items i where i.id = new.superseded_by;
  if v_from > current_date then
    raise exception 'A document can be marked replaced only once its successor is in force (from %).', v_from using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_knowledge_superseded_guard() from public, anon, authenticated, service_role;
create trigger grant_knowledge_items_superseded_guard before insert or update of superseded_by on public.grant_knowledge_items
  for each row when (new.superseded_by is not null) execute function private.grant_knowledge_superseded_guard();
