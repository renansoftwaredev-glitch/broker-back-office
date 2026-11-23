-- Grant intelligence Task 7 (spec §4.5, §7.2, §9.3, §11; F3): document fact extraction's database side.
--  * grant_ai_runs: one row per model call on a document (or the stop before one at the monthly AI limit): the model, tokens, cost, outcome
--    and code, how many facts had no matching quote, how many held an ID number (withheld, never saved), and how many were saved. Members
--    read the runs of the workspaces they reach; only grant_ai_run_add writes. grant_facts.ai_run_id gets its foreign key: a fact cites a
--    run of its own workspace.
--  * grant_facts_save_extracted again (T7-c): the run gives the workspace and the document; once per run (a second save of it saves nothing
--    and returns 0); at most 60 facts (EXTRACT_MAX_FACTS); refused for a run that did not answer, an archived workspace and a document no
--    longer stored. Still public and the service role's only (ruling P7).
--  * The extraction job's definers, the service role's only, called through scopedDb (p_client_id): grant_extraction_open (the file's
--    wrapped key, the vault access logged first with reason grant_extraction), grant_ai_run_add, and grant_extraction_status (the
--    document's scan and text status, audited with codes only, and who is told through private.grant_notify).
--  * grant_document_link and grant_document_read_unscanned again: each queues extract_document, one job per document (its dedupe key), so a
--    second link or click while the job waits or runs queues no other.
--  * vault_access_log: the reason grant_extraction ("Grant fact extraction" on the log screen), a machine read for the person who linked the
--    document or chose Read it anyway. Shared vault table: flagged for the merge with the funding lanes.

-- ---------------------------------------------------------------- the runs

create table public.grant_ai_runs (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  workflow text not null default 'document_facts' check (workflow in ('document_facts')),
  document_id bigint not null, -- the vault document read
  model text check (char_length(model) <= 100), -- null when no call was made (cap_reached)
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  cost_microcents bigint not null default 0 check (cost_microcents >= 0),
  outcome text not null check (outcome in ('ok', 'refused', 'bad_output', 'http_error', 'cap_reached')),
  error_code text check (char_length(error_code) <= 40),
  unsupported int not null default 0 check (unsupported >= 0), -- proposed facts whose quote is not in the document
  withheld int not null default 0 check (withheld >= 0), -- proposed facts holding an ID number (T7-l), never saved
  facts int check (facts >= 0), -- the facts saved; null until grant_facts_save_extracted saves them (once)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_ai_runs_workspace_id_id_key unique (workspace_id, id), -- target of the facts' run key
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  -- R1: a run reads only a document linked to its own workspace
  foreign key (workspace_id, document_id) references public.grant_documents (workspace_id, vault_document_id) on delete cascade
);
create index grant_ai_runs_client_workspace_idx on public.grant_ai_runs (client_id, workspace_id);
create index grant_ai_runs_workspace_document_idx on public.grant_ai_runs (workspace_id, document_id);

create trigger set_updated_at before update on public.grant_ai_runs
  for each row execute function private.set_updated_at();

alter table public.grant_ai_runs enable row level security;
revoke all on public.grant_ai_runs from public, anon, authenticated, service_role;
grant select on public.grant_ai_runs to authenticated, service_role;
create policy grant_ai_runs_select on public.grant_ai_runs for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy and no write grant: grant_ai_run_add (security definer) writes.

-- Task 3 left ai_run_id a plain column: a fact cites a run of its own workspace
alter table public.grant_facts add constraint grant_facts_workspace_ai_run_fkey
  foreign key (workspace_id, ai_run_id) references public.grant_ai_runs (workspace_id, id);
create index grant_facts_workspace_ai_run_idx on public.grant_facts (workspace_id, ai_run_id);

-- ---------------------------------------------------------------- the vault log: the extraction's read (shared vault table)

-- As 20261109055929_funding_f1_statements.sql, with grant_extraction: the job's read of a file a person linked or chose to read
alter table public.vault_access_log drop constraint vault_access_log_reason_check;
alter table public.vault_access_log add constraint vault_access_log_reason_check
  check (reason in ('review', 'submission', 'client_request', 'other', 'grant_extraction'));
alter table public.vault_access_log drop constraint vault_access_log_machine_read_check;
alter table public.vault_access_log add constraint vault_access_log_machine_read_check
  check (action <> 'machine_read' or (coalesce(reason in ('review', 'grant_extraction'), false) and user_id is not null));

-- ---------------------------------------------------------------- who is told, in words

-- A linked document as the alerts name it: "<company>'s <kind>" (never its file name or text). No API role calls it.
create function private.grant_document_label(p_grant_document_id bigint) returns text
language sql stable security definer set search_path = ''
as $$
  select left(k.name, 120) || '''s ' || case g.kind
    when 'business_plan' then 'business plan'
    when 'financial_statement' then 'financial statement'
    when 'project_budget' then 'project budget'
    when 'registration' then 'registration'
    when 'past_application' then 'past application'
    when 'award_notice' then 'award notice'
    when 'impact_report' then 'impact report'
    when 'support_letter' then 'support letter'
    else 'document' end
  from public.grant_documents g
  join public.companies k on k.client_id = g.client_id and k.id = g.company_id
  where g.id = p_grant_document_id;
$$;
revoke execute on function private.grant_document_label(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the extraction job's definers (service role, through scopedDb)

-- The file of a linked document that is still to be read (pending, or awaiting Read it anyway), of this client, in an active workspace,
-- stored: its type, class, storage path and wrapped key, the agency's rule for unscanned files (no row: ask) and whether someone chose
-- Read it anyway. The vault's machine_read row (reason grant_extraction, for the person who chose, else the one who linked) is written
-- before the key is returned. Nothing for any other document, and then nothing is logged.
create function public.grant_extraction_open(p_client_id bigint, p_grant_document_id bigint)
returns table (workspace_id bigint, vault_document_id bigint, mime text, class text, storage_path text, wrapped_key text, kek_version text,
               policy text, acked boolean)
language sql security definer set search_path = ''
as $$
  with doc as (
    select g.workspace_id, g.vault_document_id, d.mime, d.class, d.storage_path, encode(s.wrapped_key, 'base64') as wrapped_key, s.kek_version,
           coalesce(st.unscanned_policy, 'ask') as policy, g.unscanned_ack_at is not null as acked,
           coalesce(g.unscanned_ack_by, g.linked_by) as asker
    from public.grant_documents g
    join public.grant_workspaces w on w.client_id = g.client_id and w.id = g.workspace_id
    join public.vault_documents d on d.client_id = g.client_id and d.id = g.vault_document_id
    join private.vault_secrets s on s.document_id = d.id
    join public.clients c on c.id = g.client_id
    left join public.grant_settings st on st.agency_id = c.agency_id
    where g.id = p_grant_document_id and g.client_id = p_client_id and c.deleted_at is null and w.status = 'active' and d.status = 'stored'
      and g.text_status in ('pending', 'awaiting_ack')
  ), logged as (
    insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason)
    select p_client_id, doc.asker, 'document', doc.vault_document_id, 'machine_read', 'grant_extraction' from doc
    returning item_id
  )
  select doc.workspace_id, doc.vault_document_id, doc.mime, doc.class, doc.storage_path, doc.wrapped_key, doc.kek_version, doc.policy, doc.acked
  from doc join logged on logged.item_id = doc.vault_document_id;
$$;

-- One run on a linked document of this client: what the call cost and how it ended. Returns its id, null for a document not of this client.
create function public.grant_ai_run_add(p_client_id bigint, p_grant_document_id bigint, p_model text, p_input_tokens bigint,
                                        p_output_tokens bigint, p_cost_microcents bigint, p_outcome text, p_error_code text, p_unsupported int,
                                        p_withheld int)
returns bigint
language sql security definer set search_path = ''
as $$
  insert into public.grant_ai_runs (client_id, workspace_id, document_id, model, input_tokens, output_tokens, cost_microcents, outcome,
                                    error_code, unsupported, withheld)
  select g.client_id, g.workspace_id, g.vault_document_id, p_model, coalesce(p_input_tokens, 0), coalesce(p_output_tokens, 0),
         coalesce(p_cost_microcents, 0), p_outcome, p_error_code, coalesce(p_unsupported, 0), coalesce(p_withheld, 0)
  from public.grant_documents g
  where g.id = p_grant_document_id and g.client_id = p_client_id
  returning id;
$$;

-- Where a document's reading stands: its scan result (null keeps it) and text status, its page count (null keeps it), and with read the
-- facts saved, else the code. Only a document still pending or awaiting Read it anyway changes, so a second run changes nothing; awaiting_ack
-- is not set once someone chose Read it anyway (a click while the job ran found this job running): it is pending, and the job reads on. Audited with the codes
-- only. The workspace's staff are told (no staff: its owners and admins), and the owners and admins at the monthly AI limit; one alert a
-- person and document, replaced by the next. Returns the text status after the call, null for no such document. 22023 for another status.
create function public.grant_extraction_status(p_client_id bigint, p_grant_document_id bigint, p_scan_status text, p_text_status text,
                                               p_pages int, p_facts int, p_code text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.grant_documents;
  v_label text;
  v_text text;
begin
  if p_text_status is null or p_text_status not in ('awaiting_ack', 'blocked', 'read', 'no_text', 'too_large', 'failed') then
    raise exception 'A reading ends awaiting a choice, blocked, read, no_text, too_large or failed.' using errcode = '22023';
  end if;
  select * into v_doc from public.grant_documents g where g.id = p_grant_document_id and g.client_id = p_client_id for update;
  if not found then
    return null;
  end if;
  if v_doc.text_status not in ('pending', 'awaiting_ack') then
    return v_doc.text_status;
  end if;
  if p_text_status = 'awaiting_ack' and v_doc.unscanned_ack_at is not null then
    update public.grant_documents g set scan_status = coalesce(p_scan_status, g.scan_status), text_status = 'pending'
    where g.id = p_grant_document_id;
    return 'pending'; -- someone chose already: the job reads on
  end if;

  update public.grant_documents g
  set scan_status = coalesce(p_scan_status, g.scan_status), text_status = p_text_status, pages = coalesce(p_pages, g.pages)
  where g.id = p_grant_document_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'grant_document.extract',
    'grant_document', p_grant_document_id::text, jsonb_build_object('text_status', v_doc.text_status, 'scan_status', v_doc.scan_status),
    jsonb_strip_nulls(jsonb_build_object('text_status', p_text_status, 'scan_status', coalesce(p_scan_status, v_doc.scan_status), 'pages', p_pages,
                                         'facts', p_facts, 'code', p_code)),
    null);

  v_label := private.grant_document_label(p_grant_document_id);
  v_text := case p_text_status
    when 'read' then case coalesce(p_facts, 0)
      when 0 then 'No facts were found in ' || v_label || '. Enter them by hand.'
      when 1 then '1 fact from ' || v_label || ' is ready to review'
      else p_facts || ' facts from ' || v_label || ' are ready to review' end
    when 'awaiting_ack' then v_label || ' is not scanned for malware: choose Read it anyway to read its facts'
    when 'blocked' then case when p_code = 'GR010'
      then v_label || ' was not read: your agency does not read files that have not been scanned for malware.'
      else v_label || ' was not read: it did not pass the malware check.' end
    when 'no_text' then 'No readable text in ' || v_label || '. Enter the facts by hand.'
    when 'too_large' then v_label || ' is too long to read. Enter the facts by hand.'
    else case when p_code = 'cap_reached'
      then 'The monthly AI limit for this client is reached: ' || v_label || ' was not read. Raise it in Sending settings, or enter the facts by hand.'
      else 'Could not read the facts of ' || v_label || ': try again or enter them by hand.' end
  end;
  perform private.grant_notify(p_client_id,
    case when p_code = 'cap_reached' then private.grant_admins(p_client_id)
         else coalesce(nullif(private.grant_workspace_audience(v_doc.workspace_id), '{}'), private.grant_admins(p_client_id)) end,
    v_text, '/clients/' || p_client_id || '/grants/customers/' || v_doc.workspace_id, 'grant_document:' || p_grant_document_id || ':extract');
  return p_text_status;
end;
$$;

revoke execute on function public.grant_extraction_open(bigint, bigint),
  public.grant_ai_run_add(bigint, bigint, text, bigint, bigint, bigint, text, text, int, int),
  public.grant_extraction_status(bigint, bigint, text, text, int, int, text) from public, anon, authenticated;
grant execute on function public.grant_extraction_open(bigint, bigint),
  public.grant_ai_run_add(bigint, bigint, text, bigint, bigint, bigint, text, text, int, int),
  public.grant_extraction_status(bigint, bigint, text, text, int, int, text) to service_role;

-- ---------------------------------------------------------------- the extraction's save (T7-c)

-- As in 20261124000003_grants_facts.sql, now from the run: p_facts is an array of {field_key, claim, value, location, quote,
-- extraction_confidence}, each saved unconfirmed from the run's document into the run's workspace. Returns how many were saved. The run's
-- row lock makes a second save of the same run wait, then find it saved and save nothing (0). 22023 for a missing run id, facts that are
-- not an array or more than 60 (EXTRACT_MAX_FACTS, facts-prompt.ts), a run that did not answer (outcome other than ok), an archived
-- workspace and a document no longer stored (disposed, or not finished); 23503 for no such run; 23514 as the table's checks (a missing
-- location or quote, a key not in the catalogue). The worker checks each value with its key's schema first. Audited once per run that saves.
create or replace function public.grant_facts_save_extracted(p_run_id bigint, p_facts jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.grant_ai_runs;
  v_ids bigint[];
begin
  if p_run_id is null or jsonb_typeof(p_facts) is distinct from 'array' then
    raise exception 'a run id and an array of facts' using errcode = '22023';
  end if;
  if jsonb_array_length(p_facts) > 60 then
    raise exception 'at most 60 facts a run' using errcode = '22023';
  end if;
  select * into v_run from public.grant_ai_runs r where r.id = p_run_id for update;
  if not found then
    raise exception 'run not found' using errcode = '23503';
  end if;
  if v_run.outcome <> 'ok' then
    raise exception 'only a run that answered saves facts' using errcode = '22023';
  end if;
  if v_run.facts is not null then
    return 0; -- saved already
  end if;
  if not exists (select 1 from public.grant_workspaces w where w.id = v_run.workspace_id and w.status = 'active') then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vault_documents d where d.client_id = v_run.client_id and d.id = v_run.document_id and d.status = 'stored') then
    raise exception 'This document has been disposed of.' using errcode = '22023';
  end if;

  with saved as (
    insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, extraction_confidence,
                                    ai_run_id, valid_until)
    select v_run.client_id, v_run.workspace_id, x.field_key, btrim(x.claim), nullif(x.value, 'null'::jsonb), 'document', v_run.document_id,
           btrim(x.location), x.quote, x.extraction_confidence, p_run_id, private.grant_fact_valid_until(x.field_key, nullif(x.value, 'null'::jsonb))
    from jsonb_to_recordset(p_facts) as x (field_key text, claim text, value jsonb, location text, quote text, extraction_confidence numeric)
    returning id)
  select coalesce(array_agg(s.id order by s.id), '{}') into v_ids from saved s;
  update public.grant_ai_runs r set facts = cardinality(v_ids) where r.id = p_run_id;

  if cardinality(v_ids) > 0 then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_run.client_id), v_run.client_id, 'grant_fact.extract',
      'grant_workspace', v_run.workspace_id::text, null, jsonb_build_object('ai_run_id', p_run_id, 'fact_ids', to_jsonb(v_ids)), null);
  end if;
  return cardinality(v_ids);
end;
$$;
-- (create or replace keeps its grants: execute for the service role only, ruling P7)

-- ---------------------------------------------------------------- every link and every "Read it anyway" queues the job

-- As in 20261124000002_grants_documents.sql (the newest definition; no later migration re-creates it); new: the link queues
-- extract_document for its document (dedupe key extract_document:<link id>). Every check is unchanged; its grants are kept.
create or replace function public.grant_document_link(p_workspace_id bigint, p_vault_document_id bigint, p_kind text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_company bigint;
  v_workspace_status text;
  v_class text;
  v_status text;
  v_doc_company bigint;
  v_contact_company bigint;
  v_deal_company bigint;
  v_id bigint;
begin
  select w.client_id, w.company_id, w.status into v_client, v_company, v_workspace_status
  from public.grant_workspaces w where w.id = p_workspace_id and w.id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if v_workspace_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;

  select d.class, d.status, d.company_id, k.company_id, o.company_id
    into v_class, v_status, v_doc_company, v_contact_company, v_deal_company
  from public.vault_documents d
  left join public.contacts k on k.client_id = d.client_id and k.id = d.contact_id
  left join public.opportunities o on o.client_id = d.client_id and o.id = d.opportunity_id
  where d.id = p_vault_document_id and d.client_id = v_client
  for update of d;
  -- R1: every company the document names is the workspace's (its own binding, its contact's, its deal's), and it names at least one
  if not found
     or coalesce(v_doc_company, v_company) <> v_company
     or coalesce(v_contact_company, v_company) <> v_company
     or coalesce(v_deal_company, v_company) <> v_company
     or num_nonnulls(v_doc_company, v_contact_company, v_deal_company) = 0 then
    raise exception 'This document belongs to another company or to none.' using errcode = 'GR001';
  end if;
  if v_status = 'disposed' then
    raise exception 'This document has been disposed of.' using errcode = '22023';
  end if;
  -- a person's identity and credit records, and the credit repair files, never go to a grant workspace (ruling T2-a)
  if v_class in ('identity', 'credit_report', 'croa_document', 'dispute_letter', 'consent_record') then
    raise exception 'This kind of document cannot be used as grant evidence.' using errcode = '22023';
  end if;
  -- (is not distinct from: an unbound upload, company null, is an existing document like any other)
  if not (v_class = 'grant_evidence' and v_doc_company is not distinct from v_company)
     and v_client not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant can use an existing vault document as grant evidence.'
      using errcode = '42501';
  end if;

  update public.vault_documents d set company_id = v_company where d.id = p_vault_document_id and d.company_id is null;
  insert into public.grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, linked_by)
  values (v_client, v_company, p_workspace_id, p_vault_document_id, p_kind, (select auth.uid()))
  returning id into v_id;

  perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_document.link', 'grant_document',
    v_id::text, null, jsonb_build_object('workspace_id', p_workspace_id, 'vault_document_id', p_vault_document_id, 'kind', p_kind),
    (select auth.uid()));
  -- Task 7: the extraction job scans it, then reads it under the agency's rule (spec §7.2 step 1)
  perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', v_id), v_client, 'extract_document:' || v_id, null);
  return v_id;
end;
$$;

-- As in 20261124000002_grants_documents.sql (the newest definition; no later migration re-creates it); new: a document still to be read
-- (pending or awaiting the choice) queues extract_document again, under the same dedupe key, so a click while the job waits or runs adds
-- none (the job then sees the choice). Every check is unchanged; its grants are kept.
create or replace function public.grant_document_read_unscanned(p_grant_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_scan text;
  v_text text;
  v_workspace_status text;
  v_status text;
  v_policy text;
begin
  select g.client_id, g.scan_status, g.text_status, w.status, d.status into v_client, v_scan, v_text, v_workspace_status, v_status
  from public.grant_documents g
  join public.grant_workspaces w on w.id = g.workspace_id
  join public.vault_documents d on d.id = g.vault_document_id
  where g.id = p_grant_document_id and g.workspace_id in (select private.grant_workspace_ids())
  for update of g;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  if v_workspace_status <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = '22023';
  end if;
  if v_status = 'disposed' then
    raise exception 'This document has been disposed of.' using errcode = '22023';
  end if;
  v_policy := coalesce((select s.unscanned_policy from public.grant_settings s join public.clients c on c.agency_id = s.agency_id
                        where c.id = v_client), 'ask');
  if v_policy = 'block' then
    raise exception 'Your agency does not read files that have not been scanned for malware.' using errcode = 'GR010';
  end if;
  if v_scan <> 'unscanned' then
    raise exception 'only an unscanned file is read this way' using errcode = '22023';
  end if;

  update public.grant_documents g set unscanned_ack_by = (select auth.uid()), unscanned_ack_at = now()
  where g.id = p_grant_document_id and g.unscanned_ack_at is null;
  if found then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_client), v_client, 'grant_document.read_unscanned',
      'grant_document', p_grant_document_id::text, null, jsonb_build_object('unscanned_policy', v_policy), (select auth.uid()));
  end if;
  -- Task 7: the extraction job reads it now that someone chose to
  if v_text in ('pending', 'awaiting_ack') then
    perform private.grant_job_enqueue('extract_document', jsonb_build_object('grant_document_id', p_grant_document_id), v_client,
      'extract_document:' || p_grant_document_id, null);
  end if;
end;
$$;
