-- Task AIO-1 Part B fix round 1 (ruling EN1015; task-aio-1b-fix-1-brief.md), on 20261123140000_aio_1b_ai_quality.sql:
--  1. Send later (security M1): a member who cannot see a figure in a scheduled message's stored words cannot change its cc or bcc either
--     (CV010, as the time-only rule says), or a new copy would receive the real words.
--  2. Rules (security M2): a rule refuses C1 controls, the soft hyphen, the Arabic letter mark, the Mongolian vowel separator, U+200B-U+200F,
--     U+2028-U+202E, U+2060-U+206F, U+FEFF and the tag characters U+E0000-U+E007F (the table's check and private.ai_rule_body), as code's
--     ruleProblem does (format, line and paragraph separators, controls).
--  7. Approval notes (security L2): members read a run's wait, so on our own funding client a send-back or escalation note holding an amount
--     is refused (AR005, as a stored suggestion with one).
--  8. A proposed rule (correctness M1): a task for the client's owner, done when the rule is confirmed or deleted.
--  9. Calls (correctness M2, M3): results_month counts calls that came in only; call_transcripts.intent takes 'apply'.
-- Re-created from their newest bodies (all 20261123140000_aio_1b_ai_quality.sql; grants restated as they were): private.ai_rule_body,
-- public.ai_rule_add, public.ai_rule_change, public.enrollment_send_back, public.enrollment_escalate, public.results_month,
-- public.scheduled_message_edit.

-- ---------------------------------------------------------------- 2. no hidden characters in a rule

alter table public.ai_rules drop constraint ai_rules_body_check,
  add constraint ai_rules_body_check check (char_length(body) between 1 and 200 and body = btrim(body)
                                            and body !~ '[\x01-\x1f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\U000e0000-\U000e007f]');

-- private.ai_rule_body: as in 20261123140000 (its newest body), refusing the hidden characters too (fix round 1, security M2).
-- A rule as kept: one line of 1 to 200 characters (code checks its words first, src/lib/ai/rule-words.ts).
create or replace function private.ai_rule_body(p_body text) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := btrim(coalesce(p_body, ''));
begin
  if char_length(v) not between 1 and 200 or v ~ '[\x01-\x1f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\U000e0000-\U000e007f]' then
    raise exception 'A rule is one line of 1 to 200 characters.' using errcode = 'AI005';
  end if;
  return v;
end;
$$;
revoke execute on function private.ai_rule_body(text) from public, anon, authenticated, service_role;

-- public.ai_rule_add: as in 20261123140000 (its newest body), with a task for the client's owner when the rule waits (fix round 1,
-- correctness M1).
-- A new rule from any member who reaches the client: an owner's or admin's is confirmed now, anyone else's waits for an owner or admin.
-- Answers {id, status}.
create or replace function public.ai_rule_add(p_client_id bigint, p_body text, p_from_edit boolean default false) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_body text;
  v_admin boolean;
  v_status text;
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  v_body := private.ai_rule_body(p_body);
  v_admin := private.is_client_admin(p_client_id);
  v_status := case when v_admin then 'confirmed' else 'proposed' end;
  perform pg_advisory_xact_lock(hashtextextended('ai_rules:' || p_client_id, 0));
  if (select count(*) from public.ai_rules r where r.client_id = p_client_id and r.status = v_status) >= 30 then
    raise exception 'A client keeps at most 30 rules, and 30 waiting to be confirmed.' using errcode = 'AI003';
  end if;
  insert into public.ai_rules (client_id, body, status, from_edit, proposed_by, confirmed_by, confirmed_at)
  values (p_client_id, v_body, v_status, coalesce(p_from_edit, false), (select auth.uid()),
          case when v_admin then (select auth.uid()) end, case when v_admin then now() end)
  returning id into v_id;
  -- fix round 1 (correctness M1): the owner is told a rule waits for them (its words stay in Settings, AI, which owners and admins read)
  if not v_admin then
    insert into public.tasks (client_id, title, due_at, assignee_user_id, engine_key)
    values (p_client_id, 'A new rule for the AI waits for you to confirm it in Settings, AI', now(), public.engine_client_owner(p_client_id), 'ai_rule:' || v_id);
  end if;
  perform private.audit(c.agency_id, c.id, case when v_admin then 'ai.rule_added' else 'ai.rule_proposed' end, 'ai_rules', v_id::text, null,
                        jsonb_build_object('body', v_body, 'status', v_status, 'from_edit', coalesce(p_from_edit, false)), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return jsonb_build_object('id', v_id, 'status', v_status);
end;
$$;
revoke execute on function public.ai_rule_add(bigint, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.ai_rule_add(bigint, text, boolean) to authenticated;

-- public.ai_rule_change: as in 20261123140000 (its newest body), closing the owner's task when the rule is confirmed or deleted (fix
-- round 1, correctness M1).
-- An owner or admin changes one rule: 'edit' (its words), 'confirm' (a proposed one), 'off' and 'on', or 'delete'. Audited when it changed.
create or replace function public.ai_rule_change(p_client_id bigint, p_id bigint, p_action text, p_body text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.ai_rules;
  v_body text;
  v_action text;
  v_before jsonb;
  v_after jsonb;
begin
  perform private.require_client_admin(p_client_id);
  if p_action is null or p_action not in ('edit', 'confirm', 'off', 'on', 'delete') then
    raise exception 'say what to do with the rule' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_rules:' || p_client_id, 0));
  select * into r from public.ai_rules x where x.id = p_id and x.client_id = p_client_id for update;
  if not found then
    raise exception 'This rule was not found. It may have been deleted.' using errcode = 'AI004';
  end if;
  v_before := jsonb_build_object('body', r.body, 'status', r.status, 'active', r.active);
  if p_action = 'edit' then
    v_body := private.ai_rule_body(p_body);
    if v_body = r.body then
      return;
    end if;
    update public.ai_rules x set body = v_body where x.id = r.id;
    v_action := 'ai.rule_changed';
    v_after := v_before || jsonb_build_object('body', v_body);
  elsif p_action = 'confirm' then
    if r.status = 'confirmed' then
      return;
    end if;
    if (select count(*) from public.ai_rules x where x.client_id = p_client_id and x.status = 'confirmed') >= 30 then
      raise exception 'A client keeps at most 30 rules, and 30 waiting to be confirmed.' using errcode = 'AI003';
    end if;
    update public.ai_rules x set status = 'confirmed', confirmed_by = (select auth.uid()), confirmed_at = now() where x.id = r.id;
    v_action := 'ai.rule_confirmed';
    v_after := v_before || '{"status": "confirmed"}';
  elsif p_action in ('off', 'on') then
    if r.active = (p_action = 'on') then
      return;
    end if;
    update public.ai_rules x set active = (p_action = 'on') where x.id = r.id;
    v_action := case when p_action = 'on' then 'ai.rule_turned_on' else 'ai.rule_turned_off' end;
    v_after := v_before || jsonb_build_object('active', p_action = 'on');
  else
    delete from public.ai_rules x where x.id = r.id;
    v_action := 'ai.rule_deleted';
    v_after := null;
  end if;
  if p_action in ('confirm', 'delete') then
    update public.tasks t set done_at = now() where t.client_id = p_client_id and t.engine_key = 'ai_rule:' || r.id and t.done_at is null;
  end if;
  perform private.audit(c.agency_id, c.id, v_action, 'ai_rules', r.id::text, v_before, v_after, (select auth.uid()))
  from public.clients c where c.id = p_client_id;
end;
$$;
revoke execute on function public.ai_rule_change(bigint, bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.ai_rule_change(bigint, bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- 7. approval notes on our own funding client

-- public.enrollment_send_back: as in 20261123140000 (its newest body), refusing a note with an amount on our own funding client (AR005).
-- "Needs changes": the person who decides sends the drafts back with a note. The run leaves the queue at once (wait.fired
-- 'approval.changes'), is due now, and its next claim writes each reviewed draft again with the note (src/lib/automation/step.ts), then waits
-- for a decision again with a new task; a failed or blank new draft escalates it to an owner with the reason. Needs a step that reviews a
-- draft (AP006). The note goes to the draft's writer only: never into history or the audit log.
create or replace function public.enrollment_send_back(p_enrollment_id bigint, p_node_id text, p_since timestamptz, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  v_node jsonb;
  v_note text;
begin
  r := private.approval_for_decision(p_enrollment_id, p_node_id, p_since);
  v_node := private.approval_node(r.version_id, p_node_id);
  if private.approval_outreach(r.version_id, v_node) then
    raise exception 'change this prospecting email where both checks show' using errcode = 'OB025';
  end if;
  if jsonb_array_length(coalesce(v_node -> 'reviews', '[]')) = 0 then
    raise exception 'this step reviews no draft to write again' using errcode = 'AP006';
  end if;
  v_note := private.approval_note(p_note, true);
  -- fix round 1 (security L2): members read the run's wait, so on our own funding client a note never holds an amount (as a suggestion, AR005)
  if private.own_funding_client(r.client_id) and private.mask_amounts(v_note) is distinct from v_note then
    raise exception 'the note holds an amount' using errcode = 'AR005';
  end if;
  update public.enrollments e
  set wait = e.wait || jsonb_build_object('fired', 'approval.changes', 'note', v_note),
      next_run_at = now(),
      locked_until = null
  where e.id = r.id;
  update public.tasks t set done_at = now()
  where t.client_id = r.client_id and t.engine_key like 'approval:' || r.id || ':%' and t.done_at is null;
  perform private.engine_history(r.id, 'waiting', 'APPROVAL_SENT_BACK', (select auth.uid()), '{}');
  perform private.audit(c.agency_id, c.id, 'runs.sent_back', 'enrollment', r.id::text, null, jsonb_build_object('node_id', p_node_id), (select auth.uid()))
  from public.clients c where c.id = r.client_id;
end;
$$;
revoke execute on function public.enrollment_send_back(bigint, text, timestamptz, text) from public, anon, authenticated, service_role;
grant execute on function public.enrollment_send_back(bigint, text, timestamptz, text) to authenticated;

-- public.enrollment_escalate: as in 20261123140000 (its newest body), refusing a note with an amount on our own funding client (AR005).
-- "Escalate": the person who decides hands it to the client's owners, with an optional note. It stays in the queue for owners only, the
-- decider's task is done and the first owner gets one; it keeps its time limit. Once only (AP007).
create or replace function public.enrollment_escalate(p_enrollment_id bigint, p_node_id text, p_since timestamptz, p_note text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  v_note text;
  v_owner uuid;
begin
  r := private.approval_for_decision(p_enrollment_id, p_node_id, p_since);
  if jsonb_typeof(r.wait -> 'escalated') = 'object' then
    raise exception 'this message is already with an owner' using errcode = 'AP007';
  end if;
  v_note := private.approval_note(p_note, false);
  -- fix round 1 (security L2): members read the run's wait, so on our own funding client a note never holds an amount (as a suggestion, AR005)
  if private.own_funding_client(r.client_id) and private.mask_amounts(v_note) is distinct from v_note then
    raise exception 'the note holds an amount' using errcode = 'AR005';
  end if;
  update public.enrollments e
  set wait = e.wait || jsonb_build_object('escalated', jsonb_strip_nulls(jsonb_build_object('by', (select auth.uid()), 'at', now(), 'note', v_note)))
  where e.id = r.id;
  update public.tasks t set done_at = now()
  where t.client_id = r.client_id and t.engine_key like 'approval:' || r.id || ':%' and t.done_at is null;
  v_owner := public.engine_client_owner(r.client_id);
  insert into public.tasks (client_id, contact_id, title, due_at, assignee_user_id, engine_key)
  values (r.client_id, r.contact_id, 'An approval was escalated to you', now(), v_owner, 'approval:' || r.id || ':' || r.visit_no || ':escalated')
  on conflict (client_id, engine_key) do update set done_at = null, assignee_user_id = excluded.assignee_user_id;
  perform private.engine_history(r.id, 'waiting', 'APPROVAL_ESCALATED', (select auth.uid()), '{}');
  perform private.audit(c.agency_id, c.id, 'runs.escalated', 'enrollment', r.id::text, null, jsonb_build_object('node_id', p_node_id), (select auth.uid()))
  from public.clients c where c.id = r.client_id;
end;
$$;
revoke execute on function public.enrollment_escalate(bigint, text, timestamptz, text) from public, anon, authenticated, service_role;
grant execute on function public.enrollment_escalate(bigint, text, timestamptz, text) to authenticated;

-- ---------------------------------------------------------------- 9. calls: the apply reason; the results count calls that came in

alter table public.call_transcripts drop constraint call_transcripts_intent_check,
  add constraint call_transcripts_intent_check check (intent in ('book', 'change_booking', 'quote', 'apply', 'question', 'problem', 'billing', 'sales', 'other'));

-- public.results_month: as in 20261123140000 (its newest body), counting only the calls that came in (fix round 1, correctness M2): a
-- call the business made is never a caller's reason.
create or replace function public.results_month(p_client_id bigint, p_month date) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c public.clients;
  v_money boolean;
  v_status_only boolean;
  v_from timestamptz;
  v_to timestamptz;
  v_last date;
  v_leads jsonb;
  v_revenue jsonb;
  v_recovered jsonb;
  v_installments jsonb;
  v_done jsonb;
  v_funding jsonb;
  v_calls jsonb;
begin
  if p_client_id is null or p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'a month is given by its first day' using errcode = '22023';
  end if;
  if (select auth.role()) = 'service_role' then
    v_money := true;
  else
    perform private.require_client_access(p_client_id);
    v_money := p_client_id in (select private.money_client_ids());
  end if;
  select * into c from public.clients x where x.id = p_client_id;
  if not found then
    raise exception 'client not found' using errcode = '42501';
  end if;
  v_status_only := coalesce(c.pack_key in ('funding', 'credit-repair'), false);
  -- the client's local month, as instants
  v_from := p_month::timestamp at time zone c.timezone;
  v_to := (p_month + interval '1 month')::timestamp at time zone c.timezone;
  v_last := (p_month + interval '1 month' - interval '1 day')::date;

  -- Leads in: contacts made in the month that came in as leads, by the source saved on the contact (its first touch: Tasks 45/47 fill it
  -- from the UTM when no source was sent). As the dashboard counts new leads: an import is not a lead; nor is a lead tool's test lead.
  select jsonb_build_object('total', coalesce(sum(s.n), 0),
                            'sources', coalesce(jsonb_agg(jsonb_build_object('source', s.source, 'leads', s.n) order by s.n desc, s.source nulls last), '[]'))
  into v_leads
  from (select nullif(btrim(k.source), '') as source, count(*)::int as n
        from public.contacts k
        where k.client_id = p_client_id and k.imported_at is null and not ('test_lead' = any (k.tags))
          and k.created_at >= v_from and k.created_at < v_to
        group by 1) s;

  -- Revenue by source (money; not for a funding or credit-repair client, whose deal values stay off the board, EN159): the totals of the
  -- invoices paid in the month, by the source of the deal's contact (an installment takes its parent's deal; no deal, the invoice's own
  -- contact). A parent split into installments is left out: its installments are counted as each is paid (invoice_totals' rule).
  -- Ruling EN970 (F2-P): our own agency's funding client has them too (money readers only, as before)
  if v_money and (not v_status_only or private.own_funding_client(p_client_id)) then
    select jsonb_build_object('cents', coalesce(sum(r.cents), 0), 'invoices', coalesce(sum(r.n), 0),
                              'sources', coalesce(jsonb_agg(jsonb_build_object('source', r.source, 'cents', r.cents, 'invoices', r.n) order by r.cents desc, r.source nulls last), '[]'))
    into v_revenue
    from (select nullif(btrim(k.source), '') as source, sum(i.total_cents)::bigint as cents, count(*)::int as n
          from public.invoices i
          left join public.invoices par on par.id = i.installment_of
          left join public.opportunities o on o.id = coalesce(i.opportunity_id, par.opportunity_id)
          left join public.contacts k on k.id = coalesce(o.contact_id, i.contact_id, par.contact_id)
          where i.client_id = p_client_id and i.status = 'paid' and i.kind in ('invoice', 'payment_link')
            and i.paid_at >= v_from and i.paid_at < v_to
            and not exists (select 1 from public.invoices x where x.installment_of = i.id)
          group by 1) r;

    -- Money recovered (money): payment_summary's recovered_cents for the month, Task 24's rule as EN227 tightened it (payment_effects: a
    -- message from the invoice's run went before the payment); its payments counted by the same rule. Net of refunds, by payment time.
    -- Deposits and installments collected (money) are their own line, never summed into recovered (EN227): payments on an installment
    -- invoice (Task 35), net of refunds, the payments that counted, by payment time.
    select jsonb_build_object('cents', (select s.recovered_cents from public.payment_summary(p_client_id, p_month, v_last) s),
                              'payments', count(*) filter (where p.recovered_by_enrollment_id is not null)),
           jsonb_build_object('cents', coalesce(sum(p.amount_cents - p.refunded_cents) filter (where i.installment_of is not null), 0),
                              'payments', count(*) filter (where i.installment_of is not null))
    into v_recovered, v_installments
    from public.payments p
    left join public.invoices i on i.id = p.invoice_id
    where p.client_id = p_client_id and p.status in ('succeeded', 'partially_refunded', 'refunded')
      and p.paid_at >= v_from and p.paid_at < v_to;
  end if;

  -- Done for you: what the CRM did in the month without a person doing it.
  select jsonb_build_object(
           -- texts and emails to customers that workflows sent (accepted by the provider, or recorded for a demo client), test runs left out
           'messages', count(*),
           'texts', count(*) filter (where m.channel = 'sms'),
           -- one-to-one: the transactional ones (a reply, a reminder, a confirmation), the only ones Time given back counts (EN227 c)
           'messages_one_to_one', count(*) filter (where m.purpose = 'transactional'),
           -- missed calls answered: the runs of a workflow only a missed call starts (Task 93's text-back) that sent a text
           'text_back', count(distinct m.enrollment_id) filter (where m.channel = 'sms' and cardinality(w.trigger_kinds) > 0
                                                               and w.trigger_kinds <@ array['call.missed'])
         )
  into v_done
  from public.messages m
  join public.enrollments e on e.id = m.enrollment_id and not e.test
  join public.workflows w on w.id = e.workflow_id
  where m.client_id = p_client_id and m.enrollment_id is not null and m.direction = 'out' and m.contact_id is not null
    and m.purpose in ('marketing', 'transactional') and m.status in ('sent', 'delivered', 'demo')
    and m.created_at >= v_from and m.created_at < v_to;

  v_done := v_done || jsonb_build_object(
    -- review replies posted on Google through Trifecta (Task 31 audits each one; actor null when a workflow posted it)
    'review_replies', (select count(*) from public.audit_log a
                       where a.client_id = p_client_id and a.action = 'review.replied' and a.created_at >= v_from and a.created_at < v_to),
    'review_replies_auto', (select count(*) from public.audit_log a
                            where a.client_id = p_client_id and a.action = 'review.replied' and a.actor_user_id is null
                              and a.created_at >= v_from and a.created_at < v_to),
    -- messages a person approved at an approval step (Task 32), test runs left out
    'approvals', (select count(*) from public.enrollment_events v
                  where v.client_id = p_client_id and v.kind = 'approved' and not v.test and v.created_at >= v_from and v.created_at < v_to),
    -- appointments customers booked online (Calendly, Cal.com; Task 48), made in the month and not cancelled
    'appointments', (select count(*) from public.appointments a
                     where a.client_id = p_client_id and a.source in ('calendly', 'calcom') and a.status <> 'cancelled'
                       and a.created_at >= v_from and a.created_at < v_to));

  -- A funding client's results in its own words (Funding HQ's rules): applications in = deals made in the funding pipelines; funded =
  -- won funding deals by their funding date; fees collected (money) = funding_money_stats, by each fee's last payment date.
  if c.pack_key = 'funding' then
    select jsonb_build_object(
             'applications', count(*) filter (where o.created_at >= v_from and o.created_at < v_to),
             'funded', count(*) filter (where s.kind = 'won' and o.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$'
                                          and pg_input_is_valid(o.custom ->> 'funded_on', 'date')
                                          and (o.custom ->> 'funded_on')::date between p_month and v_last),
             'fees_cents', case when v_money then (select f.fees_collected_cents from public.funding_money_stats(p_client_id, p_month, v_last) f) end)
    into v_funding
    from public.opportunities o
    join public.pipelines p on p.id = o.pipeline_id and p.key in ('business_funding', 'personal_funding')
    join public.pipeline_stages s on s.id = o.stage_id
    where o.client_id = p_client_id;
  end if;

  -- AIO-1 B11: the month's calls whose summary gave a reason (intent), by reason, and those it called urgent, by the call's time
  select jsonb_build_object(
           'intents', coalesce((select jsonb_object_agg(i.intent, i.n) from (select t.intent, count(*)::int as n from public.call_transcripts t
                                                                            join public.calls k on k.id = t.call_id and k.client_id = t.client_id
                                                                            where t.client_id = p_client_id and t.intent is not null and k.direction = 'in'
                                                                              and k.created_at >= v_from and k.created_at < v_to
                                                                            group by t.intent) i), '{}'),
           'urgent', (select count(*)::int from public.call_transcripts t join public.calls k on k.id = t.call_id and k.client_id = t.client_id
                      where t.client_id = p_client_id and t.urgency = 'urgent' and k.direction = 'in' and k.created_at >= v_from and k.created_at < v_to))
  into v_calls;

  return jsonb_build_object('month', p_month, 'money', v_money, 'leads', v_leads, 'revenue', v_revenue, 'recovered', v_recovered, 'installments', v_installments,
                            'done', v_done, 'funding', v_funding, 'calls', v_calls);
end;
$$;
revoke execute on function public.results_month(bigint, date) from public, anon, authenticated, service_role;
grant execute on function public.results_month(bigint, date) to authenticated, service_role;

-- ---------------------------------------------------------------- 1. Send later: the copies too

-- public.scheduled_message_edit: as in 20261123140000 (its newest body), keeping the copies as they are too (fix round 1, security M1).
-- C610: a caller who reads this message masked
-- (no money power, on our own funding client or a flagged row) and sends its words back as shown keeps the stored words; changed words
-- that hold a figure they cannot see are refused (CV010), so "[amount]" never replaces the real figure.
create or replace function public.scheduled_message_edit(p_id bigint, p_subject text, p_body text, p_cc text[], p_bcc text[], p_send_at timestamptz)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.scheduled_messages := private.scheduled_message_mine(p_id, true);
  v_until timestamptz;
  v_subject text := p_subject;
  v_body text := p_body;
begin
  if not private.money_reader(r.client_id) and (private.own_funding_client(r.client_id) or r.amounts_kept) then
    -- fix round 1 (security M1): over a figure the caller cannot see, the cc and bcc stay as they are (a new copy would get the real words)
    if (private.mask_amounts(r.body) is distinct from r.body or private.mask_amounts(r.subject) is distinct from r.subject)
       and (coalesce(p_cc, '{}') is distinct from r.cc or coalesce(p_bcc, '{}') is distinct from r.bcc) then
      raise exception 'the words hold an amount you cannot see' using errcode = 'CV010';
    end if;
    if private.mask_amounts(r.body) is distinct from r.body then
      if p_body is distinct from private.mask_amounts(r.body) then
        raise exception 'the words hold an amount you cannot see' using errcode = 'CV010';
      end if;
      v_body := r.body;
    end if;
    if private.mask_amounts(r.subject) is distinct from r.subject then
      if coalesce(p_subject, '') is distinct from private.mask_amounts(r.subject) then
        raise exception 'the words hold an amount you cannot see' using errcode = 'CV010';
      end if;
      v_subject := r.subject;
    end if;
  end if;
  perform private.scheduled_message_check(r.client_id, r.channel, r.from_number, v_subject, v_body, p_cc, p_bcc, p_send_at);
  if r.channel = 'sms' then
    v_until := private.scheduled_quiet_until(r.client_id, r.contact_id, p_send_at);
    if v_until is not null then
      return jsonb_build_object('quiet_until', v_until);
    end if;
  end if;
  update public.scheduled_messages s
  set subject = coalesce(v_subject, ''), body = v_body, cc = coalesce(p_cc, '{}'), bcc = coalesce(p_bcc, '{}'), send_at = p_send_at, error_code = null,
      -- Task R4c-2 review m6: a suggestion whose words change is edited (as Send's assistOf reads it), never still "suggested"
      ai_assist = case when s.ai_assist = 'suggested' and btrim(s.body) is distinct from btrim(v_body) then 'edited' else s.ai_assist end
  where s.id = r.id;
  return jsonb_build_object('id', r.id);
end;
$$;
revoke execute on function public.scheduled_message_edit(bigint, text, text, text[], text[], timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.scheduled_message_edit(bigint, text, text, text[], text[], timestamptz) to authenticated;
