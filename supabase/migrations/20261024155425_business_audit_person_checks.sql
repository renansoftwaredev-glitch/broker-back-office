-- Audit Task 10 (audit spec §4.3, §5.5, §5.6, §5.8, §5.9; plan refresh §T10): the person checks.
--  * Carry C186: business_audit_findings_replace took any sentence a member sent. It is re-created from its newest (and only) body
--    (20261024010200_business_audit_functions.sql) for the service role only, as the worker's business_audit_check_save is: the server
--    (src/lib/actions/business-audits.ts) logs the person's row with the member's own session first (business_audit_test_log or
--    business_audit_observe, which check access), then rebuilds that check's findings from the stored rows (personFindings) and writes them
--    through scopedDb for that client. No member can store a finding sentence any more. The member check moves to the action; the open-audit
--    check stays here.
--  * business_audit_test_follow_up: a missed call's call back (when it came), or a text's first reply, and how long a person looked for it
--    (checked_until), on a test already logged. BA007 refuses a time in the future or before the test.

create or replace function public.business_audit_findings_replace(p_client_id bigint, p_audit_id bigint, p_check_key text, p_findings jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.business_audits;
begin
  v := private.business_audit_open(p_client_id, p_audit_id);
  if p_check_key is null or p_check_key not in ('response', 'reviews', 'ads', 'social') then
    raise exception 'Only the person checks take findings from people.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_findings) is distinct from 'array' or jsonb_array_length(p_findings) > 20 then
    raise exception 'Send at most 20 findings.' using errcode = '22023';
  end if;
  delete from public.business_audit_findings f
  where f.client_id = p_client_id and f.audit_id = p_audit_id and f.check_key = p_check_key and f.status = 'open';
  insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, values, evidence_ids, measured_at)
  select p_client_id, p_audit_id, v.company_id, p_check_key, f ->> 'key', f ->> 'kind', (f ->> 'severity')::smallint, f ->> 'sentence',
         coalesce(f -> 'values', '[]'), coalesce(array(select e::bigint from jsonb_array_elements_text(f -> 'evidence_ids') e), '{}'),
         (f ->> 'measured_at')::timestamptz
  from jsonb_array_elements(p_findings) f
  where not exists (select 1 from public.business_audit_findings d
                    where d.client_id = p_client_id and d.audit_id = p_audit_id and d.check_key = p_check_key and d.status = 'dismissed'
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

create function public.business_audit_test_follow_up(p_client_id bigint, p_audit_id bigint, p_test_id bigint, p_reply_at timestamptz,
                                                     p_checked_until timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_test public.business_audit_tests;
begin
  perform private.require_client_access(p_client_id);
  perform private.business_audit_open(p_client_id, p_audit_id);
  select * into v_test from public.business_audit_tests t where t.id = p_test_id and t.client_id = p_client_id and t.audit_id = p_audit_id for update;
  if not found then
    raise exception 'Test not found.' using errcode = '22023';
  end if;
  if p_reply_at > now() + interval '1 minute' or p_reply_at < v_test.placed_at
     or p_checked_until > now() + interval '1 minute' or p_checked_until < v_test.placed_at then
    raise exception 'A test result cannot be in the future or before the test.' using errcode = 'BA007';
  end if;
  update public.business_audit_tests t
  set reply_at = coalesce(p_reply_at, t.reply_at), checked_until = greatest(coalesce(p_checked_until, t.checked_until), t.checked_until),
      outcome = case when t.channel = 'text' and p_reply_at is not null and t.outcome in ('waiting', 'no_reply') then 'replied' else t.outcome end
  where t.id = p_test_id;
end;
$$;
revoke execute on function public.business_audit_test_follow_up(bigint, bigint, bigint, timestamptz, timestamptz) from public, anon;
grant execute on function public.business_audit_test_follow_up(bigint, bigint, bigint, timestamptz, timestamptz) to authenticated;
