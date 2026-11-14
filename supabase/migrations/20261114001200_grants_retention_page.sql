-- Grant intelligence Task 12 (spec §4.3.2, §10; rulings T12-b, T12-c, T12-d): what the Retention page, and the Review page's "Due for
-- disposal" (Task 22), read for each grant document. No new write path: an event date (the day the final financial report went in, say)
-- is entered through grant_retention_assign (20261114000400_grants_retention.sql) with the same workspace, policy and document, which
-- already checks owners and admins (GR004), recomputes the keep-until and writes audit_log (ruling T12-b).
--  * public.grant_retention_documents(p_client_id): every protected grant document linked to a workspace of the client, with its
--    company, file and kind; its keep-until as private.grant_retention_keep computes it (the date, unknown, the policies that gave it,
--    every policy that applies); its legal hold; whether it is in use (a loan document the vault itself would still keep:
--    private.vault_basis is null); and `due`, the checks grant_dispose_confirm makes, one for one: stored, no legal hold, not in use, a
--    known keep-until before today (that function recomputes first, which leaves the date grant_retention_keep gives). A pending upload is
--    never due. Owners and admins only: 42501 for a client the caller does not reach (or none), GR004 for staff.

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
