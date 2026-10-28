-- Task R6c-4 (lead engine spec rev 8 "Deliverability plan", "Today's sends"; Rulings EN417, EN420; EN428 C9, C12, C13, C22, C32; carries
-- C224, C226): the system slows and stops itself on measured signals, and the pilot gates decide when to continue.
--  * sender_mailboxes' health: the ramp's step (ramp_cap: 0 in the warm-up, then 5 a week up to 25, counted from each mailbox's own
--    connected_at, C224) and when it stepped, why it is held, a slow (half the cap for 7 days) with its reason, the pause's kind and time
--    (paused_reason is R6c-2's; a trigger stamps paused_at whoever writes it), when a person resumed it (the signals count from then), a
--    warning from Google read in it (R6d-1's poll writes it), and the job's last read of its signals. The health job (src/lib/outreach/
--    jobs/health.ts) computes them in TypeScript from outreach_health_read and writes them with sender_health_apply: cap_today and
--    paused_reason, never send_gate (EN428 C32; R6c-3's gate reads them).
--  * seed_tests (8 inboxes; only Spam counts: one Gmail or Microsoft seed in Spam holds the ramp, two or more pause), postmaster_entries
--    (Google's spam rate, entered weekly per domain), outreach_gates (gate 1 and gate 2 per domain: pending with its counts, then pass or
--    fail once, written by the gates job).
--  * messaging_settings.rate_cents_per_hour: the person-time rate, integer cents, default 2500 (EN417; EN428 C21).
--  * C226: outbound_held_end ends a prospecting step held more than 5 business days on any hold (its lead ends: held_too_long:<code>);
--    unsubscribes count per mailbox in the stop signals; the link check runs in the health job (TypeScript); Waiting for Send moves to
--    Sending today (outbound_waiting, newest 20261027064349, leaves out an email whose run moved on to a new draft of it).
--  * Moving a paused or unreadable mailbox's waiting leads (Screen decision 12): outbound_leads_move, per lead or in bulk, to a healthy
--    mailbox on the same domain with room today; a run waiting on an email written for the old mailbox goes back to that email's draft
--    step, so the next email is written from the new mailbox (followup_colleague).
--  * H12 (EN428 C12): private.outbound_start_problems (newest 20261027064349) adds 'mailbox': a readable, unpaused mailbox whose newest seed
--    test passed, for a run that sends email. private.health_check (newest 20261027064349) adds a paused outreach mailbox.
--  * Hard bounces are outreach sends whose bounce is recorded on them with a *_BOUNCED code (fix round 1 below; R6d-1 records Gmail's that
--    way); a send refused for a daily or rate limit (GMAIL_DAILY_LIMIT, RATE_LIMIT) never went, so it is neither a send nor a bounce.
--  Fix round 1 (Ruling EN463; review task-r6c-4-review.md), in place (this migration was never on origin feat):
--  * D2 + Q3: a bounce is recorded on the send in its own fields (messages.bounced_at, bounce_code; a hard bounce's code ends _BOUNCED, a
--    soft one's _BOUNCED_SOFT), and the send keeps its status, so it stays a send for the caps (R6c-3's code, unchanged) and the signals.
--  * D1: lifting a records pause hands over to any pause the signals call for, in the same write (the cap stays 0).
--  * D3 + Q2 + Q5: gate 1's failure path: the ramp holds; a source above 10 bounces of the round's 200 stops (outreach_source_stops); a spam
--    signal asks a new seed test; gate 1 is judged again on the next 200 sends (outreach_gates.round); a second failure stops prospecting
--    email on the domain with a Health problem and a 14-day decision date. The standing rule (more than 10 of a domain's last 200 sends
--    bouncing from one address source stops it) runs in the health job (outreach_source_stops_apply). The job judges gate 1 two business
--    days after its 200th send (TypeScript).
--  * D4: a lead whose run the engine holds now, or whose run is paused, is not moved and is listed with why. D11: Move's room is one
--    function, which Sending today shows. D5 + D6: one function says when a held run ends (outreach_hold_ends), counted from the later of
--    its first hold and its mailbox's Resume; the job and the screens read it. D7: the spam-rate weeks are one rule (postmaster_week_ok),
--    offered by postmaster_weeks. D8: a Google warning lowers the modes once per warning, audited (outreach_warning_fallback). D10: a seed
--    test saved again answers the saved one; a job write read before a Resume is skipped. D14: Resume refuses a mailbox that is not paused
--    (OB045).
--  Fix round 2 (Ruling EN465; the review's "Re-review of fix round 1"), in place:
--  * N1 + R1: a stopped address source stays stopped until an owner or admin lifts it on Sending today (outreach_source_lift, audited); the
--    MX re-check is gone (every address passed it already). While stopped its leads are not released (they stay Ready; the 90-day rule
--    applies as to any lead). After a lift, the standing rule counts only the source's sends after it.
--  * N2: a second gate 1 failure marks the domain (sender_domains.gate_stopped_at, whatever its mailboxes' state) and gives every mailbox on
--    it the gate_stop pause, replacing any other: gate_stop outranks every pause (the pause trigger refuses to clear it while the domain is
--    stopped or retired, and pauses a mailbox added to such a domain), and Resume refuses it (OB046). Health keys its problem on the domain.
--  * N3 + R2: an owner decides on Sending today: Keep this domain (outreach_domain_keep: gate_stop lifts and gate 1 is judged again on the
--    next 200 sends; another failure stops it again with a new decision date) or Retire this domain (outreach_domain_retire: prospecting
--    email from it stays off for good). Both audited; refused for a domain not awaiting the decision (OB048). Words say "an owner".
--  * N5: a seed test saved again for the same mailbox and time with other results replaces them (audited); the same results answer the
--    saved one.
--  Fix round 3 (Ruling EN466 P1): private.send_gate (newest 20261027064349) holds an outreach email to a lead whose address source is
--    stopped and who was never emailed (OB049, a hold that retries: C226 ends it after 5 business days, and it sends if the stop is lifted
--    first), so a lead released before its source stopped gets no first email either. The health job still never touches send_gate.
--  Merge gate (C234, R6a-7's review N2): public.outbound_expire (newest 20261027064349) counts a lead as contacted only for an outreach
--    email that went or may have; one that failed or was blocked never left, so its lead expires at 90 days as any lead not contacted.
-- Called, not re-created (newest bodies at dispatch): private.require_client_access, require_client_admin (20261009064258), require_client_owner
-- (20261012194253), require_own_account,
-- is_trifecta_account (20261025192817), private.add_business_days (20261026120058), private.outreach_day, outreach_caps_lock,
-- outbound_lead_live (20261027064349), private.engine_history (20261011050739), private.audit, private.set_updated_at.

-- ---------------------------------------------------------------- columns

alter table public.sender_mailboxes
  add column ramp_cap smallint not null default 0 check (ramp_cap in (0, 5, 10, 15, 20, 25)),
  add column ramp_at timestamptz,
  add column ramp_held text check (ramp_held in ('seed_due', 'seed_spam', 'not_clean', 'no_replies', 'gate')),
  add column slowed_until timestamptz,
  add column slowed_reason text check (slowed_reason in ('bounces', 'stops', 'spam_rate')),
  add column paused_kind text check (paused_kind in ('bounces', 'stops', 'spam_reply', 'seeds', 'google_warning', 'dns', 'spam_rate', 'gate_stop')),
  add column paused_at timestamptz,
  add column resumed_at timestamptz,
  add column google_warning_at timestamptz,
  add column health_checked_at timestamptz,
  add column signals jsonb check (signals is null or (jsonb_typeof(signals) = 'object' and octet_length(signals::text) <= 2000)),
  add constraint sender_mailboxes_slowed_check check ((slowed_until is null) = (slowed_reason is null)),
  add constraint sender_mailboxes_paused_kind_reason_check check (paused_kind is null or paused_reason is not null);
comment on column public.sender_mailboxes.ramp_cap is
  'R6c-4: the ramp''s step (0 in the 14-day warm-up, then 5, 10, 15, 20, 25), one step a week at most, each after a clean week and a passed seed test. Written by the health job.';

-- The pause's time follows its reason, whoever writes it (the health job, sendFromMailbox's restricted name, a person's Resume).
create function private.sender_mailbox_paused() returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_retired boolean;
begin
  -- fix round 2 (EN465 N2, N3): a domain gate 1 stopped, or one an owner retired, sends nothing. A mailbox added to it is paused gate_stop;
  -- its gate_stop pause is never cleared or replaced while the domain stays so (only an owner's Keep lifts it); and a gate_stop pause takes
  -- its words here (the one place): "an owner", never a name
  select d.retired_at is not null into v_retired from public.sender_domains d
  where d.client_id = new.client_id and d.id = new.domain_id and (d.gate_stopped_at is not null or d.retired_at is not null);
  if v_retired is not null then
    if tg_op = 'UPDATE' then
      if old.paused_kind = 'gate_stop' and (new.paused_reason is null or new.paused_kind is distinct from 'gate_stop') then
        raise exception 'Gate 1 stopped this mailbox''s domain, or an owner retired it.' using errcode = 'OB046';
      end if;
    end if;
    if tg_op = 'INSERT' or new.paused_kind = 'gate_stop' then
      new.paused_kind := 'gate_stop';
      new.paused_reason := case when v_retired then 'An owner retired this domain, so prospecting email from it is off for good.'
                                else 'Gate 1 failed twice, so prospecting email from this domain stopped until an owner keeps or retires it.' end;
    end if;
  end if;
  if new.paused_reason is null then
    new.paused_kind := null;
    new.paused_at := null;
  elsif tg_op = 'INSERT' or old.paused_reason is distinct from new.paused_reason then -- fix round 1 (EN463 D1): a new reason, a new time
    new.paused_at := now();
  end if;
  return new;
end;
$$;
create trigger sender_mailbox_paused before insert or update of paused_reason, paused_kind on public.sender_mailboxes
  for each row execute function private.sender_mailbox_paused();

alter table public.messaging_settings add column rate_cents_per_hour int not null default 2500 check (rate_cents_per_hour between 0 and 100000);
comment on column public.messaging_settings.rate_cents_per_hour is
  'R6c-4 (EN417; EN428 C21): the person-time rate in cents an hour, for cost per booked call with person time. Written only by outreach_rate_set.';

-- Fix round 1 (EN463 D2 + Q3): a bounce is recorded on the send (when it was read, and its code: *_BOUNCED hard, *_BOUNCED_SOFT soft); the
-- send keeps its status, so it stays a send for the caps and the signals. R6d-1 writes them (and the address's suppression).
alter table public.messages
  add column bounced_at timestamptz,
  add column bounce_code text check (bounce_code ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  add constraint messages_bounce_check check ((bounced_at is null) = (bounce_code is null) and (bounced_at is null or (purpose = 'outreach' and direction = 'out')));
-- Fix round 1 (EN463 D8): the newest Google warning the fallback to by hand has handled
alter table public.messaging_settings add column google_warning_handled_at timestamptz;
-- Fix round 2 (EN465 N2, N3): gate 1 stopped the domain (its second failure, or one after an owner kept it) and an owner has not decided yet;
-- an owner retired it (prospecting email from it is off for good)
alter table public.sender_domains add column gate_stopped_at timestamptz, add column retired_at timestamptz;

-- C226: an ended lead's reason may name the hold that ended it (held_too_long:<code>)
alter table public.outbound_leads drop constraint outbound_leads_reason_check,
  add constraint outbound_leads_reason_check check (reason ~ '^[a-z_]{1,40}(:[a-z0-9_]{1,40})?$');

-- ---------------------------------------------------------------- seed tests (spec "Deliverability plan"; Screen decision 10)

-- One seed test: the current step-1 email with a test lead's facts went from the mailbox to the 8 seed inboxes Renan owns, and a person
-- recorded where each copy landed. Passed: no Gmail or Microsoft seed in Spam and fewer than 2 in Spam (Promotions passes, a trend only).
create table public.seed_tests (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  mailbox_id bigint not null,
  sent_at timestamptz not null,
  results jsonb not null check (jsonb_typeof(results) = 'object'
    and results ?& array['gmail_1', 'gmail_2', 'google_workspace', 'outlook_1', 'outlook_2', 'microsoft_365', 'godaddy', 'yahoo']
    and results - array['gmail_1', 'gmail_2', 'google_workspace', 'outlook_1', 'outlook_2', 'microsoft_365', 'godaddy', 'yahoo'] = '{}'::jsonb
    and jsonb_path_query_array(results, '$.*') <@ '["inbox", "promotions", "spam", "not_arrived"]'::jsonb),
  -- Spam among all 8, among Google's and Microsoft's 6 (Gmail 1 and 2, Google Workspace, Outlook.com 1 and 2, Microsoft 365), and passed
  spam smallint generated always as ((results ->> 'gmail_1' = 'spam')::int + (results ->> 'gmail_2' = 'spam')::int + (results ->> 'google_workspace' = 'spam')::int + (results ->> 'outlook_1' = 'spam')::int + (results ->> 'outlook_2' = 'spam')::int + (results ->> 'microsoft_365' = 'spam')::int + (results ->> 'godaddy' = 'spam')::int + (results ->> 'yahoo' = 'spam')::int) stored,
  major_spam smallint generated always as ((results ->> 'gmail_1' = 'spam')::int + (results ->> 'gmail_2' = 'spam')::int + (results ->> 'google_workspace' = 'spam')::int + (results ->> 'outlook_1' = 'spam')::int + (results ->> 'outlook_2' = 'spam')::int + (results ->> 'microsoft_365' = 'spam')::int) stored,
  passed boolean generated always as ((results ->> 'gmail_1' = 'spam')::int + (results ->> 'gmail_2' = 'spam')::int + (results ->> 'google_workspace' = 'spam')::int + (results ->> 'outlook_1' = 'spam')::int + (results ->> 'outlook_2' = 'spam')::int + (results ->> 'microsoft_365' = 'spam')::int = 0
                                      and (results ->> 'gmail_1' = 'spam')::int + (results ->> 'gmail_2' = 'spam')::int + (results ->> 'google_workspace' = 'spam')::int + (results ->> 'outlook_1' = 'spam')::int + (results ->> 'outlook_2' = 'spam')::int + (results ->> 'microsoft_365' = 'spam')::int + (results ->> 'godaddy' = 'spam')::int + (results ->> 'yahoo' = 'spam')::int < 2) stored,
  recorded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint seed_tests_client_id_id_key unique (client_id, id),
  foreign key (client_id, mailbox_id) references public.sender_mailboxes (client_id, id) on delete cascade
);
-- fix round 1 (EN463 D10): one seed test per mailbox and sending time, so one saved again is the same row
create unique index seed_tests_mailbox_idx on public.seed_tests (client_id, mailbox_id, sent_at desc);
create index seed_tests_recorded_by_idx on public.seed_tests (recorded_by);
create trigger set_updated_at before update on public.seed_tests for each row execute function private.set_updated_at();

-- Google's spam rate for one outreach domain and week (the Monday it starts), as Postmaster shows it; null: Google showed no number (too few
-- messages). Spec thresholds: 0.10% or more slows the domain, 0.30% or more stops it.
create table public.postmaster_entries (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  domain_id bigint not null,
  week_start date not null check (extract(isodow from week_start) = 1),
  rate numeric(6, 3) check (rate between 0 and 100),
  recorded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint postmaster_entries_client_id_id_key unique (client_id, id),
  constraint postmaster_entries_week_key unique (client_id, domain_id, week_start),
  foreign key (client_id, domain_id) references public.sender_domains (client_id, id) on delete cascade
);
create index postmaster_entries_recorded_by_idx on public.postmaster_entries (recorded_by);
create trigger set_updated_at before update on public.postmaster_entries for each row execute function private.set_updated_at();

-- The pilot gates per domain (spec "Pilot gates"; EN417, EN420): gate 1 after the first 200 sends (deliverability only), gate 2 on the cohort
-- of the first 1,000 sends once every lead in it matured. Pending with its counts until decided; a decided gate never changes.
create table public.outreach_gates (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  domain_id bigint not null,
  gate smallint not null check (gate in (1, 2)),
  round smallint not null default 1 check (round >= 1), -- EN463 D3, EN465 N3: gate 1 is judged again after a failure, and after an owner keeps the domain
  result text not null check (result in ('pending', 'pass', 'fail')),
  counts jsonb not null default '{}' check (jsonb_typeof(counts) = 'object' and octet_length(counts::text) <= 4000),
  checked_at timestamptz not null default now(),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outreach_gates_client_id_id_key unique (client_id, id),
  constraint outreach_gates_key unique (client_id, domain_id, gate, round),
  constraint outreach_gates_decided_check check ((result = 'pending') = (decided_at is null)),
  foreign key (client_id, domain_id) references public.sender_domains (client_id, id) on delete cascade
);
create trigger set_updated_at before update on public.outreach_gates for each row execute function private.set_updated_at();

-- Fix round 1 (EN463 D3): an address source stopped for bounces (by gate 1, or the standing rule: more than 10 of a domain's last 200 sends).
-- Fix round 2 (EN465 N1): its leads get no first email until an owner or admin lifts it (lifted_at). One row per source and account: a later
-- stop of a lifted source stops it again.
create table public.outreach_source_stops (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  address_source text not null check (address_source in ('site', 'paid', 'upload', 'unknown')),
  reason text not null check (reason in ('gate_1', 'bounces')),
  domain_id bigint,
  counts jsonb not null default '{}' check (jsonb_typeof(counts) = 'object' and octet_length(counts::text) <= 2000),
  stopped_at timestamptz not null default now(),
  lifted_at timestamptz,
  lifted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outreach_source_stops_client_id_id_key unique (client_id, id),
  constraint outreach_source_stops_key unique (client_id, address_source),
  foreign key (client_id, domain_id) references public.sender_domains (client_id, id) on delete set null (domain_id)
);
create index outreach_source_stops_domain_idx on public.outreach_source_stops (client_id, domain_id);
create index outreach_source_stops_lifted_by_idx on public.outreach_source_stops (lifted_by);
create trigger set_updated_at before update on public.outreach_source_stops for each row execute function private.set_updated_at();
alter table public.outreach_source_stops enable row level security;
create policy outreach_source_stops_select on public.outreach_source_stops for select to authenticated using (client_id = any (array(select private.accessible_client_ids())));
revoke all on public.outreach_source_stops from public, anon, authenticated, service_role;
grant select on public.outreach_source_stops to authenticated;
grant select, insert, update, delete on public.outreach_source_stops to service_role;

alter table public.seed_tests enable row level security;
alter table public.postmaster_entries enable row level security;
alter table public.outreach_gates enable row level security;
create policy seed_tests_select on public.seed_tests for select to authenticated using (client_id = any (array(select private.accessible_client_ids())));
create policy postmaster_entries_select on public.postmaster_entries for select to authenticated using (client_id = any (array(select private.accessible_client_ids())));
create policy outreach_gates_select on public.outreach_gates for select to authenticated using (client_id = any (array(select private.accessible_client_ids())));
revoke all on public.seed_tests, public.postmaster_entries, public.outreach_gates from public, anon, authenticated, service_role;
grant select on public.seed_tests, public.postmaster_entries, public.outreach_gates to authenticated;
grant select, insert, update, delete on public.seed_tests, public.postmaster_entries, public.outreach_gates to service_role;

-- ---------------------------------------------------------------- the people's functions

-- A seed test's results (assigned staff record seeds, as the spec's row-level security rules say): the mailbox is this account's and connected, the email went in the last 14
-- days, and each of the 8 seeds is Inbox, Promotions or another tab, Spam, or Not arrived. The health job reads it (the action runs it at once).
create function public.seed_test_record(p_client_id bigint, p_mailbox_id bigint, p_sent_at timestamptz, p_results jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_old jsonb;
begin
  perform private.require_client_access(p_client_id);
  perform private.require_own_account(p_client_id);
  if not exists (select 1 from public.sender_mailboxes b where b.client_id = p_client_id and b.id = p_mailbox_id and b.status = 'connected')
     or p_sent_at is null or p_sent_at > now() + interval '5 minutes' or p_sent_at < now() - interval '14 days' then
    raise exception 'A seed test is recorded for a connected outreach mailbox, sent in the last 14 days.' using errcode = 'OB041';
  end if;
  -- fix round 2 (EN465 N5): one seed test per mailbox and sending time: saved again with other results, they replace the saved ones
  -- (a correction, audited); the same results answer the saved one
  select s.id, s.results into v_id, v_old from public.seed_tests s
  where s.client_id = p_client_id and s.mailbox_id = p_mailbox_id and s.sent_at = p_sent_at for update;
  if v_id is not null and v_old = p_results then
    return v_id;
  end if;
  begin
    if v_id is null then
      insert into public.seed_tests (client_id, mailbox_id, sent_at, results, recorded_by)
      values (p_client_id, p_mailbox_id, p_sent_at, p_results, (select auth.uid()))
      returning id into v_id;
    else
      update public.seed_tests s set results = p_results, recorded_by = (select auth.uid()) where s.id = v_id;
    end if;
  exception when check_violation or not_null_violation then
    raise exception 'Record where the email landed in each of the 8 seed inboxes.' using errcode = 'OB040';
  end;
  perform private.audit(k.agency_id, k.id, case when v_old is null then 'outreach.seed_recorded' else 'outreach.seed_updated' end, 'seed_test', v_id::text,
                        case when v_old is not null then jsonb_build_object('results', v_old) end,
                        jsonb_build_object('mailbox_id', p_mailbox_id, 'spam', s.spam, 'passed', s.passed), (select auth.uid()))
  from public.clients k, public.seed_tests s where k.id = p_client_id and s.id = v_id;
  return v_id;
end;
$$;

-- Fix round 1 (EN463 D7): the one rule for the weeks Google's spam rate is entered for: a Monday whose week has ended, within 8 weeks.
create function private.postmaster_week_ok(p_week date, p_today date) returns boolean
language sql immutable set search_path = ''
as $$
  select p_week is not null and extract(isodow from p_week) = 1 and p_week + 7 <= p_today and p_week >= p_today - 56;
$$;

-- The weeks the spam-rate form offers, newest first: exactly those postmaster_entry_save accepts today (the account's zone).
create function public.postmaster_weeks(p_client_id bigint) returns setof date
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date;
begin
  perform private.require_client_access(p_client_id);
  perform private.require_own_account(p_client_id);
  select (now() at time zone c.timezone)::date into v_today from public.clients c where c.id = p_client_id;
  return query select d::date from generate_series(v_today - 62, v_today - 7, interval '1 day') d
               where private.postmaster_week_ok(d::date, v_today) order by 1 desc;
end;
$$;

-- Google's spam rate for a week that has ended (the Monday it starts, in the account's zone), within the last 8 weeks: a number from 0 to 100
-- (a percentage), or null when Google shows none. Entered again, the week's number is replaced.
create function public.postmaster_entry_save(p_client_id bigint, p_domain_id bigint, p_week_start date, p_rate numeric) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_today date;
begin
  perform private.require_client_access(p_client_id);
  perform private.require_own_account(p_client_id);
  select (now() at time zone c.timezone)::date into v_today from public.clients c where c.id = p_client_id;
  if not private.postmaster_week_ok(p_week_start, v_today) or p_rate < 0 or p_rate > 100
     or not exists (select 1 from public.sender_domains d where d.client_id = p_client_id and d.id = p_domain_id) then
    raise exception 'Enter Google''s spam rate for a week that has ended, within the last 8 weeks.' using errcode = 'OB042';
  end if;
  insert into public.postmaster_entries as e (client_id, domain_id, week_start, rate, recorded_by)
  values (p_client_id, p_domain_id, p_week_start, p_rate, (select auth.uid()))
  on conflict on constraint postmaster_entries_week_key do update set rate = excluded.rate, recorded_by = excluded.recorded_by;
  perform private.audit(k.agency_id, k.id, 'outreach.spam_rate_saved', 'sender_domain', p_domain_id::text, null,
                        jsonb_build_object('week_start', p_week_start, 'rate', p_rate), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- Resume: a person ends a mailbox's pause (spec: "A pause names its reason and needs a person to resume"). Its signals count from now, so the
-- reads that paused it do not pause it again. Owners and admins.
create function public.sender_mailbox_resume(p_client_id bigint, p_mailbox_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text;
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  select b.paused_reason into v_reason from public.sender_mailboxes b where b.client_id = p_client_id and b.id = p_mailbox_id for update;
  if not found then
    raise exception 'mailbox not found' using errcode = '42501';
  end if;
  if v_reason is null then -- fix round 1 (EN463 D14): only a paused mailbox (its signals would be wiped for nothing)
    raise exception 'This mailbox is not paused.' using errcode = 'OB045';
  end if;
  -- a gate_stop pause is refused by the pause trigger (OB046, fix round 2, EN465 N2): only an owner's Keep lifts it
  update public.sender_mailboxes b set paused_reason = null, resumed_at = now() where b.client_id = p_client_id and b.id = p_mailbox_id;
  perform private.audit(k.agency_id, k.id, 'outreach.mailbox_resumed', 'sender_mailbox', p_mailbox_id::text, jsonb_build_object('paused_reason', v_reason), null,
                        (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- The person-time rate (EN417): cents an hour, 0 to 100,000. Owners and admins.
create function public.outreach_rate_set(p_client_id bigint, p_cents int) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  if p_cents is null or p_cents < 0 or p_cents > 100000 then
    raise exception 'cents from 0 to 100000' using errcode = '22023';
  end if;
  insert into public.messaging_settings as m (client_id, rate_cents_per_hour) values (p_client_id, p_cents)
  on conflict (client_id) do update set rate_cents_per_hour = excluded.rate_cents_per_hour;
  perform private.audit(k.agency_id, k.id, 'outreach.rate_set', 'client', k.id::text, null, jsonb_build_object('rate_cents_per_hour', p_cents), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- ---------------------------------------------------------------- moving a paused mailbox's leads (Screen decision 12)

-- A lead that can move off its mailbox: emailed already (contacted), its run still live, and no reply from its contact.
create function private.outbound_lead_movable(l public.outbound_leads) returns boolean
language sql stable set search_path = ''
as $$
  select l.state = 'contacted' and l.contact_id is not null
     and private.outbound_lead_live(l.client_id, l.run_id, l.contact_id)
     and not exists (select 1 from public.messages r where r.client_id = l.client_id and r.contact_id = l.contact_id and r.direction = 'in');
$$;

-- Fix round 1 (EN463 D11): a mailbox's room today under its own cap: cap_today (at most 25) less what it sent today (the caps' count) and
-- what was released to it and has not gone yet (as the release counts). Move and Sending today read it.
create function private.outreach_mailbox_room(p_mailbox bigint, p_at timestamptz) returns int
language sql stable set search_path = ''
as $$
  select least(b.cap_today, 25)
         - (select count(*) from public.messages m where m.client_id = b.client_id and m.mailbox_id = b.id and m.purpose = 'outreach' and m.direction = 'out'
            and m.status in ('sending', 'sent', 'delivered', 'unknown', 'demo') and m.created_at >= private.outreach_day(b.client_id, p_at))::int
         - (select count(*) from public.outbound_leads x where x.client_id = b.client_id and x.mailbox_id = b.id and x.state = 'approved' and x.released_at is not null
            and (x.released_at >= private.outreach_day(b.client_id, p_at) or private.outbound_lead_live(x.client_id, x.run_id, x.contact_id)))::int
  from public.sender_mailboxes b where b.id = p_mailbox;
$$;

-- Moves the waiting leads of a paused or unreadable mailbox (p_lead_ids, or every one that can move when null) to p_to: connected, readable,
-- not paused or slowed, on the same domain, with room today for every lead (its cap, less what it sent today and what was released to it and
-- has not gone yet, as the release counts). Each moved lead's run that waits on an email written for the old mailbox (an approval or a send
-- of an engine draft that never went) goes back to that draft's step as a new visit, due now: the next email is written from the new mailbox,
-- with followup_colleague (spec "Deliverability plan"). A run the engine holds this moment keeps its place. Owners and admins.
create function public.outbound_leads_move(p_client_id bigint, p_from bigint, p_to bigint, p_lead_ids bigint[]) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c_went constant text[] := array['sending', 'sent', 'delivered', 'undelivered', 'unknown', 'demo'];
  v_from public.sender_mailboxes;
  v_to public.sender_mailboxes;
  v_ids bigint[];
  v_move bigint[] := '{}';
  v_rewind bigint[] := '{}';
  v_not jsonb := '[]'::jsonb;
  r record;
  e public.enrollments;
  d record;
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  select * into v_from from public.sender_mailboxes b where b.client_id = p_client_id and b.id = p_from;
  if v_from.id is null or (v_from.paused_reason is null and v_from.readable) then
    raise exception 'Only the waiting leads of a paused or unreadable mailbox move.' using errcode = 'OB044';
  end if;
  select * into v_to from public.sender_mailboxes b where b.client_id = p_client_id and b.id = p_to for update;
  if v_to.id is null or v_to.id = v_from.id or v_to.domain_id <> v_from.domain_id or v_to.status <> 'connected' or not v_to.readable
     or v_to.paused_reason is not null or coalesce(v_to.slowed_until > now(), false) then
    raise exception 'Leads move only to a healthy mailbox on the same domain.' using errcode = 'OB043';
  end if;
  v_ids := array(select l.id from public.outbound_leads l
                 where l.client_id = p_client_id and l.mailbox_id = p_from and (p_lead_ids is null or l.id = any (p_lead_ids)) and private.outbound_lead_movable(l)
                 order by l.id for update);
  if p_lead_ids is not null and cardinality(v_ids) <> (select count(distinct x) from unnest(p_lead_ids) x) then
    raise exception 'Only the waiting leads of a paused or unreadable mailbox move.' using errcode = 'OB044';
  end if;
  -- each lead's live run: moved when it waits between steps or on an email that can be written again; not moved (fix round 1, EN463 D4)
  -- when it is paused, or the engine holds it this moment or has begun its step (it would keep a draft written for the old mailbox)
  for r in
    select l.id as lead_id, coalesce(k.name, '') as business,
           (select x.id from public.enrollments x where x.client_id = l.client_id and x.workflow_id = o.workflow_id and x.contact_id = l.contact_id
              and x.status in ('active', 'paused') and not x.test order by x.id desc limit 1) as run_id
    from public.outbound_leads l
    join public.outbound_runs o on o.client_id = l.client_id and o.id = l.run_id
    left join public.companies k on k.client_id = l.client_id and k.id = l.company_id
    where l.id = any (v_ids) order by l.id
  loop
    select * into e from public.enrollments x where x.id = r.run_id for update skip locked;
    if e.id is null or (e.locked_until is not null and e.locked_until > now())
       or exists (select 1 from public.step_runs x where x.enrollment_id = e.id and x.node_id = e.node_id and x.visit_no = e.visit_no and x.status = 'started') then
      v_not := v_not || jsonb_build_array(jsonb_build_object('lead_id', r.lead_id, 'business', r.business, 'why', 'busy'));
      continue;
    end if;
    if e.status = 'paused' then
      v_not := v_not || jsonb_build_array(jsonb_build_object('lead_id', r.lead_id, 'business', r.business, 'why', 'paused'));
      continue;
    end if;
    v_move := v_move || r.lead_id;
    select c.id, c.node_id,
           exists (select 1 from public.messages m where m.client_id = c.client_id and m.check_id = c.id and (m.status = any (c_went) or m.bounced_at is not null)) as sent
    into d
    from public.outreach_checks c where c.client_id = e.client_id and c.enrollment_id = e.id and c.kind = 'draft' order by c.visit_no desc, c.revision desc limit 1;
    if d.id is not null and e.node_id <> d.node_id and not d.sent then
      v_rewind := v_rewind || e.id;
    end if;
  end loop;
  perform private.outreach_caps_lock(p_client_id, now());
  if cardinality(v_move) > private.outreach_mailbox_room(p_to, now()) then
    raise exception 'Leads move only to a healthy mailbox on the same domain.' using errcode = 'OB043';
  end if;
  if cardinality(v_move) > 0 then
    update public.outbound_leads l set mailbox_id = p_to where l.id = any (v_move);
    -- each run that waits on an email written for the old mailbox goes back to that draft's step, a new visit, due now
    for r in select x.id, (select c.node_id from public.outreach_checks c where c.client_id = x.client_id and c.enrollment_id = x.id and c.kind = 'draft'
                            order by c.visit_no desc, c.revision desc limit 1) as draft_node
             from public.enrollments x where x.id = any (v_rewind)
    loop
      update public.enrollments x
      set node_id = r.draft_node, visit_no = x.visit_no + 1, attempt = 0, first_failed_at = null, error_code = null, locked_until = null, next_run_at = now(),
          wait = '{}'::jsonb
      where x.id = r.id;
      perform private.engine_history(r.id, 'moved', 'MAILBOX_MOVED', (select auth.uid()), jsonb_build_object('mailbox_id', p_to));
    end loop;
    perform private.audit(k.agency_id, k.id, 'outreach.leads_moved', 'sender_mailbox', p_from::text, null,
                          jsonb_build_object('to', p_to, 'leads', cardinality(v_move), 'not_moved', jsonb_array_length(v_not)), (select auth.uid()))
    from public.clients k where k.id = p_client_id;
  end if;
  return jsonb_build_object('moved', cardinality(v_move), 'not_moved', v_not);
end;
$$;

-- ---------------------------------------------------------------- Sending today (spec "Today's sends")

-- Per mailbox of the account: what it sent today (the caps' count, the account's day), its room today (fix round 1, EN463 D11: Move's
-- rule), its leads' held runs by reason (the hold, the earliest time it lifts, and the earliest time one ends: EN463 D6, the job's own
-- outreach_hold_ends), the earliest time one of them is tried again, and its leads that can move (while it is paused or unreadable).
-- Members who reach Trifecta's own account (OB001 for any other: the page is its own only).
create function public.outreach_sending_today(p_client_id bigint)
returns table (mailbox_id bigint, sent_today int, room int, held jsonb, next_at timestamptz, movable jsonb, seed_required boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_day timestamptz;
begin
  perform private.require_client_access(p_client_id);
  perform private.require_own_account(p_client_id);
  v_day := private.outreach_day(p_client_id, now());
  return query
  select b.id,
         (select count(*)::int from public.messages m where m.client_id = b.client_id and m.mailbox_id = b.id and m.purpose = 'outreach' and m.direction = 'out'
          and m.status in ('sending', 'sent', 'delivered', 'unknown', 'demo') and m.created_at >= v_day),
         greatest(private.outreach_mailbox_room(b.id, now()), 0),
         (select coalesce(jsonb_agg(jsonb_build_object('code', h.code, 'n', h.n, 'until', h.until, 'ends', h.ends) order by h.n desc, h.code), '[]'::jsonb)
          from (select e.error_code as code, count(*) as n, min(e.next_run_at) as until, min(private.outreach_hold_ends(e.client_id, e.id, l.mailbox_id)) as ends
                from public.outbound_leads l
                join public.outbound_runs o on o.client_id = l.client_id and o.id = l.run_id
                join public.enrollments e on e.client_id = l.client_id and e.workflow_id = o.workflow_id and e.contact_id = l.contact_id
                where l.client_id = b.client_id and l.mailbox_id = b.id and l.state in ('approved', 'contacted')
                  and e.status = 'active' and e.error_code is not null and not e.test
                group by e.error_code) h),
         (select min(e.next_run_at)
          from public.outbound_leads l
          join public.outbound_runs o on o.client_id = l.client_id and o.id = l.run_id
          join public.enrollments e on e.client_id = l.client_id and e.workflow_id = o.workflow_id and e.contact_id = l.contact_id
          where l.client_id = b.client_id and l.mailbox_id = b.id and l.state in ('approved', 'contacted')
            and e.status = 'active' and e.error_code is not null and not e.test),
         (select coalesce(jsonb_agg(jsonb_build_object('lead_id', l.id, 'business', coalesce(k.name, '')) order by l.id), '[]'::jsonb)
          from public.outbound_leads l left join public.companies k on k.client_id = l.client_id and k.id = l.company_id
          where l.client_id = b.client_id and l.mailbox_id = b.id and (b.paused_reason is not null or not b.readable) and private.outbound_lead_movable(l)),
         private.outreach_seed_required(b.client_id, b.domain_id, b.id)
  from public.sender_mailboxes b
  where b.client_id = p_client_id
  order by b.id;
end;
$$;

-- ---------------------------------------------------------------- the health job: read and write (EN428 C9, C32)

-- One mailbox's signals at p_at (spec "Thresholds as counts"), counted from its last resume: its sends (outreach emails that went or may have:
-- sent, delivered, undelivered, unknown; a bounce is recorded on the send, which stays one: fix round 1, EN463 D2; a daily or rate limit
-- never went, failed); hard bounces (bounce_code *_BOUNCED) in the
-- last 50; stop replies and unsubscribes in the last 100 (one per person: C226, the unsubscribe links of its own emails); spam or abuse
-- replies; replies of any kind since the oldest of its last 150 sends; the newest seed test; Google's spam rate for its domain (the newest
-- week, within 2 weeks); a warning from Google in any of the account's mailboxes; its domain's records failing.
create function private.mailbox_signals(p_box public.sender_mailboxes, p_at timestamptz) returns jsonb
language sql stable set search_path = ''
as $$
  with went as (
    select m.id, m.contact_id, m.created_at, coalesce(m.bounce_code ~ '_BOUNCED$', false) as bounced, row_number() over (order by m.created_at desc, m.id desc) as n
    from public.messages m
    where m.client_id = p_box.client_id and m.mailbox_id = p_box.id and m.purpose = 'outreach' and m.direction = 'out'
      and m.created_at <= p_at and m.created_at > coalesce(p_box.resumed_at, '-infinity')
      and m.status in ('sent', 'delivered', 'undelivered', 'unknown')
  ),
  win as (select min(w.created_at) filter (where w.n <= 100) as since100, min(w.created_at) filter (where w.n <= 150) as since150 from went w),
  inbound as (
    select r.contact_id, r.reply_label, r.created_at from public.messages r
    where r.client_id = p_box.client_id and r.mailbox_id = p_box.id and r.direction = 'in'
      and r.created_at <= p_at and r.created_at > coalesce(p_box.resumed_at, '-infinity')
  )
  select jsonb_build_object(
    'sends', (select count(*) from went),
    'bounces', (select count(*) from went w where w.n <= 50 and w.bounced),
    'stops', (select count(distinct s.contact_id) from (
                select w.contact_id from went w join private.outreach_links k on k.client_id = p_box.client_id and k.message_id = w.id
                where w.n <= 100 and k.unsubscribed_at <= p_at
                union all
                select i.contact_id from inbound i, win where i.reply_label = 'stop' and i.created_at >= win.since100
                  and i.contact_id in (select w.contact_id from went w where w.n <= 100)) s),
    'spam_replies', (select count(*) from inbound i where i.reply_label = 'spam'),
    'sends150', (select count(*) from went w where w.n <= 150),
    'replies150', (select count(*) from inbound i, win where i.created_at >= win.since150),
    'seed', (select jsonb_build_object('sent_at', s.sent_at, 'spam', s.spam, 'major_spam', s.major_spam, 'passed', s.passed) from public.seed_tests s
             where s.client_id = p_box.client_id and s.mailbox_id = p_box.id and s.sent_at <= p_at and s.sent_at > coalesce(p_box.resumed_at, '-infinity')
             order by s.sent_at desc, s.id desc limit 1),
    'spam_rate', (select e.rate from public.postmaster_entries e
                  where e.client_id = p_box.client_id and e.domain_id = p_box.domain_id and e.week_start >= (p_at at time zone 'UTC')::date - 14
                    and e.updated_at <= p_at and e.updated_at > coalesce(p_box.resumed_at, '-infinity')
                  order by e.week_start desc limit 1),
    'google_warning', exists (select 1 from public.sender_mailboxes g where g.client_id = p_box.client_id and g.google_warning_at <= p_at
                              and g.google_warning_at > coalesce(p_box.resumed_at, '-infinity')),
    'dns_failing', exists (select 1 from public.sender_domains d where d.client_id = p_box.client_id and d.id = p_box.domain_id and d.status = 'failing'));
$$;

-- Fix round 1 (Ruling EN463 D3): a new seed test is required of a mailbox when gate 1 of its domain failed on a spam signal (a spam or abuse
-- reply, Google's spam rate at 0.10% or more, a Gmail or Microsoft seed in Spam) and no seed test of the mailbox passed since that failure.
-- The health read (the ramp holds for it) and Sending today (its seed test is due) read this one rule.
create function private.outreach_seed_required(p_client bigint, p_domain bigint, p_mailbox bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.outreach_gates g
                 where g.client_id = p_client and g.domain_id = p_domain and g.gate = 1 and g.result = 'fail'
                   and (coalesce((g.counts ->> 'spam_replies')::int, 0) > 0 or coalesce((g.counts ->> 'spam_rate')::numeric, 0) >= 0.1
                        or coalesce((g.counts ->> 'major_seed_spam')::int, 0) > 0)
                   and not exists (select 1 from public.seed_tests s where s.client_id = p_client and s.mailbox_id = p_mailbox and s.passed and s.sent_at > g.decided_at));
$$;

-- The health job's read (service role): every connected outreach mailbox of Trifecta's own account (never one in Deleted), or of p_client_id,
-- with its domain, its state and its signals at p_at, and whether a gate of its domain failed (the ramp holds until an owner chooses).
create function public.outreach_health_read(p_at timestamptz, p_client_id bigint default null)
returns table (client_id bigint, mailbox_id bigint, domain_id bigint, domain text, zone text, connected_at timestamptz, readable boolean, paused boolean,
               paused_kind text, ramp_cap smallint, ramp_at timestamptz, slowed_until timestamptz, slowed_reason text, health_checked_at timestamptz,
               gate_failed boolean, seed_required boolean, signals jsonb, read_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select b.client_id, b.id, b.domain_id, d.domain, c.timezone, b.connected_at, b.readable, b.paused_reason is not null, b.paused_kind, b.ramp_cap, b.ramp_at,
         b.slowed_until, b.slowed_reason, b.health_checked_at,
         -- a gate of its domain failed and was not passed since: gate 2's, or gate 1's before a round of it passed (fix round 1, EN463 D3)
         exists (select 1 from public.outreach_gates g where g.client_id = b.client_id and g.domain_id = b.domain_id and g.result = 'fail' and g.gate = 2)
         or (exists (select 1 from public.outreach_gates g where g.client_id = b.client_id and g.domain_id = b.domain_id and g.result = 'fail' and g.gate = 1)
             and not exists (select 1 from public.outreach_gates g where g.client_id = b.client_id and g.domain_id = b.domain_id and g.result = 'pass' and g.gate = 1)),
         -- gate 1 failed on a spam signal and no seed test of this mailbox passed since (EN463 D3: a new seed test is required)
         private.outreach_seed_required(b.client_id, b.domain_id, b.id),
         private.mailbox_signals(b, p_at), now()
  from public.sender_mailboxes b
  join public.sender_domains d on d.client_id = b.client_id and d.id = b.domain_id
  join public.clients c on c.id = b.client_id
  where b.status = 'connected' and c.deleted_at is null and private.is_trifecta_account(b.client_id) and (p_client_id is null or b.client_id = p_client_id)
  order by b.client_id, b.id;
$$;

-- The health job's write for one mailbox (service role, through scopedDb): cap_today (the ramp, halved while slowed, 0 while paused; at most
-- 25), the ramp, the slow, the signals it read; a pause ({kind, reason}) keeps the first reason while one stands; clear lifts only a pause of
-- the domain's records (every other needs a person's Resume). A Google warning also lowers the account and its runs from automatic to by hand
-- (spec "Deliverability plan": the runs fall back to by hand). Never send_gate (EN428 C32).
create function public.sender_health_apply(p_client_id bigint, p_mailbox_id bigint, p_health jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v public.sender_mailboxes;
  v_pause jsonb := p_health -> 'pause';
  v_clear boolean;
  v_new boolean;
begin
  select * into v from public.sender_mailboxes b where b.client_id = p_client_id and b.id = p_mailbox_id for update;
  if not found then
    raise exception 'mailbox not found' using errcode = '42501';
  end if;
  if jsonb_typeof(p_health) is distinct from 'object' or (v_pause is not null and jsonb_typeof(v_pause) not in ('object', 'null')) then
    raise exception 'not a health write' using errcode = '22023';
  end if;
  -- fix round 1 (EN463 D10): a write read before a person's Resume is not this mailbox's any more; the next run reads it again
  if v.resumed_at > (p_health ->> 'read_at')::timestamptz then
    return false;
  end if;
  v_clear := v.paused_kind = 'dns' and coalesce((p_health ->> 'clear')::boolean, false);
  -- a pause the signals call for, when none stands or this write lifts a records pause (fix round 1, EN463 D1: it hands over at once)
  v_new := jsonb_typeof(v_pause) = 'object' and (v.paused_reason is null or v_clear);
  update public.sender_mailboxes b
  set cap_today = (p_health ->> 'cap_today')::smallint,
      ramp_cap = (p_health ->> 'ramp_cap')::smallint,
      ramp_at = (p_health ->> 'ramp_at')::timestamptz,
      ramp_held = p_health ->> 'ramp_held',
      slowed_until = (p_health ->> 'slowed_until')::timestamptz,
      slowed_reason = p_health ->> 'slowed_reason',
      signals = p_health -> 'signals',
      health_checked_at = now(),
      paused_reason = case when v_new then v_pause ->> 'reason' when v_clear then null else v.paused_reason end,
      paused_kind = case when v_new then v_pause ->> 'kind' when v_clear then null else v.paused_kind end
  where b.id = v.id;
  return true;
end;
$$;

-- Fix round 1 (EN463 D8): a Google warning in any of the account's mailboxes lowers the account and its runs from automatic to by hand, once
-- per warning (the newest handled is kept), audited, whatever the mailboxes' state (a pause or a Resume never loses it). Service role.
create function public.outreach_warning_fallback(p_client_id bigint) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_at timestamptz;
begin
  select max(b.google_warning_at) into v_at from public.sender_mailboxes b where b.client_id = p_client_id;
  if v_at is null or v_at <= coalesce((select m.google_warning_handled_at from public.messaging_settings m where m.client_id = p_client_id), '-infinity') then
    return false;
  end if;
  insert into public.messaging_settings as m (client_id, google_warning_handled_at) values (p_client_id, v_at)
  on conflict (client_id) do update set google_warning_handled_at = excluded.google_warning_handled_at;
  update public.messaging_settings m set outreach_email_mode = 'by_hand' where m.client_id = p_client_id and m.outreach_email_mode = 'automatic';
  update public.outbound_runs r set email_mode = 'by_hand' where r.client_id = p_client_id and r.email_mode = 'automatic';
  perform private.audit(k.agency_id, k.id, 'outreach.mode_lowered', 'client', k.id::text, null, jsonb_build_object('reason', 'google_warning', 'warning_at', v_at), null)
  from public.clients k where k.id = p_client_id;
  return true;
end;
$$;

-- Fix round 1 (EN463 D5, D6): when a held run ends: 5 business days (the account's zone) after the later of its first held line since its
-- last other line and its mailbox's Resume. The job ends runs by it; Sending today and Waiting for Send show it. Null when it is not held.
create function private.outreach_hold_ends(p_client bigint, p_enrollment bigint, p_mailbox bigint) returns timestamptz
language sql stable set search_path = ''
as $$
  select private.add_business_days(greatest(h.since, b.resumed_at), 5, c.timezone)
  from public.clients c
  cross join lateral (
    select min(ev.created_at) as since from public.enrollment_events ev
    where ev.client_id = p_client and ev.enrollment_id = p_enrollment and ev.kind = 'held'
      and ev.created_at > coalesce((select max(x.created_at) from public.enrollment_events x
                                    where x.client_id = p_client and x.enrollment_id = p_enrollment and x.kind <> 'held'), '-infinity')) h
  left join public.sender_mailboxes b on b.client_id = p_client and b.id = p_mailbox
  where c.id = p_client and h.since is not null;
$$;

-- C226: a prospecting step held more than 5 business days (in the account's zone) on any hold ends: its run exits HELD_TOO_LONG and its lead
-- (approved or contacted) ends with the hold in its reason (held_too_long:<code>). The hold's start is the run's first held line since its
-- last other line (the step it reached, a move). Never a run the engine holds this moment or with a send begun. Service role (the health job).
create function public.outbound_held_end(p_at timestamptz) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_count int := 0;
begin
  for r in
    select e.id, e.error_code, l.id as lead_id, private.outreach_hold_ends(e.client_id, e.id, l.mailbox_id) as ends
    from public.outbound_runs o
    join public.clients c on c.id = o.client_id and c.deleted_at is null
    join public.enrollments e on e.client_id = o.client_id and e.workflow_id = o.workflow_id and e.status = 'active' and e.error_code is not null and not e.test
    join public.outbound_leads l on l.client_id = o.client_id and l.run_id = o.id and l.contact_id = e.contact_id and l.state in ('approved', 'contacted')
    where o.kind = 'prospecting' and private.is_trifecta_account(o.client_id)
      and private.outreach_hold_ends(e.client_id, e.id, l.mailbox_id) <= p_at
      and (e.locked_until is null or e.locked_until < now())
      and not exists (select 1 from public.step_runs x where x.enrollment_id = e.id and x.node_id = e.node_id and x.visit_no = e.visit_no and x.status = 'started')
    for update of e skip locked
  loop
    update public.enrollments x set status = 'exited', error_code = 'HELD_TOO_LONG', ended_at = now(), locked_until = null where x.id = r.id;
    perform private.engine_history(r.id, 'exited', 'HELD_TOO_LONG', null, jsonb_build_object('held', r.error_code, 'ends', r.ends));
    update public.outbound_leads l set state = 'ended', reason = 'held_too_long:' || left(lower(r.error_code), 40) where l.id = r.lead_id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------- address sources stopped for bounces (EN463 D3; EN465 N1)

-- Stops an address source of the account: once (a later stop of a standing one changes nothing), and again after a lift. True when it
-- stopped now.
create function private.outreach_source_stop(p_client bigint, p_source text, p_reason text, p_domain bigint, p_counts jsonb) returns boolean
language plpgsql set search_path = ''
as $$
begin
  insert into public.outreach_source_stops as s (client_id, address_source, reason, domain_id, counts)
  values (p_client, coalesce(p_source, 'unknown'), p_reason, p_domain, coalesce(p_counts, '{}'::jsonb))
  on conflict on constraint outreach_source_stops_key do update
    set reason = excluded.reason, domain_id = excluded.domain_id, counts = excluded.counts, stopped_at = now(), lifted_at = null, lifted_by = null
    where s.lifted_at is not null;
  return found;
end;
$$;

-- The standing rule (spec "Thresholds as counts", hard bounces: more than 10 of 200 stops that address source), each health run: per outreach
-- domain of Trifecta's own account, its last 200 sends; a source with more than 10 hard bounces among them stops (fix round 2, EN465 N1:
-- of a lifted source, only its sends after the lift count). Service role. Answers how many stopped now.
create function public.outreach_source_stops_apply(p_at timestamptz) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_count int := 0;
begin
  for r in
    with went as (
      select b.client_id, b.domain_id, coalesce(m.address_source, 'unknown') as src,
             coalesce(m.bounce_code ~ '_BOUNCED$', false) and m.created_at > coalesce(s.lifted_at, '-infinity') as bounced,
             row_number() over (partition by b.client_id, b.domain_id order by m.created_at desc, m.id desc) as n
      from public.messages m join public.sender_mailboxes b on b.client_id = m.client_id and b.id = m.mailbox_id
      join public.clients c on c.id = m.client_id and c.deleted_at is null
      left join public.outreach_source_stops s on s.client_id = m.client_id and s.address_source = coalesce(m.address_source, 'unknown')
      where m.purpose = 'outreach' and m.direction = 'out' and m.created_at <= p_at and m.status in ('sent', 'delivered', 'undelivered', 'unknown')
        and private.is_trifecta_account(m.client_id))
    select w.client_id, w.domain_id, w.src, count(*) filter (where w.bounced) as bounces
    from went w where w.n <= 200 group by 1, 2, 3 having count(*) filter (where w.bounced) > 10
  loop
    if private.outreach_source_stop(r.client_id, r.src, 'bounces', r.domain_id, jsonb_build_object('bounces', r.bounces, 'of', 200)) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- Fix round 2 (EN465 N1): an owner or admin lifts a stopped address source on Sending today, once its cause is fixed; its leads are
-- released again from the next window, and the standing rule counts only its sends after the lift. Audited.
create function public.outreach_source_lift(p_client_id bigint, p_source text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_source_stops;
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  update public.outreach_source_stops s set lifted_at = now(), lifted_by = (select auth.uid())
  where s.client_id = p_client_id and s.address_source = p_source and s.lifted_at is null
  returning * into v;
  if v.id is null then
    raise exception 'This address source is not stopped.' using errcode = 'OB047';
  end if;
  perform private.audit(k.agency_id, k.id, 'outreach.source_lifted', 'outreach_source_stop', v.id::text,
                        jsonb_build_object('address_source', v.address_source, 'reason', v.reason, 'stopped_at', v.stopped_at, 'counts', v.counts), null,
                        (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- ---------------------------------------------------------------- the gates job: read and write (EN417, EN420; EN428 C22)

-- Fix round 1 (EN463 D3): gate 1's counts over a round's 200 sends: the domain's first 200 sends after p_from (round 1: from the start; round
-- 2: after round 1 failed): hard bounces by address source, spam or abuse replies from those leads, Google's spam rate, Gmail or Microsoft
-- seeds in Spam in each mailbox's newest seed test, and when the 200th went (last_at; the job judges 2 business days after it, Q5).
create function private.gate1_counts(p_client bigint, p_domain bigint, p_from timestamptz, p_at timestamptz) returns jsonb
language sql stable set search_path = ''
as $$
  with r as (
    select m.contact_id, m.created_at, m.address_source, coalesce(m.bounce_code ~ '_BOUNCED$', false) as bounced
    from public.messages m join public.sender_mailboxes b on b.client_id = m.client_id and b.id = m.mailbox_id
    where m.client_id = p_client and b.domain_id = p_domain and m.purpose = 'outreach' and m.direction = 'out'
      and m.status in ('sent', 'delivered', 'undelivered', 'unknown') and m.created_at <= p_at and m.created_at > coalesce(p_from, '-infinity')
    order by m.created_at, m.id
    limit 200)
  select jsonb_build_object(
    'sends', (select count(*) from r),
    'last_at', (select case when count(*) >= 200 then max(r.created_at) end from r),
    'bounces', (select coalesce(jsonb_object_agg(s.src, s.n), '{}'::jsonb)
                from (select coalesce(r.address_source, 'unknown') as src, count(*) as n from r where r.bounced group by 1) s),
    'spam_replies', (select count(*) from public.messages x join public.sender_mailboxes b on b.client_id = x.client_id and b.id = x.mailbox_id
                     where x.client_id = p_client and b.domain_id = p_domain and x.direction = 'in' and x.reply_label = 'spam' and x.created_at <= p_at
                       and x.contact_id in (select r.contact_id from r)),
    'spam_rate', (select e.rate from public.postmaster_entries e where e.client_id = p_client and e.domain_id = p_domain
                  and e.week_start >= (p_at at time zone 'UTC')::date - 14 and e.updated_at <= p_at order by e.week_start desc limit 1),
    'major_seed_spam', (select coalesce(sum(s.major_spam), 0) from public.sender_mailboxes b
                        cross join lateral (select t.major_spam from public.seed_tests t where t.client_id = b.client_id and t.mailbox_id = b.id
                                            and t.sent_at <= p_at order by t.sent_at desc, t.id desc limit 1) s
                        where b.client_id = p_client and b.domain_id = p_domain));
$$;

-- Per outreach domain of Trifecta's own account (service role): its sends so far (as the health signals count them); gate 1's counts over its
-- first 200 sends (hard bounces by address source, spam or abuse replies from those leads, Google's spam rate, Gmail or Microsoft seeds in Spam
-- in each mailbox's newest seed test); gate 2's cohort, the leads behind its first 1,000 sends: each one's last step or stop (null while its
-- sequence runs: the newest of its outreach sends and its prospecting runs' ends), a positive reply (interested, wants a time, a question),
-- a booked call (an appointment made after its first outreach email, not cancelled); and the gates already decided.
create function public.outreach_gates_read(p_at timestamptz)
returns table (client_id bigint, domain_id bigint, zone text, sends int, gate1_round int, gate1 jsonb, cohort jsonb, decided int[], checked_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  with d as (
    select d.client_id, d.id, c.timezone, d.gate_stopped_at is not null or d.retired_at is not null as stopped,
           (select count(*)::int from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 1 and g.result = 'fail') as fails,
           exists (select 1 from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 1 and g.result = 'pass') as passed,
           (select max(g.decided_at) from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 1 and g.result = 'fail') as failed_at
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where c.deleted_at is null and private.is_trifecta_account(d.client_id)),
  went as (
    select b.domain_id, m.client_id, m.contact_id, m.created_at,
           row_number() over (partition by b.domain_id order by m.created_at, m.id) as n
    from public.messages m join public.sender_mailboxes b on b.client_id = m.client_id and b.id = m.mailbox_id
    where m.client_id in (select d.client_id from d) and m.purpose = 'outreach' and m.direction = 'out' and m.created_at <= p_at
      and m.status in ('sent', 'delivered', 'undelivered', 'unknown'))
  select d.client_id, d.id, d.timezone,
    (select count(*)::int from went w where w.domain_id = d.id),
    -- gate 1's round to judge: 1, then one more after each failure (EN463 D3), counted after the newest failure; none once a round passed,
    -- or while gate 1 stopped the domain or an owner retired it (EN465 N3: an owner's Keep starts the next round)
    case when d.passed or d.stopped then null else d.fails + 1 end,
    private.gate1_counts(d.client_id, d.id, case when not d.passed then d.failed_at end, p_at),
    (select coalesce(jsonb_agg(jsonb_build_object('contact_id', k.contact_id, 'last_at', k.last_at, 'positive', k.positive, 'booked', k.booked)
                               order by k.contact_id), '[]'::jsonb)
     from (select w.contact_id,
                  case when exists (select 1 from public.enrollments e join public.outbound_runs o on o.client_id = e.client_id and o.workflow_id = e.workflow_id
                                    where e.client_id = d.client_id and e.contact_id = w.contact_id and o.kind = 'prospecting' and e.status in ('active', 'paused') and not e.test)
                       then null
                       else greatest((select max(m.created_at) from public.messages m where m.client_id = d.client_id and m.contact_id = w.contact_id
                                      and m.purpose = 'outreach' and m.direction = 'out' and m.created_at <= p_at
                                      and m.status in ('sent', 'delivered', 'undelivered', 'unknown')),
                                     (select max(e.ended_at) from public.enrollments e join public.outbound_runs o on o.client_id = e.client_id and o.workflow_id = e.workflow_id
                                      where e.client_id = d.client_id and e.contact_id = w.contact_id and o.kind = 'prospecting' and not e.test
                                        and e.status in ('completed', 'exited', 'failed')))
                  end as last_at,
                  exists (select 1 from public.messages r where r.client_id = d.client_id and r.contact_id = w.contact_id and r.direction = 'in'
                          and r.reply_label in ('interested', 'wants_time', 'question') and r.created_at <= p_at) as positive,
                  exists (select 1 from public.appointments a where a.client_id = d.client_id and a.contact_id = w.contact_id and a.status <> 'cancelled'
                          and a.created_at <= p_at and a.created_at >= w.first_at) as booked
           from (select x.contact_id, min(x.created_at) as first_at from went x where x.domain_id = d.id and x.n <= 1000 and x.contact_id is not null
                 group by x.contact_id) w) k),
    array_remove(array[case when d.passed or d.stopped then 1 end,
                       (select 2 from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 2 and g.decided_at is not null limit 1)], null),
    (select min(g.checked_at) from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.decided_at is null)
  from d
  order by d.client_id, d.id;
$$;

-- The gates job's write for one domain and gate (service role, through scopedDb): pending with its counts, or pass or fail with when; a decided
-- gate never changes.
create function public.outreach_gate_apply(p_client_id bigint, p_domain_id bigint, p_gate smallint, p_round smallint, p_result text, p_counts jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_src record;
begin
  if exists (select 1 from public.outreach_gates g where g.client_id = p_client_id and g.domain_id = p_domain_id and g.gate = p_gate and g.round = p_round
             and g.decided_at is not null) then
    return; -- a decided gate never changes
  end if;
  insert into public.outreach_gates as g (client_id, domain_id, gate, round, result, counts, checked_at, decided_at)
  values (p_client_id, p_domain_id, p_gate, p_round, p_result, coalesce(p_counts, '{}'::jsonb), now(), case when p_result in ('pass', 'fail') then now() end)
  on conflict on constraint outreach_gates_key do update
    set result = excluded.result, counts = excluded.counts, checked_at = excluded.checked_at, decided_at = excluded.decided_at
    where g.decided_at is null;
  -- fix round 1 (EN463 D3): gate 1's failure acts. A source above 10 hard bounces of the round's 200 stops (until an owner or admin lifts it,
  -- EN465 N1); the ramp holds (outreach_health_read); a spam signal asks a new seed test (likewise); a second failure (and one after an
  -- owner kept the domain) stops prospecting email on the domain (EN465 N2): the domain is marked, whatever its mailboxes' state, every
  -- mailbox on it takes the gate_stop pause in place of any other, and Health asks an owner to decide within 14 days.
  if p_gate = 1 and p_result = 'fail' then
    for v_src in select e.key as src, e.value::int as n from jsonb_each_text(coalesce(p_counts -> 'bounces', '{}'::jsonb)) e where e.value::int > 10 loop
      perform private.outreach_source_stop(p_client_id, v_src.src, 'gate_1', p_domain_id, jsonb_build_object('bounces', v_src.n, 'of', 200));
    end loop;
    if p_round >= 2 then
      update public.sender_domains d set gate_stopped_at = now() where d.client_id = p_client_id and d.id = p_domain_id and d.retired_at is null;
      update public.sender_mailboxes b set paused_kind = 'gate_stop' -- the pause trigger writes its words
      where b.client_id = p_client_id and b.domain_id = p_domain_id and b.paused_kind is distinct from 'gate_stop';
    end if;
  end if;
exception when foreign_key_violation then
  raise exception 'domain not found' using errcode = '42501';
end;
$$;

-- ---------------------------------------------------------------- an owner's decision on a domain gate 1 stopped (fix round 2, EN465 N3 + R2)

-- Keep this domain: gate_stop lifts from its mailboxes (their signals count from now, as after a Resume) and gate 1 is judged again on the
-- next 200 sends: a pass lets the ramp step up again; a failure stops the domain again, with a new decision date. Owners. Audited.
create function public.outreach_domain_keep(p_client_id bigint, p_domain_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_owner(p_client_id);
  perform private.require_own_account(p_client_id);
  update public.sender_domains d set gate_stopped_at = null
  where d.client_id = p_client_id and d.id = p_domain_id and d.gate_stopped_at is not null and d.retired_at is null;
  if not found then
    raise exception 'Only a domain gate 1 stopped, and not retired, is kept or retired.' using errcode = 'OB048';
  end if;
  update public.sender_mailboxes b set paused_reason = null, resumed_at = now()
  where b.client_id = p_client_id and b.domain_id = p_domain_id and b.paused_kind = 'gate_stop';
  perform private.audit(k.agency_id, k.id, 'outreach.domain_kept', 'sender_domain', p_domain_id::text, null,
                        jsonb_build_object('gate1_failures', (select count(*) from public.outreach_gates g where g.client_id = p_client_id and g.domain_id = p_domain_id
                                                              and g.gate = 1 and g.result = 'fail')), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- Retire this domain: prospecting email from it stays off for good (its mailboxes keep the gate_stop pause, with the retired words, and one
-- added later is paused too). Owners. Audited.
create function public.outreach_domain_retire(p_client_id bigint, p_domain_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_owner(p_client_id);
  perform private.require_own_account(p_client_id);
  update public.sender_domains d set retired_at = now()
  where d.client_id = p_client_id and d.id = p_domain_id and d.gate_stopped_at is not null and d.retired_at is null;
  if not found then
    raise exception 'Only a domain gate 1 stopped, and not retired, is kept or retired.' using errcode = 'OB048';
  end if;
  update public.sender_mailboxes b set paused_kind = 'gate_stop' -- the pause trigger writes the retired words
  where b.client_id = p_client_id and b.domain_id = p_domain_id;
  perform private.audit(k.agency_id, k.id, 'outreach.domain_retired', 'sender_domain', p_domain_id::text, null, null, (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- ---------------------------------------------------------------- Waiting for Send (newest body: 20261027064349_outreach_gate.sql)

-- As in 20261027064349_outreach_gate.sql, less an engine draft whose run went back to its draft step or that was written again (Task R6c-4).
drop function public.outbound_waiting(bigint);
create function public.outbound_waiting(p_client_id bigint)
returns table (check_id bigint, lead_id bigint, business text, step int, approved_by uuid, approved_at timestamptz, mailbox_id bigint,
               mailbox text, sent_by uuid, held text, held_until timestamptz, can_send boolean, failed text, paused text, ends_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  c_modes constant text[] := array['off', 'by_hand', 'automatic'];
begin
  perform private.require_client_access(p_client_id);
  return query
  select c.id, l.id, coalesce(k.name, ''), coalesce(c.step::int,
         (select (n #>> '{params,step}')::int from public.enrollments e2 join public.workflow_versions v on v.id = e2.version_id,
                 jsonb_path_query(v.definition, '$.** ? (@.id == $id)', jsonb_build_object('id', c.node_id)) n
          where e2.id = c.enrollment_id limit 1)),
         c.approved_by, c.approved_at, l.mailbox_id, b.address, c.sent_by, e.error_code, e.next_run_at,
         private.is_client_admin(p_client_id) or coalesce((select auth.uid()) = any (o.reviewers), false),
         (select coalesce(m.error_code, m.status) from public.messages m where m.client_id = c.client_id and m.check_id = c.id order by m.id desc limit 1),
         b.paused_reason,
         -- Task R6c-4 fix round 1 (EN463 D6): when its held run ends (C226), as the job computes it
         case when e.error_code is not null then private.outreach_hold_ends(l.client_id, e.id, l.mailbox_id) end
  from public.outreach_checks c
  join public.outbound_leads l on l.client_id = c.client_id and l.id = c.lead_id
  join public.outbound_runs o on o.client_id = l.client_id and o.id = l.run_id
  left join public.companies k on k.client_id = l.client_id and k.id = l.company_id
  left join public.sender_mailboxes b on b.client_id = l.client_id and b.id = l.mailbox_id
  left join lateral (select x.id, x.error_code, x.next_run_at from public.enrollments x
                     where x.client_id = l.client_id and x.workflow_id = o.workflow_id and x.contact_id = l.contact_id and x.status = 'active'
                     order by x.id desc limit 1) e on true
  where c.client_id = p_client_id and c.kind = 'draft' and c.passed and c.approved_at is not null
    and not exists (select 1 from public.messages m where m.client_id = c.client_id and m.check_id = c.id
                    and m.status in ('sending', 'sent', 'delivered', 'unknown', 'demo'))
    and o.status = 'running' and l.state not in ('skipped', 'done', 'ended')
    and (c.step is null or l.released_at is not null)
    -- Task R6c-4: an engine draft whose run went back to its draft step (its lead moved to another mailbox), or was written again
    and (c.enrollment_id is null
         or not (exists (select 1 from public.enrollments x where x.client_id = c.client_id and x.id = c.enrollment_id and x.node_id = c.node_id
                         and x.visit_no > c.visit_no)
                 or exists (select 1 from public.outreach_checks n where n.client_id = c.client_id and n.enrollment_id = c.enrollment_id
                            and n.node_id = c.node_id and n.visit_no > c.visit_no)))
    and least(array_position(c_modes, coalesce((select s.outreach_email_mode from public.messaging_settings s where s.client_id = p_client_id), 'by_hand')),
              array_position(c_modes, o.email_mode)) = 2
  order by c.approved_at, c.id;
end;
$$;

-- ---------------------------------------------------------------- the release (newest body: 20261027064349_outreach_gate.sql)

-- As in 20261027064349_outreach_gate.sql, less a stopped address source's lead whose address was not re-checked since the stop (fix round 1, EN463 D3).
create or replace function public.outbound_release(p_at timestamptz) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  c_modes constant text[] := array['off', 'by_hand', 'automatic'];
  r record;
  l record;
  v_day timestamptz;
  v_room int;
  v_box bigint;
  v_count int := 0;
begin
  for r in
    select o.*, private.outreach_day(o.client_id, p_at) as day
    from public.outbound_runs o
    join public.clients k on k.id = o.client_id and k.deleted_at is null
    join public.workflows w on w.client_id = o.client_id and w.id = o.workflow_id and w.enabled and w.deleted_at is null and 'manual' = any (w.trigger_kinds)
    left join public.messaging_settings s on s.client_id = o.client_id
    where o.kind = 'prospecting' and o.status = 'running' and not coalesce(s.outreach_stopped, false)
      and least(array_position(c_modes, coalesce(s.outreach_email_mode, 'by_hand')), array_position(c_modes, o.email_mode)) > 1
      and private.is_trifecta_account(o.client_id)
    order by o.id
    for update of o
  loop
    v_day := r.day;
    perform private.outreach_caps_lock(r.client_id, p_at); -- the caps' lock (EN457 M7)
    v_room := coalesce(r.daily_cap, 100)
              - (select count(*) from public.outbound_leads x where x.client_id = r.client_id and x.run_id = r.id
                 and (x.released_at >= v_day
                      or (x.released_at is not null and x.state = 'approved' and private.outbound_lead_live(x.client_id, x.run_id, x.contact_id))));
    for l in
      select x.id, x.contact_id, x.mailbox_id, c.sender_id,
             (select s ->> 'value' from jsonb_path_query(c.structure, '$.**.slots[*] ? (@.name == "sender_first_name")') s limit 1) as first_name
      from public.outbound_leads x
      join lateral (select c.sender_id, c.approved_at, c.structure from public.outreach_checks c
                    where c.client_id = x.client_id and c.lead_id = x.id and c.kind = 'draft' and c.step = 1 and c.passed and c.approved_at is not null
                    order by c.revision desc limit 1) c on true
      where x.client_id = r.client_id and x.run_id = r.id and x.state = 'approved' and x.released_at is null and x.contact_id is not null
        -- Task R6c-4 (EN463 D3, EN465 N1): a stopped address source's lead waits until an owner or admin lifts the stop
        and not exists (select 1 from public.outreach_source_stops s where s.client_id = x.client_id and s.address_source = coalesce(x.address_source, 'unknown')
                        and s.lifted_at is null)
      order by c.approved_at, x.id
    loop
      exit when v_room <= 0;
      -- the lead's mailbox, else one of the email's sender's: connected, readable, not paused, with room today (its own, its domain's,
      -- the account's)
      select b.id into v_box
      from public.sender_mailboxes b
      cross join lateral (
        select count(*) filter (where y.mailbox_id = b.id) as mine,
               count(*) filter (where z.domain_id = b.domain_id) as domain,
               count(*) as account
        from (select m.mailbox_id from public.messages m
              where m.client_id = r.client_id and m.purpose = 'outreach' and m.direction = 'out' and m.status = any (c_counted) and m.created_at >= v_day
              union all
              select x2.mailbox_id from public.outbound_leads x2
              where x2.client_id = r.client_id and x2.released_at is not null and x2.state = 'approved'
                and (x2.released_at >= v_day or private.outbound_lead_live(x2.client_id, x2.run_id, x2.contact_id))) y
        join public.sender_mailboxes z on z.client_id = r.client_id and z.id = y.mailbox_id
      ) used
      where b.client_id = r.client_id and b.status = 'connected' and b.readable and b.paused_reason is null
        and (l.mailbox_id is null or b.id = l.mailbox_id) and b.person_id = l.sender_id and (l.first_name is null or b.first_name = l.first_name)
        and used.mine < least(b.cap_today, 25) and used.domain < 50 and used.account < 100
      order by least(b.cap_today, 25) - used.mine desc, b.id
      limit 1;
      continue when v_box is null;
      update public.outbound_leads x set mailbox_id = v_box, released_at = p_at where x.id = l.id;
      insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
      values (r.client_id, 'manual', 'outreach', 'release:' || l.id, 'contact', l.contact_id, l.contact_id,
              jsonb_build_object('match', jsonb_build_object('workflow_id', r.workflow_id)))
      on conflict (client_id, source, external_id) do nothing;
      v_room := v_room - 1;
      v_count := v_count + 1;
    end loop;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------- the one gate (newest body: 20261027064349_outreach_gate.sql)

-- As in 20261027064349_outreach_gate.sql, with a stopped address source's hold on a lead's first email (fix round 3, EN466 P1).
create or replace function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                  p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz, p_outreach jsonb) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  c_modes constant text[] := array['off', 'by_hand', 'automatic'];
  v_sms boolean := p_channel = 'sms';
  v_s public.messaging_settings;
  v_phone text;
  v_email text;
  v_zone text;
  v_first boolean;
  v_consent text;
  v_until timestamptz;
  v_marketing int;
  v_marketing_oldest timestamptz;
  v_texts int;
  v_texts_oldest timestamptz;
  v_chase_oldest timestamptz;
  v_check public.outreach_checks;
  v_lead public.outbound_leads;
  v_run public.outbound_runs;
  v_box public.sender_mailboxes;
  v_domain public.sender_domains;
  v_site text;
  v_mode text;
  v_day timestamptz;
  v_prefix text;
  v_suffix text;
  v_rest text;
  v_at int;
  v_link text;
  v_read text;
begin
  if p_client_id is null or p_contact_id is null or p_at is null or p_channel is null or p_channel not in ('sms', 'email', 'voice')
     or p_purpose is null or p_purpose not in ('marketing', 'transactional', 'outreach') then
    raise exception 'not a customer message' using errcode = '22023';
  end if;
  select k.phone, k.timezone, k.email into strict v_phone, v_zone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id;
  select * into v_s from public.messaging_settings m where m.client_id = p_client_id;

  -- ---------------------------------------------------------------- Task R6c-3: the outreach branch, in the spec's order
  if p_purpose = 'outreach' then
    if p_channel <> 'email' or jsonb_typeof(p_outreach) is distinct from 'object' then
      raise exception 'outreach is an email with its check and mailbox' using errcode = '22023'; -- a gate error: held, then blocked
    end if;
    select * into v_check from public.outreach_checks c where c.client_id = p_client_id and c.id = (p_outreach ->> 'check_id')::bigint;
    select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v_check.lead_id;
    select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = v_lead.run_id;
    select * into v_box from public.sender_mailboxes b where b.client_id = p_client_id and b.id = (p_outreach ->> 'mailbox_id')::bigint;
    select * into v_domain from public.sender_domains d where d.client_id = p_client_id and d.id = v_box.domain_id;
    select k.domain into v_site from public.companies k where k.client_id = p_client_id and k.id = v_lead.company_id;
    -- 1 holds: Stop all (EN428 C7), then the counsel holds
    if coalesce(v_s.outreach_stopped, false) then
      return private.gate_result('hold', 'OUTREACH_STOPPED', p_at + interval '1 hour', null, false);
    end if;
    if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(v_run.workflow_id), false) then
      return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', false);
    end if;
    -- 2 Do not disturb for email
    if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = 'email') then
      return private.gate_result('block', 'DND', null, 'none', false);
    end if;
    -- 3 a revoked email consent, of either purpose (its newest row); no consent row at all does not block outreach
    if exists (select 1 from (select distinct on (c.purpose) c.status from public.consents c
                              where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = 'email'
                              order by c.purpose, c.captured_at desc, c.id desc) n
               where n.status = 'revoked') then
      return private.gate_result('block', 'OPTED_OUT', null, 'none', false);
    end if;
    -- 4 an address to send to, its bounces, and the outreach blocks (address, its domain; the client's and the platform's)
    if v_email is null then
      return private.gate_result('block', 'NO_EMAIL', null, 'task', false);
    end if;
    if exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
      return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', false);
    end if;
    -- (fix round 1, EN457 M2: and the business's own website domain, "Do not contact this business")
    if private.outreach_blocked(p_client_id, v_email, v_site, null) is not null then
      return private.gate_result('block', 'OUTREACH_BLOCKED', null, 'none', false);
    end if;
    -- Task R6c-4 fix round 3 (EN466 P1): a lead's first email waits while its address source is stopped (released before the stop or
    -- not): a hold that retries, so C226 ends it after 5 business days unless an owner or admin lifts the stop first
    if exists (select 1 from public.outreach_source_stops s where s.client_id = p_client_id
               and s.address_source = coalesce(v_lead.address_source, 'unknown') and s.lifted_at is null)
       and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = p_contact_id and m.purpose = 'outreach'
                       and m.direction = 'out' and m.status = any (c_counted)) then
      return private.gate_result('hold', 'OB049', p_at + interval '1 hour', null, false);
    end if;
    -- 5 the mode: the account's is a ceiling over the run's (Screen decision 6); by hand, the person who pressed Send for this email
    v_mode := c_modes[least(coalesce(array_position(c_modes, v_s.outreach_email_mode), 2), coalesce(array_position(c_modes, v_run.email_mode), 1))];
    if v_mode = 'off' then
      return private.gate_result('hold', 'OB015', p_at + interval '1 day', null, false);
    end if;
    if v_mode = 'by_hand' and (v_check.sent_by is null or (p_outreach ->> 'user_id') is distinct from v_check.sent_by::text) then
      return private.gate_result('hold', 'WAITING_FOR_SEND', p_at + interval '1 day', null, false);
    end if;
    -- 6 a mailbox the app can read (OB015), not paused (OB011, EN428 C32)
    if v_box.id is null or v_box.status <> 'connected' or not v_box.readable then
      return private.gate_result('hold', 'OB015', p_at + interval '1 hour', null, false);
    end if;
    if v_box.paused_reason is not null then -- fix round 1 (EN457 M3): with the pause's reason
      return private.gate_result('hold', 'OB011', p_at + interval '1 hour', null, false) || jsonb_build_object('detail', jsonb_build_object('reason', v_box.paused_reason));
    end if;
    -- 7 closed days, then the window in the lead's zone (the account's when the contact has none)
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, false);
    end if;
    v_until := private.outreach_window_opens(p_at, coalesce(v_zone, (select c.timezone from public.clients c where c.id = p_client_id)));
    if v_until is not null then
      return private.gate_result('hold', 'OUTREACH_WINDOW', v_until, null, false);
    end if;
    -- 8 the three caps, under the lock
    v_day := private.outreach_day(p_client_id, p_at);
    if not public.sender_mailbox_take(v_box.id, p_at) then
      return private.gate_result('hold', 'OUTREACH_CAP', v_day + interval '1 day', null, false);
    end if;
    -- 9 the content: one recipient; no same-day duplicate from this mailbox; the sender the draft was written for (C225); the exact footer
    -- with this message's token (C217); no "Re:" on a first message
    if coalesce((p_outreach ->> 'extra')::boolean, true) or v_email ~ '[,;<>[:space:]]' then
      return private.gate_result('block', 'OUTREACH_RECIPIENTS', null, 'task', false);
    end if;
    if exists (select 1 from public.messages m
               where m.client_id = p_client_id and m.mailbox_id = v_box.id and m.purpose = 'outreach' and m.direction = 'out'
                 and m.status = any (c_counted) and m.content_sha256 = v_check.content_sha256 and m.created_at >= v_day) then
      return private.gate_result('hold', 'OUTREACH_DUPLICATE', v_day + interval '1 day', null, false);
    end if;
    if v_box.person_id is distinct from v_check.sender_id
       or exists (select 1 from jsonb_path_query(v_check.structure, '$.**.slots[*] ? (@.name == "sender_first_name")') s
                  where s ->> 'value' is distinct from v_box.first_name) then
      return private.gate_result('block', 'OB029', null, 'task', false);
    end if;
    -- the footer, exactly (spec "Footer"; EN424): the mailbox's person, the check's company_name, the account's postal address, the lead's
    -- site, the day we read it (fix round 1, EN457 M1: the newest site-read finding of the lead's company, its day in New York as the fact
    -- sheet dates it, written as the renderer writes it), and this message's own link: on u.<domain> once that alias answered, else on the
    -- app's own origin (EN457 M1)
    -- ponytail: the site checks are src/lib/business-audit/checks.ts LIGHT_CHECKS, copied (the integration send test fails if they part)
    select to_char((max(f.measured_at) at time zone 'America/New_York')::date, 'Mon FMDD, YYYY') into v_read
    from private.business_audit_findings_v2(p_client_id, v_lead.company_id) f
    where not f.stale and f.check_key = any (array['speed', 'search', 'booking', 'tools', 'offers', 'basics', 'industry']);
    v_prefix := v_box.first_name || ' ' || v_box.last_name || ', ' || v_check.company_name || ', ' || v_s.postal_address
                || '. This is a sales email from ' || v_check.company_name || '. Why you got it: we looked at ' || v_site || ' on ';
    v_suffix := '. Not interested? Reply "stop" or use this link and we will not email you again: ';
    v_rest := substr(p_outreach ->> 'footer', char_length(v_prefix) + 1);
    v_at := coalesce(strpos(v_rest, v_suffix), 0);
    v_link := case when v_at > 0 then substr(v_rest, v_at + char_length(v_suffix)) end;
    if v_prefix is null or left(p_outreach ->> 'footer', char_length(v_prefix)) is distinct from v_prefix or v_at = 0
       or left(v_rest, v_at - 1) is distinct from v_read
       or coalesce(p_outreach ->> 'token', '') !~ '^[A-Za-z0-9_-]{43}$'
       or v_link is distinct from ((case when v_domain.links_aligned_at is not null then 'https://u.' || v_domain.domain
                                         else (select ps.app_origin from private.platform_settings ps) end) || '/u/' || (p_outreach ->> 'token') || '.') then
      return private.gate_result('block', 'OUTREACH_FOOTER', null, 'task', false);
    end if;
    if (p_outreach ->> 'subject') ~* '^\s*(re|fwd?)\s*:'
       and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = p_contact_id and m.purpose = 'outreach'
                                                         and m.direction = 'out' and m.status = any (c_counted)) then
      return private.gate_result('block', 'OUTREACH_RE_FIRST', null, 'task', false);
    end if;
    -- 10 the sending name (EN424)
    if private.outreach_name_restricted(v_check.company_name) then
      return private.gate_result('block', 'OB020', null, 'task', false);
    end if;
    return private.gate_result('send', null, null, null, false);
  end if;

  -- EN189: only a text that went counts as the first one (sent, delivered, demo); one stuck in sending or unknown does not cost the next
  -- text its business name and STOP line. The caps below still count c_counted.
  v_first := not exists (select 1 from public.messages m
                         where m.client_id = p_client_id and m.contact_id = p_contact_id and m.channel = 'sms' and m.direction = 'out'
                           and m.status in ('sent', 'delivered', 'demo'));

  -- 1 (Task 93, EN179: a transactional text in a workflow that only a missed call starts is the missed-call reply and passes; every gate
  -- below still applies to it. Task R4b-1: After a call (call.outcome) is no call trigger here: its texts meet the gates below as any other)
  if v_sms and not (p_purpose = 'transactional' and exists (select 1 from public.workflows w
                                                             where w.id = p_workflow_id and w.client_id = p_client_id
                                                               and cardinality(w.trigger_kinds) > 0 and w.trigger_kinds <@ array['call.missed']))
     and (exists (select 1 from public.workflows w, unnest(w.trigger_kinds) t (kind)
                        where w.id = p_workflow_id and w.client_id = p_client_id and t.kind like 'call.%' and t.kind <> 'call.outcome')
                or exists (select 1 from public.enrollments r
                           where r.client_id = p_client_id and r.workflow_id = p_workflow_id and r.contact_id = p_contact_id and r.from_call
                             and r.status in ('active', 'paused', 'failed'))) then
    return private.gate_result('block', 'TEXT_BACK_BLOCKED', null, 'task', v_first);
  end if;
  -- 2
  if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(p_workflow_id), false) then
    return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', v_first);
  end if;
  -- 2b Do not disturb (Task 28b): the contact's switch for this channel blocks every customer message on it; consents stay as they are
  if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = p_channel) then
    return private.gate_result('block', 'DND', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  -- 2a
  if v_sms and private.status_only_sms(p_client_id) then
    if v_s.sms_provider is distinct from 'ghl' then
      return private.gate_result('block', 'SMS_PROVIDER_NOT_ALLOWED', null, 'email', v_first);
    end if;
    if p_purpose <> 'transactional' or p_content_class is null or p_content_class not in ('status', 'document', 'stip', 'appointment') then
      return private.gate_result('block', 'SMS_CONTENT_CLASS', null, 'email', v_first);
    end if;
    if not exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id) then
      return private.gate_result('block', 'SMS_NOT_A_CLIENT', null, 'email', v_first);
    end if;
  end if;
  -- 3 (Ruling EN311: the missed-call reply's consent never counts for a workflow After a call; the exception is one reply)
  select c.status into v_consent
  from public.consents c
  where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = p_channel and c.purpose = p_purpose
    and not (coalesce(c.source, '') = 'missed_call' and exists (select 1 from public.workflows w
                                                   where w.id = p_workflow_id and w.client_id = p_client_id and 'call.outcome' = any (w.trigger_kinds)))
  order by c.captured_at desc, c.id desc
  limit 1;
  if v_consent = 'revoked' then
    return private.gate_result('block', 'OPTED_OUT', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  if v_consent is null and (v_sms or p_purpose = 'marketing') then
    return private.gate_result('block', 'NO_CONSENT', null, case when v_sms then 'email' else 'task' end, v_first);
  end if;
  -- 4 (a text needs a number to check)
  if v_sms and v_phone is null then
    return private.gate_result('block', 'NO_PHONE', null, 'email', v_first);
  end if;
  if v_sms and exists (select 1 from private.sms_suppressions x
                       where x.client_id = p_client_id and x.phone_sha256 = private.phone_hash(v_phone) and x.lifted_at is null) then
    return private.gate_result('block', 'OPTED_OUT', null, 'email', v_first);
  end if;
  -- 4b (Task 58, EN139) an address that bounced for good: no email to it from this client until the contact's address changes
  if p_channel = 'email' and v_email is not null and exists (select 1 from private.email_suppressions x
                                                   where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
    return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', v_first);
  end if;
  -- 5
  if v_sms and not coalesce(v_s.a2p_status = 'approved' and v_s.a2p_provider = v_s.sms_provider, false) then
    return private.gate_result('block', 'A2P_NOT_APPROVED', null, 'email', v_first);
  end if;
  -- 6
  if not coalesce(p_send_anyway, false) then
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, v_first);
    end if;
  end if;
  if v_sms then
    v_until := private.quiet_until(v_zone, v_phone, p_at, v_s);
    if v_until is not null then
      return private.gate_result('hold', 'QUIET_HOURS', v_until, null, v_first);
    end if;
  end if;
  -- 7
  if v_sms or p_kind = 'chase' then
    select count(*) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           min(m.created_at) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           count(*) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.kind = 'chase')
    into v_marketing, v_marketing_oldest, v_texts, v_texts_oldest, v_chase_oldest
    from public.messages m
    where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.status = any (c_counted)
      and m.created_at > p_at - interval '24 hours';
    -- a cap of 0 with nothing counted holds a day at a time
    if v_sms and p_purpose = 'marketing' and v_marketing >= v_s.marketing_sms_per_day then
      return private.gate_result('hold', 'CAP_MARKETING', coalesce(v_marketing_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if v_sms and v_texts >= v_s.sms_per_day then
      return private.gate_result('hold', 'CAP_SMS', coalesce(v_texts_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if p_kind = 'chase' and v_chase_oldest is not null then
      return private.gate_result('hold', 'CAP_CHASE', v_chase_oldest + interval '24 hours', null, v_first);
    end if;
  end if;
  return private.gate_result('send', null, null, null, v_first);
exception
  when sqlstate 'ZN001' then
    return private.gate_result('hold', 'ZONE_NEEDED', p_at + interval '24 hours', 'task', v_first);
  when others then
    return private.gate_result('hold', 'GATE_ERROR', coalesce(p_at, now()) + interval '15 minutes', null, v_first);
end;
$$;

-- ---------------------------------------------------------------- C220 and C234: expiry (newest body: 20261027064349_outreach_gate.sql)

-- As in 20261027064349_outreach_gate.sql, and an outreach email that failed or was blocked is not contact (the merge gate's C234).
create or replace function public.outbound_expire() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_count int := 0;
begin
  for r in select l.client_id, l.id from public.outbound_leads l
           where l.expires_at < now() and l.state not in ('contacted', 'done')
             and not exists (select 1 from public.messages m
                             where m.client_id = l.client_id and m.contact_id = l.contact_id and m.purpose = 'outreach' and m.direction = 'out'
                               and m.status not in ('failed', 'blocked')) -- C234: one that failed or was blocked never left
           order by l.expires_at, l.id limit 1000 loop
    perform private.outbound_lead_remove(r.client_id, r.id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------- H12: the start problems (newest body: 20261027064349_outreach_gate.sql)

-- As in 20261027064349_outreach_gate.sql, with 'mailbox' (Task R6c-4; EN428 C12): Start needs, for email, a readable outreach mailbox that
-- passed its newest seed test (spec "How a run moves").
create or replace function private.outbound_start_problems(p_client bigint, p_run bigint) returns text[]
language sql stable set search_path = ''
as $$
  with run as (select o.* from public.outbound_runs o where o.client_id = p_client and o.id = p_run),
  version as (
    select v.definition from run join public.workflows w on w.client_id = run.client_id and w.id = run.workflow_id
    join public.workflow_versions v on v.client_id = w.client_id and v.id = w.current_version_id
    where w.deleted_at is null and 'manual' = any (w.trigger_kinds)),
  steps as (
    select (select count(*) from jsonb_path_query(definition, 'strict $.** ? (@.type == "action" && @.kind == "ai_draft" && @.params.mode == "outreach")')) as drafts,
           (select count(*) from jsonb_path_query(definition, 'strict $.** ? (@.type == "action" && @.kind == "ai_draft" && @.params.mode == "outreach" && @.params.step == 1)')) as firsts,
           (select count(*) from jsonb_path_query(definition, 'strict $.** ? (@.type == "action" && @.kind == "send_email")')) as sends
    from version)
  select array_remove(array[
    case when (select nullif(btrim(m.postal_address), '') from public.messaging_settings m where m.client_id = p_client) is null then 'postal_address' end,
    case when not exists (select 1 from steps where firsts = 1 and drafts between 1 and 3 and sends >= 1) then 'sequence' end,
    case when exists (select 1 from run join public.outbound_leads l on l.client_id = run.client_id and l.run_id = run.id
                      join public.outreach_checks c on c.client_id = l.client_id and c.lead_id = l.id
                      where c.approved_at is not null and private.outreach_name_restricted(c.company_name)) then 'company_name' end,
    -- Task R6c-4 (H12): for a run that sends email (the account's mode and the run's), a readable, unpaused mailbox whose newest seed test passed
    case when (select least(coalesce(array_position(array['off', 'by_hand', 'automatic'], m.outreach_email_mode), 2),
                            coalesce(array_position(array['off', 'by_hand', 'automatic'], run.email_mode), 1))
               from run left join public.messaging_settings m on m.client_id = run.client_id) > 1
          and not exists (select 1 from public.sender_mailboxes b
                          where b.client_id = p_client and b.status = 'connected' and b.readable and b.paused_reason is null
                            and (select s.passed from public.seed_tests s where s.client_id = b.client_id and s.mailbox_id = b.id
                                 order by s.sent_at desc, s.id desc limit 1)) then 'mailbox' end
  ], null);
$$;

-- ---------------------------------------------------------------- Health: a paused outreach mailbox (newest body: 20261027064349_outreach_gate.sql)

-- As in 20261027064349_outreach_gate.sql, with the outreach_paused problem.
create or replace function private.health_check() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_found record;
  v_id bigint;
  v_alerted timestamptz;
  v_keys text[] := '{}';
  v_to record;
  v_bulk text;
begin
  perform pg_advisory_xact_lock(hashtextextended('health_check', 0));
  -- C165: the first check that sees a job notes when; a job that is gone loses its row
  insert into private.cron_jobs_seen (jobid) select j.jobid from cron.job j on conflict (jobid) do nothing;
  delete from private.cron_jobs_seen s where not exists (select 1 from cron.job j where j.jobid = s.jobid);
  -- review N3: a client's streak outlives nothing: once the client is gone or its Twilio, Resend or Authorize.net connection was removed,
  -- the row goes (and with it any problem it held, resolved below)
  delete from private.webhook_health w
  where w.provider in ('twilio', 'resend', 'authorize_net') and w.account <> 'app'
    and not exists (select 1 from public.connections c where c.client_id::text = w.account and c.provider = w.provider);
  -- Task R5b-2: the booking page's counters live 8 days (the Booking spike's window)
  delete from private.booking_hits h where h.at < now() - interval '8 days';
  -- fix round 1 (m7): a partial lead that never booked loses its mark and its task after 30 days [A]; fix round 2 (RI1): silent
  -- (engine.bulk), so no tag_removed or task.completed starts a workflow for a person who never booked
  v_bulk := current_setting('engine.bulk', true);
  perform set_config('engine.bulk', 'on', true);
  update public.tasks t set done_at = now()
  from private.booking_leads l where l.at < now() - interval '30 days' and t.id = l.task_id and t.done_at is null;
  update public.contacts k set tags = array_remove(k.tags, 'Started a booking')
  from private.booking_leads l
  where l.at < now() - interval '30 days' and l.made_contact and k.id = l.contact_id and 'Started a booking' = any (k.tags)
    and not exists (select 1 from private.booking_leads n where n.contact_id = l.contact_id and n.at >= now() - interval '30 days');
  delete from private.booking_leads l where l.at < now() - interval '30 days';
  perform set_config('engine.bulk', coalesce(v_bulk, ''), true);
  for v_found in
    with jobs as (
      select j.jobname, j.schedule, private.cron_interval(j.schedule) as every,
             (select d.status from cron.job_run_details d where d.jobid = j.jobid and d.status in ('succeeded', 'failed')
              order by d.start_time desc limit 1) as last_status,
             (select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid) as last_start,
             (select s.first_seen from private.cron_jobs_seen s where s.jobid = j.jobid) as first_seen
      from cron.job j
      where j.active and j.jobname <> 'health-check'
    ),
    -- a job with no run in pg_cron's history (kept 7 days) is late only once the health check itself has been running that long, and
    -- (C165) the job itself was first seen that long ago, so a job scheduled minutes ago is not late before its first run
    watching as (
      select min(d.start_time) as since from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = 'health-check'
    ),
    -- Task R5b-2: each calendar's booking page, bookings and partial leads, in the last day and the 7 days before
    page as (
      select x.calendar_id, count(*) filter (where x.at > now() - interval '1 day') as today,
             count(*) filter (where x.at <= now() - interval '1 day') as week
      from (select a.calendar_id, a.created_at as at from public.appointments a
            where a.booked_via = 'booking_page' and a.calendar_id is not null and a.created_at > now() - interval '8 days'
            union all
            select h.calendar_id, h.at from private.booking_hits h where h.kind = 'lead' and h.at > now() - interval '8 days') x
      group by x.calendar_id
    )
    select 'cron_failed:' || jobs.jobname as key,
           format('The scheduled job %s failed the last time it ran.', jobs.jobname) as words,
           'Read its error in Supabase (SQL editor, the query in docs/go-live.md section 11, step (b)) and fix what it names. ' ||
           'This clears by itself after the job next succeeds.' as todo
    from jobs where jobs.last_status = 'failed'
    union all
    select 'cron_late:' || jobs.jobname,
           format('The scheduled job %s has not run for more than twice its schedule (%s).', jobs.jobname, jobs.schedule),
           'In Supabase, SQL editor, check the job is listed and active (docs/go-live.md section 11, step (b)). If every job is late, ' ||
           'pg_cron has stopped: restart the project (Settings, General, Restart project) and ask for help if it stays late.'
    from jobs, watching
    where jobs.every is not null and coalesce(jobs.last_start, watching.since) < now() - 2 * jobs.every
      and coalesce(jobs.last_start, jobs.first_seen) < now() - 2 * jobs.every
    union all
    select 'webhook_failing:' || w.provider || '.' || w.account,
           case
             when w.account = 'app' then format('%s webhooks failed inside the app %s times in a row.',
                                                case w.provider when 'authorize_net' then 'Authorize.net' else initcap(w.provider) end, w.failures_in_row)
             when w.provider = 'stripe' then format('Stripe webhooks for %s failed their signature check %s times in a row.',
                                                    case w.account when 'connect' then 'connected accounts' else 'Trifecta''s own account' end, w.failures_in_row)
             else format('%s webhooks for %s failed their signature check %s times in a row.',
                         case w.provider when 'authorize_net' then 'Authorize.net' else initcap(w.provider) end,
                         coalesce((select left(c.name, 80) from public.clients c where c.id::text = w.account), 'a client'), w.failures_in_row)
           end,
           case
             when w.account = 'app' then 'Read Errors below for this provider''s webhook address and fix what fails. This clears after one delivery goes through.'
             when w.provider = 'stripe' then
               'In Stripe, Developers, Webhooks, open this destination. If its recent deliveries failed, its signing secret does not match ' ||
               'STRIPE_WEBHOOK_SECRET (Trifecta''s account) or STRIPE_CONNECT_WEBHOOK_SECRET (connected accounts) in Vercel: copy it again ' ||
               '(docs/go-live.md section 11, step (d)) and redeploy. If Stripe shows them delivered, these posts did not come from Stripe: nothing to do.'
             when w.provider = 'twilio' then
               'The Auth Token the app holds for this client no longer matches its Twilio account (it was probably changed in Twilio). ' ||
               'Open the client, Settings, Connections, the Twilio card, and connect again with the current Auth Token. This clears after one delivery goes through.'
             when w.provider = 'authorize_net' then
               'In the client''s Authorize.net account, Account, Webhooks, look at the recent deliveries. If they failed, the Signature Key the app ' ||
               'holds no longer matches (a new one was probably made in Authorize.net): open the client, Settings, Connections, the Authorize.net card, ' ||
               'and connect again with the current keys. If Authorize.net shows them delivered, these posts did not come from Authorize.net: nothing to do. ' ||
               'This clears after one delivery goes through.'
             else
               'Open the client, Settings, Connections, the Resend card, and connect again: the app sets up the webhook and its secret itself. ' ||
               'This clears after one delivery goes through.'
           end
    from private.webhook_health w where w.failures_in_row >= 5
    union all
    select 'engine_behind',
           'The automation engine is behind: workflow steps due more than 10 minutes ago have not run.',
           'Check the engine-tick job and that POST /api/engine answers 200 in Vercel''s logs (docs/go-live.md section 9, step 10). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ.'
    where exists (select 1 from vault.secrets s where s.name = 'engine_url')
      and exists (
        select 1 from public.enrollments e join public.workflows w on w.id = e.workflow_id
        where e.status = 'active' and e.next_run_at < now() - interval '10 minutes'
          and (e.locked_until is null or e.locked_until < now()) and e.pause_pending is null and (w.enabled or e.test)
          and not exists (select 1 from public.clients c where c.id = e.client_id and c.deleted_at is not null)
          and not exists (select 1 from public.messaging_settings s where s.client_id = e.client_id and s.paused_reason is not null))
    union all
    -- Task C164 (C151): a file due for removal (no vault document has its path) that has waited more than 3 days [A]
    select 'vault_removals_behind',
           'Vault files waiting to leave Storage have waited more than 3 days.',
           'Check that the vault-dispose job succeeds and POST /api/vault/dispose answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'If it does and says "Removal failed", Storage refuses the removals: ask for help. This clears by itself once they are removed.'
    where exists (
      select 1 from private.vault_removals r
      where r.created_at < now() - interval '3 days'
        and not exists (select 1 from public.vault_documents d where d.storage_path = r.storage_path))
    union all
    -- Audit Task 7: audit checks queued and untouched for more than 10 minutes [A], once the audit worker's address is in Vault. A demo
    -- agency's checks and a client's in Deleted are never claimed, so they never count.
    select 'audit_behind',
           'The audit worker is behind: audit checks queued more than 10 minutes ago have not run.',
           'Check the audit-worker job and that POST /api/audit-worker answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ.'
    where exists (select 1 from vault.secrets s where s.name = 'audit_worker_url')
      and exists (
        select 1 from public.business_audit_checks k join public.clients c on c.id = k.client_id join public.agencies g on g.id = c.agency_id
        where k.status = 'queued' and k.updated_at < now() - interval '10 minutes' and c.deleted_at is null and not g.is_demo)
    union all
    -- Task R5b-1: a client's Google connection that blocked busy times stopped (a revoked or failing token) while the client takes
    -- bookings: its booking times now leave out nothing Google holds
    select 'google_busy:' || c.id,
           format('Google busy times for %s stopped: its Google connection needs to be connected again.', left(c.name, 80)),
           'Open the client, Settings, Connections, the Google card, and select Connect Google again (an owner or admin of the client, or ' ||
           'send them the invite link). Until then, booking times come from each person''s hours in the app only. This clears by itself ' ||
           'once Google is connected again.'
    from private.google_busy_broken() k join public.clients c on c.id = k.client_id
    union all
    -- Task R5b-2 (EN368 amendment 2): a calendar's booking page took more than 5 times its 7-day daily average [A] of bookings and partial
    -- leads in the last day, and at least 10 [A]; a client in Deleted never counts
    select 'booking_spike:' || k.id,
           format('Booking spike on %s for %s: %s bookings and started bookings from its booking page in the last day, more than 5 times its daily average.',
                  left(k.name, 60), left(c.name, 60), page.today),
           'Open the client''s Calendar and Contacts and check that the new bookings and "Started a booking" leads are real people. If they are not, ' ||
           'turn the calendar off in Settings, Calendars, or turn on "Confirm new bookers" in its booking rules. This clears by itself once the ' ||
           'last day''s count falls back.'
    from page join public.calendars k on k.id = page.calendar_id join public.clients c on c.id = k.client_id
    where c.deleted_at is null and page.today >= 10 and page.today > 5 * page.week / 7.0
    union all
    -- Task R6c-3 (spec "Deliverability plan"): an outreach domain with a connected mailbox whose unsubscribe links are not on u.<domain> yet
    -- (they use the app's own address, which filters can read as a mismatch); Trifecta's own account only, never one in Deleted
    select 'links_not_aligned:' || d.id,
           format('Links not aligned yet: unsubscribe links in prospecting email from %s use the app''s own address.', left(d.domain, 100)),
           format('Add the link address u.%s: a CNAME record where the domain is registered, pointing at the app''s hosting, and the same name ', left(d.domain, 100)) ||
           'added to the app''s domains there. Then open Settings, Sending in Trifecta''s own account and select Check again on the domain. ' ||
           'This clears by itself once the link address answers.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.links_aligned_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
      and exists (select 1 from public.sender_mailboxes b where b.client_id = d.client_id and b.domain_id = d.id and b.status = 'connected')
    union all
    -- Task R6c-4 (spec "Deliverability plan": a pause names its reason and needs a person to resume): a paused outreach mailbox of Trifecta's
    -- own account (never one in Deleted); its leads' held emails end after 5 business days
    select 'outreach_paused:' || b.id,
           format('Prospecting email from %s is paused: %s', left(b.address, 100), left(b.paused_reason, 110)),
           'Open Settings, Sending, then Sending today, in Trifecta''s own account. Move the mailbox''s waiting leads to another mailbox on its ' ||
           'domain, or fix the cause and select Resume. Its leads'' held emails end 5 business days after they were held. This clears by itself ' ||
           'once the mailbox is resumed.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    where b.paused_reason is not null and b.paused_kind is distinct from 'gate_stop' and b.status = 'connected' and c.deleted_at is null
      and private.is_trifecta_account(c.id)
    union all
    -- Task R6c-4 (EN463 D3, EN465 N2): gate 1 stopped the domain (keyed on the domain, whatever its mailboxes' state); an owner keeps or
    -- retires it within 14 days
    select 'outreach_gate_stop:' || d.id,
           format('Gate 1 stopped prospecting email from %s. An owner decides by %s whether to keep or retire the domain.', left(d.domain, 100),
                  to_char((d.gate_stopped_at + interval '14 days') at time zone c.timezone, 'Mon FMDD')),
           'Open Settings, Sending, then Sending today, in Trifecta''s own account to see what failed. An owner selects Keep this domain (gate 1 ' ||
           'is judged again on the next 200 sends) or Retire this domain (prospecting email from it stays off for good). This clears by itself ' ||
           'once an owner decides.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.gate_stopped_at is not null and d.retired_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
  loop
    v_keys := v_keys || v_found.key;
    insert into public.health_problems as h (key, words, todo) values (v_found.key, left(v_found.words, 220), v_found.todo)
    on conflict (key) where resolved_at is null do update set seen_at = now(), words = excluded.words, todo = excluded.todo
    returning h.id, h.alerted_at into v_id, v_alerted;
    -- re-review 2 R2-2: a problem alerts once: when it opens, or, held back by the cooldown below, on a later check once the cooldown
    -- has passed while it is still open
    continue when v_alerted is not null;
    -- review N2: the same problem alerted less than 6 hours ago [A]: open again on Agency HQ, but no new alert (a flapping problem alerts at
    -- most every 6 hours, and a problem that alerted long ago alerts again however recently it cleared)
    continue when exists (select 1 from public.health_problems p where p.key = v_found.key and p.id <> v_id and p.alerted_at > now() - interval '6 hours');
    update public.health_problems h set alerted_at = now() where h.id = v_id;
    -- one alert per newly opened problem, for each owner of every agency that chose its alert client (Task 82's channel)
    for v_to in
      select a.alert_client_id, m.user_id from public.agencies a join public.agency_members m on m.agency_id = a.id and m.role = 'owner'
      where a.alert_client_id is not null
    loop
      perform public.notification_add(v_to.alert_client_id, v_to.user_id, 'Health problem: ' || left(v_found.words, 220) || ' Open Agency HQ for what to do.',
                                      null, 'health:' || v_id || ':' || v_to.user_id); -- per owner (review I1): the step key is per client
    end loop;
  end loop;
  update public.health_problems h set resolved_at = now() where h.resolved_at is null and h.key <> all (v_keys);
  return cardinality(v_keys);
end;
$$;

-- ---------------------------------------------------------------- grants

revoke execute on function private.sender_mailbox_paused(), private.outbound_lead_movable(public.outbound_leads),
  private.mailbox_signals(public.sender_mailboxes, timestamptz), private.outbound_start_problems(bigint, bigint), private.health_check(),
  private.outreach_hold_ends(bigint, bigint, bigint), private.outreach_mailbox_room(bigint, timestamptz), private.postmaster_week_ok(date, date),
  private.outreach_source_stop(bigint, text, text, bigint, jsonb), private.gate1_counts(bigint, bigint, timestamptz, timestamptz),
  private.outreach_seed_required(bigint, bigint, bigint)
  from public, anon, authenticated, service_role;
-- the people's (Trifecta's own account; each checks access first)
revoke execute on function public.seed_test_record(bigint, bigint, timestamptz, jsonb), public.postmaster_entry_save(bigint, bigint, date, numeric),
  public.sender_mailbox_resume(bigint, bigint), public.outbound_leads_move(bigint, bigint, bigint, bigint[]), public.outreach_rate_set(bigint, int),
  public.outreach_sending_today(bigint), public.postmaster_weeks(bigint), public.outreach_source_lift(bigint, text), public.outreach_domain_keep(bigint, bigint),
  public.outreach_domain_retire(bigint, bigint)
  from public, anon, service_role;
grant execute on function public.seed_test_record(bigint, bigint, timestamptz, jsonb), public.postmaster_entry_save(bigint, bigint, date, numeric),
  public.sender_mailbox_resume(bigint, bigint), public.outbound_leads_move(bigint, bigint, bigint, bigint[]), public.outreach_rate_set(bigint, int),
  public.outreach_sending_today(bigint), public.postmaster_weeks(bigint), public.outreach_source_lift(bigint, text), public.outreach_domain_keep(bigint, bigint),
  public.outreach_domain_retire(bigint, bigint)
  to authenticated;
-- re-created: restated as before (20261027064349)
revoke execute on function public.outbound_waiting(bigint) from public, anon;
grant execute on function public.outbound_waiting(bigint) to authenticated;
-- the service role's (the health and gates jobs)
revoke execute on function public.outreach_health_read(timestamptz, bigint), public.sender_health_apply(bigint, bigint, jsonb), public.outbound_held_end(timestamptz),
  public.outreach_gates_read(timestamptz), public.outreach_gate_apply(bigint, bigint, smallint, smallint, text, jsonb), public.outreach_warning_fallback(bigint),
  public.outreach_source_stops_apply(timestamptz)
  from public, anon, authenticated;
grant execute on function public.outreach_health_read(timestamptz, bigint), public.sender_health_apply(bigint, bigint, jsonb), public.outbound_held_end(timestamptz),
  public.outreach_gates_read(timestamptz), public.outreach_gate_apply(bigint, bigint, smallint, smallint, text, jsonb), public.outreach_warning_fallback(bigint),
  public.outreach_source_stops_apply(timestamptz)
  to service_role;
-- re-created: restated as before (20261027064349)
revoke execute on function private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.outbound_release(timestamptz), public.outbound_expire() from public, anon, authenticated;
grant execute on function public.outbound_release(timestamptz), public.outbound_expire() to service_role;
