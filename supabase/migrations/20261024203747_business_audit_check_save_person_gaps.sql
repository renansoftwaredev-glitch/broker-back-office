-- Audit Batch C fix round 2, R-I1 (re-review 1): fix round 1 (M6) stores a person's after-hours gap under the booking check, and the worker's save
-- of that check deleted every open finding of the check, that gap too, when the call was logged before the booking check was saved.
-- business_audit_check_save is re-created from its newest (and only) body (20261024010300_business_audit_worker.sql) with one change: its
-- delete leaves the person-made booking gap alone (the same key list as business_audit_findings_replace's v_person_booking, 20261024192246).
-- Still the service role's only, one signature, search_path ''; grants restated. Pinned by supabase/tests/business_audit_person_gaps.test.sql.

create or replace function public.business_audit_check_save(p_client_id bigint, p_check_id bigint, p_lock timestamptz, p_status text, p_reason_code text,
                                                 p_result jsonb, p_cost_microcents bigint, p_evidence jsonb, p_findings jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_check public.business_audit_checks;
  v_audit public.business_audits;
  v_status text := p_status;
  v_cost bigint := greatest(coalesce(p_cost_microcents, 0), 0);
  v_ids bigint[] := '{}';
  v_id bigint;
  v_e jsonb;
  v_title text;
begin
  select * into v_check from public.business_audit_checks k where k.id = p_check_id and k.client_id = p_client_id for update;
  if not found or v_check.status <> 'running' or v_check.locked_until is distinct from p_lock then
    return; -- another run holds it, or it is gone (R44)
  end if;
  if p_status is null or p_status not in ('done', 'skipped', 'failed', 'person') then
    raise exception 'unknown check status' using errcode = '22023';
  end if;
  -- the audit's row is locked, so the saves of its checks take turns and the last one sees the others done (the move to review)
  select * into v_audit from public.business_audits a where a.id = v_check.audit_id and a.client_id = p_client_id for update;
  if p_status = 'failed' and v_check.attempts < 2 then
    v_status := 'queued'; -- tried once more
  end if;

  if v_status in ('done', 'person') then
    for v_e in select e from jsonb_array_elements(coalesce(p_evidence, '[]')) e loop
      insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, url, pages, fields, captured_at, quote, content_sha256, storage_path, note)
      values (p_client_id, v_check.audit_id, v_check.check_key, v_e ->> 'kind', v_e ->> 'url',
              case when jsonb_typeof(v_e -> 'pages') = 'array' then array(select jsonb_array_elements_text(v_e -> 'pages')) end,
              case when jsonb_typeof(v_e -> 'fields') = 'array' then array(select jsonb_array_elements_text(v_e -> 'fields')) end,
              (v_e ->> 'captured_at')::timestamptz, v_e ->> 'quote', decode(v_e ->> 'sha256', 'hex'), v_e ->> 'storage_path', v_e ->> 'note')
      returning id into v_id;
      v_ids := v_ids || v_id;
    end loop;
    -- the worker replaces only the findings it makes: a person's gap stored under this check (the after-hours call under booking,
    -- business_audit_findings_replace's v_person_booking) is never removed by a check save (fix round 2, R-I1)
    delete from public.business_audit_findings f
    where f.client_id = p_client_id and f.audit_id = v_check.audit_id and f.check_key = v_check.check_key and f.status = 'open'
      and not (v_check.check_key = 'booking' and f.key = any (array['after_hours_not_answered']));
    insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, values, tool, evidence_ids,
                                                measured_at)
    select p_client_id, v_check.audit_id, v_audit.company_id, v_check.check_key, f ->> 'key', f ->> 'kind', (f ->> 'severity')::smallint, f ->> 'sentence',
           coalesce(f -> 'values', '[]'), nullif(f -> 'tool', 'null'::jsonb),
           array(select v_ids[i::int + 1] from jsonb_array_elements_text(coalesce(f -> 'evidence', '[]')) i), (f ->> 'measured_at')::timestamptz
    from jsonb_array_elements(coalesce(p_findings, '[]')) f
    where not exists (select 1 from public.business_audit_findings d
                      where d.client_id = p_client_id and d.audit_id = v_check.audit_id and d.check_key = v_check.check_key and d.status = 'dismissed'
                        and d.key = f ->> 'key' and d.sentence = f ->> 'sentence');
  end if;

  update public.business_audit_checks k
  set status = v_status, reason_code = p_reason_code, result = coalesce(p_result, '{}'), locked_until = null, cost_microcents = k.cost_microcents + v_cost
  where k.id = p_check_id;
  if v_cost > 0 then
    update public.business_audits a set cost_microcents = a.cost_microcents + v_cost where a.id = v_check.audit_id;
  end if;

  -- spec §4.3: pages that show texting (an sms: link or texting words) get a test text, once, from the person who started the audit
  if v_check.check_key = 'booking' and v_status = 'done' and jsonb_typeof(p_result -> 'texting') = 'boolean' and (p_result ->> 'texting')::boolean then
    select format('Audit: send a test text (%s)', left(c.name, 80)) into v_title from public.companies c where c.id = v_audit.company_id;
    insert into public.tasks (client_id, opportunity_id, title, due_at, assignee_user_id)
    select p_client_id, v_audit.opportunity_id, v_title, now(), v_audit.requested_by
    where not exists (select 1 from public.tasks t
                      where t.client_id = p_client_id and t.title = v_title and t.opportunity_id is not distinct from v_audit.opportunity_id);
  end if;
  perform private.business_audit_settle(p_client_id, v_check.audit_id);
end;
$$;

revoke execute on function public.business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb) to service_role;
