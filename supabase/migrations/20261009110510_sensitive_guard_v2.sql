-- Funding & Credit pack Task 2, fix round 1: private.sensitive_kind, second version. 20261009102656_sensitive_guard.sql stays as committed;
-- luhn, json_strings, the trigger function and the five triggers are unchanged (the trigger calls this function by name).
-- The same rules as src/lib/funding/sensitive.ts, case for case (the shared table in supabase/tests/sensitive_guard.test.sql):
-- - No-break spaces (U+00A0, U+2007, U+202F) count as spaces.
-- - An SSN is dashed or spaced, or nine bare digits right after an SSN label (ruling FR8). It counts when SSA issues it (never area 000,
--   666 or 900-999, group 00 or serial 0000) or when it is an ITIN (area 9xx, group 50-65, 70-88, 90-92 or 94-99; ruling FR9).
--   The label is matched, not looked behind: a lookbehind over the label took 4.8 s on 190 KB. Only the character before it is a
--   lookbehind (one character, linear), so a label right after other digits counts as it does in TypeScript.
-- - A card is a whole run of 13 to 19 digits joined by single spaces or dashes, not after a "+". Runs are matched whole instead of by
--   the two-character lookbehind of the first version, which was quadratic (4.8 s on 200 KB of card-length runs, near the 8 s statement
--   timeout). Slashed dates (an expiry such as 12/27) are blanked first, so a card next to one is a run of its own. It counts when its
--   length is one its network issues (Visa 16 or 19, ruling FR11: no 13-digit Visa; Mastercard 16; Amex 15; Diners 14-19; Discover,
--   UnionPay and JCB 16-19) and it passes Luhn.
-- [0-9], not \d: Postgres' \d also matches other scripts' digits, JavaScript's does not.

create or replace function private.sensitive_kind(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select case
    when exists (
      select 1 from regexp_matches(t.v, '(?<![0-9-])[0-9]{3}[- ][0-9]{2}[- ][0-9]{4}(?![0-9-])', 'g') as m
      where translate(m[1], '- ', '') ~ '^(?:(?!000|666|9)[0-9]{3}(?!00)[0-9]{2}(?!0000)[0-9]{4}|9[0-9]{2}(?:5[0-9]|6[0-5]|7[0-9]|8[0-8]|9[0-2]|9[4-9])[0-9]{4})$'
    ) or exists (
      select 1
      from regexp_matches(t.v, '(?<![a-z])(?:ssn|ss#|social security|soc\.? ?sec\.?)(?: number| no\.?| #)?[ :#.=-]{0,3}([0-9]{9})(?![0-9])', 'gi') as m
      where m[1] ~ '^(?:(?!000|666|9)[0-9]{3}(?!00)[0-9]{2}(?!0000)[0-9]{4}|9[0-9]{2}(?:5[0-9]|6[0-5]|7[0-9]|8[0-8]|9[0-2]|9[4-9])[0-9]{4})$'
    ) then 'ssn'
    when exists (
      select 1
      from regexp_matches(
        regexp_replace(t.v, '(?<![0-9/])[0-9]{1,2}/(?:[0-9]{1,2}/)?[0-9]{2}(?:[0-9]{2})?(?![0-9/])', '#', 'g'),
        '([+]?)([0-9](?:[ -]?[0-9])*)', 'g') as m
      where m[1] = ''
        and translate(m[2], '- ', '') ~ '^(?:4(?:[0-9]{15}|[0-9]{18})|(?:5[1-5][0-9][0-9]|222[1-9]|22[3-9][0-9]|2[3-6][0-9][0-9]|27[01][0-9]|2720)[0-9]{12}|3[47][0-9]{13}|3(?:0[0-5]|[689][0-9])[0-9]{11,16}|(?:6011|6[245][0-9][0-9]|35(?:2[89]|[3-8][0-9]))[0-9]{12,15})$'
        and private.luhn(translate(m[2], '- ', ''))
    ) then 'card'
  end
  from (select translate(p_text, chr(160) || chr(8199) || chr(8239), '   ')) as t (v);
$$;

revoke execute on function private.sensitive_kind(text) from public, anon, authenticated, service_role;
