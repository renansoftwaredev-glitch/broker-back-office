-- Audit Task 13 (audit spec §4.5, §8; carry C186): freezing the report.
-- business_audit_review took any report a member sent. The report is now built and checked on the server (buildAuditReport and
-- auditFactsCheck, src/lib/actions/business-audits.ts freezeAuditReport) from rows the member's own session read, and frozen with the service
-- role through scopedDb, as the person checks' findings are (20261024155425). So the function is re-created from its newest (and only) body
-- (20261024010200_business_audit_functions.sql) for the service role only, with the reviewer as an argument (the service role has no
-- session): the reviewer must still reach the client (private.client_ids_of, the same rows accessible_client_ids gives them), else 42501.
-- The signature changes, so the old one is dropped (no overloads).

drop function public.business_audit_review(bigint, bigint, jsonb);

create function public.business_audit_review(p_client_id bigint, p_audit_id bigint, p_report jsonb, p_user_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.business_audits;
  v_gaps bigint;
begin
  if p_user_id is null or p_client_id not in (select private.client_ids_of(p_user_id)) then
    raise exception 'You do not have access to this client.' using errcode = '42501';
  end if;
  select * into v from public.business_audits a where a.id = p_audit_id and a.client_id = p_client_id for update;
  if not found or v.status <> 'review' then
    raise exception 'This audit is not ready for review.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_report) is distinct from 'object' then
    raise exception 'The report is missing.' using errcode = '22023';
  end if;
  if exists (select 1 from public.business_audit_findings f
             where f.client_id = p_client_id and f.audit_id = p_audit_id and f.status = 'open' and f.kind = 'lack' and cardinality(f.evidence_ids) = 0) then
    raise exception 'Every gap needs its evidence.' using errcode = 'BA005';
  end if;
  select count(*) into v_gaps from public.business_audit_findings f
  where f.client_id = p_client_id and f.audit_id = p_audit_id and f.status = 'open' and f.kind = 'lack';
  update public.business_audits a set report = p_report, status = 'done', reviewed_at = now(), reviewed_by = p_user_id
  where a.id = p_audit_id;
  if v.opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    select p_client_id, o.contact_id, o.id, 'system',
           jsonb_build_object('text', format('Audit reviewed: %s %s found', v_gaps, case when v_gaps = 1 then 'gap' else 'gaps' end)), p_user_id
    from public.opportunities o where o.id = v.opportunity_id and o.client_id = p_client_id;
  end if;
end;
$$;
revoke execute on function public.business_audit_review(bigint, bigint, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.business_audit_review(bigint, bigint, jsonb, uuid) to service_role;
