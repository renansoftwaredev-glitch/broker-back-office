-- Grant intelligence Phase 3 Task 42d, part 6 (task-42d-brief.md items 11 and 12; task-42c-review.md Minors 2 and 6). Each function re-created
-- here carries its full newest body with only the change named, its security settings, revokes and grants.
--  * private.grant_without_dates (from 20261115004220): two dates of one length are taken out in code-unit order (collate "C"), as withoutDates
--    breaks the tie, so the twins agree on overlapping dates of equal length (one shared case, tests/fixtures/grants/twin-cases.json).
--  * private.grant_research_daily: a comment on the function says what a licence term moved later does; the behaviour stays.

-- As 20261115004220; new (Task 42d, Minor 2): a tie between dates of one length goes to code-unit order, never the database's collation.
-- From 4220 (Task 42c, N-1 of the Task 42a re-review): the longest date first, so a date written inside another's words ("1/2/2027" in
-- "11/2/2027") never splits it, whatever order the matches come in. withoutDates in SQL: the text with each whitespace run one space and each
-- date it writes taken out (one space each), so its other numbers are read alone.
create or replace function private.grant_without_dates(t text) returns text
language plpgsql immutable strict parallel safe set search_path = ''
as $f$
declare
  v text := regexp_replace(t, '\s+', ' ', 'g');
  w text;
begin
  for w in select m.whole from (select distinct d.whole from private.grant_date_matches(t) d) m order by char_length(m.whole) desc, m.whole collate "C" loop
    v := replace(v, w, ' ');
  end loop;
  return v;
end;
$f$;
revoke execute on function private.grant_without_dates(text) from public, anon, authenticated, service_role;

-- Task 42d (Minor 6): 20261115004225's comment on the licence step says a term moved later clears the mark; it does not. The body is unchanged.
comment on function private.grant_research_daily() is
  'The daily research upkeep (20261115001810), with a first step (20261115004225, carry T32): a rule that opens drafting whose cited document''s '
  'licence term ended by date is marked (source_changed_at) and its agency''s owners and admins are told once. A term moved later does not clear '
  'the mark: the same run stops storing the section text the licence no longer lets us store, and grant_ai_rule_source_holds needs that text, so '
  'the rule stays marked until the document is fetched again and grant_ai_rules_source_check finds the rule in it.';
