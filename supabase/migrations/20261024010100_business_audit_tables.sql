-- Audit Task 2 (audit spec §9, §13; plan refresh §T2): the audit tool's tables and its evidence bucket.
--  * An audit belongs to a company of the client (Trifecta's own account, enforced by business_audit_start, Task 3) and to its deal when
--    there is one. Its checks, evidence, findings, test logs and observations are child rows keyed by (client_id, audit_id), deleted with
--    the audit, which goes with the company or the client.
--  * Members who reach the client read every row (private.accessible_client_ids(): owners, admins and staff assigned to Trifecta's
--    account); nobody writes through the API. The people functions (Task 3) and the worker's service-role functions (Task 7) write.
--  * A lack needs at least one evidence row of its own audit (BA005, the trigger below); a frozen report never changes.
--  * The opt-out list is the agency's: its owners and admins read it (private.admin_agency_ids()).
--  * Costs are in microcents, as ai_usage counts them (refresh G5).
--  * Evidence files sit in the private bucket audit-evidence at <client_id>/<audit_id>/<uuid>.<ext>. No storage policy: as with the vault,
--    the service role signs upload and download addresses after a row-level security check (refresh §T2).

-- ---------------------------------------------------------------- storage

-- A screenshot: the speed service's mobile one (about 100 KB) or a person's upload, at most 5 MB [A].
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('audit-evidence', 'audit-evidence', false, 5242880, array['image/png', 'image/jpeg', 'image/webp']);

-- ---------------------------------------------------------------- tables

create table public.business_audits (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  company_id bigint not null,
  opportunity_id bigint,
  url text not null check (url ~ '^https?://[^/\s]+' and length(url) <= 2048),
  pack_key text check (pack_key ~ '^[a-z0-9-]{1,40}$'), -- the industry whose audit content applies; null: the generic checks only
  place_id text check (length(place_id) <= 300),        -- the only Google value kept (spec §7)
  status text not null default 'running' check (status in ('running', 'review', 'done', 'failed')),
  requested_by uuid references auth.users (id) on delete set null,
  reviewed_by uuid references auth.users (id) on delete set null,
  started_at timestamptz not null default now(),
  reviewed_at timestamptz,
  report jsonb check (report is null or (jsonb_typeof(report) = 'object' and octet_length(report::text) <= 200000)),
  cost_microcents bigint not null default 0 check (cost_microcents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_audits_client_id_id_key unique (client_id, id),
  foreign key (client_id, company_id) references public.companies (client_id, id) on delete cascade,
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id)
);
-- BA004: one running audit per company
create unique index business_audits_one_running on public.business_audits (client_id, company_id) where status = 'running';
create index business_audits_company_idx on public.business_audits (client_id, company_id);
create index business_audits_opportunity_idx on public.business_audits (client_id, opportunity_id);
create index business_audits_requested_by_idx on public.business_audits (requested_by);
create index business_audits_reviewed_by_idx on public.business_audits (reviewed_by);

-- The check keys of src/lib/business-audit/checks.ts (CHECK_KEYS).
create table public.business_audit_checks (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  audit_id bigint not null,
  check_key text not null check (check_key in ('speed', 'search', 'answers', 'booking', 'response', 'reviews', 'profile', 'ads', 'social', 'competitors', 'tools',
                                               'offers', 'basics', 'industry')),
  status text not null check (status in ('queued', 'running', 'done', 'skipped', 'failed', 'person')),
  reason_code text check (reason_code ~ '^[A-Z][A-Z0-9_]{2,39}$'), -- why it was skipped or failed: a code, never a message
  -- what the check measured, never page text or Google Places content (spec §7, §14)
  result jsonb not null default '{}' check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 50000),
  attempts smallint not null default 0 check (attempts >= 0),
  locked_until timestamptz, -- the worker's lease (R44)
  cost_microcents bigint not null default 0 check (cost_microcents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (audit_id, check_key),
  foreign key (client_id, audit_id) references public.business_audits (client_id, id) on delete cascade
);
create index business_audit_checks_audit_idx on public.business_audit_checks (client_id, audit_id);
create index business_audit_checks_due on public.business_audit_checks (status, locked_until) where status in ('queued', 'running');

-- Evidence (spec §4.4): page (a page read, its SHA-256 and a quote of at most 200 characters; the HTML is not kept), pages_read (the pages
-- an absence was judged on), screenshot (a file in the bucket), api (a service's name in note, the fields used), quote (an assistant's
-- answer, internal) and person (who, when and a note).
create table public.business_audit_evidence (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  audit_id bigint not null,
  check_key text not null check (check_key in ('speed', 'search', 'answers', 'booking', 'response', 'reviews', 'profile', 'ads', 'social', 'competitors', 'tools',
                                               'offers', 'basics', 'industry')),
  kind text not null check (kind in ('page', 'pages_read', 'screenshot', 'api', 'quote', 'person')),
  url text check (url is null or (url ~ '^https?://' and length(url) <= 2048)),
  pages text[] check (pages is null or cardinality(pages) <= 15),
  fields text[] check (fields is null or cardinality(fields) <= 10),
  captured_at timestamptz not null,
  quote text check (char_length(quote) <= 200),
  content_sha256 bytea check (content_sha256 is null or octet_length(content_sha256) = 32),
  storage_path text,
  note text check (char_length(note) <= 300),
  recorded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_audit_evidence_client_id_id_key unique (client_id, id),
  -- a file of this audit's own folder: <client_id>/<audit_id>/<uuid>.<png|jpg|jpeg|webp>
  constraint business_audit_evidence_storage_path_check check (
    storage_path is null
    or storage_path ~ ('^' || client_id::text || '/' || audit_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpe?g|webp)$')),
  foreign key (client_id, audit_id) references public.business_audits (client_id, id) on delete cascade
);
create index business_audit_evidence_audit_idx on public.business_audit_evidence (client_id, audit_id);
create index business_audit_evidence_recorded_by_idx on public.business_audit_evidence (recorded_by);

-- The finding contract of spec §11: a fixed, prospect-safe sentence, its labelled values, its proof (evidence ids) and its status.
-- `tool` only on tool_seen: the tool's name, its catalog key, kind and the host or link seen (kept out of the sentence, Decision 3).
create table public.business_audit_findings (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  audit_id bigint not null,
  company_id bigint not null,
  check_key text not null check (check_key in ('speed', 'search', 'answers', 'booking', 'response', 'reviews', 'profile', 'ads', 'social', 'competitors', 'tools',
                                               'offers', 'basics', 'industry')),
  key text not null check (key ~ '^[a-z0-9_]{1,60}$'),
  kind text not null check (kind in ('lack', 'ok', 'info')),
  severity smallint not null check (severity between 1 and 5),
  sentence text not null check (char_length(sentence) between 1 and 300),
  values jsonb not null default '[]' check (jsonb_typeof(values) = 'array' and octet_length(values::text) <= 2000),
  tool jsonb check (tool is null or (jsonb_typeof(tool) = 'object' and octet_length(tool::text) <= 500)),
  evidence_ids bigint[] not null default '{}' check (cardinality(evidence_ids) <= 20),
  status text not null default 'open' check (status in ('open', 'dismissed')),
  dismissed_reason text check (char_length(dismissed_reason) between 3 and 300),
  dismissed_by uuid references auth.users (id) on delete set null,
  measured_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_audit_findings_dismissed_check check (status = 'open' or dismissed_reason is not null),
  foreign key (client_id, audit_id) references public.business_audits (client_id, id) on delete cascade,
  foreign key (client_id, company_id) references public.companies (client_id, id) on delete cascade
);
create index business_audit_findings_audit_idx on public.business_audit_findings (client_id, audit_id);
create index business_audit_findings_company_idx on public.business_audit_findings (client_id, company_id, kind, status);
create index business_audit_findings_dismissed_by_idx on public.business_audit_findings (dismissed_by);

-- A person's test call, text or form (spec §5.5); the outcome is what they saw.
create table public.business_audit_tests (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  audit_id bigint not null,
  channel text not null check (channel in ('call', 'text', 'form')),
  to_number text check (to_number ~ '^\+[1-9][0-9]{1,14}$'),
  placed_at timestamptz not null,
  placed_by uuid references auth.users (id) on delete set null,
  outside_hours boolean, -- the person's own reading of the business's hours
  outcome text not null check (outcome in ('answered_live', 'voicemail', 'rang_out', 'busy', 'phone_menu', 'not_textable', 'not_delivered', 'replied',
                                           'auto_reply', 'no_reply', 'waiting')),
  answer_seconds int check (answer_seconds between 0 and 600),
  reply_at timestamptz check (reply_at is null or reply_at >= placed_at),
  checked_until timestamptz,
  note text check (char_length(note) <= 300),
  evidence_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_audit_tests_number_check check (channel = 'form' or to_number is not null),
  foreign key (client_id, audit_id) references public.business_audits (client_id, id) on delete cascade,
  foreign key (client_id, evidence_id) references public.business_audit_evidence (client_id, id) on delete set null (evidence_id)
);
create index business_audit_tests_audit_idx on public.business_audit_tests (client_id, audit_id);
create index business_audit_tests_evidence_idx on public.business_audit_tests (client_id, evidence_id);
create index business_audit_tests_placed_by_idx on public.business_audit_tests (placed_by);

-- What a person saw on a public listing, an ad library or a profile (spec §5.6, §5.8, §5.9), one value per field.
create table public.business_audit_observations (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  audit_id bigint not null,
  check_key text not null check (check_key in ('reviews', 'ads', 'social')),
  field text not null check (field ~ '^[a-z0-9_:]{1,60}$'),
  value jsonb not null check (octet_length(value::text) <= 500),
  seen_at timestamptz not null,
  seen_by uuid references auth.users (id) on delete set null,
  evidence_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (audit_id, field),
  foreign key (client_id, audit_id) references public.business_audits (client_id, id) on delete cascade,
  foreign key (client_id, evidence_id) references public.business_audit_evidence (client_id, id) on delete set null (evidence_id)
);
create index business_audit_observations_audit_idx on public.business_audit_observations (client_id, audit_id);
create index business_audit_observations_evidence_idx on public.business_audit_observations (client_id, evidence_id);
create index business_audit_observations_seen_by_idx on public.business_audit_observations (seen_by);

-- Sites that asked not to be read, per agency: the host in lower case, without www.
create table public.business_audit_optouts (
  id bigint generated always as identity primary key,
  agency_id bigint not null references public.agencies (id) on delete cascade,
  domain text not null check (domain ~ '^[a-z0-9.-]{1,253}$'),
  reason text check (char_length(reason) <= 300),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agency_id, domain)
);
create index business_audit_optouts_created_by_idx on public.business_audit_optouts (created_by);

-- ---------------------------------------------------------------- triggers

create trigger set_updated_at before update on public.business_audits for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.business_audit_checks for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.business_audit_evidence for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.business_audit_findings for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.business_audit_tests for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.business_audit_observations for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.business_audit_optouts for each row execute function private.set_updated_at();

-- BA005 (spec §3 rule 1): a lack names at least one evidence row, and every id it names is evidence of its own audit. Definer: it reads the
-- evidence whoever writes the finding.
create function private.business_audit_finding_evidence() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.kind = 'lack' and cardinality(new.evidence_ids) = 0)
     or exists (select 1 from unnest(new.evidence_ids) i
                where i is null or not exists (select 1 from public.business_audit_evidence e
                                               where e.id = i and e.client_id = new.client_id and e.audit_id = new.audit_id)) then
    raise exception 'Every gap needs its evidence.' using errcode = 'BA005';
  end if;
  return new;
end;
$$;
revoke execute on function private.business_audit_finding_evidence() from public, anon, authenticated, service_role;
create trigger business_audit_finding_evidence before insert or update of kind, evidence_ids, client_id, audit_id on public.business_audit_findings
  for each row execute function private.business_audit_finding_evidence();

-- A frozen report (set once, at review) and its done status never change (22023).
create function private.business_audit_report_frozen() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.report is not null and (new.report is distinct from old.report or new.status is distinct from old.status) then
    raise exception 'This audit is reviewed; start a new one.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.business_audit_report_frozen() from public, anon, authenticated, service_role;
create trigger business_audit_report_frozen before update of report, status on public.business_audits
  for each row execute function private.business_audit_report_frozen();

-- ---------------------------------------------------------------- row-level security and grants

alter table public.business_audits enable row level security;
alter table public.business_audit_checks enable row level security;
alter table public.business_audit_evidence enable row level security;
alter table public.business_audit_findings enable row level security;
alter table public.business_audit_tests enable row level security;
alter table public.business_audit_observations enable row level security;
alter table public.business_audit_optouts enable row level security;

create policy business_audits_select on public.business_audits for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy business_audit_checks_select on public.business_audit_checks for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy business_audit_evidence_select on public.business_audit_evidence for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy business_audit_findings_select on public.business_audit_findings for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy business_audit_tests_select on public.business_audit_tests for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy business_audit_observations_select on public.business_audit_observations for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy business_audit_optouts_select on public.business_audit_optouts for select to authenticated
  using (agency_id = any (array(select private.admin_agency_ids())));

revoke all on public.business_audits, public.business_audit_checks, public.business_audit_evidence, public.business_audit_findings,
  public.business_audit_tests, public.business_audit_observations, public.business_audit_optouts from public, anon, authenticated, service_role;
grant select on public.business_audits, public.business_audit_checks, public.business_audit_evidence, public.business_audit_findings,
  public.business_audit_tests, public.business_audit_observations, public.business_audit_optouts to authenticated;
grant select, insert, update, delete on public.business_audits, public.business_audit_checks, public.business_audit_evidence,
  public.business_audit_findings, public.business_audit_tests, public.business_audit_observations, public.business_audit_optouts to service_role;
