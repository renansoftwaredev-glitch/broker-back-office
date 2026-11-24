-- Grant intelligence Task 4 (spec §4.3.2, §11; R4, F5): retention is configured per agency, the longest rule wins, a legal hold stops
-- disposal, disposal needs an owner's or admin's confirmation, and no delete path removes a protected grant document.
--  * grant_retention_policies: the agency's rule library (basis, citation, period, the event it counts from, what it applies to, on or
--    off with who approved it). The first grant workspace of an agency seeds one example, off ("Example: confirm before use"); no rule
--    with legal weight ships (2 CFR 200.334 is on the lawyer packet).
--  * grant_retention_assignments: which policies apply to a workspace (every document of it) or to one linked document, with the event
--    date once known. Applications that reached a stage come with grant_applications (Task 20).
--  * private.grant_keep_until mirrors effectiveKeepUntil (src/lib/grants/retention.ts); private.grant_retention_keep gathers a document's
--    rules and private.grant_retention_recompute writes the date to vault_documents.retain_until (a linked loan document's only grows).
--  * grant_retention_policy_save, grant_retention_assign, grant_dispose_confirm: owners and admins only (GR004), each audited.
--  * F5, a protected document (private.grant_document_protected: linked or grant_evidence, and not disposed) is kept by:
--    1. before delete on vault_documents, and before an update to disposed or out of grant_evidence (only the approved disposal);
--    2. before delete on grant_documents, unless inside grant_dispose_confirm (the transaction-local app.grant_disposing it alone sets);
--    3. before delete on grant_workspaces, companies and clients (GR003 before any cascade starts);
--    4. vault_dispose_due skips it (shared vault code: the selection only), and vault_removals_due already skips a path a document has;
--    5. no API role holds truncate on vault_documents or grant_documents (restated below); deletes the service role holds meet guard 1.
--  * The vault's own retention triggers no longer move a protected document's date (vault_documents_grant_retain recomputes it).
--  * private.signing_written_sweep skips a protected file (and keeps one the guard refuses, GR003); private.purge_deleted_clients says
--    why it keeps a client with protected documents; private.vault_document_company_kept (Task 2's GR002) lets a disposed document lose
--    its company, so its company can be deleted.

-- ---------------------------------------------------------------- tables

create table public.grant_retention_policies (
  id bigint generated always as identity primary key,
  owner_agency_id bigint not null references public.agencies (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  basis text not null check (basis in ('federal', 'state', 'funder', 'contract', 'agency', 'legal')),
  citation text check (char_length(citation) <= 500), -- the regulation section or contract clause
  citation_url text check (citation_url ~ '^https://[^[:space:]]+$' and char_length(citation_url) <= 2000),
  period_months int not null check (period_months between 1 and 1200),
  starts_on_event text not null check (starts_on_event in ('workspace_archived', 'application_declined', 'application_withdrawn',
                                                           'award_closeout', 'final_financial_report', 'contract_end', 'custom_date')),
  applies_to text not null default 'all' check (applies_to in ('all', 'kind')),
  applies_kind text check (applies_kind in ('business_plan', 'financial_statement', 'project_budget', 'registration', 'past_application',
                                            'award_notice', 'impact_report', 'support_letter', 'other')), -- grant_documents.kind
  active boolean not null default false,
  created_by uuid, -- no foreign key: the record outlives the account (as the vault's uploaded_by)
  approved_by uuid, -- who last turned it on, or saved it while on
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_retention_policies_kind_check check ((applies_to = 'kind') = (applies_kind is not null)),
  constraint grant_retention_policies_approved_check check (not active or (approved_by is not null and approved_at is not null))
);
create index grant_retention_policies_agency_idx on public.grant_retention_policies (owner_agency_id);

create table public.grant_retention_assignments (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  vault_document_id bigint, -- null: every document of the workspace
  policy_id bigint not null references public.grant_retention_policies (id) on delete cascade,
  event_date date, -- the day the policy's event happened (custom_date: the date itself); null while unknown, and the document is kept
  set_by uuid, -- no foreign key, as above
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_retention_assignments_key unique nulls not distinct (workspace_id, vault_document_id, policy_id),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, vault_document_id) references public.grant_documents (workspace_id, vault_document_id) on delete cascade
);
create index grant_retention_assignments_client_workspace_idx on public.grant_retention_assignments (client_id, workspace_id);
create index grant_retention_assignments_policy_idx on public.grant_retention_assignments (policy_id);

create trigger set_updated_at before update on public.grant_retention_policies
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_retention_assignments
  for each row execute function private.set_updated_at();

alter table public.grant_retention_policies enable row level security;
alter table public.grant_retention_assignments enable row level security;

revoke all on public.grant_retention_policies, public.grant_retention_assignments from public, anon, authenticated, service_role;
grant select on public.grant_retention_policies, public.grant_retention_assignments to authenticated, service_role;

-- every member reads the agency's library (a document's keep-until names its policies); only grant_retention_policy_save writes it
create policy grant_retention_policies_select on public.grant_retention_policies for select to authenticated
  using (owner_agency_id = any (array(select private.agency_ids_with_role(array['owner', 'admin', 'staff']))));
create policy grant_retention_assignments_select on public.grant_retention_assignments for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy and no write grant: the functions below (security definer) write.

-- guard 5: no API role truncates the protected tables (none does today; restated so a later grant cannot slip it in unseen)
revoke truncate on public.vault_documents, public.grant_documents from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the effective date

-- effectiveKeepUntil in SQL, rule for rule: the rules are parallel arrays (policy id, months, event date, null = unknown). Unknown while
-- any event date is unknown (reasons: those rules); else the latest of the rules' dates and the vault's own (reasons: the rules giving
-- it). Reasons once each, smallest first. date + interval clamps a day past the month's end to its last day, as addMonths does.
create function private.grant_keep_until(p_policy_ids bigint[], p_months int[], p_starts date[], p_vault_own date,
                                         out until date, out unknown boolean, out reasons bigint[])
language sql immutable parallel safe set search_path = ''
as $$
  with r (id, months, starts) as (select * from unnest(p_policy_ids, p_months, p_starts)),
  d as (select r.id, (r.starts + make_interval(months => r.months))::date as until from r where r.starts is not null),
  k as (select exists (select 1 from r where r.starts is null) as unknown, greatest(p_vault_own, (select max(d.until) from d)) as until)
  select case when k.unknown then null else k.until end,
         k.unknown,
         case when k.unknown then array(select distinct r.id from r where r.starts is null order by r.id)
              else array(select distinct d.id from d where d.until = k.until order by d.id) end
  from k;
$$;

-- True while the vault document is linked to a grant workspace or is grant evidence, and is not disposed (only grant_dispose_confirm
-- disposes of one: guard 1's update trigger). The links are read past RLS.
create function private.grant_document_protected(p_vault_document_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.vault_documents d
    where d.id = p_vault_document_id and d.status <> 'disposed'
      and (d.class = 'grant_evidence'
           or exists (select 1 from public.grant_documents g
                      where g.client_id = d.client_id and g.company_id = d.company_id and g.vault_document_id = d.id)));
$$;

-- A protected document's keep-until, its reasons (the policies that give the date) and every policy that applies: the active policies
-- assigned to its workspace or to it (all documents, or its kind), plus the vault's own date for a linked loan document (any class but
-- grant_evidence). A loan document the vault never had a date for (linked while its deal was open, say) is unknown: its own event has
-- not happened. Not protected: its vault date, no policy.
create function private.grant_retention_keep(p_document_id bigint, out until date, out unknown boolean, out reasons bigint[],
                                             out applied bigint[])
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_doc public.vault_documents;
  v_ids bigint[];
  v_months int[];
  v_starts date[];
begin
  select * into v_doc from public.vault_documents d where d.id = p_document_id;
  if not private.grant_document_protected(p_document_id) then
    until := v_doc.retain_until; unknown := false; reasons := '{}'; applied := '{}';
    return;
  end if;
  select coalesce(array_agg(p.id order by a.id), '{}'), coalesce(array_agg(p.period_months order by a.id), '{}'),
         coalesce(array_agg(a.event_date order by a.id), '{}')
    into v_ids, v_months, v_starts
  from public.grant_documents g
  join public.grant_retention_assignments a
    on a.workspace_id = g.workspace_id and (a.vault_document_id is null or a.vault_document_id = g.vault_document_id)
  join public.grant_retention_policies p on p.id = a.policy_id
  where g.client_id = v_doc.client_id and g.company_id = v_doc.company_id and g.vault_document_id = v_doc.id
    and p.active and (p.applies_to = 'all' or p.applies_kind = g.kind);
  applied := array(select distinct x from unnest(v_ids) x order by x);
  if v_doc.class <> 'grant_evidence' and v_doc.retain_until is null then
    until := null; unknown := true; reasons := '{}';
    return;
  end if;
  select k.until, k.unknown, k.reasons into until, unknown, reasons
  from private.grant_keep_until(v_ids, v_months, v_starts, case when v_doc.class <> 'grant_evidence' then v_doc.retain_until end) k;
end;
$$;

-- Writes a protected document's keep-until to vault_documents.retain_until and returns it (null while unknown). Grant evidence takes it
-- as computed (null while unknown); a linked loan document's date only grows (its own date is one of the rules, and an unknown leaves it).
create function private.grant_retention_recompute(p_document_id bigint) returns date
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_keep record;
begin
  if not private.grant_document_protected(p_document_id) then
    return (select d.retain_until from public.vault_documents d where d.id = p_document_id);
  end if;
  select * into v_keep from private.grant_retention_keep(p_document_id);
  update public.vault_documents d set retain_until = v_keep.until
  where d.id = p_document_id and d.retain_until is distinct from v_keep.until
    and (d.class = 'grant_evidence' or (v_keep.until is not null and v_keep.until > d.retain_until));
  return v_keep.until;
end;
$$;

-- a new link takes its workspace's policies at once
create function private.grant_retention_linked() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.grant_retention_recompute(new.vault_document_id);
  return null;
end;
$$;
create trigger grant_documents_retention after insert on public.grant_documents
  for each row execute function private.grant_retention_linked();

-- Ruling T4-e: the vault's own retention triggers (private.vault_documents_retain, private.vault_deal_retain) rewrite retain_until when a
-- document's contact, deal or received date changes. On a protected document the date goes back to its effective date: grant evidence
-- is recomputed, and a linked loan document's date never ends below the one it had (its previous effective date, or the vault's own
-- before any rule applied), then grows if a rule says so. It ends: this fires only when the date changed, and the restore and the
-- recompute each write only a different date (a restore, then one recompute, then nothing).
create function private.grant_retention_kept_date() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.grant_document_protected(new.id) then
    return null;
  end if;
  if new.class <> 'grant_evidence' and old.retain_until is not null
     and (new.retain_until is null or new.retain_until < old.retain_until) then
    update public.vault_documents d set retain_until = old.retain_until where d.id = new.id; -- fires this again, which recomputes
  else
    perform private.grant_retention_recompute(new.id);
  end if;
  return null;
end;
$$;
create trigger vault_documents_grant_retain after update of retain_until, received_on, contact_id, opportunity_id on public.vault_documents
  for each row when (new.retain_until is distinct from old.retain_until) execute function private.grant_retention_kept_date();

-- ---------------------------------------------------------------- the guards (F5)

-- One function for guards 1-3. Inside grant_dispose_confirm (app.grant_disposing = 'on', set_config(..., true): this transaction only,
-- and reset before it returns) everything passes. Otherwise GR003 for: deleting a protected vault document, disposing of it any other
-- way or changing its class from grant_evidence; deleting the link of one; deleting a workspace, company or client that owns one. A
-- cascade's row triggers run too, but the parent's own trigger refuses first. Security definer, owned by postgres, called only as a
-- trigger.
create function private.grant_document_kept() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_kept boolean;
begin
  if current_setting('app.grant_disposing', true) is not distinct from 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_table_name = 'vault_documents' then
    v_kept := private.grant_document_protected(old.id); -- before the delete or update, the row is still as it was
  elsif tg_table_name = 'grant_documents' then
    v_kept := private.grant_document_protected(old.vault_document_id); -- false once the document is disposed or its row is gone
  elsif tg_table_name = 'grant_workspaces' then
    v_kept := exists (select 1 from public.grant_documents g
                      where g.client_id = old.client_id and g.company_id = old.company_id and g.workspace_id = old.id
                        and private.grant_document_protected(g.vault_document_id));
  elsif tg_table_name = 'companies' then
    v_kept := exists (select 1 from public.vault_documents d
                      where d.client_id = old.client_id and d.company_id = old.id and private.grant_document_protected(d.id));
  else -- clients
    v_kept := exists (select 1 from public.vault_documents d where d.client_id = old.id and private.grant_document_protected(d.id));
  end if;
  if v_kept then
    raise exception 'This company has grant documents that must still be kept.' using errcode = 'GR003';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- vault_documents_grant_* sort before vault_documents_guard_hold, so GR003 comes first
create trigger vault_documents_grant_kept before delete on public.vault_documents
  for each row execute function private.grant_document_kept();
-- disposing of it, or taking it out of grant_evidence (which would leave an unlinked one deletable), is the approved disposal's only
create trigger vault_documents_grant_disposed before update of status, class on public.vault_documents
  for each row when ((new.status = 'disposed' and old.status is distinct from 'disposed') or (old.class = 'grant_evidence' and new.class <> old.class))
  execute function private.grant_document_kept();
create trigger grant_documents_kept before delete on public.grant_documents
  for each row execute function private.grant_document_kept();
create trigger grant_workspaces_kept before delete on public.grant_workspaces
  for each row execute function private.grant_document_kept();
create trigger companies_grant_kept before delete on public.companies
  for each row execute function private.grant_document_kept();
create trigger clients_grant_kept before delete on public.clients
  for each row execute function private.grant_document_kept();

revoke execute on function private.grant_keep_until(bigint[], int[], date[], date), private.grant_document_protected(bigint),
  private.grant_retention_keep(bigint), private.grant_retention_recompute(bigint), private.grant_retention_linked(),
  private.grant_retention_kept_date(), private.grant_document_kept() from public, anon, authenticated, service_role;

-- As in 20261124100002_grants_documents.sql; new: a disposed document is not held to its company. A company's delete sets its documents'
-- company to null before its workspace's links are gone, so without this a company whose grant documents were all disposed could never
-- be deleted (GR002). The link's foreign key still refuses any change while a link remains after the statement.
create or replace function private.vault_document_company_kept() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.status <> 'disposed'
     and exists (select 1 from public.grant_documents g
                 where g.client_id = old.client_id and g.company_id = old.company_id and g.vault_document_id = old.id) then
    raise exception 'A document linked to a grant workspace cannot change company.' using errcode = 'GR002';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- the example policy, on first use

-- The agency's first grant workspace seeds the example, off. Audited as a save by the system.
-- shortcut: two first workspaces created at the same instant can seed two examples; harmless (both off, editable), lock if it matters.
create function private.grant_retention_example() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := (select c.agency_id from public.clients c where c.id = new.client_id);
  v_id bigint;
begin
  if not exists (select 1 from public.grant_retention_policies p where p.owner_agency_id = v_agency) then
    insert into public.grant_retention_policies (owner_agency_id, name, basis, period_months, starts_on_event, active)
    values (v_agency, 'Example: confirm before use', 'agency', 36, 'workspace_archived', false)
    returning id into v_id;
    perform private.audit(v_agency, null, 'grant_retention.policy_save', 'grant_retention_policy', v_id::text, null,
      jsonb_build_object('name', 'Example: confirm before use', 'active', false), null);
  end if;
  return null;
end;
$$;
revoke execute on function private.grant_retention_example() from public, anon, authenticated, service_role;
create trigger grant_workspaces_retention_example after insert on public.grant_workspaces
  for each row execute function private.grant_retention_example();

-- ---------------------------------------------------------------- policies and assignments

-- Saves a policy (p_policy_id null: a new one) and returns its id. 42501 for an agency the caller is not in (or without MFA) and a policy
-- of another agency (or none); GR004 for staff; 23514 as the table's checks. Turning it on, or saving it while on, records the caller as
-- its approver. Every document it is assigned to is recomputed. Audited with the policy's terms before and after.
create function public.grant_retention_policy_save(p_agency_id bigint, p_policy_id bigint, p_name text, p_basis text, p_citation text,
  p_citation_url text, p_period_months int, p_starts_on_event text, p_applies_to text, p_applies_kind text, p_active boolean) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if not private.is_agency_member(p_agency_id) then
    raise exception 'agency not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(p_agency_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_active is null then
    raise exception 'a policy is on or off' using errcode = '22023';
  end if;

  if p_policy_id is null then
    insert into public.grant_retention_policies (owner_agency_id, name, basis, citation, citation_url, period_months, starts_on_event,
                                                 applies_to, applies_kind, active, created_by, approved_by, approved_at)
    values (p_agency_id, btrim(p_name), p_basis, nullif(btrim(p_citation), ''), nullif(btrim(p_citation_url), ''), p_period_months,
            p_starts_on_event, p_applies_to, p_applies_kind, p_active, v_me,
            case when p_active then v_me end, case when p_active then now() end)
    returning id into v_id;
  else
    select to_jsonb(p) - 'created_at' - 'updated_at' into v_before
    from public.grant_retention_policies p where p.id = p_policy_id and p.owner_agency_id = p_agency_id for update;
    if v_before is null then
      raise exception 'policy not found' using errcode = '42501';
    end if;
    update public.grant_retention_policies p
    set name = btrim(p_name), basis = p_basis, citation = nullif(btrim(p_citation), ''), citation_url = nullif(btrim(p_citation_url), ''),
        period_months = p_period_months, starts_on_event = p_starts_on_event, applies_to = p_applies_to, applies_kind = p_applies_kind,
        active = p_active, approved_by = case when p_active then v_me else p.approved_by end,
        approved_at = case when p_active then now() else p.approved_at end
    where p.id = p_policy_id;
    v_id := p_policy_id;
  end if;

  perform private.grant_retention_recompute(g.vault_document_id)
  from public.grant_retention_assignments a
  join public.grant_documents g on g.workspace_id = a.workspace_id and (a.vault_document_id is null or a.vault_document_id = g.vault_document_id)
  where a.policy_id = v_id;

  select to_jsonb(p) - 'created_at' - 'updated_at' into v_after from public.grant_retention_policies p where p.id = v_id;
  perform private.audit(p_agency_id, null, 'grant_retention.policy_save', 'grant_retention_policy', v_id::text, v_before, v_after, v_me);
  return v_id;
end;
$$;

-- Assigns a policy of the workspace's agency to the workspace (p_vault_document_id null: every document of it) or to one of its linked
-- documents, with the event date once known (p_on), or removes that assignment (p_on false). An archived workspace takes them too: its
-- records are kept. 42501 for a workspace the caller does not reach (or none), a policy of another agency (or none) and a document not
-- linked to the workspace; GR004 for staff. Each document it touches is recomputed. Audited when it changes something.
create function public.grant_retention_assign(p_workspace_id bigint, p_policy_id bigint, p_vault_document_id bigint, p_event_date date,
  p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_agency bigint;
  v_before public.grant_retention_assignments;
begin
  select w.client_id, c.agency_id into v_client, v_agency
  from public.grant_workspaces w join public.clients c on c.id = w.client_id
  where w.id = p_workspace_id and w.id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if p_on is null then
    raise exception 'an assignment is on or off' using errcode = '22023';
  end if;
  if not exists (select 1 from public.grant_retention_policies p where p.id = p_policy_id and p.owner_agency_id = v_agency) then
    raise exception 'policy not found' using errcode = '42501';
  end if;
  if p_vault_document_id is not null and not exists (
       select 1 from public.grant_documents g where g.workspace_id = p_workspace_id and g.vault_document_id = p_vault_document_id) then
    raise exception 'document not found' using errcode = '42501';
  end if;

  select * into v_before from public.grant_retention_assignments a
  where a.workspace_id = p_workspace_id and a.policy_id = p_policy_id and a.vault_document_id is not distinct from p_vault_document_id
  for update;
  if p_on and v_before.id is null then
    insert into public.grant_retention_assignments (client_id, workspace_id, vault_document_id, policy_id, event_date, set_by)
    values (v_client, p_workspace_id, p_vault_document_id, p_policy_id, p_event_date, (select auth.uid()));
  elsif p_on and v_before.event_date is distinct from p_event_date then
    update public.grant_retention_assignments a set event_date = p_event_date, set_by = (select auth.uid()) where a.id = v_before.id;
  elsif not p_on and v_before.id is not null then
    delete from public.grant_retention_assignments a where a.id = v_before.id;
  else
    return; -- nothing changes
  end if;

  perform private.grant_retention_recompute(g.vault_document_id)
  from public.grant_documents g
  where g.workspace_id = p_workspace_id and (p_vault_document_id is null or g.vault_document_id = p_vault_document_id);

  perform private.audit(v_agency, v_client, 'grant_retention.assign', 'grant_workspace', p_workspace_id::text,
    case when v_before.id is not null then jsonb_build_object('policy_id', p_policy_id, 'vault_document_id', p_vault_document_id,
                                                              'event_date', v_before.event_date) end,
    case when p_on then jsonb_build_object('policy_id', p_policy_id, 'vault_document_id', p_vault_document_id, 'event_date', p_event_date) end,
    (select auth.uid()));
end;
$$;

-- ---------------------------------------------------------------- disposal

-- "Confirm disposal" of a protected document whose keep-until has passed. 42501 for a document of a client the caller does not reach
-- (or none); GR004 for staff; 22023 for a document that is not protected (never grant evidence, or disposed already) and for a missing
-- note (at most 500 characters, no ID or card number); GR003 under a legal hold, for a loan document the vault itself would keep
-- (ruling T4-g: its own basis, private.vault_basis, is null because its contact or deal is in use again or it was never received,
-- whatever date its kept keep-until shows), while the date is unknown and on or before it. Then,
-- with the flag on for this call only, the vault's own disposal (public.vault_mark_disposed: the key deleted, the row marked disposed,
-- the 'dispose' log row; the daily vault run removes the file), and every fact citing it loses its quote, all in this transaction.
-- Audited with the date, every policy that applied and those that gave the date, the facts' ids and the note.
create function public.grant_dispose_confirm(p_document_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.vault_documents;
  v_agency bigint;
  v_note text := nullif(btrim(p_note), '');
  v_keep record;
  v_facts bigint[];
begin
  select * into v_doc from public.vault_documents d
  where d.id = p_document_id and d.client_id in (select private.accessible_client_ids())
  for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  v_agency := (select c.agency_id from public.clients c where c.id = v_doc.client_id);
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if not private.grant_document_protected(p_document_id) then
    raise exception 'This is not a grant document waiting for disposal.' using errcode = '22023';
  end if;
  if v_note is null or char_length(v_note) > 500 or private.sensitive_kind(v_note) is not null then
    raise exception 'Say why it can be disposed of, in up to 500 characters and with no ID or card number.' using errcode = '22023';
  end if;
  if v_doc.legal_hold
     or (v_doc.class <> 'grant_evidence'
         and private.vault_basis(v_doc.client_id, v_doc.contact_id, v_doc.opportunity_id, v_doc.received_on) is null) then
    raise exception 'This company has grant documents that must still be kept.' using errcode = 'GR003';
  end if;
  perform private.grant_retention_recompute(p_document_id);
  select * into v_keep from private.grant_retention_keep(p_document_id);
  if v_keep.until is null or v_keep.until >= current_date then
    raise exception 'This company has grant documents that must still be kept.' using errcode = 'GR003';
  end if;

  perform set_config('app.grant_disposing', 'on', true);
  perform public.vault_mark_disposed(v_doc.client_id, 'document', p_document_id);
  perform set_config('app.grant_disposing', '', true);

  -- deferred from Task 3: no part of the document outlives it in a fact (the check needs a non-blank quote on a document fact)
  with u as (
    update public.grant_facts f set quote = '[document disposed]'
    from public.grant_documents g
    where g.client_id = v_doc.client_id and g.vault_document_id = p_document_id
      and f.workspace_id = g.workspace_id and f.document_id = g.vault_document_id
      and f.quote is not null and f.quote <> '[document disposed]'
    returning f.id)
  select coalesce(array_agg(u.id order by u.id), '{}') into v_facts from u;

  perform private.audit(v_agency, v_doc.client_id, 'grant_document.dispose', 'vault_document', p_document_id::text,
    jsonb_build_object('status', v_doc.status, 'retain_until', v_doc.retain_until),
    jsonb_build_object('vault_document_id', p_document_id, 'keep_until', v_keep.until, 'policy_ids', to_jsonb(v_keep.applied),
                       'deciding_policy_ids', to_jsonb(v_keep.reasons), 'fact_ids', to_jsonb(v_facts), 'note', v_note),
    (select auth.uid()));
end;
$$;

revoke execute on function public.grant_retention_policy_save(bigint, bigint, text, text, text, text, int, text, text, text, boolean),
  public.grant_retention_assign(bigint, bigint, bigint, date, boolean), public.grant_dispose_confirm(bigint, text) from public, anon;
grant execute on function public.grant_retention_policy_save(bigint, bigint, text, text, text, text, int, text, text, text, boolean),
  public.grant_retention_assign(bigint, bigint, bigint, date, boolean), public.grant_dispose_confirm(bigint, text) to authenticated;

-- ---------------------------------------------------------------- the vault's automatic disposal skips protected documents (guard 4)

-- As in 20261009170649_vault_dispose_cursor.sql; new: a protected grant document is never listed (spec §4.3.2, "Disposal"). Once
-- grant_dispose_confirm disposed of it, it is not protected, so the disposed-with-its-file-still-there branch lists it and the run removes
-- the file. Every other line is unchanged; its grants are kept (create or replace).
create or replace function public.vault_dispose_due(p_limit int, p_after_kind text default null, p_after_id bigint default null)
returns table (client_id bigint, kind text, id bigint, storage_path text)
language sql stable security definer set search_path = ''
as $$
  select d.client_id, 'document', d.id, d.storage_path
  from public.vault_documents d
  where not d.legal_hold
    and (p_after_kind is null or ('document', d.id) > (p_after_kind, p_after_id))
    and ((d.status = 'stored' and d.retain_until < current_date)
         or (d.status = 'pending' and d.created_at < now() - interval '2 hours')
         or (d.status = 'disposed' and exists (select 1 from storage.objects o where o.bucket_id = 'vault' and o.name = d.storage_path collate "C")))
    and not private.grant_document_protected(d.id)
  union all
  select v.client_id, 'value', v.id, null
  from public.vault_values v
  where not v.legal_hold and v.disposed_at is null and v.retain_until < current_date
    and (p_after_kind is null or ('value', v.id) > (p_after_kind, p_after_id))
  order by 2, 3
  limit least(p_limit, 1000);
$$;

-- ---------------------------------------------------------------- the nightly sweep keeps a refused file

-- As in 20261017182834_vault_removals.sql; new: a protected grant document (a written contract file used as grant evidence) is not
-- selected, so such files never fill the night's 1000 and starve the rest; GR003 also joins the refusals the loop keeps the file for (one
-- that became protected since the listing). Every other line is unchanged; the revoke is restated.
create or replace function private.signing_written_sweep() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_count int := 0;
begin
  for v in
    select d.client_id, d.id, d.storage_path
    from public.signing_written_files w
    join public.vault_documents d on d.client_id = w.client_id and d.id = w.document_id
    where not d.legal_hold
      -- what points at a contract file; every foreign key that refuses a delete is checked again by the delete itself
      and not exists (select 1 from public.signing_templates t where t.client_id = d.client_id and t.document_id = d.id)
      and not exists (select 1 from public.signing_requests r where r.client_id = d.client_id and d.id in (r.original_document_id, r.signed_document_id))
      -- these would not refuse it (on delete set null, or no foreign key); a lender agreement's file is never a contract (lender_agreement_retain)
      and not exists (select 1 from public.document_requests x where x.client_id = d.client_id and x.vault_document_id = d.id)
      and not exists (select 1 from public.registrations x where x.client_id = d.client_id and x.vault_document_id = d.id)
      and not exists (select 1 from public.submissions x where x.client_id = d.client_id and d.id = any (x.document_ids))
      and not private.grant_document_protected(d.id)
    order by d.id
    limit 1000
  loop
    begin
      delete from public.vault_documents d where d.id = v.id and d.client_id = v.client_id;
      if found then
        insert into private.vault_removals (storage_path, client_id) values (v.storage_path, v.client_id) on conflict (storage_path) do nothing;
        v_count := v_count + 1;
      end if;
    exception when foreign_key_violation or object_not_in_prerequisite_state or check_violation or sqlstate 'GR003' then
      null; -- something points at it now (23503), a legal hold was set (55000), its path is not a vault path (23514) or it is a protected grant document (GR003): it stays, row, key and object
    end;
  end loop;
  return v_count;
end;
$$;
revoke execute on function private.signing_written_sweep() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the nightly purge says why it keeps a grant customer

-- As in 20261012170749_client_trash.sql (its only body); new: a client that still owns a protected grant document (GR003) is kept with
-- that reason in words, as a legal hold or kept authorizations are. Every other line is unchanged; the revoke is restated.
create or replace function private.purge_deleted_clients() returns table (client_id bigint, code text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[];
  v_id bigint;
  v_reason text;
begin
  v_ids := array(select c.id from public.clients c where c.deleted_at < now() - interval '30 days' order by c.id for update skip locked);
  foreach v_id in array v_ids loop
    client_id := v_id;
    begin
      delete from public.clients c where c.id = v_id;
      code := 'PURGED';
    exception when others then
      code := sqlstate;
      -- a transient failure (serialization, resources, a lock) is tried again tomorrow and says nothing; a refusal says why, in words
      if not (left(sqlstate, 2) in ('40', '53', '57', '58') or sqlstate = '55P03') then
        v_reason := case sqlstate
                      when 'CR032' then 'Kept: it holds signed authorizations that are kept on purpose'
                      when '55000' then 'Kept: it holds vault items under a legal hold'
                      when 'GR003' then 'Kept: it holds grant documents that must still be kept'
                      else 'Kept: it could not be removed yet, and is tried again each night' end;
        update public.clients c set kept_reason = v_reason where c.id = v_id and c.kept_reason is distinct from v_reason;
      end if;
      raise warning 'purge_deleted_clients: client % kept (%)', v_id, sqlstate;
    end;
    return next;
  end loop;
end;
$$;
revoke execute on function private.purge_deleted_clients() from public, anon, authenticated, service_role;
