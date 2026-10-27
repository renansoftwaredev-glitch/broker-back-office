-- Task R6c-3 (lead engine spec rev 8 "The one gate", "Footer", "Stops and blocks", Screen decisions 3 and 6; Rulings EN424, EN453, EN454,
-- EN456; EN428 C7, C12, C13, C29, C32; carries C217, C220, C223, C225): the gate's outreach branch, the footer at send, the unsubscribe link,
-- Send by hand and the daily release.
--  * messaging_settings: outreach_stopped (H7, EN428 C7: its own column, so the sending-rules save never erases it), the account's
--    prospecting email mode (Screen decision 6: off, by hand or automatic, a ceiling over every run's) and the footer's postal address. None
--    has an authenticated column grant: outreach_stop_set, outreach_mode_set and outreach_postal_set write them (owners and admins).
--  * private.send_gate gains a tenth argument, the outreach email (check, mailbox, subject, footer, unsubscribe token, the person who pressed
--    Send), and the outreach branch in the spec's order: Stop all and the counsel holds; Do not disturb for email; a revoked email consent
--    (no consent row passes); bounces and outreach blocks; the account's mode as a ceiling over the run's (off: OB015; by hand: a person's
--    Send); a readable mailbox (OB015), not paused (OB011, EN428 C32); closed days and the window (Mon to Fri, 9 to 17 in the lead's zone);
--    the three caps (25 a mailbox, 50 a domain, 100 the account) under one lock per account and day, reading cap_today
--    (sender_mailbox_take); the content (one recipient, no same-day duplicate from the mailbox, the exact footer with this message's token,
--    no "Re:" on a first message, the sender the draft was written for: C225, OB029); company_name clean (OB020). The nine-argument
--    signature stays for every other caller and asks the same body.
--  * message_begin (newest 20261026210359) hands the gate the outreach email and keeps the message's unsubscribe token (as a hash).
--    engine_begin (newest 20261016150426) begins an outreach email through message_begin under the run's lease, so the engine's send step
--    and a by-hand Send meet the one gate. The lead is contacted once its email went (C217, EN454 M7; fix round 1, EN457 M10: a trigger on
--    the message's status, not at begin).
--  * The unsubscribe link: a random token per message (private.outreach_links, kept with the block hash of the address it went to, never
--    the address; it outlives its message and contact: fix round 1, EN457 I2); outreach_unsubscribe writes a client address block by that
--    hash at once (outreach_block_write_hashed, the block writer's hash form; EN428 C29), and answers nothing either way (no oracle).
--  Fix round 1 (Ruling EN457; review task-r6c-3-review.md), in place (this migration was never on origin feat): I2 above; M1 the footer's
--  day is the day we read the lead's site and an unaligned link is exactly on the app's own origin (private.platform_settings.app_origin,
--  written by the release job from APP_URL); M2 the business's own website domain's block; M3 OB011 carries the pause's reason; M4 a
--  failed send stays waiting, with its error, and Send may be pressed again; M5 the release counts earlier days' unsent releases; M7 the
--  caps lock's day is the account's zone's, never the session's; M10 above; M11 the postal address's change is audited; M12 the release
--  picks only a mailbox of the draft's person and first name.
--  Fix round 2 (Ruling EN460; the re-review in task-r6c-3-review.md), in place as well: I3 a prospecting run that ends before its lead's
--  email went (completed, exited or failed) ends the lead (a new state, ended, with the run's reason; outreach_lead_ended on the runs), and
--  the release counts a lead released on an earlier day only while its run is live (active or paused); R2 workflow_move_runs (newest
--  20261011185029) refuses to move runs that write prospecting email onto a version with no prospecting email step (OB031). R1 and R4 are
--  the engine's (step.ts); R3 is tests only.
--  * outbound_send_now (by hand: the person's Send on an approved email), outbound_waiting (Waiting for Send), outbound_release (the release
--    job: approved leads into the run's sequence, each with its mailbox, up to the run's cap and the room under the caps).
--  * private.outbound_start_problems (H12, owned by lane 1 from here; EN428 C12): a postal address, a valid sequence, a clean company_name.
--  * outbound_expire (newest 20261026180633): never a lead with an outreach message (C220).
--  * sender_domains.links_aligned_at and the Health problem "Links not aligned yet" (private.health_check, newest 20261024223817).

-- ---------------------------------------------------------------- columns

alter table public.messaging_settings
  add column outreach_stopped boolean not null default false,
  add column outreach_email_mode text not null default 'by_hand' check (outreach_email_mode in ('off', 'by_hand', 'automatic')),
  add column postal_address text check (char_length(postal_address) between 1 and 200 and postal_address = btrim(postal_address)
                                        and postal_address !~ '[[:cntrl:]]');
comment on column public.messaging_settings.outreach_stopped is
  'R6c-3 (H7, EN428 C7): Stop all prospecting email. Written only by outreach_stop_set; the gate holds every outreach email while it is on.';
comment on column public.messaging_settings.outreach_email_mode is
  'R6c-3 (Screen decision 6): the account''s prospecting email mode, a ceiling over every run''s. Written only by outreach_mode_set.';
comment on column public.messaging_settings.postal_address is
  'R6c-3: the footer''s postal address (spec "Footer"). Written only by outreach_postal_set.';

-- the unsubscribe links on this domain: u.<domain> answered the app's own unsubscribe page when last checked (null: the app's address)
alter table public.sender_domains add column links_aligned_at timestamptz;
-- fix round 1 (EN457 M1): the app's own https origin (APP_URL's), the only host an unaligned unsubscribe link may use; the release job
-- writes it (platform_app_origin_set), so it is there before any lead's first email
alter table private.platform_settings add column app_origin text check (app_origin ~ '^https://[a-z0-9.-]+(:[0-9]{1,5})?$');

-- the day the release job put the lead into its run's sequence, with its mailbox
alter table public.outbound_leads add column released_at timestamptz;
create index outbound_leads_released_idx on public.outbound_leads (client_id, released_at) where released_at is not null;
-- fix round 2 (EN460 I3): ended, a released lead whose run ended before its email went, with the run's reason (reason). Not 'done' (kept
-- for good, as a contacted lead is) nor 'skipped' (a person's or the finder's choice before approval): an ended lead was never emailed, so
-- expiry deletes it at 90 days like any lead never contacted, unless it has an outreach message (C220).
alter table public.outbound_leads drop constraint outbound_leads_state_check,
  add constraint outbound_leads_state_check check (state in ('check', 'kept', 'finding', 'ready', 'approved', 'skipped', 'contacted', 'done', 'ended'));

-- ---------------------------------------------------------------- the unsubscribe links (never expire)

-- One row per outreach email: the SHA-256 of its random token, the block hash of the address it went to (private.email_hash of its
-- canonical form, as the block writer stores it; never the address), and when it was used. Never deleted (fix round 1, EN457 I2: a link
-- never expires, so it outlives its message and its contact: the message goes null).
create table private.outreach_links (
  token_sha256 bytea primary key check (octet_length(token_sha256) = 32),
  client_id bigint not null,
  message_id bigint,
  email_sha256 bytea not null check (octet_length(email_sha256) = 32),
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (client_id, message_id) references public.messages (client_id, id) on delete set null (message_id)
);
create index outreach_links_message_idx on private.outreach_links (client_id, message_id);
revoke all on private.outreach_links from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- helpers

-- When the outreach window (Monday to Friday, 9:00 to 17:00 in `p_zone` [A]) next opens after p_at, or null while it is open.
create function private.outreach_window_opens(p_at timestamptz, p_zone text) returns timestamptz
language plpgsql stable set search_path = ''
as $$
declare
  v_local timestamp := p_at at time zone p_zone;
  v_day date := (p_at at time zone p_zone)::date;
begin
  if extract(isodow from v_local) between 1 and 5 and v_local::time >= time '09:00' and v_local::time < time '17:00' then
    return null;
  end if;
  if not (extract(isodow from v_local) between 1 and 5 and v_local::time < time '09:00') then
    v_day := v_day + 1;
  end if;
  while extract(isodow from v_day) > 5 loop
    v_day := v_day + 1;
  end loop;
  return (v_day + time '09:00') at time zone p_zone;
end;
$$;

-- The start of p_at's day in the account's zone (the caps' and the release's day).
create function private.outreach_day(p_client_id bigint, p_at timestamptz) returns timestamptz
language sql stable set search_path = ''
as $$
  select ((p_at at time zone c.timezone)::date)::timestamp at time zone c.timezone from public.clients c where c.id = p_client_id;
$$;

-- The caps' lock of the account's day of p_at (fix round 1, EN457 M7): the day in the account's own zone, the same day outreach_day starts,
-- never the session's TimeZone. sender_mailbox_take and the release take it.
create function private.outreach_caps_lock(p_client_id bigint, p_at timestamptz) returns void
language sql volatile set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('outreach_caps:' || c.id || ':' || to_char((p_at at time zone c.timezone)::date, 'YYYY-MM-DD'), 0))
  from public.clients c where c.id = p_client_id;
$$;

-- EN424, OB020: the sending name is recorded and holds no word of private.ob_words(), read as words.ts reads plain text (NFKD with the marks
-- off, lower case, whole word, "*" a stem, a phrase's words split by any non-letters). ponytail: look-alike letters and digits spelling
-- letters are words.ts's alone (EN428 C8: one full matcher); the engine checks the name with it before the gate (src/lib/outreach/send.ts).
create function private.outreach_name_restricted(p_name text) returns boolean
language sql immutable set search_path = ''
as $$
  select p_name is null or btrim(p_name) = '' or exists (
    select 1 from unnest(private.ob_words()) w
    where lower(regexp_replace(normalize(p_name, NFKD), '[\u0300-\u036f]', '', 'g'))
          ~ ('(^|[^[:alpha:]])' || replace(rtrim(lower(w), '*'), ' ', '[^[:alpha:]]+') || case when w like '%*' then '' else '([^[:alpha:]]|$)' end));
$$;

-- ---------------------------------------------------------------- the three caps (EN428 C9)

-- Whether mailbox p_mailbox may send one more outreach email on p_at's day: under its cap_today (the health job's one source; at most 25),
-- its domain's 50 and its account's 100, counting the outreach emails begun that day that went or may have. One lock per account and day:
-- every mailbox of the account takes it, so two takers of one domain or account cannot both pass the last place (a lock per mailbox alone
-- would let two mailboxes of one domain past its cap at once). Called inside message_begin's transaction (the gate), where the message is
-- written before the lock goes, so the next taker counts it.
create function public.sender_mailbox_take(p_mailbox bigint, p_at timestamptz) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  v public.sender_mailboxes;
  v_day timestamptz;
begin
  select * into v from public.sender_mailboxes m where m.id = p_mailbox;
  if not found or p_at is null then
    return false;
  end if;
  v_day := private.outreach_day(v.client_id, p_at);
  perform private.outreach_caps_lock(v.client_id, p_at);
  return (select count(*) filter (where m.mailbox_id = v.id) < least(v.cap_today, 25)
                 and count(*) filter (where b.domain_id = v.domain_id) < 50
                 and count(*) < 100
          from public.messages m join public.sender_mailboxes b on b.client_id = m.client_id and b.id = m.mailbox_id
          where m.client_id = v.client_id and m.purpose = 'outreach' and m.direction = 'out' and m.status = any (c_counted)
            and m.created_at >= v_day and m.created_at < v_day + interval '1 day');
end;
$$;

-- ---------------------------------------------------------------- the one gate (newest body: 20261017212339_calls_outbound.sql)

-- As before for every purpose, with purpose outreach and its branch (spec "The one gate"). p_outreach (message_begin's): check_id,
-- mailbox_id, subject, footer (the body's last paragraph), token (the unsubscribe token in the footer's link), user_id (who pressed Send),
-- extra (the send named a To, CC or BCC of its own).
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

-- Every other caller (engine_begin's own messages, call_start, signing, partners, the inbox's one-off sends) keeps its nine arguments.
create or replace function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                  p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz) returns jsonb
language sql set search_path = ''
as $$
  select private.send_gate(p_client_id, p_contact_id, p_channel, p_purpose, p_workflow_id, p_kind, p_content_class, p_send_anyway, p_at, null::jsonb);
$$;

revoke execute on function private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz),
  private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz, jsonb)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- message_begin (newest body: 20261026210359_outreach_messages_fixes.sql)

-- As before, with the R6c-3 lines marked: the gate gets the outreach email; the message keeps its unsubscribe token's hash and its address's
-- block hash.
create or replace function public.message_begin(p_client_id bigint, p_contact_id bigint, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_assist text := p_send ->> 'ai_assist';
  v_request uuid;
  v_user uuid;
  v_phone text;
  v_email text;
  v_gate jsonb;
  v_found public.messages;
  v_message bigint;
  v_check public.outreach_checks;
  v_lead public.outbound_leads;
  v_parts text[];
begin
  if p_send is null or jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
     or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'outreach') or p_send ->> 'body' is null
     or p_send ->> 'request_id' is null then
    raise exception 'p_send is not a customer message with a request id' using errcode = '22023';
  end if;
  -- Task R6c-1: outreach is email only
  if v_purpose = 'outreach' and v_channel <> 'email' then
    raise exception 'Outreach is sent by email only.' using errcode = '22023';
  end if;
  -- fix round 1 (EN454 M5): an outreach email never goes as send anyway
  if v_purpose = 'outreach' and coalesce((p_send ->> 'send_anyway')::boolean, false) then
    raise exception 'Outreach never goes as send anyway.' using errcode = '22023';
  end if;
  -- Task R4c-2: only Auto-pilot's own send (no member) is marked here, with what it used
  if v_assist is not null and (v_assist <> 'auto' or p_send ->> 'user_id' is not null or coalesce(jsonb_typeof(p_send -> 'ai_sources'), '') <> 'object'
                               or coalesce(p_send ->> 'reply_to', '') !~ '^[0-9]{1,18}$') then
    raise exception 'only Auto-pilot''s own send is marked as it begins, with what it used and the text it answers' using errcode = '22023';
  end if;
  v_request := (p_send ->> 'request_id')::uuid;
  v_user := (p_send ->> 'user_id')::uuid;
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null) then
    raise exception 'The client was not found' using errcode = '23503';
  end if;
  if v_user is not null and p_client_id not in (select private.client_ids_of(v_user)) then
    raise exception 'That person does not work on this client.' using errcode = 'EN001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('send:' || p_contact_id, 0));
  select * into v_found from public.messages m where m.client_id = p_client_id and m.request_id = v_request;
  if found then
    return jsonb_build_object('existing', v_found.status, 'message_id', v_found.id);
  end if;
  -- locked for share to the end of this call: the address the gate checks is the one returned
  select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id for share;
  if not found then
    raise exception 'The contact was not found' using errcode = '23503';
  end if;
  -- Task R6c-1 (EN428 C4): an outreach email is the text of a passed check of this contact's lead, from a mailbox, with the footer
  if v_purpose = 'outreach' then
    if coalesce(p_send ->> 'check_id', '') ~ '^[1-9][0-9]{0,17}$' then
      select * into v_check from public.outreach_checks c where c.client_id = p_client_id and c.id = (p_send ->> 'check_id')::bigint for share;
      select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v_check.lead_id;
    end if;
    -- fix round 1 (EN453, EN454 I1): approved by a person (approved_at; approved_by is set null when a login is removed)
    if v_check.id is null or not v_check.passed or v_check.approved_at is null or v_lead.contact_id is distinct from p_contact_id then
      raise exception 'Outreach needs a passed and approved check of this contact''s lead.' using errcode = 'OB010';
    end if;
    -- the footer is the body's last paragraph; the hash is of the subject, a blank line and the body above it
    v_parts := regexp_match(p_send ->> 'body', '^(.*)\n\n([^\n]*)$');
    if v_parts is null or v_check.content_sha256 is distinct from
         encode(sha256(convert_to((p_send ->> 'subject') || E'\n\n' || v_parts[1], 'UTF8')), 'hex') then
      raise exception 'Outreach is sent exactly as checked.' using errcode = 'OB010';
    end if;
    if coalesce(p_send ->> 'mailbox_id', '') !~ '^[1-9][0-9]{0,17}$' then
      raise exception 'Outreach is sent from a mailbox.' using errcode = 'OB010';
    end if;
    -- spec "Footer": "{Person}, {company_name}, {postal address}. This is a sales email from {company_name}. Why you got it: we looked at
    -- {site} on {date}. Not interested? Reply "stop" or use this link and we will not email you again: {link}." (R6c-3 checks its token)
    if v_parts[2] ~ '[[:cntrl:]]' or strpos(v_parts[2], ', ' || v_check.company_name || ', ') < 2
       or strpos(v_parts[2], '. This is a sales email from ' || v_check.company_name || '. Why you got it: we looked at ') = 0
       or v_parts[2] !~ '\. Not interested\? Reply "stop" or use this link and we will not email you again: https?://[^[:space:]]+\.$'
       -- fix round 1 (EN454 M1): the postal address, between the sender line and the sales sentence, is not blank (carry C217: R6c-3
       -- compares the whole footer, the postal address and the site and day included, and checks its words)
       or btrim(split_part(substr(v_parts[2], strpos(v_parts[2], ', ' || v_check.company_name || ', ') + char_length(v_check.company_name) + 4),
                           '. This is a sales email from ', 1)) = '' then
      raise exception 'Outreach ends with the footer.' using errcode = 'OB010';
    end if;
  end if;
  if v_assist = 'auto' and exists (select 1 from public.messages m
                                   where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out'
                                     and m.sent_by is not null and m.id > (p_send ->> 'reply_to')::bigint) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'STAFF_REPLIED');
  end if;
  -- Task R6c-3: the gate's outreach branch reads the outreach email (its check, mailbox, subject, footer and token, who pressed Send)
  v_gate := private.send_gate(p_client_id, p_contact_id, v_channel, v_purpose, null, p_send ->> 'kind', p_send ->> 'content_class',
                              coalesce((p_send ->> 'send_anyway')::boolean, false), now(),
                              case when v_purpose = 'outreach' then
                                jsonb_build_object('check_id', v_check.id, 'mailbox_id', (p_send ->> 'mailbox_id')::bigint, 'subject', p_send ->> 'subject',
                                                   'footer', v_parts[2], 'token', p_send ->> 'unsubscribe_token', 'user_id', v_user,
                                                   'extra', p_send ?| array['to', 'cc', 'bcc'])
                              end);
  -- the gate checks a text's number (NO_PHONE); an email needs an address too
  if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
    v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    return jsonb_build_object('go', false) || v_gate;
  end if;
  -- Ruling EN363: Auto-pilot never takes the contact's last text of the day (send_gate's CAP_SMS count over 24 hours), so the person it hands
  -- over to can always reply ({go: false, reason: LAST_TEXT})
  if v_assist = 'auto' and v_channel = 'sms'
     and (select count(*) from public.messages m
          where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.channel = 'sms'
            and m.status = any (array['sending', 'sent', 'delivered', 'unknown', 'demo']) and m.created_at > now() - interval '24 hours') + 1
         >= (select s.sms_per_day from public.messaging_settings s where s.client_id = p_client_id) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'LAST_TEXT');
  end if;

  -- the redact_message trigger stores the masked copy (Task 5)
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body, request_id, sent_by,
                               ai_assist, ai_sources, check_id, content_sha256, mailbox_id, address_source)
  values (p_client_id, p_contact_id, v_channel, 'out', v_purpose, p_send ->> 'kind', 'sending', p_send ->> 'provider', p_send ->> 'subject',
          p_send ->> 'body', v_request, v_user, v_assist, case when v_assist is not null then p_send -> 'ai_sources' end,
          v_check.id, v_check.content_sha256, case when v_purpose = 'outreach' then (p_send ->> 'mailbox_id')::bigint end, v_lead.address_source)
  returning id into v_message;
  -- Task R6c-3: the message's unsubscribe link (its token's hash and the block hash of the address it goes to; never expires). The lead is
  -- contacted once the email went (fix round 1, EN457 M10: private.outreach_lead_contacted)
  if v_purpose = 'outreach' and coalesce(p_send ->> 'unsubscribe_token', '') ~ '^[A-Za-z0-9_-]{43}$' then
    insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256)
    values (sha256(convert_to(p_send ->> 'unsubscribe_token', 'UTF8')), p_client_id, v_message, private.email_hash(private.email_canonical(v_email)));
  end if;
  -- carry C216: a demo agency's outreach is recorded as a demo send, as every demo send is (message_finish's demo path: status demo, sent_at,
  -- the timeline line), and is never handed to a sender: no go and no address
  if v_purpose = 'outreach' and exists (select 1 from public.clients c join public.agencies g on g.id = c.agency_id where c.id = p_client_id and g.is_demo) then
    perform public.message_finish(p_client_id, v_message, 'sent', 'demo', null);
    return jsonb_build_object('go', false, 'decision', 'demo', 'message_id', v_message);
  end if;
  return jsonb_build_object('go', true, 'message_id', v_message, 'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false),
                            'to', to_jsonb(case when v_channel = 'sms' then v_phone else v_email end));
end;
$$;
revoke execute on function public.message_begin(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.message_begin(bigint, bigint, jsonb) to service_role;

-- Fix round 1 (EN457 M10; C217, EN454 M7): a lead is contacted once an outreach email of its check went or may have gone (sent, delivered,
-- unknown, demo), whichever path recorded it (engine_finish, message_finish); a begun email that failed leaves it as it was. Fix round 2
-- (EN460 I3): an ended lead too (its run failed, then a person's Retry sent it).
create function private.outreach_lead_contacted() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.outbound_leads l set state = 'contacted'
  from public.outreach_checks c
  where c.client_id = new.client_id and c.id = new.check_id and l.client_id = c.client_id and l.id = c.lead_id and l.state in ('ready', 'kept', 'approved', 'ended');
  return null;
end;
$$;
revoke execute on function private.outreach_lead_contacted() from public, anon, authenticated, service_role;
create trigger outreach_lead_contacted after insert or update of status on public.messages
  for each row when (new.purpose = 'outreach' and new.status in ('sent', 'delivered', 'unknown', 'demo') and new.check_id is not null)
  execute function private.outreach_lead_contacted();

-- Fix round 2 (EN460 I3): a prospecting run that ends (completed, exited or failed) while its lead was released and not emailed yet ends the
-- lead: state ended, its reason the run's code in lower case (outreach_blocked, gmail_bad_recipient), else the run's status (a code the
-- reason column cannot hold, such as OB015, or none). A person's Retry of a failed run may still send it (then contacted, above).
create function private.outreach_lead_ended() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.outbound_leads l
  set state = 'ended', reason = case when lower(new.error_code) ~ '^[a-z_]{1,40}$' then lower(new.error_code) else new.status end
  from public.outbound_runs o
  where o.client_id = new.client_id and o.workflow_id = new.workflow_id and o.kind = 'prospecting'
    and l.client_id = o.client_id and l.run_id = o.id and l.contact_id = new.contact_id and l.state = 'approved' and l.released_at is not null;
  return null;
end;
$$;
revoke execute on function private.outreach_lead_ended() from public, anon, authenticated, service_role;
create trigger outreach_lead_ended after update of status on public.enrollments
  for each row when (new.status in ('completed', 'exited', 'failed') and old.status is distinct from new.status and new.contact_id is not null and not new.test)
  execute function private.outreach_lead_ended();

-- Fix round 2 (EN460 I3): whether a released lead's run is live: its contact has a run of its run's workflow that is active or paused
create function private.outbound_lead_live(p_client bigint, p_run bigint, p_contact bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.outbound_runs o
                 join public.enrollments e on e.client_id = o.client_id and e.workflow_id = o.workflow_id
                 where o.client_id = p_client and o.id = p_run and e.contact_id = p_contact and e.status in ('active', 'paused') and not e.test)
$$;

-- ---------------------------------------------------------------- engine_begin (newest body: 20261016150426_engine_fix_round_1.sql)

-- As before, with an outreach email (the send step of a prospecting run's workflow) begun through message_begin under the run's lease: its
-- check, footer and gate are message_begin's, and the message joins the step's run. A demo agency's is recorded there as a demo send; the step
-- then runs with no message of its own (the engine's demo marks it done).
create or replace function public.engine_begin(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_node_id text, p_visit_no int,
                                    p_provider text, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  s public.step_runs;
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_users uuid[];
  v_phone text;
  v_email text;
  v_gate jsonb := '{"first_sms": false}';
  v_to jsonb;
  v_step bigint;
  v_message bigint;
  v_begun jsonb;
begin
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  -- an expired lease may be claimed again at any moment: no step begins on it
  if r.id is null or r.node_id is distinct from p_node_id or r.visit_no is distinct from p_visit_no or r.locked_until <= now() then
    return '{"applied": false, "reason": "STALE"}';
  end if;
  if r.visit_no >= 500 then
    return private.engine_loop_pause(r);
  end if;

  select * into s from public.step_runs x where x.enrollment_id = r.id and x.node_id = r.node_id and x.visit_no = r.visit_no;
  if found then
    return jsonb_build_object('existing', s.status, 'step_run_id', s.id, 'message_id', s.message_id);
  end if;

  if p_send is not null then
    if jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
       or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'internal', 'outreach') or p_send ->> 'body' is null then
      raise exception 'p_send is not a message' using errcode = '22023';
    end if;
    if p_send ? 'tag' and (jsonb_typeof(p_send -> 'tag') <> 'string' or char_length(btrim(p_send ->> 'tag')) not between 1 and 50 or v_purpose = 'internal') then
      raise exception 'a message''s tag is 1 to 50 characters, on a message to a customer' using errcode = '22023';
    end if;
    if v_purpose = 'outreach' then
      -- Task R6c-3: the one way out for prospecting email (message_begin: the check, the footer, the gate); a new request each try, since a
      -- step begins once (its step run) and a freed step's message failed
      if r.contact_id is null or p_send ? 'tag' or p_send ? 'request_id' then
        raise exception 'an outreach email is to the run''s contact, with no tag, and begins with its own request' using errcode = '22023';
      end if;
      v_begun := public.message_begin(r.client_id, r.contact_id, p_send || jsonb_build_object('request_id', gen_random_uuid()));
      if v_begun ->> 'decision' = 'demo' then
        v_to := null; -- recorded as a demo send by message_begin; nothing to hand over
      elsif coalesce((v_begun ->> 'go')::boolean, false) then
        v_message := (v_begun ->> 'message_id')::bigint;
        v_to := v_begun -> 'to';
      else
        return jsonb_build_object('go', false) || (v_begun - 'go');
      end if;
    elsif v_purpose = 'internal' then
      -- a staff notice: no gate and no send lock; members who reach the client only (Task 82 adds texts)
      if v_channel <> 'email' or jsonb_typeof(p_send -> 'to_user_ids') is distinct from 'array' then
        raise exception 'a staff notice is an email to members' using errcode = '22023';
      end if;
      v_users := array(select x::uuid from jsonb_array_elements_text(p_send -> 'to_user_ids') as x);
      if cardinality(v_users) = 0 then
        raise exception 'a staff notice needs a member' using errcode = '22023';
      end if;
      if exists (select 1 from unnest(v_users) as u where r.client_id not in (select private.client_ids_of(u))) then
        raise exception 'That person does not work on this client.' using errcode = 'EN001';
      end if;
      select coalesce(jsonb_agg(u.email order by u.email), '[]'::jsonb) into v_to
      from auth.users u where u.id = any (v_users) and u.email is not null;
      if jsonb_array_length(v_to) = 0 then
        raise exception 'None of these members has an email address' using errcode = '22023';
      end if;
    else
      if r.contact_id is null then
        raise exception 'A message to a customer needs the run''s contact' using errcode = '23514';
      end if;
      perform pg_advisory_xact_lock(hashtextextended('send:' || r.contact_id, 0));
      -- locked for share to the end of this call: the address the gate checks is the one returned
      select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = r.contact_id for share;
      v_gate := private.send_gate(r.client_id, r.contact_id, v_channel, v_purpose, r.workflow_id, p_send ->> 'kind', p_send ->> 'content_class',
                                  coalesce((p_send ->> 'send_anyway')::boolean, false), now());
      -- the gate checks a text's number (NO_PHONE); an email needs an address too
      if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
        v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
      end if;
      if v_gate ->> 'decision' is distinct from 'send' then
        return jsonb_build_object('go', false) || v_gate;
      end if;
      v_to := to_jsonb(case when v_channel = 'sms' then v_phone else v_email end);
      -- Task 92-8 fix round 1 (review I-1): the step's "tag when it goes" must fit. A contact with 50 tags (the most a contact holds) who
      -- lacks it is held as the gate holds (TAGS_FULL, a day [A] as ZONE_NEEDED, a task for staff): nothing goes, so the ask is never sent
      -- without its "asked" mark. The tag itself is added when the outcome is recorded (engine_finish, review M-1).
      if p_send ? 'tag' and exists (select 1 from public.contacts k
                                    where k.id = r.contact_id and not btrim(p_send ->> 'tag') = any (k.tags) and cardinality(k.tags) >= 50) then
        return jsonb_build_object('go', false, 'decision', 'hold', 'reason', 'TAGS_FULL', 'until', now() + interval '24 hours', 'fallback', 'task');
      end if;
    end if;
  end if;

  insert into public.step_runs (client_id, enrollment_id, node_id, visit_no, status, attempt, provider, lease_until, tag_when_sent)
  values (r.client_id, r.id, r.node_id, r.visit_no, 'started', r.attempt, p_provider, r.locked_until, btrim(p_send ->> 'tag'))
  returning id into v_step;
  if v_purpose = 'outreach' then
    -- Task R6c-3: message_begin wrote the email; it joins this run and step
    if v_message is not null then
      update public.messages m set enrollment_id = r.id, step_run_id = v_step where m.client_id = r.client_id and m.id = v_message;
      update public.step_runs x set message_id = v_message where x.id = v_step;
    end if;
  elsif p_send is not null then
    -- the redact_message trigger stores the masked copy (Task 5)
    insert into public.messages (client_id, contact_id, enrollment_id, step_run_id, channel, direction, purpose, kind, status, provider,
                                 subject, body)
    values (r.client_id, case when v_purpose <> 'internal' then r.contact_id end, r.id, v_step, v_channel, 'out', v_purpose, p_send ->> 'kind',
            'sending', p_provider, p_send ->> 'subject', p_send ->> 'body')
    returning id into v_message;
    update public.step_runs x set message_id = v_message where x.id = v_step;
  end if;
  return jsonb_build_object('go', true, 'step_run_id', v_step, 'message_id', v_message,
                            'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false), 'to', v_to);
end;
$$;
revoke execute on function public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb) from public, anon, authenticated;
grant execute on function public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb) to service_role;

-- ---------------------------------------------------------------- the people's settings (owners and admins of Trifecta's own account)

-- H7 (EN428 C7): Stop all prospecting email, on or off. The gate holds every outreach email while it is on; finding, drafting and replies go
-- on. A settings row is made when the account has none.
create function public.outreach_stop_set(p_client_id bigint, p_stopped boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id); -- membership and aal2 first (require_client_access), then the role
  perform private.require_own_account(p_client_id);
  if p_stopped is null then
    raise exception 'on or off' using errcode = '22023';
  end if;
  insert into public.messaging_settings as m (client_id, outreach_stopped) values (p_client_id, p_stopped)
  on conflict (client_id) do update set outreach_stopped = excluded.outreach_stopped;
  perform private.audit(k.agency_id, k.id, case when p_stopped then 'outreach.stopped' else 'outreach.resumed' end, 'client', k.id::text, null, null,
                        (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- Screen decision 6: the account's prospecting email mode. Lowering it lowers every run at once (a run's mode is never above it); raising
-- it raises none.
create function public.outreach_mode_set(p_client_id bigint, p_mode text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c_modes constant text[] := array['off', 'by_hand', 'automatic'];
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  if p_mode is null or not p_mode = any (c_modes) then
    raise exception 'off, by_hand or automatic' using errcode = '22023';
  end if;
  insert into public.messaging_settings as m (client_id, outreach_email_mode) values (p_client_id, p_mode)
  on conflict (client_id) do update set outreach_email_mode = excluded.outreach_email_mode;
  update public.outbound_runs r set email_mode = p_mode
  where r.client_id = p_client_id and array_position(c_modes, r.email_mode) > array_position(c_modes, p_mode);
  perform private.audit(k.agency_id, k.id, 'outreach.mode_set', 'client', k.id::text, null, jsonb_build_object('mode', p_mode), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- The footer's postal address (spec "Footer"), one line; null clears it: runs cannot start (OB004), and each lead's email step then holds
-- (OUTREACH_FOOTER, an hour at a time; fix round 1, EN457 I1) until it is set again. The words prospecting email never uses are refused by
-- the action first (words.ts, EN428 C8). Audited, as Stop all and the mode are (EN457 M11).
create function public.outreach_postal_set(p_client_id bigint, p_address text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v text := nullif(btrim(p_address), '');
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  if char_length(v) > 200 or v ~ '[[:cntrl:]]' then
    raise exception 'one line of at most 200 characters' using errcode = '22023';
  end if;
  insert into public.messaging_settings as m (client_id, postal_address) values (p_client_id, v)
  on conflict (client_id) do update set postal_address = excluded.postal_address;
  perform private.audit(k.agency_id, k.id, 'outreach.postal_set', 'client', k.id::text, null, jsonb_build_object('postal_address', v), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- ---------------------------------------------------------------- Send by hand (Screen decision 3) and Waiting for Send

-- The person's Send on one approved email (p_message: its check, outreach_checks.id; the email has no messages row until it begins): owners,
-- admins and the run's reviewers, as for approving it. It must be approved already (EN453: Send never stands in for the approval; OB030)
-- and not gone yet (55000: a message of it that went or may have gone; one that failed may be sent again, fix round 1 EN457 M4). It records
-- who pressed Send (the gate's by-hand rule reads it) and wakes the lead's run held at its step; the gate still applies when the email
-- begins (the caps, the window, the blocks; a held email says why).
create function public.outbound_send_now(p_client bigint, p_message bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_checks;
  v_lead public.outbound_leads;
  v_run public.outbound_runs;
  v_me uuid := (select auth.uid());
begin
  perform private.require_client_access(p_client); -- membership, then aal2
  perform private.require_own_account(p_client);
  select * into v from public.outreach_checks c where c.client_id = p_client and c.id = p_message and c.kind = 'draft' for update;
  if not found then
    raise exception 'email not found' using errcode = '42501';
  end if;
  select * into v_lead from public.outbound_leads l where l.client_id = p_client and l.id = v.lead_id;
  select * into v_run from public.outbound_runs r where r.client_id = p_client and r.id = v_lead.run_id;
  if not (private.is_client_admin(p_client) or v_me = any (v_run.reviewers)) then
    raise exception 'Only owners, admins and the run''s reviewers send its emails.' using errcode = 'CR007';
  end if;
  if not v.passed then
    raise exception 'This email has not passed the checks.' using errcode = 'OB010';
  end if;
  if v.approved_at is null then
    raise exception 'Approve this email before you send it.' using errcode = 'OB030';
  end if;
  if exists (select 1 from public.messages m where m.client_id = p_client and m.check_id = v.id
             and m.status in ('sending', 'sent', 'delivered', 'unknown', 'demo')) then
    raise exception 'This email went already, or is going now.' using errcode = '55000';
  end if;
  update public.outreach_checks c set sent_by = v_me where c.id = v.id;
  -- the lead's run held at its step (for a person's Send, or by a refusal it retries) wakes now (a run some executor holds is left to it)
  update public.enrollments e set next_run_at = now()
  where e.client_id = p_client and e.workflow_id = v_run.workflow_id and e.contact_id = v_lead.contact_id and e.status = 'active'
    and e.error_code is not null and (e.locked_until is null or e.locked_until < now());
  perform private.audit(k.agency_id, k.id, 'outreach.send_pressed', 'outreach_check', v.id::text, null, jsonb_build_object('lead_id', v.lead_id), v_me)
  from public.clients k where k.id = p_client;
end;
$$;

-- Waiting for Send (Screen decision 3): the approved emails of runs that send by hand (the account's mode and the run's), not gone yet: a
-- first email once its lead is released into the run's sequence, a follow-up once approved. With the mailbox it goes from, who pressed Send
-- (null until then), why its run waits now (its hold's reason and time, or null), whether the caller may press Send (owners, admins and
-- the run's reviewers), and its last send's error when that send failed (fix round 1, EN457 M4: a failed send stays waiting), with the
-- mailbox's pause reason. Members who reach the account read it.
create function public.outbound_waiting(p_client_id bigint)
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
    and least(array_position(c_modes, coalesce((select s.outreach_email_mode from public.messaging_settings s where s.client_id = p_client_id), 'by_hand')),
              array_position(c_modes, o.email_mode)) = 2
  order by c.approved_at, c.id;
end;
$$;

-- ---------------------------------------------------------------- the release (job release, at each window opening)

-- Spec "The one gate": leads are released daily up to the run's cap and the room under the caps, and each keeps its mailbox. For each running
-- prospecting run of Trifecta's own account (not in Deleted; email not stopped or off) whose workflow is on and starts by hand: its approved
-- leads with an approved first email that passed, oldest approval first, each with its mailbox (its own, else a mailbox of the person the
-- email was written for with the most room), until the run's daily cap (none: 100) or the room is used: a mailbox's cap_today, its domain's
-- 50 and the account's 100, less what went out today and what was released and has not gone yet (fix round 1, EN457 M5: of any day;
-- fix round 2, EN460 I3: of an earlier day only while its run is live, so a lead whose run ended or never started frees its slot). The
-- mailbox's person and first name are the draft's (EN457 M12). Each released lead's contact starts the run's workflow (a manual start,
-- once per lead). Answers how many were released. The gate still decides every email.
create function public.outbound_release(p_at timestamptz) returns int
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

-- ---------------------------------------------------------------- the unsubscribe link (spec "Stops and blocks"; EN428 C29)

-- The block writer's form for an address known only by its block hash (fix round 1, EN457 I2: an unsubscribe link outlives its contact):
-- the same row, kind and conflict rule as outreach_block_write's for an email.
create function private.outreach_block_write_hashed(p_scope text, p_client_id bigint, p_email_sha256 bytea, p_source text) returns void
language sql security definer set search_path = ''
as $$
  insert into private.outreach_blocks (scope, client_id, kind, value_sha256, source) values (p_scope, p_client_id, 'email', p_email_sha256, p_source)
  on conflict on constraint outreach_blocks_key do nothing;
$$;
revoke execute on function private.outreach_block_write_hashed(text, bigint, bytea, text) from public, anon, authenticated, service_role;

-- The token of an outreach email's link (/u/<token>, its page's button or the mailbox provider's one-click POST): a client address block for
-- the address it went to, written at once by its block hash (the link outlives the message and the contact, EN457 I2), and the link's use
-- noted (R6c-4 counts unsubscribes per mailbox). An unknown, used or tampered token does nothing, and the answer is the same either way.
create function public.outreach_unsubscribe(p_token text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v private.outreach_links;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{43}$' then
    return;
  end if;
  select * into v from private.outreach_links x where x.token_sha256 = sha256(convert_to(p_token, 'UTF8')) for update;
  if not found then
    return;
  end if;
  perform private.outreach_block_write_hashed('client', v.client_id, v.email_sha256, 'unsubscribe');
  update private.outreach_links x set unsubscribed_at = coalesce(x.unsubscribed_at, now()) where x.token_sha256 = v.token_sha256;
end;
$$;

-- Fix round 1 (EN457 M1): the app's own https origin (APP_URL's), written by the release job; an unaligned link may use only it.
create function public.platform_app_origin_set(p_origin text) returns void
language sql security definer set search_path = ''
as $$
  update private.platform_settings s set app_origin = p_origin where s.app_origin is distinct from p_origin;
$$;

-- The domain's link address checked (Settings → Sending, with its records): u.<domain> answered the app's unsubscribe page, or not.
create function public.sender_domain_links_checked(p_client_id bigint, p_domain_id bigint, p_aligned boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.sender_domains d set links_aligned_at = case when p_aligned then coalesce(d.links_aligned_at, now()) end
  where d.client_id = p_client_id and d.id = p_domain_id;
  if not found then
    raise exception 'domain not found' using errcode = '42501';
  end if;
end;
$$;

-- ---------------------------------------------------------------- H12: what stops a run from starting (EN428 C12; owned by lane 1 from here)

-- As created empty by R6a-1 (20261025192817_outbound_core.sql), now: 'postal_address' (the footer's, Settings → Sending), 'sequence' (the run's
-- workflow, not in Deleted, published, started by hand, with one step-1 prospecting email, at most 3, and a send), 'company_name' (an
-- approved email of the run whose sending name holds a word prospecting email never uses, EN424). R6c-4 adds the mailbox and its seed test.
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
                      where c.approved_at is not null and private.outreach_name_restricted(c.company_name)) then 'company_name' end
  ], null);
$$;

-- ---------------------------------------------------------------- C220: expiry (newest body: 20261026180633_outbound_pipeline.sql)

-- As before, and never a lead whose contact was sent an outreach email (carry C220: its sends stay with their lead for the windows and gates).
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
                             where m.client_id = l.client_id and m.contact_id = l.contact_id and m.purpose = 'outreach' and m.direction = 'out')
           order by l.expires_at, l.id limit 1000 loop
    perform private.outbound_lead_remove(r.client_id, r.id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------- Health: Links not aligned yet (newest body: 20261024223817_booking_page.sql)

-- As in 20261024223817_booking_page.sql, with the Links not aligned yet problem.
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

revoke execute on function private.health_check() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- moving runs (fix round 2, EN460 R2; newest body: 20261011185029_workflow_trash_guards.sql)

-- Whether a workflow version writes prospecting email: an ai_draft step in outreach mode (step.ts prospecting(), the engine's own test)
create function private.workflow_writes_outreach(p_definition jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_path_exists(p_definition, 'strict $.** ? (@.type == "action" && @.kind == "ai_draft" && @.params.mode == "outreach")'), false)
$$;

-- As in 20261011185029_workflow_trash_guards.sql, and (fix round 2, EN460 R2) a move that would take runs on a version that writes
-- prospecting email onto one that does not is refused (OB031): such a run would send its follow-ups as ordinary email. The count (p_apply
-- false) still answers, so the builder shows the move; the move itself says why.
create or replace function public.workflow_move_runs(p_workflow_id bigint, p_apply boolean) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_version_id bigint;
  v_node_ids text[];
  v_count int;
  v_ids bigint[];
  v_deleted timestamptz;
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_admin(v_client_id);
  select w.current_version_id, w.deleted_at into v_version_id, v_deleted from public.workflows w where w.id = p_workflow_id for update;
  if v_deleted is not null then
    raise exception 'restore this workflow first' using errcode = 'WF007';  -- Task 78: its paused runs wait for the restore as they are
  end if;
  -- every id in the current version, read once (no version: none, so nothing moves)
  v_node_ids := array(select jsonb_path_query(v.definition, '$.**.id') #>> '{}' from public.workflow_versions v where v.id = v_version_id);

  if p_apply and not private.workflow_writes_outreach((select v.definition from public.workflow_versions v where v.id = v_version_id))
     and exists (select 1 from public.enrollments e join public.workflow_versions v on v.client_id = e.client_id and v.id = e.version_id
                 where e.client_id = v_client_id and e.workflow_id = p_workflow_id and e.status in ('active', 'paused', 'failed') and not e.test
                   and e.version_id <> v_version_id and e.node_id = any (v_node_ids) and private.workflow_writes_outreach(v.definition)) then
    raise exception 'These runs send prospecting email, and the published version has no prospecting email step.' using errcode = 'OB031';
  end if;

  with candidates as (
    select e.id
    from public.enrollments e
    where e.client_id = v_client_id and e.workflow_id = p_workflow_id
      and e.status in ('active', 'paused', 'failed') and not e.test
      and e.version_id <> v_version_id
      and (e.locked_until is null or e.locked_until < now())
      and e.node_id = any (v_node_ids)
    for update),
  moved as (
    update public.enrollments e
    set version_id = v_version_id, locked_until = null
    from candidates c
    where p_apply and e.id = c.id
    returning e.id)
  select (select count(*) from candidates), (select array_agg(id) from moved) into v_count, v_ids;

  if v_ids is not null then
    perform private.enrollment_events_add(v_ids, 'moved');
    perform private.audit(c.agency_id, c.id, 'workflow.runs_moved', 'workflow', p_workflow_id::text, null,
                          jsonb_build_object('runs', cardinality(v_ids)), (select auth.uid()))
    from public.clients c where c.id = v_client_id;
  end if;
  return v_count;
end;
$$;
revoke execute on function public.workflow_move_runs(bigint, boolean) from public, anon;
grant execute on function public.workflow_move_runs(bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- grants

revoke execute on function private.outreach_window_opens(timestamptz, text), private.outreach_day(bigint, timestamptz), private.outreach_caps_lock(bigint, timestamptz),
  private.outreach_name_restricted(text), private.outbound_start_problems(bigint, bigint), private.outbound_lead_live(bigint, bigint, bigint),
  private.workflow_writes_outreach(jsonb)
  from public, anon, authenticated, service_role;
-- the people's (Trifecta's own account; each checks access first)
revoke execute on function public.outreach_stop_set(bigint, boolean), public.outreach_mode_set(bigint, text), public.outreach_postal_set(bigint, text),
  public.outbound_send_now(bigint, bigint), public.outbound_waiting(bigint)
  from public, anon;
grant execute on function public.outreach_stop_set(bigint, boolean), public.outreach_mode_set(bigint, text), public.outreach_postal_set(bigint, text),
  public.outbound_send_now(bigint, bigint), public.outbound_waiting(bigint)
  to authenticated;
-- the service role's
revoke execute on function public.sender_mailbox_take(bigint, timestamptz), public.outbound_release(timestamptz), public.outreach_unsubscribe(text),
  public.sender_domain_links_checked(bigint, bigint, boolean), public.outbound_expire(), public.platform_app_origin_set(text)
  from public, anon, authenticated;
grant execute on function public.sender_mailbox_take(bigint, timestamptz), public.outbound_release(timestamptz), public.outreach_unsubscribe(text),
  public.sender_domain_links_checked(bigint, bigint, boolean), public.outbound_expire(), public.platform_app_origin_set(text)
  to service_role;
