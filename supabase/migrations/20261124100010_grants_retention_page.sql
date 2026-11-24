-- Grant intelligence Task 12 (spec §4.3.2, §10; rulings T12-b, T12-c, T12-d): what the Retention page, and the Review page's "Due for
-- disposal" (Task 22), read for each grant document. No new write path: an event date (the day the final financial report went in, say)
-- is entered through grant_retention_assign (20261124100004_grants_retention.sql) with the same workspace, policy and document, which
-- already checks owners and admins (GR004), recomputes the keep-until and writes audit_log (ruling T12-b).
--  * public.grant_retention_documents(p_client_id): every protected grant document linked to a workspace of the client, with its
--    company, file and kind; its keep-until as private.grant_retention_keep computes it (the date, unknown, the policies that gave it,
--    every policy that applies); its legal hold; whether it is in use (a loan document the vault itself would still keep:
--    private.vault_basis is null); and `due`, the checks grant_dispose_confirm makes, one for one: stored, no legal hold, not in use, a
--    known keep-until before today (that function recomputes first, which leaves the date grant_retention_keep gives). A pending upload is
--    never due. Owners and admins only: 42501 for a client the caller does not reach (or none), GR004 for staff.
--  * public.grant_dispose_confirm: re-created from its only body (20261124100004_grants_retention.sql); new (fix round 1, ruling T12-k):
--    GR003 for a document that is not stored. A grant upload pending 2 to 24 hours is still protected, and vault_mark_disposed would take
--    it as due; now only a stored document is disposed of here, so `due` and this function agree check for check. Every other line is
--    unchanged; its grants are kept (create or replace).

create function public.grant_retention_documents(p_client_id bigint)
returns table (vault_document_id bigint, workspace_id bigint, company text, file_name text, kind text, keep_until date, unknown boolean,
               deciding_policy_ids bigint[], policy_ids bigint[], legal_hold boolean, in_use boolean, due boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_agency bigint;
begin
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id and c.id in (select private.accessible_client_ids());
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not private.is_agency_admin(v_agency) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  -- shortcut: one grant_retention_keep per document (two small reads each); a client with many thousands of grant documents needs a
  -- set-based version of it here
  return query
  select d.id, g.workspace_id, co.name, d.file_name, g.kind, k.until, k.unknown, k.reasons, k.applied, d.legal_hold, u.in_use,
         d.status = 'stored' and not d.legal_hold and not u.in_use and k.until is not null and k.until < current_date
  from public.grant_documents g
  join public.vault_documents d on d.client_id = g.client_id and d.company_id = g.company_id and d.id = g.vault_document_id
  join public.companies co on co.client_id = g.client_id and co.id = g.company_id
  cross join lateral private.grant_retention_keep(d.id) k
  cross join lateral (select d.class <> 'grant_evidence'
                             and private.vault_basis(d.client_id, d.contact_id, d.opportunity_id, d.received_on) is null as in_use) u
  where g.client_id = p_client_id and private.grant_document_protected(d.id)
  order by d.id;
end;
$$;

revoke execute on function public.grant_retention_documents(bigint) from public, anon, service_role;
grant execute on function public.grant_retention_documents(bigint) to authenticated;

-- ---------------------------------------------------------------- disposal: stored documents only (fix round 1, ruling T12-k)

-- As in 20261124100004_grants_retention.sql; new: GR003 for a document that is not stored (above).
create or replace function public.grant_dispose_confirm(p_document_id bigint, p_note text) returns void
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
     or v_doc.status <> 'stored' -- fix round 1 (T12-k): a pending upload is not disposed of here (the vault's own run takes an abandoned one)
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
