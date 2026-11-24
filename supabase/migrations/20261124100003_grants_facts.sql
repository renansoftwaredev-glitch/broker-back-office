-- Grant intelligence Task 3 (spec §4.2, §4.2.1, §6): the evidence library. Every fact about a grant customer, the onboarding answers and the
-- facts read from documents, with its source and its verification state. The eligibility engine decides only on confirmed facts.
--  * grant_facts: one row per claim. A document fact has its document, location and quote, and the document is linked to the fact's own
--    workspace (a composite foreign key, R1). A confirmed fact has its confirmer, time and note. An edit writes a new row that supersedes
--    the old one, which is kept; the new row is a staff entry that keeps the old one's document reference (ruling T3-a). Values are checked by the key's zod schema in TypeScript (src/lib/grants/facts.ts) and again when the
--    profile is built; here the key list, the shape rules and the sizes.
--  * grant_fact_add, grant_fact_confirm, grant_fact_reject, grant_fact_edit: owners, admins and the workspace's staff (the reach rule of
--    private.grant_workspace_ids()), each audited with ids and codes only.
--  * grant_facts_save_extracted (Task 7's extraction worker) and grant_facts_expire (the daily job, Task 18): public, so the worker reaches
--    them (the service role has no usage on schema private, ruling P7), and executable by the service role only; audited per workspace.
--  * private.grant_fact_valid_until: the day a fact stops holding, from its value (facts.ts `expires` mirrors it).
-- ai_run_id stays a plain column: Task 7 makes grant_ai_runs and adds the foreign key.

-- ---------------------------------------------------------------- the table

create table public.grant_facts (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  field_key text, -- null: a free claim, which has no typed value
  claim text not null check (char_length(claim) between 1 and 1000),
  value jsonb constraint grant_facts_value_size_check check (pg_column_size(value) <= 16384),
  source text not null check (source in ('staff_entry', 'document', 'client_statement')),
  document_id bigint, -- the vault document; with location and quote when source = 'document'
  location text check (char_length(location) <= 200),
  quote text check (char_length(quote) <= 2000),
  extraction_confidence numeric check (extraction_confidence between 0 and 1), -- shown as "extraction confidence", never as truth
  ai_run_id bigint, -- Task 7: foreign key to grant_ai_runs
  state text not null default 'unconfirmed' check (state in ('unconfirmed', 'confirmed', 'rejected', 'expired')),
  confirmed_by uuid, -- no foreign key on the people columns: the record outlives the account (as grant_documents.linked_by)
  confirmed_at timestamptz,
  confirm_note text check (char_length(confirm_note) <= 500),
  rejected_by uuid,
  rejected_at timestamptz,
  reject_note text check (char_length(reject_note) <= 500),
  checked_on date,
  valid_until date, -- the last day it holds
  supersedes_id bigint,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- the fact keys
  constraint grant_facts_field_key_check check (field_key in ('legal_name', 'entity_type', 'state', 'city', 'service_area', 'naics', 'founded_on',
    'website', 'activities', 'annual_revenue', 'average_annual_receipts', 'employees', 'has_affiliates', 'affiliate_employees', 'affiliate_receipts',
    'budget_capacity', 'matching_funds', 'financial_history', 'existing_funding', 'desired_amount', 'intended_use', 'project_summary', 'project_start',
    'project_end', 'expected_outcomes', 'beneficiaries', 'impact', 'registrations', 'certifications', 'size_standard', 'past_grants',
    'staff_experience', 'prior_outcomes', 'resources')),
  constraint grant_facts_value_check check ((field_key is null) = (value is null)),
  constraint grant_facts_document_check check (
    source <> 'document' or (document_id is not null and coalesce(char_length(btrim(location)), 0) > 0 and coalesce(char_length(btrim(quote)), 0) > 0)),
  constraint grant_facts_confirmed_check check (
    state <> 'confirmed' or (confirmed_by is not null and confirmed_at is not null and coalesce(char_length(btrim(confirm_note)), 0) > 0)),
  constraint grant_facts_rejected_check check (state <> 'rejected' or (rejected_by is not null and rejected_at is not null)),
  constraint grant_facts_confidence_check check (extraction_confidence is null or ai_run_id is not null),
  -- one edit per row, so the versions form a line: the next edit is of the newest (a row's id is in one workspace only, so this is unique per
  -- row); it is also the index of the key below
  constraint grant_facts_workspace_supersedes_id_key unique (workspace_id, supersedes_id),
  constraint grant_facts_workspace_id_id_key unique (workspace_id, id), -- target of the supersede key
  -- an edit supersedes a row of its own workspace
  foreign key (workspace_id, supersedes_id) references public.grant_facts (workspace_id, id),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  -- R1: a fact cites only a document linked to its own workspace; a link with facts on it stays (no action)
  foreign key (workspace_id, document_id) references public.grant_documents (workspace_id, vault_document_id)
);
create index grant_facts_client_workspace_idx on public.grant_facts (client_id, workspace_id);
create index grant_facts_workspace_document_idx on public.grant_facts (workspace_id, document_id); -- the policy, the document key
create index grant_facts_valid_until_idx on public.grant_facts (valid_until)
  where state in ('unconfirmed', 'confirmed') and valid_until is not null; -- grant_facts_expire

create trigger set_updated_at before update on public.grant_facts
  for each row execute function private.set_updated_at();

alter table public.grant_facts enable row level security;
revoke all on public.grant_facts from public, anon, authenticated, service_role;
grant select on public.grant_facts to authenticated, service_role;

create policy grant_facts_select on public.grant_facts for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy and no write grant: the functions below (security definer) write.

-- ---------------------------------------------------------------- the day a fact stops holding

-- From the value, for the keys with an `expires` rule in facts.ts; null for every other key. A malformed date or year refuses the write
-- (the cast fails). No API role calls it.
create function private.grant_fact_valid_until(p_key text, p_value jsonb) returns date
language sql stable set search_path = ''
as $$
  select case
    -- expires: fiscal_year
    when p_key in ('annual_revenue', 'average_annual_receipts') then
      -- [A] the financial year ends on Dec 31 of the year it is named for, and its figures hold 12 months more (spec §4.2)
      make_date(coalesce((p_value ->> 'fiscal_year')::int,
                         (select max(y::int) from jsonb_array_elements_text(case when jsonb_typeof(p_value -> 'years') = 'array' then p_value -> 'years' end) y))
                + 1, 12, 31)
    -- expires: date_field
    when p_key in ('registrations', 'certifications') then
      -- the first end date among the yes answers; a no never ends
      (select min((e.value ->> 'expires_on')::date)
       from jsonb_each(case when jsonb_typeof(p_value) = 'object' then p_value end) e
       where jsonb_typeof(e.value) = 'object' and e.value -> 'yes' = 'true'::jsonb and jsonb_typeof(e.value -> 'expires_on') = 'string')
  end;
$$;
revoke execute on function private.grant_fact_valid_until(text, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- staff: add, confirm, reject, edit (after MFA)

-- Adds a staff or client fact and returns its id; confirmed at once with p_confirm and a note (what it was checked against). 42501 for a
-- workspace the caller does not reach (or none), 22023 for an archived workspace and for a confirmation without a note, 23514 for a key not
-- in the catalogue, a key without a value or a free claim (null key) with one, a source not on the list, a claim over 1,000 characters and
-- a 'document' source (its document, location and quote come from the extraction's reading only). Audited.
create function public.grant_fact_add(p_workspace_id bigint, p_field_key text, p_claim text, p_value jsonb, p_source text, p_confirm boolean,
                                      p_note text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_status text;
  v_confirm boolean := coalesce(p_confirm, false);
  v_note text := nullif(btrim(p_note), '');
  v_value jsonb := nullif(p_value, 'null'::jsonb);
  v_id bigint;
begin
  select w.client_id, w.status into v_client, v_status
  from public.grant_workspaces w where w.id = p_workspace_id and w.id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_confirm and v_note is null then
    raise exception 'Say what the fact was checked against to confirm it.' using errcode = '22023';
  end if;

  insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note,
                                  checked_on, valid_until, created_by)
  values (v_client, p_workspace_id, p_field_key, btrim(p_claim), v_value, p_source, case when v_confirm then 'confirmed' else 'unconfirmed' end,
          case when v_confirm then (select auth.uid()) end, case when v_confirm then now() end, case when v_confirm then v_note end,
          case when v_confirm then current_date end, private.grant_fact_valid_until(p_field_key, v_value), (select auth.uid()))
  returning id into v_id;

  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_fact.add', 'grant_fact', v_id::text,
    null, jsonb_build_object('workspace_id', p_workspace_id, 'field_key', p_field_key, 'source', p_source,
                             'state', case when v_confirm then 'confirmed' else 'unconfirmed' end),
    (select auth.uid()));
  return v_id;
end;
$$;

-- Confirms an unconfirmed fact with a note. 42501 for a fact the caller does not reach (or none), 22023 for an archived workspace, a
-- missing note and a fact that is not unconfirmed (an expired one is added again). Audited.
create function public.grant_fact_confirm(p_fact_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_state text;
  v_status text;
  v_note text := nullif(btrim(p_note), '');
begin
  select f.client_id, f.state, w.status into v_client, v_state, v_status
  from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
  where f.id = p_fact_id and f.workspace_id in (select private.grant_workspace_ids())
  for update of f;
  if not found then
    raise exception 'fact not found' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_note is null then
    raise exception 'Say what the fact was checked against to confirm it.' using errcode = '22023';
  end if;
  if v_state <> 'unconfirmed' then
    raise exception 'Only an unconfirmed fact can be confirmed.' using errcode = '22023';
  end if;

  update public.grant_facts f
  set state = 'confirmed', confirmed_by = (select auth.uid()), confirmed_at = now(), confirm_note = v_note, checked_on = current_date
  where f.id = p_fact_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_fact.confirm', 'grant_fact',
    p_fact_id::text, '{"state": "unconfirmed"}', '{"state": "confirmed"}', (select auth.uid()));
end;
$$;

-- Rejects an unconfirmed or confirmed fact; a confirmed one needs a reason, an unconfirmed one may have one. 42501 for a fact the caller
-- does not reach (or none), 22023 for an archived workspace, a fact already rejected or expired and a confirmed fact without a reason.
-- Audited.
create function public.grant_fact_reject(p_fact_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_state text;
  v_status text;
  v_note text := nullif(btrim(p_note), '');
begin
  select f.client_id, f.state, w.status into v_client, v_state, v_status
  from public.grant_facts f join public.grant_workspaces w on w.id = f.workspace_id
  where f.id = p_fact_id and f.workspace_id in (select private.grant_workspace_ids())
  for update of f;
  if not found then
    raise exception 'fact not found' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_state not in ('unconfirmed', 'confirmed') then
    raise exception 'Only an unconfirmed or confirmed fact can be rejected.' using errcode = '22023';
  end if;
  if v_state = 'confirmed' and v_note is null then
    raise exception 'Say why a confirmed fact is wrong to reject it.' using errcode = '22023';
  end if;

  update public.grant_facts f
  set state = 'rejected', rejected_by = (select auth.uid()), rejected_at = now(), reject_note = v_note
  where f.id = p_fact_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_fact.reject', 'grant_fact',
    p_fact_id::text, jsonb_build_object('state', v_state), '{"state": "rejected"}', (select auth.uid()));
end;
$$;

-- Edits a fact: a new row with the new claim and value supersedes it, and the old row is kept as it was. The new row keeps the key, is a
-- staff entry that keeps the document, location and quote as the reference that was corrected (ruling T3-a), and is confirmed by the editor
-- with the note, so it takes the old one's place in the profile (which never counts a superseded row again). Returns the new id. 42501 for a fact the caller does not reach (or none), 22023 for an archived
-- workspace and a missing note, 23505 for a row already superseded (edit its newest version), 23514 as grant_fact_add. Audited.
create function public.grant_fact_edit(p_fact_id bigint, p_claim text, p_value jsonb, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.grant_facts;
  v_status text;
  v_note text := nullif(btrim(p_note), '');
  v_value jsonb := nullif(p_value, 'null'::jsonb);
  v_id bigint;
begin
  select f.* into v_old
  from public.grant_facts f
  where f.id = p_fact_id and f.workspace_id in (select private.grant_workspace_ids())
  for update of f;
  if not found then
    raise exception 'fact not found' using errcode = '42501';
  end if;
  select w.status into v_status from public.grant_workspaces w where w.id = v_old.workspace_id;
  if v_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_note is null then
    raise exception 'Say what the fact was checked against to change it.' using errcode = '22023';
  end if;

  insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, state, confirmed_by,
                                  confirmed_at, confirm_note, checked_on, valid_until, supersedes_id, created_by)
  values (v_old.client_id, v_old.workspace_id, v_old.field_key, btrim(p_claim), v_value, 'staff_entry', v_old.document_id, v_old.location,
          v_old.quote, 'confirmed', (select auth.uid()), now(), v_note, current_date, private.grant_fact_valid_until(v_old.field_key, v_value),
          v_old.id, (select auth.uid()))
  returning id into v_id;

  perform private.audit((select c.agency_id from public.clients c where c.id = v_old.client_id), v_old.client_id, 'grant_fact.edit', 'grant_fact',
    v_id::text, jsonb_build_object('state', v_old.state),
    jsonb_build_object('workspace_id', v_old.workspace_id, 'supersedes_id', v_old.id, 'state', 'confirmed'), (select auth.uid()));
  return v_id;
end;
$$;

revoke execute on function public.grant_fact_add(bigint, text, text, jsonb, text, boolean, text), public.grant_fact_confirm(bigint, text),
  public.grant_fact_reject(bigint, text), public.grant_fact_edit(bigint, text, jsonb, text) from public, anon, service_role;
grant execute on function public.grant_fact_add(bigint, text, text, jsonb, text, boolean, text), public.grant_fact_confirm(bigint, text),
  public.grant_fact_reject(bigint, text), public.grant_fact_edit(bigint, text, jsonb, text) to authenticated;

-- ---------------------------------------------------------------- the service role: the extraction's save and the daily expiry
-- In public, as ai_usage_add and statement_read_claim: the worker's client reaches no private function (ruling P7).

-- Saves an extraction run's facts, each unconfirmed from its document: p_facts is an array of {workspace_id, document_id, field_key, claim,
-- value, location, quote, extraction_confidence}. Returns how many were saved. 22023 for a missing run id or facts that are not an array,
-- 23502 for a workspace that does not exist, 23503 for a document not linked to the fact's workspace, 23514 as the table's checks (a
-- missing location or quote, a key not in the catalogue). The worker checks each value with its key's schema first (Task 7). Audited once
-- per workspace.
create function public.grant_facts_save_extracted(p_run_id bigint, p_facts jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[];
  v_workspaces bigint[];
begin
  if p_run_id is null or jsonb_typeof(p_facts) is distinct from 'array' then
    raise exception 'a run id and an array of facts' using errcode = '22023';
  end if;

  with saved as (
    insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, extraction_confidence,
                                    ai_run_id, valid_until)
    select w.client_id, x.workspace_id, x.field_key, btrim(x.claim), nullif(x.value, 'null'::jsonb), 'document', x.document_id, btrim(x.location),
           x.quote, x.extraction_confidence, p_run_id, private.grant_fact_valid_until(x.field_key, nullif(x.value, 'null'::jsonb))
    from jsonb_to_recordset(p_facts) as x (workspace_id bigint, document_id bigint, field_key text, claim text, value jsonb, location text,
                                           quote text, extraction_confidence numeric)
    left join public.grant_workspaces w on w.id = x.workspace_id
    returning id, workspace_id)
  select coalesce(array_agg(s.id order by s.id), '{}'), coalesce(array_agg(s.workspace_id order by s.id), '{}') into v_ids, v_workspaces
  from saved s;

  perform private.audit(c.agency_id, w.client_id, 'grant_fact.extract', 'grant_workspace', w.id::text, null,
    jsonb_build_object('ai_run_id', p_run_id, 'fact_ids', (select jsonb_agg(u.id order by u.id) from unnest(v_ids, v_workspaces) u (id, ws) where u.ws = w.id)),
    null)
  from public.grant_workspaces w join public.clients c on c.id = w.client_id
  where w.id = any (v_workspaces);
  return cardinality(v_ids);
end;
$$;

-- Sets every unconfirmed or confirmed fact past its valid_until to expired and returns how many (the daily job; its notice and the
-- re-checks are Task 18's and Task 20's). Audited once per workspace.
create function public.grant_facts_expire() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[];
  v_workspaces bigint[];
begin
  with expired as (
    update public.grant_facts f set state = 'expired'
    where f.state in ('unconfirmed', 'confirmed') and f.valid_until < current_date
    returning f.id, f.workspace_id)
  select coalesce(array_agg(e.id order by e.id), '{}'), coalesce(array_agg(e.workspace_id order by e.id), '{}') into v_ids, v_workspaces
  from expired e;

  perform private.audit(c.agency_id, w.client_id, 'grant_fact.expire', 'grant_workspace', w.id::text, null,
    jsonb_build_object('fact_ids', (select jsonb_agg(u.id order by u.id) from unnest(v_ids, v_workspaces) u (id, ws) where u.ws = w.id)), null)
  from public.grant_workspaces w join public.clients c on c.id = w.client_id
  where w.id = any (v_workspaces);
  return cardinality(v_ids);
end;
$$;

revoke execute on function public.grant_facts_save_extracted(bigint, jsonb), public.grant_facts_expire() from public, anon, authenticated;
grant execute on function public.grant_facts_save_extracted(bigint, jsonb), public.grant_facts_expire() to service_role;
