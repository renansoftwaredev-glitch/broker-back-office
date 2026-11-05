-- Task AR-4a (spec ai-readiness-spec.md revision 2.1, §5 items 3 and 5, §10.1; carry C358, Ruling EN570 M5): an owner interview edit that
-- races the freeze is refused, never lost or half-frozen.
--  * The save and the clear lock the audit row FOR SHARE before private.business_audit_open reads whether the audit is open, and the freeze
--    (business_audit_review) already locks it FOR UPDATE, so one waits for the other to commit:
--      - the edit first: the freeze then finds the interview's updated_at is not the one it read (or an interview where it read none, or none
--        where it read one) and refuses with BA013, so nothing is frozen and the reviewer freezes again from what is stored now;
--      - the freeze first: the edit then finds the audit reviewed (business_audit_open's "This audit is reviewed; start a new one.").
--    FOR SHARE: two saves of the same audit do not wait for each other on the audit row (only on the interview row, as before).
--  * business_audit_review takes the interview's updated_at as the action read it with the member's session (freezeAuditReport, through the
--    review's reportInput), or null when it read none. The frozen report's page 2 is built from exactly that row.
-- Re-creates public.business_audit_interview_save from its newest body (20261105090110_business_audit_interview_keys.sql) and
-- public.business_audit_interview_clear from its newest (20261105045711_business_audit_interviews.sql), each with only the lock added: same
-- signatures (no overload), grants restated. public.business_audit_review is re-created from its newest body
-- (20261024161945_business_audit_review_server.sql) with the new argument and its check after the row lock; the signature changes, so the
-- old one is dropped (no overloads), for the service role only as before. search_path '' everywhere.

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
  -- C358: held to the end of the call, so a freeze waits for this save, or this save reads the audit as the freeze left it
  perform 1 from public.business_audits a where a.id = p_audit_id and a.client_id = p_client_id for share;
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

-- Deletes the audit's interview while the audit is open (none: nothing changes). No BA012 or BA009: the save never stored one there, and
-- taking data away is never refused for the account it is in.
create or replace function public.business_audit_interview_clear(p_client_id bigint, p_audit_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  -- C358: as the save, held to the end of the call
  perform 1 from public.business_audits a where a.id = p_audit_id and a.client_id = p_client_id for share;
  perform private.business_audit_open(p_client_id, p_audit_id);
  delete from public.business_audit_interviews i where i.client_id = p_client_id and i.audit_id = p_audit_id;
end;
$$;

revoke execute on function public.business_audit_interview_save(bigint, bigint, text, jsonb, text, boolean, boolean, boolean)
  from public, anon, authenticated, service_role;
revoke execute on function public.business_audit_interview_clear(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.business_audit_interview_save(bigint, bigint, text, jsonb, text, boolean, boolean, boolean) to authenticated;
grant execute on function public.business_audit_interview_clear(bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- the freeze

drop function public.business_audit_review(bigint, bigint, jsonb, uuid);

create function public.business_audit_review(p_client_id bigint, p_audit_id bigint, p_report jsonb, p_user_id uuid, p_interview_updated_at timestamptz)
returns void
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
  -- C358: the interview the report was built from, unchanged since the action read it (none read: none now); a save or clear that held the
  -- row for share has committed by now, so this reads what it left
  if (select i.updated_at from public.business_audit_interviews i where i.client_id = p_client_id and i.audit_id = p_audit_id)
     is distinct from p_interview_updated_at then
    raise exception 'The owner interview changed while the report was being frozen.' using errcode = 'BA013';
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
revoke execute on function public.business_audit_review(bigint, bigint, jsonb, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.business_audit_review(bigint, bigint, jsonb, uuid, timestamptz) to service_role;
