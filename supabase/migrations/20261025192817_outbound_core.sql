-- Task R6a-1 (lead engine spec rev 8 "Data" and "RLS"; Rulings EN416, EN419, EN428 C1, C7, C9, C12, C29, C30, EN429): the outreach tables,
-- their access rules and the single writer of outreach blocks.
--  * Client tables (outbound_runs, outbound_leads, lead_facts, lead_signals, outbound_seen): members who reach the client read them
--    (private.accessible_client_ids()); nobody writes through the API. The people's functions below write: owners and admins start,
--    pause, resume, stop, change a started run and erase; assigned staff save and move runs in Draft and Review, decide leads and add
--    blocks (spec "How a run moves").
--  * Platform tables in private (platform_settings, place_records, licence_records, outreach_blocks): no API grant. Prospecting (OB001)
--    and open map data (OB018) are Trifecta's own account's only (EN434): an own ai-agency account of the agency
--    private.platform_settings.own_agency_id names (public.platform_owner_set, the service role's only, sets it; demo:seed locally).
--  * Blocks are never deleted: outreach_blocks has no foreign key (an erasure or a client purge leaves it) and refuses update, delete
--    and truncate.
--  * One writer of blocks (private.outreach_block_write), one canonical address form (private.email_canonical) and one free-mail list
--    (private.free_mail_domains); the TS copies are parity-tested through tests/fixtures/outreach.
--  * messaging_settings.state_settings has no authenticated column grant: state_setting_save (owners, with a document) writes it, and the
--    existing settings trigger audits it. holds is not touched (EN428 C7).
--  * private.outbound_start_problems is created empty here; lane 1 owns it from R6c-3 (EN428 C12).
-- Called, not re-created (newest bodies at dispatch): private.require_client_access, require_client_admin, accessible_client_ids
-- (20261009064258_client_assignments.sql), client_ids_of and admin_client_ids (20261012170749_client_trash.sql), require_client_owner
-- (20261012194253_client_trash_grants.sql), require_module (20261010213446_plans_entitlements.sql), client_setup
-- (20261022200537_calendars.sql), email_hash (20261013100629_resend.sql), phone_hash (20261011050735_send_gate.sql), set_updated_at.

-- ---------------------------------------------------------------- platform settings

-- One row. own_agency_id: Trifecta's agency (docs/go-live.md section 5; while it is null nobody prospects or reads open map data).
create table private.platform_settings (
  id boolean primary key default true check (id),
  own_agency_id bigint references public.agencies (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index platform_settings_own_agency_idx on private.platform_settings (own_agency_id);
create trigger set_updated_at before update on private.platform_settings for each row execute function private.set_updated_at();
insert into private.platform_settings default values;

-- ---------------------------------------------------------------- open data and licence files (platform; filled by R6a-2)

create table private.place_records (
  id bigint generated always as identity primary key,
  source text not null check (source in ('overture', 'osm')),
  source_id text not null check (char_length(source_id) between 1 and 100), -- Overture GERS id or OSM id
  release text not null check (char_length(release) between 1 and 40),
  area text not null check (area ~ '^[a-z0-9-]{1,60}$'),                   -- the coverage-plan area it was imported for
  name text not null check (char_length(name) between 1 and 300),
  category text check (char_length(category) <= 100),
  address text check (char_length(address) <= 300),
  city text check (char_length(city) <= 100),
  state text check (state ~ '^[A-Z]{2}$'),
  postal text check (char_length(postal) <= 20),
  phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  website text check (char_length(website) <= 2048),
  domain text check (char_length(domain) <= 253),                         -- the website's host, for dedupe
  emails text[] not null default '{}' check (cardinality(emails) <= 10),  -- hints only
  brand text check (char_length(brand) <= 200),
  confidence real check (confidence between 0 and 1),
  operating_status text check (char_length(operating_status) <= 40),
  licence_lines text[] not null default '{}' check (cardinality(licence_lines) <= 10), -- the source's attribution
  prescreen jsonb check (prescreen is null or (jsonb_typeof(prescreen) = 'object' and octet_length(prescreen::text) <= 4000)),
  prescreened_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source, source_id)
);
create index place_records_area_idx on private.place_records (area, category);
create index place_records_state_idx on private.place_records (state, category);
create index place_records_phone_idx on private.place_records (phone_e164);
create index place_records_domain_idx on private.place_records (domain);
create trigger set_updated_at before update on private.place_records for each row execute function private.set_updated_at();

-- Confirm-only. Never an owner telephone, mailing address or full owner name.
create table private.licence_records (
  id bigint generated always as identity primary key,
  state text not null check (state ~ '^[A-Z]{2}$'),
  board text not null check (char_length(board) between 1 and 100),
  licence_type text not null check (char_length(licence_type) between 1 and 60),
  licence_number text not null check (char_length(licence_number) between 1 and 40),
  business_name text check (char_length(business_name) <= 300),
  address text check (char_length(address) <= 300),
  county text check (char_length(county) <= 100),
  phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  phone_personal boolean not null default false, -- "may be personal"
  expires_on date,
  owner_first_name text check (char_length(owner_first_name) <= 60),
  imported_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (state, board, licence_type, licence_number)
);
create index licence_records_area_idx on private.licence_records (state, licence_type, county);
create index licence_records_phone_idx on private.licence_records (phone_e164);
create trigger set_updated_at before update on private.licence_records for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- blocks (never deleted)

-- A block is a SHA-256: of the canonical address (email), of the domain (domain; never a free-mail one), of the E.164 number (phone).
-- Client scope: that client's outreach; platform scope (client_id null): every client's.
create table private.outreach_blocks (
  scope text not null check (scope in ('client', 'platform')),
  client_id bigint, -- no foreign key: a block outlives its client
  kind text not null check (kind in ('email', 'domain', 'phone')),
  value_sha256 bytea not null check (octet_length(value_sha256) = 32),
  source text not null check (source in ('unsubscribe', 'stop_reply', 'complaint', 'manual', 'erasure', 'do_not_call')),
  created_at timestamptz not null default now(),
  constraint outreach_blocks_scope_client_check check ((scope = 'platform') = (client_id is null)),
  constraint outreach_blocks_key unique nulls not distinct (kind, value_sha256, client_id)
);

create function private.outreach_blocks_kept() returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'Blocks are never changed or deleted.' using errcode = '42501';
end;
$$;
create trigger outreach_blocks_kept before update or delete on private.outreach_blocks for each row execute function private.outreach_blocks_kept();
create trigger outreach_blocks_no_truncate before truncate on private.outreach_blocks for each statement execute function private.outreach_blocks_kept();

revoke all on private.platform_settings, private.place_records, private.licence_records, private.outreach_blocks from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the client tables

create table public.outbound_runs (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  kind text not null check (kind in ('prospecting', 'winback')),
  name text not null check (char_length(name) between 1 and 100),
  status text not null default 'draft' check (status in ('draft', 'review', 'running', 'paused', 'done')),
  trades text[] not null default '{}'
    check (cardinality(trades) <= 10 and array_position(trades, null) is null and array_to_string(trades, ',') ~ '^([a-z_]{1,40}(,|$))*$'),
  -- the ordered areas ({key, name, state}), the current one and what supply is left; outbound_run_save checks the areas
  coverage_plan jsonb not null default '{"areas": [], "current": 0}'
    check (jsonb_typeof(coverage_plan) = 'object' and octet_length(coverage_plan::text) <= 20000),
  sources text[] not null default '{}' check (sources <@ array['crm', 'upload', 'overture', 'state_record', 'osm']),
  weekly_target int check (weekly_target between 1 and 1000),
  min_strength smallint not null default 3 check (min_strength between 1 and 5),
  email_mode text not null default 'by_hand' check (email_mode in ('by_hand', 'automatic', 'off')),
  daily_cap int check (daily_cap between 1 and 100),
  workflow_id bigint,
  calendar_id bigint,
  reviewers uuid[] not null default '{}' check (cardinality(reviewers) <= 10),
  ends_on date,
  paused_reason text check (paused_reason ~ '^[a-z_]{1,40}$'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outbound_runs_client_id_id_key unique (client_id, id),
  constraint outbound_runs_paused_only_check check (status = 'paused' or paused_reason is null),
  foreign key (client_id, workflow_id) references public.workflows (client_id, id) on delete set null (workflow_id),
  foreign key (client_id, calendar_id) references public.calendars (client_id, id) on delete set null (calendar_id)
);
create index outbound_runs_workflow_idx on public.outbound_runs (client_id, workflow_id);
create index outbound_runs_calendar_idx on public.outbound_runs (client_id, calendar_id);
create index outbound_runs_created_by_idx on public.outbound_runs (created_by);

-- state: check ("Check these"), kept (a person kept a flagged site), ready ("Ready to approve"), approved, skipped, contacted, done.
-- email: the address found, personal data when email_personal (kept only here, deleted with the lead).
create table public.outbound_leads (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  run_id bigint not null,
  source_refs jsonb not null default '[]' check (jsonb_typeof(source_refs) = 'array' and octet_length(source_refs::text) <= 5000),
  place_record_ids bigint[] not null default '{}' check (cardinality(place_record_ids) <= 10),
  place_id text check (place_id ~ '^[A-Za-z0-9_-]{1,300}$'), -- Google's id, for the match only (the one Google value kept)
  company_id bigint,
  company_created_by_finder boolean not null default false,
  contact_id bigint,
  opportunity_id bigint,
  audit_id bigint,
  verdict text check (verdict ~ '^[a-z_]{1,40}$'),
  reason text check (reason ~ '^[a-z_]{1,40}$'),
  strength smallint check (strength between 1 and 5),
  tier text check (tier in ('asked', 'called', 'reviews', 'only_phone', 'no_booking', 'site_weakness', 'fits')),
  state text not null check (state in ('check', 'kept', 'ready', 'approved', 'skipped', 'contacted', 'done')),
  email text check (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  email_personal boolean not null default false,
  address_source text check (address_source in ('site', 'paid', 'upload')),
  email_status text not null default 'none' check (email_status in ('none', 'found', 'mx_ok', 'no_mx', 'bounced')),
  expires_at timestamptz,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outbound_leads_client_id_id_key unique (client_id, id),
  foreign key (client_id, run_id) references public.outbound_runs (client_id, id) on delete cascade,
  foreign key (client_id, company_id) references public.companies (client_id, id) on delete cascade,
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id),
  foreign key (client_id, audit_id) references public.business_audits (client_id, id) on delete set null (audit_id)
);
create index outbound_leads_run_idx on public.outbound_leads (client_id, run_id, state);
create index outbound_leads_contact_idx on public.outbound_leads (client_id, contact_id);
create index outbound_leads_company_idx on public.outbound_leads (client_id, company_id);
create index outbound_leads_opportunity_idx on public.outbound_leads (client_id, opportunity_id);
create index outbound_leads_audit_idx on public.outbound_leads (client_id, audit_id);
create index outbound_leads_decided_by_idx on public.outbound_leads (decided_by);

-- A labelled fact with its source and date.
create table public.lead_facts (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  lead_id bigint not null,
  kind text not null check (kind ~ '^[a-z_]{1,40}$'),
  value jsonb not null check (jsonb_typeof(value) = 'object' and octet_length(value::text) <= 4000),
  source_kind text not null check (source_kind in ('site', 'audit', 'crm', 'person', 'state_record', 'overture', 'osm', 'paid', 'upload')),
  source_ref text check (char_length(source_ref) <= 2048),
  attribution text check (char_length(attribution) <= 300),
  personal boolean not null default false, -- an address that looks like a person's
  recorded_by uuid references auth.users (id) on delete set null,
  fetched_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, lead_id) references public.outbound_leads (client_id, id) on delete cascade
);
create index lead_facts_lead_idx on public.lead_facts (client_id, lead_id);
create index lead_facts_recorded_by_idx on public.lead_facts (recorded_by);

-- lead_signals points at audit findings by (client_id, id), as every client table does
alter table public.business_audit_findings add constraint business_audit_findings_client_id_id_key unique (client_id, id);

create table public.lead_signals (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  lead_id bigint not null,
  kind text not null check (kind ~ '^[a-z_]{1,40}$'),
  strength smallint not null check (strength between 1 and 5),
  finding_id bigint,
  call_id bigint,
  message_id bigint,
  seen_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, lead_id) references public.outbound_leads (client_id, id) on delete cascade,
  foreign key (client_id, finding_id) references public.business_audit_findings (client_id, id) on delete set null (finding_id),
  foreign key (client_id, call_id) references public.calls (client_id, id) on delete set null (call_id),
  foreign key (client_id, message_id) references public.messages (client_id, id) on delete set null (message_id)
);
create index lead_signals_lead_idx on public.lead_signals (client_id, lead_id);
create index lead_signals_finding_idx on public.lead_signals (client_id, finding_id);
create index lead_signals_call_idx on public.lead_signals (client_id, call_id);
create index lead_signals_message_idx on public.lead_signals (client_id, message_id);

-- The seen ledger: a business the client was offered or skipped, by key hash (private.outbound_seen_hash), kept 12 months [A]. reason:
-- not_finished (the pipeline) or the person's skip reason; a note goes with "other". An erased lead leaves its hashes only.
create table public.outbound_seen (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  key_kind text not null check (key_kind in ('phone', 'domain', 'name_postal')),
  key_hash bytea not null check (octet_length(key_hash) = 32),
  first_seen timestamptz not null default now(),
  lead_id bigint,
  reason text not null check (reason in ('not_finished', 'not_our_kind', 'wrong_or_leadgen_site', 'address_looks_wrong', 'weak_finding', 'already_talking', 'other')),
  note text check (char_length(note) between 1 and 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outbound_seen_key unique (client_id, key_hash, key_kind),
  foreign key (client_id, lead_id) references public.outbound_leads (client_id, id) on delete set null (lead_id)
);
create index outbound_seen_lead_idx on public.outbound_seen (client_id, lead_id);

create trigger set_updated_at before update on public.outbound_runs for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.outbound_leads for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.lead_facts for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.lead_signals for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.outbound_seen for each row execute function private.set_updated_at();

alter table public.outbound_runs enable row level security;
alter table public.outbound_leads enable row level security;
alter table public.lead_facts enable row level security;
alter table public.lead_signals enable row level security;
alter table public.outbound_seen enable row level security;

create policy outbound_runs_select on public.outbound_runs for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy outbound_leads_select on public.outbound_leads for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy lead_facts_select on public.lead_facts for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy lead_signals_select on public.lead_signals for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy outbound_seen_select on public.outbound_seen for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

revoke all on public.outbound_runs, public.outbound_leads, public.lead_facts, public.lead_signals, public.outbound_seen
  from public, anon, authenticated, service_role;
grant select on public.outbound_runs, public.outbound_leads, public.lead_facts, public.lead_signals, public.outbound_seen to authenticated;
grant select, insert, update, delete on public.outbound_runs, public.outbound_leads, public.lead_facts, public.lead_signals, public.outbound_seen
  to service_role;

-- ---------------------------------------------------------------- state settings (EN416, EN419, EN428 C1, C7)

-- Off until an owner attaches the registration, licence or counsel's letter (documents: the vault document id per setting that is on).
alter table public.messaging_settings
  add column state_settings jsonb not null default '{"texas_prospecting": false, "florida_sales_calls": false, "documents": {}}'
    check (jsonb_typeof(state_settings) = 'object' and octet_length(state_settings::text) <= 2000);
comment on column public.messaging_settings.state_settings is
  'R6a-1 (EN416, EN419, EN428 C1, C7): texas_prospecting, florida_sales_calls and their documents. No authenticated column grant: state_setting_save writes it.';

-- ---------------------------------------------------------------- one canonical form, one free-mail list (EN428 C9)

-- Lower case, trimmed, no trailing dot; null when nothing is left. Before private.email_hash on every outreach path. Trimmed of what
-- JavaScript's trim() removes (white space, the no-break and other Unicode spaces, the byte-order mark), whatever the database's locale,
-- so a TS copy built on trim() and toLowerCase() agrees (tests/fixtures/outreach/addresses.json).
create function private.email_canonical(p_value text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select nullif(rtrim(lower(regexp_replace(p_value, '^[\s   -     　﻿]+|'
                                                    '[\s   -     　﻿]+$', '', 'g')), '.'), '');
$$;

-- Free-mail and ISP domains: never a domain block or a dedupe key. Same list as src/lib/outreach/free-mail.ts.
create function private.free_mail_domains() returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select array['gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'aol.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com',
               'me.com', 'mac.com', 'comcast.net', 'att.net', 'sbcglobal.net', 'bellsouth.net', 'verizon.net', 'cox.net', 'charter.net', 'earthlink.net',
               'proton.me', 'protonmail.com', 'gmx.com', 'zohomail.com'];
$$;

-- The seen ledger's key: the SHA-256 of '<kind>:<value>', the value in one form: a domain canonical without a leading www., a phone's last
-- 10 digits, a name and postal code ('name|postal') lower-cased and trimmed. The finding pipeline (R6a-5) writes and reads with it.
create function private.outbound_seen_hash(p_kind text, p_value text) returns bytea
language sql immutable strict parallel safe set search_path = ''
as $$
  select sha256(convert_to(p_kind || ':' || case p_kind
    when 'domain' then regexp_replace(private.email_canonical(p_value), '^www\.', '')
    when 'phone' then right(regexp_replace(p_value, '[^0-9]', '', 'g'), 10)
    else lower(btrim(p_value)) end, 'UTF8'));
$$;

-- ---------------------------------------------------------------- the block writer and the block check (EN428 C29)

-- The one writer of blocks: the people's outbound_block_add, erasure, and later the unsubscribe, reply, complaint and do-not-call paths.
-- p_value is canonical inside. A domain block may name an address; a free-mail or ISP domain is never blocked whole, so its address is
-- blocked instead (22023 when only the domain was given). Writing a block twice keeps the first one.
create function private.outreach_block_write(p_scope text, p_client_id bigint, p_kind text, p_value text, p_source text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_kind text := p_kind;
  v_value text := private.email_canonical(p_value);
  v_domain text;
begin
  if p_kind = 'phone' then
    v_value := btrim(p_value);
    if coalesce(v_value, '') !~ '^\+[1-9][0-9]{1,14}$' then
      raise exception 'Enter the number with its country code, like +12125550100.' using errcode = '22023';
    end if;
  elsif p_kind = 'domain' then
    v_domain := regexp_replace(substring(v_value from '[^@]*$'), '^www\.', '');
    if v_domain = any (private.free_mail_domains()) then
      if position('@' in v_value) = 0 then
        raise exception 'Free email domains are never blocked whole. Block the address instead.' using errcode = '22023';
      end if;
      v_kind := 'email';
    else
      v_value := v_domain;
      if coalesce(v_value, '') !~ '^[^@\s/]+\.[^@\s/]+$' or char_length(v_value) > 253 then
        raise exception 'Enter a domain, like example.com.' using errcode = '22023';
      end if;
    end if;
  elsif p_kind is distinct from 'email' then
    raise exception 'Block an email, a domain or a phone.' using errcode = '22023';
  end if;
  if v_kind = 'email' and (coalesce(v_value, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_value) > 254) then
    raise exception 'Enter an email address.' using errcode = '22023';
  end if;
  insert into private.outreach_blocks (scope, client_id, kind, value_sha256, source)
  values (p_scope, p_client_id, v_kind, case v_kind when 'phone' then private.phone_hash(v_value) else private.email_hash(v_value) end, p_source)
  on conflict on constraint outreach_blocks_key do nothing;
end;
$$;

-- The source of a block that stops outreach to this address, domain (given, or the address's own) or number for p_client (its own blocks
-- and the platform's), or null. A number must be E.164 (22023), as the writer stores it: a number in another form is a caller's mistake,
-- never "not blocked".
create function private.outreach_blocked(p_client bigint, p_email text, p_domain text, p_phone text) returns text
language plpgsql stable set search_path = ''
as $$
declare
  v_email text := private.email_canonical(p_email);
  v_domain text := regexp_replace(private.email_canonical(p_domain), '^www\.', '');
  v_phone text := btrim(p_phone);
begin
  if v_phone !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'Check a number in E.164, like +12125550100.' using errcode = '22023';
  end if;
  return (select b.source
          from private.outreach_blocks b
          where (b.client_id is null or b.client_id = p_client)
            and ((b.kind = 'email' and b.value_sha256 = private.email_hash(v_email))
              or (b.kind = 'domain' and (b.value_sha256 = private.email_hash(v_domain)
                                         or b.value_sha256 = private.email_hash(regexp_replace(substring(v_email from '@(.*)$'), '^www\.', ''))))
              or (b.kind = 'phone' and b.value_sha256 = private.phone_hash(v_phone)))
          order by b.created_at
          limit 1);
end;
$$;

-- ---------------------------------------------------------------- the rules the people's functions share

-- Trifecta's own account (EN434): an own (internal) ai-agency account of the agency private.platform_settings.own_agency_id names; not
-- any agency's own account. While the setting is null, no account is.
create function private.is_trifecta_account(p_client_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.clients c join private.platform_settings s on s.own_agency_id = c.agency_id
                 where c.id = p_client_id and c.pack_key = 'ai-agency')
     and coalesce((private.client_setup(p_client_id) ->> 'internal')::boolean, false);
$$;

-- OB001 (spec "Run kinds", plan Global Constraints): prospecting runs only in Trifecta's own account.
create function private.require_own_account(p_client_id bigint) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if not private.is_trifecta_account(p_client_id) then
    raise exception 'Prospecting runs only in Trifecta''s own account.' using errcode = 'OB001';
  end if;
end;
$$;

-- OB018: open map data is Trifecta's own account's only (the same account as OB001).
create function private.require_trifecta_account(p_client_id bigint) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if not private.is_trifecta_account(p_client_id) then
    raise exception 'Open map data is available to Trifecta''s own account only.' using errcode = 'OB018';
  end if;
end;
$$;

-- OB017 (EN416): an area in Texas while the client's Texas setting is off.
create function private.require_texas_allowed(p_client_id bigint, p_plan jsonb) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if exists (select 1 from jsonb_array_elements(case jsonb_typeof(p_plan -> 'areas') when 'array' then p_plan -> 'areas' else '[]' end) a
             where a ->> 'state' = 'TX')
     and not coalesce((select (m.state_settings ->> 'texas_prospecting')::boolean from public.messaging_settings m where m.client_id = p_client_id), false) then
    raise exception 'Texas is off: prospecting in Texas needs Trifecta''s Texas registration or counsel''s written confirmation first.' using errcode = 'OB017';
  end if;
end;
$$;

-- What stops a run from starting: postal address, a valid sequence and, for email, a readable outreach mailbox that passed its latest seed
-- test. Empty until lane 1 re-creates it (R6c-3, R6c-4; EN428 C12).
create function private.outbound_start_problems(p_client bigint, p_run bigint) returns text[]
language sql stable set search_path = ''
as $$
  select '{}'::text[];
$$;

revoke execute on function private.outreach_blocks_kept(), private.email_canonical(text), private.free_mail_domains(), private.outbound_seen_hash(text, text),
  private.outreach_block_write(text, bigint, text, text, text), private.outreach_blocked(bigint, text, text, text), private.is_trifecta_account(bigint),
  private.require_own_account(bigint), private.require_trifecta_account(bigint), private.require_texas_allowed(bigint, jsonb),
  private.outbound_start_problems(bigint, bigint)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the people's functions

-- Saves a run (p_run: id to change one, else a new draft; kind, name, trades, coverage_plan, sources, weekly_target, min_strength,
-- email_mode, daily_cap, workflow_id, calendar_id, reviewers, ends_on). Every save replaces those settings (of the coverage plan, the keys
-- it gives); the kind never changes.
-- Members who reach the client save drafts and runs in Review; owners and admins change a started run; a finished run is kept as it is.
create function public.outbound_run_save(p_client_id bigint, p_run jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_old public.outbound_runs;
  v_kind text;
  v_plan jsonb;
  v_reviewers uuid[];
begin
  perform private.require_client_access(p_client_id);
  if jsonb_typeof(p_run) is distinct from 'object' then
    raise exception 'run' using errcode = '22023';
  end if;
  v_id := (p_run ->> 'id')::bigint;
  if v_id is not null then
    select * into v_old from public.outbound_runs r where r.client_id = p_client_id and r.id = v_id for update;
    if not found then
      raise exception 'run not found' using errcode = '42501';
    end if;
    if v_old.status = 'done' then
      raise exception 'A finished run cannot change.' using errcode = 'OB005';
    end if;
    if v_old.status in ('running', 'paused') then
      perform private.require_client_admin(p_client_id);
    end if;
  end if;
  v_kind := coalesce(v_old.kind, p_run ->> 'kind');
  if v_kind = 'prospecting' then
    perform private.require_own_account(p_client_id);
  elsif v_kind = 'winback' then
    perform private.require_module(p_client_id, 'campaigns');
  else
    raise exception 'kind' using errcode = '22023';
  end if;

  -- the keys given replace the plan's (the screen sends the areas); the others (the current area, supply left) stay
  v_plan := coalesce(v_old.coverage_plan, '{"areas": [], "current": 0}') || coalesce(p_run -> 'coverage_plan', '{}');
  if jsonb_typeof(v_plan) is distinct from 'object' or jsonb_typeof(v_plan -> 'areas') is distinct from 'array' then
    raise exception 'coverage plan' using errcode = '22023';
  end if;
  -- at most 50 areas, each a key, a name and a two-letter state; the current area a whole number from 0 to the number of areas (that
  -- number: the plan is used up)
  if jsonb_array_length(v_plan -> 'areas') > 50
     or exists (select 1 from jsonb_array_elements(v_plan -> 'areas') a
                where jsonb_typeof(a) <> 'object' or coalesce(a ->> 'key', '') !~ '^[a-z0-9-]{1,60}$'
                   or char_length(coalesce(a ->> 'name', '')) not between 1 and 100 or coalesce(a ->> 'state', '') !~ '^[A-Z]{2}$')
     or not (case when jsonb_typeof(v_plan -> 'current') = 'number' and v_plan ->> 'current' ~ '^[0-9]{1,2}$'
                  then (v_plan ->> 'current')::int <= jsonb_array_length(v_plan -> 'areas') else false end) then
    raise exception 'coverage plan' using errcode = '22023';
  end if;
  if v_kind = 'prospecting' then
    perform private.require_texas_allowed(p_client_id, v_plan);
  end if;
  v_reviewers := array(select jsonb_array_elements_text(coalesce(p_run -> 'reviewers', '[]')))::uuid[];
  if exists (select 1 from unnest(v_reviewers) r where p_client_id not in (select private.client_ids_of(r))) then
    raise exception 'Choose someone who works on this client.' using errcode = 'CR038';
  end if;

  if v_id is null then
    insert into public.outbound_runs (client_id, kind, name, created_by) values (p_client_id, v_kind, p_run ->> 'name', (select auth.uid()))
    returning id into v_id;
  end if;
  update public.outbound_runs r set
    name = p_run ->> 'name',
    trades = array(select jsonb_array_elements_text(coalesce(p_run -> 'trades', '[]'))),
    coverage_plan = v_plan,
    sources = array(select jsonb_array_elements_text(coalesce(p_run -> 'sources', '[]'))),
    weekly_target = (p_run ->> 'weekly_target')::int,
    min_strength = coalesce((p_run ->> 'min_strength')::smallint, 3),
    email_mode = coalesce(p_run ->> 'email_mode', 'by_hand'),
    daily_cap = (p_run ->> 'daily_cap')::int,
    workflow_id = (p_run ->> 'workflow_id')::bigint,
    calendar_id = (p_run ->> 'calendar_id')::bigint,
    reviewers = v_reviewers,
    ends_on = (p_run ->> 'ends_on')::date
  where r.client_id = p_client_id and r.id = v_id;
  return v_id;
end;
$$;

-- Moves a run (spec "How a run moves"): Draft <-> Review by members who reach the client; Start (Review -> Running), pause, resume and
-- stop (-> Done) by owners and admins. OB002 a move that does not exist, OB003 Start with "Check these" not empty, OB004 Start or resume
-- with a start problem (lane 1's list), OB005 any move of a finished run, OB001 and OB017 again at Start and resume.
create function public.outbound_run_move(p_client_id bigint, p_run_id bigint, p_to text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.outbound_runs;
begin
  perform private.require_client_access(p_client_id);
  select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = p_run_id for update;
  if not found then
    raise exception 'run not found' using errcode = '42501';
  end if;
  if v_run.status = 'done' then
    raise exception 'A finished run cannot change.' using errcode = 'OB005';
  end if;
  if (v_run.status, coalesce(p_to, '')) not in (('draft', 'review'), ('review', 'draft'), ('review', 'running'), ('running', 'paused'),
                                                ('paused', 'running'), ('running', 'done'), ('paused', 'done')) then
    raise exception 'This run cannot make that move.' using errcode = 'OB002';
  end if;
  if p_to not in ('draft', 'review') then
    perform private.require_client_admin(p_client_id);
  end if;
  if p_to = 'running' then
    if v_run.kind = 'prospecting' then
      perform private.require_own_account(p_client_id);
      perform private.require_texas_allowed(p_client_id, v_run.coverage_plan);
    end if;
    if v_run.status = 'review'
       and exists (select 1 from public.outbound_leads l where l.client_id = p_client_id and l.run_id = p_run_id and l.state = 'check') then
      raise exception 'Clear Check these before starting the run.' using errcode = 'OB003';
    end if;
    if cardinality(private.outbound_start_problems(p_client_id, p_run_id)) > 0 then
      raise exception 'This run cannot start yet.' using errcode = 'OB004';
    end if;
  end if;
  update public.outbound_runs r set status = p_to, paused_reason = case when p_to = 'paused' then 'manual' end
  where r.client_id = p_client_id and r.id = p_run_id;
end;
$$;

-- A person's decision on a lead (Screen decisions 11 and 13): keep a flagged lead ("Check these"), with the licence they checked as a fact
-- sourced to them when given; or skip a lead not yet contacted with one of six reasons ("other" with a note), which puts the business in
-- the seen ledger. 55000: the lead is no longer in a state that decision applies to.
create function public.outbound_lead_decide(p_client_id bigint, p_lead_id bigint, p_decision text, p_reason text, p_note text, p_licence_board text,
                                            p_licence_number text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_lead public.outbound_leads;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_board text := nullif(btrim(coalesce(p_licence_board, '')), '');
  v_number text := nullif(btrim(coalesce(p_licence_number, '')), '');
  v_me uuid := (select auth.uid());
begin
  perform private.require_client_access(p_client_id);
  if p_decision = 'keep' then
    if (v_board is null) <> (v_number is null) or char_length(v_board) > 100 or v_number !~ '^[A-Za-z0-9-]{1,40}$' then
      raise exception 'Enter the board and the licence number.' using errcode = '22023';
    end if;
  elsif p_decision = 'skip' then
    if p_reason is null or p_reason not in ('not_our_kind', 'wrong_or_leadgen_site', 'address_looks_wrong', 'weak_finding', 'already_talking', 'other')
       or (p_reason = 'other' and v_note is null) or char_length(v_note) > 300 then
      raise exception 'Choose why, and say why for Other.' using errcode = '22023';
    end if;
  else
    raise exception 'keep or skip' using errcode = '22023';
  end if;

  select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id for update;
  if not found then
    raise exception 'lead not found' using errcode = '42501';
  end if;
  if (p_decision = 'keep' and v_lead.state <> 'check') or (p_decision = 'skip' and v_lead.state not in ('check', 'kept', 'ready', 'approved')) then
    raise exception 'This lead was decided already.' using errcode = '55000';
  end if;

  update public.outbound_leads l set state = case p_decision when 'keep' then 'kept' else 'skipped' end, decided_by = v_me, decided_at = now()
  where l.id = v_lead.id;
  if v_board is not null then
    insert into public.lead_facts (client_id, lead_id, kind, value, source_kind, attribution, recorded_by)
    values (p_client_id, v_lead.id, 'licence', jsonb_build_object('label', 'Licence', 'board', v_board, 'number', v_number), 'person',
            'Checked by a person', v_me);
  end if;
  if p_decision = 'skip' then
    -- the business's keys: its company's domain, and the domain, number, and name and postal code of the open data it came from
    insert into public.outbound_seen (client_id, key_kind, key_hash, lead_id, reason, note)
    select distinct on (k.kind, private.outbound_seen_hash(k.kind, k.value)) p_client_id, k.kind, private.outbound_seen_hash(k.kind, k.value), v_lead.id,
           p_reason, case when p_reason = 'other' then v_note end
    from (select 'domain' as kind, c.domain as value from public.companies c where c.client_id = p_client_id and c.id = v_lead.company_id
          union all
          select 'domain', p.domain from private.place_records p where p.id = any (v_lead.place_record_ids)
          union all
          select 'phone', p.phone_e164 from private.place_records p where p.id = any (v_lead.place_record_ids)
          union all
          select 'name_postal', p.name || '|' || p.postal from private.place_records p where p.id = any (v_lead.place_record_ids)) k
    where k.value is not null
    on conflict (client_id, key_hash, key_kind) do update set lead_id = excluded.lead_id, reason = excluded.reason, note = excluded.note;
  end if;
end;
$$;

-- Erases a lead (owners and admins): the lead, its facts and signals go; the seen ledger keeps its hashes only; its address is blocked for
-- every client (a platform block, EN428 C29).
create function public.outbound_lead_erase(p_client_id bigint, p_lead_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text;
begin
  perform private.require_client_admin(p_client_id);
  update public.outbound_seen s set note = null where s.client_id = p_client_id and s.lead_id = p_lead_id;
  delete from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id returning l.email into v_email;
  if not found then
    raise exception 'lead not found' using errcode = '42501';
  end if;
  if v_email is not null then
    perform private.outreach_block_write('platform', null, 'email', v_email, 'erasure');
  end if;
end;
$$;

-- A person's block in this client (an address, a domain or a number). Anyone who reaches the client may add one; nobody removes one.
create function public.outbound_block_add(p_client_id bigint, p_kind text, p_value text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.outreach_block_write('client', p_client_id, p_kind, p_value, 'manual');
end;
$$;

-- Turns texas_prospecting or florida_sales_calls on (with the registration, licence or counsel's letter: a stored vault document of this
-- client) or off (its document reference goes). Owners only (CR007 for admins and staff).
create function public.state_setting_save(p_client_id bigint, p_setting text, p_on boolean, p_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.require_client_owner(p_client_id);
  if p_setting is null or p_setting not in ('texas_prospecting', 'florida_sales_calls') or p_on is null then
    raise exception 'setting' using errcode = '22023';
  end if;
  if p_on and not exists (select 1 from public.vault_documents d where d.client_id = p_client_id and d.id = p_document_id and d.status = 'stored') then
    raise exception 'Attach the registration, licence or counsel''s letter first.' using errcode = '22023';
  end if;
  insert into public.messaging_settings (client_id) values (p_client_id) on conflict (client_id) do nothing;
  update public.messaging_settings m
  set state_settings = case when p_on
                         then jsonb_set(jsonb_set(m.state_settings, array[p_setting], 'true'), array['documents', p_setting], to_jsonb(p_document_id))
                         else jsonb_set(m.state_settings, array[p_setting], 'false') #- array['documents', p_setting] end
  where m.client_id = p_client_id;
end;
$$;

-- The open map data of one area, for Trifecta's own account only (OB018).
-- ponytail: a plain list capped at 1,000 rows; R6a-2 re-creates it with the shape its screens need.
create function public.place_records_for_area(p_client_id bigint, p_area text)
returns table (id bigint, name text, category text, city text, state text, website text, phone_e164 text, operating_status text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.require_trifecta_account(p_client_id);
  return query
    select p.id, p.name, p.category, p.city, p.state, p.website, p.phone_e164, p.operating_status
    from private.place_records p where p.area = p_area order by p.name, p.id limit 1000;
end;
$$;

revoke execute on function public.outbound_run_save(bigint, jsonb), public.outbound_run_move(bigint, bigint, text),
  public.outbound_lead_decide(bigint, bigint, text, text, text, text, text), public.outbound_lead_erase(bigint, bigint),
  public.outbound_block_add(bigint, text, text), public.state_setting_save(bigint, text, boolean, bigint), public.place_records_for_area(bigint, text)
  from public, anon;
grant execute on function public.outbound_run_save(bigint, jsonb), public.outbound_run_move(bigint, bigint, text),
  public.outbound_lead_decide(bigint, bigint, text, text, text, text, text), public.outbound_lead_erase(bigint, bigint),
  public.outbound_block_add(bigint, text, text), public.state_setting_save(bigint, text, boolean, bigint), public.place_records_for_area(bigint, text)
  to authenticated;

-- ---------------------------------------------------------------- the platform owner (EN434)

-- Names Trifecta's agency (null: none), the one whose own account prospects and reads open map data. The service role's only:
-- scripts/seed-demo.ts calls it locally; on staging and production Renan runs the one statement in docs/go-live.md section 5 himself.
create function public.platform_owner_set(p_agency_id bigint) returns void
language sql security definer set search_path = ''
as $$
  update private.platform_settings set own_agency_id = p_agency_id where id; -- the one row (and the API's safe-update rule wants a where)
$$;
revoke execute on function public.platform_owner_set(bigint) from public, anon, authenticated;
grant execute on function public.platform_owner_set(bigint) to service_role;
