-- Audit Batch C fix round 1, M6: a person finding is stored under its own check. The after-hours test call's gap (after_hours_not_answered)
-- is the booking check's in the registry (src/lib/business-audit/checks.ts), so it groups and orders with the booking gaps, not the test
-- calls. business_audit_findings_replace is re-created from its newest body (20261024155425_business_audit_person_checks.sql), still the
-- service role's only, with grants restated:
--  * each row's check is its own `check_key` (the call's check when absent); the test calls may write the booking check's person gaps, the
--    other person checks only their own; anything else is refused (22023);
--  * rebuilding the test calls replaces their own open findings and the booking check's person gaps (v_person_booking), never the
--    worker's booking findings; a repeat of a dismissed finding is matched under its own check.

create or replace function public.business_audit_findings_replace(p_client_id bigint, p_audit_id bigint, p_check_key text, p_findings jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.business_audits;
  -- the booking check's gaps that come from the test calls (people.ts: after_hours_not_answered)
  v_person_booking constant text[] := array['after_hours_not_answered'];
  v_checks text[];
begin
  v := private.business_audit_open(p_client_id, p_audit_id);
  if p_check_key is null or p_check_key not in ('response', 'reviews', 'ads', 'social') then
    raise exception 'Only the person checks take findings from people.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_findings) is distinct from 'array' or jsonb_array_length(p_findings) > 20 then
    raise exception 'Send at most 20 findings.' using errcode = '22023';
  end if;
  v_checks := case when p_check_key = 'response' then array['response', 'booking'] else array[p_check_key] end;
  if exists (select 1 from jsonb_array_elements(p_findings) f
             where coalesce(f ->> 'check_key', p_check_key) <> all (v_checks)
                or (coalesce(f ->> 'check_key', p_check_key) = 'booking' and (f ->> 'key') <> all (v_person_booking))) then
    raise exception 'A person check stores findings under its own check only.' using errcode = '22023';
  end if;
  delete from public.business_audit_findings f
  where f.client_id = p_client_id and f.audit_id = p_audit_id and f.status = 'open'
    and (f.check_key = p_check_key or (p_check_key = 'response' and f.check_key = 'booking' and f.key = any (v_person_booking)));
  insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, values, evidence_ids, measured_at)
  select p_client_id, p_audit_id, v.company_id, coalesce(f ->> 'check_key', p_check_key), f ->> 'key', f ->> 'kind', (f ->> 'severity')::smallint, f ->> 'sentence',
         coalesce(f -> 'values', '[]'), coalesce(array(select e::bigint from jsonb_array_elements_text(f -> 'evidence_ids') e), '{}'),
         (f ->> 'measured_at')::timestamptz
  from jsonb_array_elements(p_findings) f
  where not exists (select 1 from public.business_audit_findings d
                    where d.client_id = p_client_id and d.audit_id = p_audit_id and d.check_key = coalesce(f ->> 'check_key', p_check_key) and d.status = 'dismissed'
                      and d.key = f ->> 'key' and d.sentence = f ->> 'sentence');
  update public.business_audit_checks k set status = 'done', reason_code = null
  where k.client_id = p_client_id and k.audit_id = p_audit_id and k.check_key = p_check_key and k.status = 'person'
    and case p_check_key
          when 'response' then exists (select 1 from public.business_audit_tests t where t.client_id = p_client_id and t.audit_id = p_audit_id)
          else exists (select 1 from public.business_audit_observations o
                       where o.client_id = p_client_id and o.audit_id = p_audit_id and o.check_key = p_check_key)
        end;
end;
$$;
revoke execute on function public.business_audit_findings_replace(bigint, bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.business_audit_findings_replace(bigint, bigint, text, jsonb) to service_role;
