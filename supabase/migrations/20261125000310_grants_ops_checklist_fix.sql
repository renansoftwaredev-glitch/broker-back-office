-- Grant platform Phase 5 Task 3 fix round 1 (task-3-review.md I1, M4).
--  * I1: public.grant_package_request refuses (22023) an item whose request link is still open (not turned off, not expired: the open test of
--    private.grant_package_item_status), as stip_ask_client refuses a condition already asked. A second ask or a double click no longer makes a
--    second client link and reminder task and leaves the first one open and orphaned. Re-created with its full body and grants.
--  * M4: a fixture item is always test data (C-8).

alter table public.grant_package_items
  add constraint grant_package_items_fixture_test_data_check check (source <> 'fixture' or test_data);

-- Asks the client for these items (ruling T3-a): one document link for the workspace's primary contact through document_link_create (its
-- checks and its reminder task, "Documents still missing: N of M"), one document request per item in the item's words, class
-- business_document, and each item points at the link. Returns the link's id; the action issues its token (issueDocumentLink). A repeated id
-- counts once. 42501 for an application the caller does not reach (or none); GR014 for an archived workspace; 22023 for no items, an item of
-- another application, one that already has its document or is waived, or one whose request link is still open (I1) (refused, never
-- skipped: the person sees what was not asked), and document_link_create's own 22023 (more than 50 items, an expiry not in the future); P0002
-- for a workspace with no primary contact. Audited once.
create or replace function public.grant_package_request(p_application_id bigint, p_item_ids bigint[], p_expires_at timestamptz,
                                                        p_due_at timestamptz) returns bigint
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
          -- I1: not while its link is open (the open test of private.grant_package_item_status)
          and not exists (select 1 from public.document_links l
                          where l.client_id = i.client_id and l.id = i.request_link_id and l.revoked_at is null and l.expires_at > now())
        for update) i;
  if cardinality(v_ids) = 0 or coalesce(jsonb_array_length(v_items), 0) <> cardinality(v_ids) then
    raise exception 'Choose items of this application that still need a document and are not already asked for.' using errcode = '22023';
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
