-- Task AR-2 (spec ai-readiness-spec.md revision 2.1, §14.1; carry C359, Ruling EN579): the owner interview's save refuses any answer key
-- outside AR-3a's registry (ANSWER_KEYS, src/lib/business-audit/readiness-registry.ts), so a key that spells a word, or a long number split
-- across several keys (decision 20's accepted risks, AR-1 review M4), can no longer be stored. The list below is a copy of ANSWER_KEYS, in
-- order; tests/unit/business-audit/interview-keys.test.ts fails when the two drift. A refused key leaves as 22023 in the words style of
-- AR-1's caught checks (re-check R1): plain words and the rule's name, never the key or any answer.
-- Re-creates public.business_audit_interview_save from its newest body (20261105045711_business_audit_interviews.sql, as merged at 9d96dc51)
-- with only the key check added, after the shape check. Same signature (no overload), grants restated, search_path '' as before.

create or replace function public.business_audit_interview_save(p_client_id bigint, p_audit_id bigint, p_business_type text, p_answers jsonb, p_how text,
                                                                p_owner_agreed boolean, p_not_health boolean, p_done boolean) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v public.business_audits;
  v_done boolean := coalesce(p_done, false);
  v_agreed boolean := coalesce(p_owner_agreed, false);
  v_not_health boolean := coalesce(p_not_health, false);
  v_id bigint;
  v_check text;
begin
  perform private.require_client_access(p_client_id);
  if not private.is_trifecta_account(p_client_id)
     and not exists (select 1 from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id and a.is_demo) then
    raise exception 'The owner interview isn''t offered in this account.' using errcode = 'BA012';
  end if;
  v := private.business_audit_open(p_client_id, p_audit_id);
  if exists (select 1 from public.packs p where p.key = v.pack_key and coalesce(p.definition -> 'compliance_flags', '[]'::jsonb) ? 'hipaa') then
    raise exception 'The owner interview isn''t offered for health businesses.' using errcode = 'BA009';
  end if;
  if p_business_type is not null and v.pack_key is not null then
    raise exception 'The audit''s industry sets the business type.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_answers) is distinct from 'object' then
    raise exception 'The answers are numbers and choices only.' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(p_answers)) > 60
     or exists (select 1 from jsonb_each(p_answers) e
                where e.key !~ '^[a-z_]{1,40}$'
                   or not case jsonb_typeof(e.value)
                            when 'number' then e.value::numeric between 0 and 500 and e.value::numeric * 2 = trunc(e.value::numeric * 2)
                            when 'string' then (e.value #>> '{}') ~ '^[a-z_]{1,40}$'
                            when 'array' then jsonb_array_length(e.value) <= 14
                                              and not exists (select 1 from jsonb_array_elements(e.value) t
                                                              where jsonb_typeof(t) <> 'string' or (t #>> '{}') !~ '^[a-z_]{1,40}$')
                            else false
                          end) then
    raise exception 'The answers are numbers and choices only.' using errcode = '22023';
  end if;
  -- C359: only the keys the interview asks (ANSWER_KEYS, in question order)
  if exists (select 1 from jsonb_object_keys(p_answers) k
             where k <> all (
               -- the answer keys
               array['office_hours_week', 'wage', 'tasks', 'hours_answering', 'hours_call_backs', 'hours_messages', 'hours_new_leads', 'hours_scheduling',
                     'hours_quotes', 'hours_billing', 'hours_reviews', 'hours_repeat', 'hours_admin', 'hours_bookkeeping', 'hours_money_reports',
                     'hours_residents', 'first_task', 'message_channels', 'business_line', 'customer_records', 'card_payments', 'accounting',
                     'list_export', 'marketing_consent', 'price_list', 'review_link', 'handover_person', 'approver', 'accountant', 'kickoff', 'goal'])) then
    raise exception 'The answers are numbers and choices only (answer_keys).' using errcode = '22023';
  end if;
  if v_done and not v_agreed then
    raise exception 'Confirm the owner agreed to these questions first.' using errcode = 'BA010';
  end if;
  if v_done and not v_not_health then
    raise exception 'Confirm this business is not a health provider first.' using errcode = 'BA011';
  end if;
  -- a table check's refusal names the row in its detail; caught here, it leaves with plain words and no detail (fix round 1, M1)
  begin
    insert into public.business_audit_interviews as i (client_id, audit_id, status, business_type, answers, how, owner_agreed_by, owner_agreed_at,
                                                       not_health_by, not_health_at, taken_by, finished_at)
    values (p_client_id, p_audit_id, case when v_done then 'done' else 'draft' end, p_business_type, p_answers, p_how,
            case when v_agreed then auth.uid() end, case when v_agreed then now() end,
            case when v_not_health then auth.uid() end, case when v_not_health then now() end,
            auth.uid(), case when v_done then now() end)
    on conflict (client_id, audit_id) do update set
      status = excluded.status, business_type = excluded.business_type, answers = excluded.answers, how = excluded.how,
      owner_agreed_by = case when excluded.owner_agreed_at is null then null when i.owner_agreed_at is null then excluded.owner_agreed_by else i.owner_agreed_by end,
      owner_agreed_at = case when excluded.owner_agreed_at is not null then coalesce(i.owner_agreed_at, excluded.owner_agreed_at) end,
      not_health_by = case when excluded.not_health_at is null then null when i.not_health_at is null then excluded.not_health_by else i.not_health_by end,
      not_health_at = case when excluded.not_health_at is not null then coalesce(i.not_health_at, excluded.not_health_at) end,
      finished_at = case when excluded.finished_at is not null then coalesce(i.finished_at, excluded.finished_at) end
    returning i.id into v_id;
  exception when check_violation then
    get stacked diagnostics v_check = constraint_name;
    raise exception 'The answers are numbers and choices only (%).', v_check using errcode = '22023';
  end;
  return v_id;
end;
$$;

revoke execute on function public.business_audit_interview_save(bigint, bigint, text, jsonb, text, boolean, boolean, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.business_audit_interview_save(bigint, bigint, text, jsonb, text, boolean, boolean, boolean) to authenticated;
