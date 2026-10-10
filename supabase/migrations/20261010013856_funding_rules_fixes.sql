-- Funding & Credit pack Task 17, fix round 1 (on 20261010010329_funding_rules.sql).
--  * I1, ruling FR7 in the database: a registration is written only for a client on the funding or credit-repair pack. Reading and
--    deleting are unchanged (the action refuses the rest too).
--  * State rules are keyed by agency and state: the research's table has one rule per state, and an edited law text must not let a later
--    load add a second rule for the same state. The load adds only the missing states (on conflict do nothing).
--  * A notice of an incident is keyed by one of the recipients the register names (NOTICE_RECIPIENTS, src/lib/funding/incidents.ts) and
--    holds a real calendar day; save_incident_notices merges dates in SQL, so two saves never undo each other (the FR38 pattern).
--  * registrations.number refuses a sensitive number (Task 2's guard).

-- ---------------------------------------------------------------- I1: registrations only for funding and credit-repair clients

alter policy registrations_insert on public.registrations
  with check (client_id = any (array(select c.id from public.clients c
                                     where c.pack_key in ('funding', 'credit-repair') and c.id = any (array(select private.admin_client_ids())))));
alter policy registrations_update on public.registrations
  using (client_id = any (array(select private.admin_client_ids())))
  with check (client_id = any (array(select c.id from public.clients c
                                     where c.pack_key in ('funding', 'credit-repair') and c.id = any (array(select private.admin_client_ids())))));

-- the free-text number, where an SSN or a card number could be typed
create trigger reject_sensitive_number before insert or update of number on public.registrations
  for each row execute function private.reject_sensitive('number');

-- ---------------------------------------------------------------- state rules: one per agency and state

alter table public.state_rules drop constraint state_rules_agency_state_law_key;
alter table public.state_rules add constraint state_rules_agency_state_key unique (agency_id, state);

-- ---------------------------------------------------------------- incident notices

-- Keys: the recipients of NOTICE_RECIPIENTS. Values: "YYYY-MM-DD" strings that are real days of a year from 0001 (a datetime() that
-- cannot read the string makes its comparison unknown).
alter table public.security_incidents drop constraint security_incidents_notices_check;
alter table public.security_incidents add constraint security_incidents_notices_check check (
  jsonb_typeof(notices) = 'object' and octet_length(notices::text) <= 2000
  and not jsonb_path_exists(notices,
    '$.keyvalue() ? (!(@.key like_regex "^(FTC|Florida|Florida Department of Legal Affairs|California|California attorney general|New York|New York DFS|Texas OCCC)$"))')
  and not jsonb_path_exists(notices,
    '$.* ? (@.type() != "string" || !(@ like_regex "^[0-9]{4}-[0-9]{2}-[0-9]{2}$") || @ starts with "0000" || (@.datetime("YYYY-MM-DD") == @.datetime("YYYY-MM-DD")) is unknown)'));

-- Sets the sent day of the recipients in p_set and clears those in p_cleared, leaving the others as they are. Security invoker: row-level
-- security keeps it to the incident's owners (anyone else updates nothing and gets null); the table's checks and the audit trigger apply.
create function public.save_incident_notices(p_id bigint, p_set jsonb, p_cleared text[]) returns bigint
language sql security invoker set search_path = ''
as $$
  update public.security_incidents
  set notices = (notices || coalesce(p_set, '{}')) - coalesce(p_cleared, '{}')
  where id = p_id
  returning id;
$$;

revoke execute on function public.save_incident_notices(bigint, jsonb, text[]) from public, anon;
grant execute on function public.save_incident_notices(bigint, jsonb, text[]) to authenticated;
