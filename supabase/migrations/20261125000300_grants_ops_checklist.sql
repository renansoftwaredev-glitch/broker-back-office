-- Grant platform Phase 5 Task 3 (spec §5.3, §5.9, §8; contracts C-4, C-8; rulings T3-a, T3-b, T3-c): the document checklist of an
-- application, and asking the client for its items.
--  * grant_package_items: what the funder asks for, in plain words, with the funder's link and quote (required for funder_research items, the
--    Phase 3 bridge; a fixture item needs the seed flag, GR008), the workspace's document that fulfils it (R1: only this workspace's), the
--    document link that asked the client for it, who accepted the document and who waived the item and why.
--  * private.grant_package_item_status: the status, computed, never stored. The SQL twin of src/lib/grants/ops/checklist.ts checklistStatus.
--  * Writers: grant_package_item_add, _set and _accept (assigned staff, owners, admins), _waive (owners and admins, GR004), and
--    grant_package_request (assigned staff, T3-a): one document link for the workspace's primary contact through the existing
--    document_link_create, one request per item. The action then issues the link's token (issueDocumentLink), as offers.ts does.
-- Additive only (C-6): one table and its functions. document_links, document_requests and tasks get no column, trigger or value.

-- ---------------------------------------------------------------- the table

create table public.grant_package_items (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  kind text not null check (kind in ('attachment', 'form', 'letter', 'registration', 'budget', 'narrative', 'other')),
  required boolean not null,
  source text not null check (source in ('staff', 'funder_research', 'fixture')),
  citation_url text check (citation_url ~ '^https://[^[:space:]]+$' and char_length(citation_url) <= 2000),
  citation_quote text check (char_length(btrim(citation_quote)) between 1 and 2000),
  grant_document_id bigint,
  request_link_id bigint,
  accepted_by uuid, -- no foreign key: the record outlives the account
  accepted_at timestamptz,
  waived_by uuid, -- no foreign key, as above
  waived_note text check (char_length(btrim(waived_note)) between 10 and 1000),
  test_data boolean not null,
  created_by uuid, -- no foreign key, as above
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_package_items_workspace_id_id_key unique (workspace_id, id),
  constraint grant_package_items_citation_check check (source <> 'funder_research' or (citation_url is not null and citation_quote is not null)),
  constraint grant_package_items_waived_check check ((waived_by is null) = (waived_note is null)),
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  -- R1: only this workspace's documents; an unlinked document leaves the item with none (the status reads no document then)
  foreign key (workspace_id, grant_document_id) references public.grant_documents (workspace_id, vault_document_id)
    on delete set null (grant_document_id),
  foreign key (client_id, request_link_id) references public.document_links (client_id, id) on delete set null (request_link_id)
);
create index grant_package_items_application_idx on public.grant_package_items (workspace_id, application_id);
create index grant_package_items_client_workspace_idx on public.grant_package_items (client_id, workspace_id);
create index grant_package_items_document_idx on public.grant_package_items (workspace_id, grant_document_id) where grant_document_id is not null;
create index grant_package_items_link_idx on public.grant_package_items (client_id, request_link_id) where request_link_id is not null;

create trigger set_updated_at before update on public.grant_package_items
  for each row execute function private.set_updated_at();
create trigger reject_sensitive_title before insert or update of title on public.grant_package_items
  for each row execute function private.grant_reject_sensitive('title');
create trigger reject_sensitive_citation_quote before insert or update of citation_quote on public.grant_package_items
  for each row execute function private.grant_reject_sensitive('citation_quote');
create trigger reject_sensitive_waived_note before insert or update of waived_note on public.grant_package_items
  for each row execute function private.grant_reject_sensitive('waived_note');
-- C-8: fixture items only from the seed scripts (app.grants_seed = 'on', else GR008), with the guard grant_opportunities uses
create trigger grant_package_items_fixture_guard before insert or update of source on public.grant_package_items
  for each row when (new.source = 'fixture') execute function private.grant_opportunity_origin_guard();

alter table public.grant_package_items enable row level security;
revoke all on public.grant_package_items from public, anon, authenticated, service_role;
grant select on public.grant_package_items to authenticated, service_role; -- the service role: the daily reminders (Task 5)
create policy grant_package_items_select on public.grant_package_items for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: the functions below (security definer) write.

-- ---------------------------------------------------------------- the status (ruling T3-b)

-- The item's status, never stored (spec §5.3). p_deadline is deadline_date of private.grant_ops_deadline (null when there is none); p_today is
-- now's date in the deadline's zone (America/New_York when none). A document is valid through its valid_until day [A]; a past valid_until is
-- expired whether or not it was accepted (ruling T3-c); a request is open while its link is not turned off and has not expired. The twin of
-- checklistStatus (src/lib/grants/ops/checklist.ts).
create function private.grant_package_item_status(i public.grant_package_items, p_deadline date, p_today date) returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when i.waived_note is not null then 'waived'
    when i.grant_document_id is null then
      case when exists (select 1 from public.document_links l
                        where l.client_id = i.client_id and l.id = i.request_link_id and l.revoked_at is null and l.expires_at > now())
           then 'requested' else 'missing' end
    when d.valid_until < p_today then 'expired'
    when i.accepted_at is null then 'received'
    when d.valid_until < p_deadline then 'expires_before_deadline'
    else 'accepted' end
  from (select (select g.valid_until from public.grant_documents g
                where g.workspace_id = i.workspace_id and g.vault_document_id = i.grant_document_id) as valid_until) d;
$$;
revoke execute on function private.grant_package_item_status(public.grant_package_items, date, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- helpers (no API role calls them)

-- The item for a writer, locked: 42501 for one the caller does not reach (or none), GR014 on an archived workspace.
create function private.grant_package_item_for_write(p_item_id bigint) returns public.grant_package_items
language plpgsql security definer set search_path = ''
as $$
declare
  v_item public.grant_package_items;
begin
  select i.* into v_item from public.grant_package_items i
  where i.id = p_item_id and i.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'checklist item not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_item.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  return v_item;
end;
$$;
revoke execute on function private.grant_package_item_for_write(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the writers (spec §5.9)

-- Adds a staff item to the application's checklist and returns its id. 42501 for an application the caller does not reach (or none); GR014
-- for an archived workspace; 22023 for a blank title, a kind outside the list or no required answer; 23514 for a title over 200 characters,
-- a citation that is not an https:// address or a quote over 2,000; CR020 for a sensitive number. test_data comes from the grant (C-8).
-- Audited (ids and codes only, C-9).
create function public.grant_package_item_add(p_application_id bigint, p_title text, p_kind text, p_required boolean,
                                              p_citation_url text default null, p_citation_quote text default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_id bigint;
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  if nullif(btrim(p_title), '') is null or p_required is null
     or p_kind is null or p_kind not in ('attachment', 'form', 'letter', 'registration', 'budget', 'narrative', 'other') then
    raise exception 'Enter what the funder asks for, its kind and whether it is required.' using errcode = '22023';
  end if;

  insert into public.grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, citation_url, citation_quote,
                                          test_data, created_by)
  select v_app.client_id, v_app.workspace_id, v_app.id, btrim(p_title), p_kind, p_required, 'staff', nullif(btrim(p_citation_url), ''),
         nullif(btrim(p_citation_quote), ''), o.data_origin <> 'live', (select auth.uid())
  from public.grant_opportunities o where o.id = v_app.opportunity_id
  returning id into v_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_package_item.add',
    'grant_package_item', v_id::text, null, jsonb_build_object('application_id', v_app.id, 'kind', p_kind, 'required', p_required),
    (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function public.grant_package_item_add(bigint, text, text, boolean, text, text) from public, anon;
grant execute on function public.grant_package_item_add(bigint, text, text, boolean, text, text) to authenticated;

-- Attaches the workspace's document to the item (null takes it off). Another document clears the acceptance: it needs its own check. The
-- same document again changes nothing. 42501, GR014 as private.grant_package_item_for_write; 23503 for a document that is not linked to this
-- workspace (R1). Audited.
create function public.grant_package_item_set(p_item_id bigint, p_grant_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_item public.grant_package_items := private.grant_package_item_for_write(p_item_id);
begin
  if v_item.grant_document_id is not distinct from p_grant_document_id then
    return;
  end if;
  update public.grant_package_items i set grant_document_id = p_grant_document_id, accepted_by = null, accepted_at = null where i.id = v_item.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_item.client_id), v_item.client_id, 'grant_package_item.set',
    'grant_package_item', v_item.id::text, jsonb_build_object('grant_document_id', v_item.grant_document_id),
    jsonb_build_object('grant_document_id', p_grant_document_id), (select auth.uid()));
end;
$$;
revoke execute on function public.grant_package_item_set(bigint, bigint) from public, anon;
grant execute on function public.grant_package_item_set(bigint, bigint) to authenticated;

-- Records that a person checked the attached document fits the item. 42501, GR014 as private.grant_package_item_for_write; 22023 when no
-- document is attached. Audited.
create function public.grant_package_item_accept(p_item_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_item public.grant_package_items := private.grant_package_item_for_write(p_item_id);
begin
  if v_item.grant_document_id is null then
    raise exception 'Attach the document first.' using errcode = '22023';
  end if;
  update public.grant_package_items i set accepted_by = (select auth.uid()), accepted_at = now() where i.id = v_item.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_item.client_id), v_item.client_id, 'grant_package_item.accept',
    'grant_package_item', v_item.id::text, null, jsonb_build_object('grant_document_id', v_item.grant_document_id), (select auth.uid()));
end;
$$;
revoke execute on function public.grant_package_item_accept(bigint) from public, anon;
grant execute on function public.grant_package_item_accept(bigint) to authenticated;

-- Waives the item: "the funder does not need this from us", with the reason (10 to 1,000 characters). Owners and admins only (GR004).
-- 42501, GR014 as private.grant_package_item_for_write; 22023 for a note outside the length; CR020 for a sensitive number. Audited.
create function public.grant_package_item_waive(p_item_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_item public.grant_package_items := private.grant_package_item_for_write(p_item_id);
  v_note text := btrim(p_note);
begin
  if not private.is_client_admin(v_item.client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  if coalesce(char_length(v_note), 0) not between 10 and 1000 then
    raise exception 'Say in 10 to 1,000 characters why the funder does not need this.' using errcode = '22023';
  end if;
  update public.grant_package_items i set waived_by = (select auth.uid()), waived_note = v_note where i.id = v_item.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_item.client_id), v_item.client_id, 'grant_package_item.waive',
    'grant_package_item', v_item.id::text, null, jsonb_build_object('waived', true), (select auth.uid()));
end;
$$;
revoke execute on function public.grant_package_item_waive(bigint, text) from public, anon;
grant execute on function public.grant_package_item_waive(bigint, text) to authenticated;

-- Asks the client for these items (ruling T3-a): one document link for the workspace's primary contact through document_link_create (its
-- checks and its reminder task, "Documents still missing: N of M"), one document request per item in the item's words, class
-- business_document, and each item points at the link. Returns the link's id; the action issues its token (issueDocumentLink). A repeated id
-- counts once. 42501 for an application the caller does not reach (or none); GR014 for an archived workspace; 22023 for no items, an item of
-- another application, or one that already has its document or is waived (refused, never skipped: the person sees what was not asked), and
-- document_link_create's own 22023 (more than 50 items, an expiry not in the future); P0002 for a workspace with no primary contact. Audited
-- once.
create function public.grant_package_request(p_application_id bigint, p_item_ids bigint[], p_expires_at timestamptz, p_due_at timestamptz)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_ids bigint[] := array(select distinct e from unnest(p_item_ids) e where e is not null order by e);
  v_contact bigint;
  v_items jsonb;
  v_link bigint;
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update; -- one ask at a time per application
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  select jsonb_agg(jsonb_build_object('kind', 'document', 'title', i.title, 'class', 'business_document') order by i.id) into v_items
  from (select i.id, i.title from public.grant_package_items i
        where i.id = any (v_ids) and i.workspace_id = v_app.workspace_id and i.application_id = v_app.id
          and i.grant_document_id is null and i.waived_note is null
        for update) i;
  if cardinality(v_ids) = 0 or coalesce(jsonb_array_length(v_items), 0) <> cardinality(v_ids) then
    raise exception 'Choose items of this application that still need a document.' using errcode = '22023';
  end if;
  select w.primary_contact_id into v_contact from public.grant_workspaces w where w.id = v_app.workspace_id;
  if v_contact is null then
    raise exception 'This customer has no primary contact to ask. Choose one first.' using errcode = 'P0002';
  end if;

  -- as the member (auth.uid() stays the caller): the link's created_by, its reminder's assignee and document_requests_guard's reach
  v_link := public.document_link_create(v_app.client_id, v_contact, null, p_expires_at, v_items, p_due_at);
  update public.grant_package_items i set request_link_id = v_link where i.id = any (v_ids);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_package_item.request',
    'grant_application', v_app.id::text, null, jsonb_build_object('item_ids', v_ids, 'link_id', v_link), (select auth.uid()));
  return v_link;
end;
$$;
revoke execute on function public.grant_package_request(bigint, bigint[], timestamptz, timestamptz) from public, anon;
grant execute on function public.grant_package_request(bigint, bigint[], timestamptz, timestamptz) to authenticated;
