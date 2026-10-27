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
--  * Hard bounces are outreach sends recorded failed with a *_BOUNCED code (the convention of resend_event; R6d-1 records Gmail's that way);
--    a send refused for a daily or rate limit (GMAIL_DAILY_LIMIT, RATE_LIMIT) never went, so it is neither a send nor a bounce.
-- Called, not re-created (newest bodies at dispatch): private.require_client_access, require_client_admin (20261009064258), require_own_account,
-- is_trifecta_account (20261025192817), private.add_business_days (20261026120058), private.outreach_day, outreach_caps_lock,
-- outbound_lead_live (20261027064349), private.engine_history (20261011050739), private.audit, private.set_updated_at.

-- ---------------------------------------------------------------- columns

alter table public.sender_mailboxes
  add column ramp_cap smallint not null default 0 check (ramp_cap in (0, 5, 10, 15, 20, 25)),
  add column ramp_at timestamptz,
  add column ramp_held text check (ramp_held in ('seed_due', 'seed_spam', 'not_clean', 'no_replies', 'gate')),
  add column slowed_until timestamptz,
  add column slowed_reason text check (slowed_reason in ('bounces', 'stops', 'spam_rate')),
  add column paused_kind text check (paused_kind in ('bounces', 'stops', 'spam_reply', 'seeds', 'google_warning', 'dns', 'spam_rate')),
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
begin
  if new.paused_reason is null then
    new.paused_kind := null;
    new.paused_at := null;
  elsif tg_op = 'INSERT' or old.paused_reason is null then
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
create index seed_tests_mailbox_idx on public.seed_tests (client_id, mailbox_id, sent_at desc);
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
  result text not null check (result in ('pending', 'pass', 'fail')),
  counts jsonb not null default '{}' check (jsonb_typeof(counts) = 'object' and octet_length(counts::text) <= 4000),
  checked_at timestamptz not null default now(),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outreach_gates_client_id_id_key unique (client_id, id),
  constraint outreach_gates_key unique (client_id, domain_id, gate),
  constraint outreach_gates_decided_check check ((result = 'pending') = (decided_at is null)),
  foreign key (client_id, domain_id) references public.sender_domains (client_id, id) on delete cascade
);
create trigger set_updated_at before update on public.outreach_gates for each row execute function private.set_updated_at();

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
begin
  perform private.require_client_access(p_client_id);
  perform private.require_own_account(p_client_id);
  if not exists (select 1 from public.sender_mailboxes b where b.client_id = p_client_id and b.id = p_mailbox_id and b.status = 'connected')
     or p_sent_at is null or p_sent_at > now() + interval '5 minutes' or p_sent_at < now() - interval '14 days' then
    raise exception 'A seed test is recorded for a connected outreach mailbox, sent in the last 14 days.' using errcode = 'OB041';
  end if;
  begin
    insert into public.seed_tests (client_id, mailbox_id, sent_at, results, recorded_by)
    values (p_client_id, p_mailbox_id, p_sent_at, p_results, (select auth.uid()))
    returning id into v_id;
  exception when check_violation or not_null_violation then
    raise exception 'Record where the email landed in each of the 8 seed inboxes.' using errcode = 'OB040';
  end;
  perform private.audit(k.agency_id, k.id, 'outreach.seed_recorded', 'seed_test', v_id::text, null,
                        jsonb_build_object('mailbox_id', p_mailbox_id, 'spam', s.spam, 'passed', s.passed), (select auth.uid()))
  from public.clients k, public.seed_tests s where k.id = p_client_id and s.id = v_id;
  return v_id;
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
  if p_week_start is null or extract(isodow from p_week_start) <> 1 or p_week_start + 7 > v_today or p_week_start < v_today - 56
     or p_rate < 0 or p_rate > 100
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
  update public.sender_mailboxes b set paused_reason = null, resumed_at = now()
  from (select x.paused_reason from public.sender_mailboxes x where x.client_id = p_client_id and x.id = p_mailbox_id) o
  where b.client_id = p_client_id and b.id = p_mailbox_id
  returning o.paused_reason into v_reason;
  if not found then
    raise exception 'mailbox not found' using errcode = '42501';
  end if;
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

-- Moves the waiting leads of a paused or unreadable mailbox (p_lead_ids, or every one that can move when null) to p_to: connected, readable,
-- not paused or slowed, on the same domain, with room today for every lead (its cap, less what it sent today and what was released to it and
-- has not gone yet, as the release counts). Each moved lead's run that waits on an email written for the old mailbox (an approval or a send
-- of an engine draft that never went) goes back to that draft's step as a new visit, due now: the next email is written from the new mailbox,
-- with followup_colleague (spec "Deliverability plan"). A run the engine holds this moment keeps its place. Owners and admins.
create function public.outbound_leads_move(p_client_id bigint, p_from bigint, p_to bigint, p_lead_ids bigint[]) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  c_went constant text[] := array['sending', 'sent', 'delivered', 'undelivered', 'unknown', 'demo'];
  v_from public.sender_mailboxes;
  v_to public.sender_mailboxes;
  v_ids bigint[];
  v_day timestamptz;
  v_room int;
  r record;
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
  perform private.outreach_caps_lock(p_client_id, now());
  v_day := private.outreach_day(p_client_id, now());
  v_room := least(v_to.cap_today, 25)
            - (select count(*) from public.messages m where m.client_id = p_client_id and m.mailbox_id = v_to.id and m.purpose = 'outreach' and m.direction = 'out'
               and m.status = any (c_counted) and m.created_at >= v_day)
            - (select count(*) from public.outbound_leads x where x.client_id = p_client_id and x.mailbox_id = v_to.id and x.state = 'approved'
               and x.released_at is not null and (x.released_at >= v_day or private.outbound_lead_live(x.client_id, x.run_id, x.contact_id)));
  if cardinality(v_ids) > v_room then
    raise exception 'Leads move only to a healthy mailbox on the same domain.' using errcode = 'OB043';
  end if;
  if cardinality(v_ids) = 0 then
    return 0;
  end if;
  update public.outbound_leads l set mailbox_id = p_to where l.id = any (v_ids);
  for r in
    select e.id, d.node_id as draft_node
    from public.outbound_leads l
    join public.outbound_runs o on o.client_id = l.client_id and o.id = l.run_id
    join public.enrollments e on e.client_id = l.client_id and e.workflow_id = o.workflow_id and e.contact_id = l.contact_id and e.status = 'active' and not e.test
    cross join lateral (select c.id, c.node_id from public.outreach_checks c where c.client_id = e.client_id and c.enrollment_id = e.id and c.kind = 'draft'
                        order by c.visit_no desc, c.revision desc limit 1) d
    where l.id = any (v_ids) and e.node_id <> d.node_id
      and not exists (select 1 from public.messages m where m.client_id = e.client_id and m.check_id = d.id
                      and (m.status = any (c_went) or m.error_code ~ '_BOUNCED$'))
      and (e.locked_until is null or e.locked_until < now())
      and not exists (select 1 from public.step_runs x where x.enrollment_id = e.id and x.node_id = e.node_id and x.visit_no = e.visit_no and x.status = 'started')
    for update of e
  loop
    update public.enrollments x
    set node_id = r.draft_node, visit_no = x.visit_no + 1, attempt = 0, first_failed_at = null, error_code = null, locked_until = null, next_run_at = now(),
        wait = '{}'::jsonb
    where x.id = r.id;
    perform private.engine_history(r.id, 'moved', 'MAILBOX_MOVED', (select auth.uid()), jsonb_build_object('mailbox_id', p_to));
  end loop;
  perform private.audit(k.agency_id, k.id, 'outreach.leads_moved', 'sender_mailbox', p_from::text, null,
                        jsonb_build_object('to', p_to, 'leads', cardinality(v_ids)), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
  return cardinality(v_ids);
end;
$$;

-- ---------------------------------------------------------------- Sending today (spec "Today's sends")

-- Per mailbox of the account: what it sent today (the caps' count, the account's day), its leads' held runs by reason (the hold and the
-- earliest time it lifts), the earliest time one of them is tried again, and its leads that can move (while it is paused or unreadable).
-- Members who reach Trifecta's own account (OB001 for any other: the page is its own only).
create function public.outreach_sending_today(p_client_id bigint)
returns table (mailbox_id bigint, sent_today int, held jsonb, next_at timestamptz, movable jsonb)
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
         (select coalesce(jsonb_agg(jsonb_build_object('code', h.code, 'n', h.n, 'until', h.until) order by h.n desc, h.code), '[]'::jsonb)
          from (select e.error_code as code, count(*) as n, min(e.next_run_at) as until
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
          where l.client_id = b.client_id and l.mailbox_id = b.id and (b.paused_reason is not null or not b.readable) and private.outbound_lead_movable(l))
  from public.sender_mailboxes b
  where b.client_id = p_client_id
  order by b.id;
end;
$$;

-- ---------------------------------------------------------------- the health job: read and write (EN428 C9, C32)

-- One mailbox's signals at p_at (spec "Thresholds as counts"), counted from its last resume: its sends (outreach emails that went or may have:
-- sent, delivered, a soft bounce, unknown, and a hard bounce, failed with *_BOUNCED; a daily or rate limit never went); hard bounces in the
-- last 50; stop replies and unsubscribes in the last 100 (one per person: C226, the unsubscribe links of its own emails); spam or abuse
-- replies; replies of any kind since the oldest of its last 150 sends; the newest seed test; Google's spam rate for its domain (the newest
-- week, within 2 weeks); a warning from Google in any of the account's mailboxes; its domain's records failing.
create function private.mailbox_signals(p_box public.sender_mailboxes, p_at timestamptz) returns jsonb
language sql stable set search_path = ''
as $$
  with went as (
    select m.id, m.contact_id, m.created_at, m.status = 'failed' as bounced, row_number() over (order by m.created_at desc, m.id desc) as n
    from public.messages m
    where m.client_id = p_box.client_id and m.mailbox_id = p_box.id and m.purpose = 'outreach' and m.direction = 'out'
      and m.created_at <= p_at and m.created_at > coalesce(p_box.resumed_at, '-infinity')
      and (m.status in ('sent', 'delivered', 'undelivered', 'unknown') or (m.status = 'failed' and m.error_code ~ '_BOUNCED$'))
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

-- The health job's read (service role): every connected outreach mailbox of Trifecta's own account (never one in Deleted), or of p_client_id,
-- with its domain, its state and its signals at p_at, and whether a gate of its domain failed (the ramp holds until an owner chooses).
create function public.outreach_health_read(p_at timestamptz, p_client_id bigint default null)
returns table (client_id bigint, mailbox_id bigint, domain_id bigint, domain text, zone text, connected_at timestamptz, readable boolean, paused boolean,
               paused_kind text, ramp_cap smallint, ramp_at timestamptz, slowed_until timestamptz, slowed_reason text, health_checked_at timestamptz,
               gate_failed boolean, signals jsonb)
language sql stable security definer set search_path = ''
as $$
  select b.client_id, b.id, b.domain_id, d.domain, c.timezone, b.connected_at, b.readable, b.paused_reason is not null, b.paused_kind, b.ramp_cap, b.ramp_at,
         b.slowed_until, b.slowed_reason, b.health_checked_at,
         exists (select 1 from public.outreach_gates g where g.client_id = b.client_id and g.domain_id = b.domain_id and g.result = 'fail'),
         private.mailbox_signals(b, p_at)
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
create function public.sender_health_apply(p_client_id bigint, p_mailbox_id bigint, p_health jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.sender_mailboxes;
  v_pause jsonb := p_health -> 'pause';
  v_new boolean;
  v_clear boolean := coalesce((p_health ->> 'clear')::boolean, false);
begin
  select * into v from public.sender_mailboxes b where b.client_id = p_client_id and b.id = p_mailbox_id for update;
  if not found then
    raise exception 'mailbox not found' using errcode = '42501';
  end if;
  if jsonb_typeof(p_health) is distinct from 'object' or (v_pause is not null and jsonb_typeof(v_pause) not in ('object', 'null')) then
    raise exception 'not a health write' using errcode = '22023';
  end if;
  v_new := v.paused_reason is null and jsonb_typeof(v_pause) = 'object';
  update public.sender_mailboxes b
  set cap_today = (p_health ->> 'cap_today')::smallint,
      ramp_cap = (p_health ->> 'ramp_cap')::smallint,
      ramp_at = (p_health ->> 'ramp_at')::timestamptz,
      ramp_held = p_health ->> 'ramp_held',
      slowed_until = (p_health ->> 'slowed_until')::timestamptz,
      slowed_reason = p_health ->> 'slowed_reason',
      signals = p_health -> 'signals',
      health_checked_at = now(),
      paused_reason = case when v_new then v_pause ->> 'reason' when v.paused_kind = 'dns' and v_clear then null else v.paused_reason end,
      paused_kind = case when v_new then v_pause ->> 'kind' when v.paused_kind = 'dns' and v_clear then null else v.paused_kind end
  where b.id = v.id;
  if v_new and v_pause ->> 'kind' = 'google_warning' then
    update public.messaging_settings m set outreach_email_mode = 'by_hand' where m.client_id = p_client_id and m.outreach_email_mode = 'automatic';
    update public.outbound_runs r set email_mode = 'by_hand' where r.client_id = p_client_id and r.email_mode = 'automatic';
  end if;
end;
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
    select e.id, e.error_code, l.id as lead_id, h.since
    from public.outbound_runs o
    join public.clients c on c.id = o.client_id and c.deleted_at is null
    join public.enrollments e on e.client_id = o.client_id and e.workflow_id = o.workflow_id and e.status = 'active' and e.error_code is not null and not e.test
    join public.outbound_leads l on l.client_id = o.client_id and l.run_id = o.id and l.contact_id = e.contact_id and l.state in ('approved', 'contacted')
    cross join lateral (
      select min(ev.created_at) as since from public.enrollment_events ev
      where ev.client_id = e.client_id and ev.enrollment_id = e.id and ev.kind = 'held'
        and ev.created_at > coalesce((select max(x.created_at) from public.enrollment_events x
                                      where x.client_id = e.client_id and x.enrollment_id = e.id and x.kind <> 'held'), '-infinity')) h
    where o.kind = 'prospecting' and private.is_trifecta_account(o.client_id)
      and h.since is not null and private.add_business_days(h.since, 5, c.timezone) <= p_at
      and (e.locked_until is null or e.locked_until < now())
      and not exists (select 1 from public.step_runs x where x.enrollment_id = e.id and x.node_id = e.node_id and x.visit_no = e.visit_no and x.status = 'started')
    for update of e skip locked
  loop
    update public.enrollments x set status = 'exited', error_code = 'HELD_TOO_LONG', ended_at = now(), locked_until = null where x.id = r.id;
    perform private.engine_history(r.id, 'exited', 'HELD_TOO_LONG', null, jsonb_build_object('held', r.error_code, 'since', r.since));
    update public.outbound_leads l set state = 'ended', reason = 'held_too_long:' || left(lower(r.error_code), 40) where l.id = r.lead_id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------- the gates job: read and write (EN417, EN420; EN428 C22)

-- Per outreach domain of Trifecta's own account (service role): its sends so far (as the health signals count them); gate 1's counts over its
-- first 200 sends (hard bounces by address source, spam or abuse replies from those leads, Google's spam rate, Gmail or Microsoft seeds in Spam
-- in each mailbox's newest seed test); gate 2's cohort, the leads behind its first 1,000 sends: each one's last step or stop (null while its
-- sequence runs: the newest of its outreach sends and its prospecting runs' ends), a positive reply (interested, wants a time, a question),
-- a booked call (an appointment made after its first outreach email, not cancelled); and the gates already decided.
create function public.outreach_gates_read(p_at timestamptz)
returns table (client_id bigint, domain_id bigint, zone text, sends int, gate1 jsonb, cohort jsonb, decided int[], checked_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  with d as (
    select d.client_id, d.id, c.timezone from public.sender_domains d join public.clients c on c.id = d.client_id
    where c.deleted_at is null and private.is_trifecta_account(d.client_id)),
  went as (
    select b.domain_id, m.client_id, m.contact_id, m.created_at, m.address_source, m.status = 'failed' as bounced,
           row_number() over (partition by b.domain_id order by m.created_at, m.id) as n
    from public.messages m join public.sender_mailboxes b on b.client_id = m.client_id and b.id = m.mailbox_id
    where m.client_id in (select d.client_id from d) and m.purpose = 'outreach' and m.direction = 'out' and m.created_at <= p_at
      and (m.status in ('sent', 'delivered', 'undelivered', 'unknown') or (m.status = 'failed' and m.error_code ~ '_BOUNCED$')))
  select d.client_id, d.id, d.timezone,
    (select count(*)::int from went w where w.domain_id = d.id),
    jsonb_build_object(
      'sends', (select count(*) from went w where w.domain_id = d.id and w.n <= 200),
      'bounces', (select coalesce(jsonb_object_agg(s.src, s.n), '{}'::jsonb)
                  from (select coalesce(w.address_source, 'unknown') as src, count(*) as n from went w
                        where w.domain_id = d.id and w.n <= 200 and w.bounced group by 1) s),
      'spam_replies', (select count(*) from public.messages r join public.sender_mailboxes b on b.client_id = r.client_id and b.id = r.mailbox_id
                       where r.client_id = d.client_id and b.domain_id = d.id and r.direction = 'in' and r.reply_label = 'spam' and r.created_at <= p_at
                         and r.contact_id in (select w.contact_id from went w where w.domain_id = d.id and w.n <= 200)),
      'spam_rate', (select e.rate from public.postmaster_entries e where e.client_id = d.client_id and e.domain_id = d.id
                    and e.week_start >= (p_at at time zone 'UTC')::date - 14 and e.updated_at <= p_at order by e.week_start desc limit 1),
      'major_seed_spam', (select coalesce(sum(s.major_spam), 0) from public.sender_mailboxes b
                          cross join lateral (select t.major_spam from public.seed_tests t where t.client_id = b.client_id and t.mailbox_id = b.id
                                              and t.sent_at <= p_at order by t.sent_at desc, t.id desc limit 1) s
                          where b.client_id = d.client_id and b.domain_id = d.id)),
    (select coalesce(jsonb_agg(jsonb_build_object('contact_id', k.contact_id, 'last_at', k.last_at, 'positive', k.positive, 'booked', k.booked)
                               order by k.contact_id), '[]'::jsonb)
     from (select w.contact_id,
                  case when exists (select 1 from public.enrollments e join public.outbound_runs o on o.client_id = e.client_id and o.workflow_id = e.workflow_id
                                    where e.client_id = d.client_id and e.contact_id = w.contact_id and o.kind = 'prospecting' and e.status in ('active', 'paused') and not e.test)
                       then null
                       else greatest((select max(m.created_at) from public.messages m where m.client_id = d.client_id and m.contact_id = w.contact_id
                                      and m.purpose = 'outreach' and m.direction = 'out' and m.created_at <= p_at
                                      and (m.status in ('sent', 'delivered', 'undelivered', 'unknown') or m.error_code ~ '_BOUNCED$')),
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
    coalesce((select array_agg(g.gate::int order by g.gate) from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.decided_at is not null),
             '{}'),
    (select min(g.checked_at) from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.decided_at is null)
  from d
  order by d.client_id, d.id;
$$;

-- The gates job's write for one domain and gate (service role, through scopedDb): pending with its counts, or pass or fail with when; a decided
-- gate never changes.
create function public.outreach_gate_apply(p_client_id bigint, p_domain_id bigint, p_gate smallint, p_result text, p_counts jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.outreach_gates as g (client_id, domain_id, gate, result, counts, checked_at, decided_at)
  values (p_client_id, p_domain_id, p_gate, p_result, coalesce(p_counts, '{}'::jsonb), now(), case when p_result in ('pass', 'fail') then now() end)
  on conflict on constraint outreach_gates_key do update
    set result = excluded.result, counts = excluded.counts, checked_at = excluded.checked_at, decided_at = excluded.decided_at
    where g.decided_at is null;
exception when foreign_key_violation then
  raise exception 'domain not found' using errcode = '42501';
end;
$$;

-- ---------------------------------------------------------------- Waiting for Send (newest body: 20261027064349_outreach_gate.sql)

-- As in 20261027064349_outreach_gate.sql, less an engine draft whose run went back to its draft step or that was written again (Task R6c-4).
create or replace function public.outbound_waiting(p_client_id bigint)
returns table (check_id bigint, lead_id bigint, business text, step int, approved_by uuid, approved_at timestamptz, mailbox_id bigint,
               mailbox text, sent_by uuid, held text, held_until timestamptz, can_send boolean, failed text, paused text)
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
         b.paused_reason
  from public.outreach_checks c
  join public.outbound_leads l on l.client_id = c.client_id and l.id = c.lead_id
  join public.outbound_runs o on o.client_id = l.client_id and o.id = l.run_id
  left join public.companies k on k.client_id = l.client_id and k.id = l.company_id
  left join public.sender_mailboxes b on b.client_id = l.client_id and b.id = l.mailbox_id
  left join lateral (select x.error_code, x.next_run_at from public.enrollments x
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
           'Open Prospecting, Sending today in Trifecta''s own account. Move the mailbox''s waiting leads to another mailbox on its domain, or fix ' ||
           'the cause and select Resume. Its leads'' held emails end after 5 business days. This clears by itself once the mailbox is resumed.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    where b.paused_reason is not null and b.status = 'connected' and c.deleted_at is null and private.is_trifecta_account(c.id)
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
  private.mailbox_signals(public.sender_mailboxes, timestamptz), private.outbound_start_problems(bigint, bigint), private.health_check()
  from public, anon, authenticated, service_role;
-- the people's (Trifecta's own account; each checks access first)
revoke execute on function public.seed_test_record(bigint, bigint, timestamptz, jsonb), public.postmaster_entry_save(bigint, bigint, date, numeric),
  public.sender_mailbox_resume(bigint, bigint), public.outbound_leads_move(bigint, bigint, bigint, bigint[]), public.outreach_rate_set(bigint, int),
  public.outreach_sending_today(bigint)
  from public, anon, service_role;
grant execute on function public.seed_test_record(bigint, bigint, timestamptz, jsonb), public.postmaster_entry_save(bigint, bigint, date, numeric),
  public.sender_mailbox_resume(bigint, bigint), public.outbound_leads_move(bigint, bigint, bigint, bigint[]), public.outreach_rate_set(bigint, int),
  public.outreach_sending_today(bigint)
  to authenticated;
-- re-created: restated as before (20261027064349)
revoke execute on function public.outbound_waiting(bigint) from public, anon;
grant execute on function public.outbound_waiting(bigint) to authenticated;
-- the service role's (the health and gates jobs)
revoke execute on function public.outreach_health_read(timestamptz, bigint), public.sender_health_apply(bigint, bigint, jsonb), public.outbound_held_end(timestamptz),
  public.outreach_gates_read(timestamptz), public.outreach_gate_apply(bigint, bigint, smallint, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.outreach_health_read(timestamptz, bigint), public.sender_health_apply(bigint, bigint, jsonb), public.outbound_held_end(timestamptz),
  public.outreach_gates_read(timestamptz), public.outreach_gate_apply(bigint, bigint, smallint, text, jsonb)
  to service_role;
