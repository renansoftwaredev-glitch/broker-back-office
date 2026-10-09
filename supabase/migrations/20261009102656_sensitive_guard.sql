-- Funding & Credit pack Task 2 (spec §6): a Social Security or card number never sits in a normal CRM field; it belongs in the vault.
-- Notes (activities.body), task titles and the custom values of contacts, companies and deals refuse one with CR020, for every client and
-- every pack. The message names no number. Imports take such a number out first (src/lib/funding/sensitive.ts: the same patterns and
-- rules), so a batch never stops on one; supabase/tests/sensitive_guard.test.sql runs one case table through both checks.
--
-- The patterns are sensitive.ts's SSN_PATTERN and CARD_PATTERN with \d written [0-9]: Postgres' \d also matches other scripts' digits
-- (Arabic-Indic, full-width), JavaScript's does not.

-- Luhn's check over a string of digits; false for anything else.
create function private.luhn(p_digits text) returns boolean
language sql immutable strict parallel safe set search_path = ''
as $$
  select case when p_digits ~ '^[0-9]+$' then (
    select sum(case when x.n % 2 = 0 then (2 * x.d) / 10 + (2 * x.d) % 10 else x.d end) % 10 = 0
    from (select substr(reverse(p_digits), g.n, 1)::int as d, g.n from generate_series(1, length(p_digits)) as g (n)) as x
  ) else false end;
$$;

-- 'ssn' when the text holds a Social Security number, else 'card' when it holds a card number, else null.
create function private.sensitive_kind(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select case
    -- dashed or spaced (nine bare digits are not matched, to spare phones and ids); SSA never issues area 000, 666 or 900-999,
    -- group 00 or serial 0000
    when exists (
      select 1 from regexp_matches(p_text, '(?<![0-9-])[0-9]{3}[- ][0-9]{2}[- ][0-9]{4}(?![0-9-])', 'g') as m
      where translate(m[1], '- ', '') ~ '^(?!000|666|9)[0-9]{3}(?!00)[0-9]{2}(?!0000)[0-9]{4}$'
    ) then 'ssn'
    -- 13 to 19 digits joined by single spaces or dashes, not part of a longer run (FC18); it starts with a card network's digits
    -- (22-27, 3, 4, 5 or 6: order numbers, profile ids and dates that pass Luhn by chance start with 0, 1, 20 or 9) and passes Luhn
    when exists (
      select 1 from regexp_matches(p_text, '(?<![0-9+])(?<![0-9][ -])(?:[0-9][ -]?){12,18}[0-9](?![ -]?[0-9])', 'g') as m
      where translate(m[1], '- ', '') ~ '^(2[2-7]|[3-6])' and private.luhn(translate(m[1], '- ', ''))
    ) then 'card'
  end;
$$;

-- Every string value in a JSON value, at any depth, a top-level string included. Keys, numbers and other values are not checked.
create function private.json_strings(p_value jsonb) returns setof text
language sql immutable strict parallel safe set search_path = ''
as $$
  select v #>> '{}' from jsonb_path_query(p_value, 'strict $.**') as v where jsonb_typeof(v) = 'string';
$$;

-- The trigger; tg_argv[0] names the guarded column. On update only strings that are new are checked (FC17): a row that already holds a
-- match (hosted data, an earlier import) still takes an unrelated update, and an import that adds a custom value to such a contact does
-- not stop its batch; a match typed in, or an old match changed, is refused. Security definer, owned by postgres (FC1): members fire it
-- and `private` is closed to them.
create function private.reject_sensitive() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_new jsonb := to_jsonb(new) -> tg_argv[0];
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) -> tg_argv[0] end;
begin
  if v_new is not distinct from v_old then
    return new;
  end if;
  if exists (
    select 1 from private.json_strings(v_new) as s (value)
    where not exists (select 1 from private.json_strings(v_old) as o (value) where o.value = s.value)
      and private.sensitive_kind(s.value) is not null
  ) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  return new;
end;
$$;

revoke execute on function private.luhn(text), private.sensitive_kind(text), private.json_strings(jsonb), private.reject_sensitive()
  from public, anon, authenticated, service_role;

create trigger reject_sensitive before insert or update of body on public.activities
  for each row execute function private.reject_sensitive('body');
create trigger reject_sensitive before insert or update of title on public.tasks
  for each row execute function private.reject_sensitive('title');
create trigger reject_sensitive before insert or update of custom on public.contacts
  for each row execute function private.reject_sensitive('custom');
create trigger reject_sensitive before insert or update of custom on public.companies
  for each row execute function private.reject_sensitive('custom');
create trigger reject_sensitive before insert or update of custom on public.opportunities
  for each row execute function private.reject_sensitive('custom');
