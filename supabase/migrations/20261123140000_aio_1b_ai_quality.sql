-- Task AIO-1 Part B (rulings EN1000, EN1013; task-aio-1b-brief.md): AI quality guardrails.
--  B2 standing rules per client: public.ai_rules, one line each (1 to 200 characters). Any member who reaches the client adds one
--     (public.ai_rule_add): an owner's or admin's is confirmed at once, a member's waits as proposed. Owners and admins confirm, edit, turn
--     off and on, and delete (public.ai_rule_change). At most 30 confirmed and 30 proposed a client (AI003). Every change is audited (ai.rule_*).
--     Owners and admins read them (Settings, AI); the service role reads the confirmed ones that are on for the prompts. The claim-word and
--     tool-word checks are code's (src/lib/ai/rule-words.ts), at save and again when the rules are read for a prompt.
--  B5 the second check before Auto-pilot sends: a doubted reply is handed over with the new reason 'doubt' (conversations.ai_pause,
--     ai_reply_handover) and offered as the conversation's waiting suggestion with why it was held (conversation_suggestions.held_reason;
--     public.ai_suggestion_store takes p_held, and a held reply asks the Auto-pilot job's switch, not Suggested replies').
--  B1 approvals gain two states. "Needs changes" (public.enrollment_send_back): the person who decides sends it back with a note; the run's
--     next claim writes the reviewed drafts again with the note (src/lib/automation/step.ts) and waits again. "Escalate"
--     (public.enrollment_escalate): it goes to the client's owners (a task for the first owner); from then on only an owner decides it
--     (approvals_waiting, enrollment_approve). A draft that is missing or blank is never approved (AP008). The AI never approves: every
--     decision needs a person's own session.
--  B11 after-call fields: call_transcripts.intent (a fixed list), urgency (low, normal, urgent) and follow_up, written by code after its own
--     check (anything else is left null); results_month counts the month's calls by intent and its urgent calls.
--  B16 quotes: statement_flags takes the kind 'payee_unconfirmed' (a payee its page does not hold word for word is dropped by code).
--  C610 Send later: a scheduled message not yet sent reads masked like a sent one (C600's rule): scheduled_messages.amounts_kept (set by
--     private.message_amounts_kept, the messages trigger's function), members read every column but subject and body, and read those through
--     public.scheduled_message_texts. public.scheduled_message_edit keeps the stored words when a masked reader leaves them as shown, and
--     refuses CV010 when such a reader changes words that hold a figure they cannot see.
-- Re-created from their newest bodies (grants restated as they were): public.ai_reply_handover (20261028031742_outreach_replies.sql),
-- public.ai_suggestion_store (20261123080644_aio_1a_fix_1.sql; dropped and made again with p_held), public.approvals_waiting
-- (20261028003210_review_screens.sql; dropped and made again with its new column), public.enrollment_approve
-- (20261026120058_outreach_engine_hooks.sql), public.results_month (20261122104608_f2_p_own_agency.sql), public.scheduled_message_edit
-- (20261020000632_ai_replies.sql).

-- ---------------------------------------------------------------- B2 standing rules

create table public.ai_rules (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 200 and body = btrim(body) and body !~ '[\x01-\x1f\x7f]'),
  status text not null default 'proposed' check (status in ('proposed', 'confirmed')),
  active boolean not null default true,
  from_edit boolean not null default false, -- drafted from a person's edit of a suggested reply
  proposed_by uuid references auth.users (id) on delete set null,
  confirmed_by uuid references auth.users (id) on delete set null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'confirmed') = (confirmed_at is not null))
);
create index ai_rules_client on public.ai_rules (client_id, status, id);
create index ai_rules_proposed_by on public.ai_rules (proposed_by);
create index ai_rules_confirmed_by on public.ai_rules (confirmed_by);
create trigger set_updated_at before update on public.ai_rules for each row execute function private.set_updated_at();
alter table public.ai_rules enable row level security;
revoke all on public.ai_rules from public, anon, authenticated, service_role;
-- owners and admins read them (Settings, AI); the service role reads the confirmed ones for the prompts; only the two definers below write
grant select on public.ai_rules to authenticated, service_role;
create policy ai_rules_select on public.ai_rules for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

-- A rule as kept: one line of 1 to 200 characters (code checks its words first, src/lib/ai/rule-words.ts).
create function private.ai_rule_body(p_body text) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := btrim(coalesce(p_body, ''));
begin
  if char_length(v) not between 1 and 200 or v ~ '[\x01-\x1f\x7f]' then
    raise exception 'A rule is one line of 1 to 200 characters.' using errcode = 'AI005';
  end if;
  return v;
end;
$$;
revoke execute on function private.ai_rule_body(text) from public, anon, authenticated, service_role;

-- A new rule from any member who reaches the client: an owner's or admin's is confirmed now, anyone else's waits for an owner or admin.
-- Answers {id, status}.
create function public.ai_rule_add(p_client_id bigint, p_body text, p_from_edit boolean default false) returns jsonb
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
  perform private.audit(c.agency_id, c.id, case when v_admin then 'ai.rule_added' else 'ai.rule_proposed' end, 'ai_rules', v_id::text, null,
                        jsonb_build_object('body', v_body, 'status', v_status, 'from_edit', coalesce(p_from_edit, false)), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return jsonb_build_object('id', v_id, 'status', v_status);
end;
$$;
revoke execute on function public.ai_rule_add(bigint, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.ai_rule_add(bigint, text, boolean) to authenticated;

-- An owner or admin changes one rule: 'edit' (its words), 'confirm' (a proposed one), 'off' and 'on', or 'delete'. Audited when it changed.
create function public.ai_rule_change(p_client_id bigint, p_id bigint, p_action text, p_body text default null) returns void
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
  perform private.audit(c.agency_id, c.id, v_action, 'ai_rules', r.id::text, v_before, v_after, (select auth.uid()))
  from public.clients c where c.id = p_client_id;
end;
$$;
revoke execute on function public.ai_rule_change(bigint, bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.ai_rule_change(bigint, bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- B5 the second check before Auto-pilot sends

alter table public.conversations drop constraint conversations_ai_pause_check,
  add constraint conversations_ai_pause_check check (ai_pause in ('paused', 'person', 'unsure', 'checks', 'limit', 'topic', 'used_up', 'late', 'claim', 'blocked',
                                                                  'failed', 'crossed', 'cap', 'unknown', 'unsent', 'outreach', 'doubt'));

-- why Auto-pilot held its reply back (the second check's reason, staff only); null for a suggestion written to be checked by a person
alter table public.conversation_suggestions
  add column held_reason text check (held_reason is null or (char_length(held_reason) between 1 and 300 and held_reason !~ '[\x01-\x1f\x7f]'));

-- public.ai_reply_handover: as in 20261028031742_outreach_replies.sql (its newest body), with 'doubt' in its list only.
create or replace function public.ai_reply_handover(p_client_id bigint, p_conversation_id bigint, p_reason text, p_title text, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_contact bigint;
  v_owner uuid;
begin
  if p_reason is null or p_reason not in ('person', 'unsure', 'checks', 'limit', 'topic', 'used_up', 'late', 'claim', 'blocked', 'failed', 'crossed',
                                         'cap', 'unknown', 'unsent', 'outreach', 'doubt') then
    raise exception 'unknown handover reason' using errcode = '22023';
  end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 200 or p_key is null or p_key !~ '^[A-Za-z0-9_-]{1,40}$' then
    raise exception 'a handover needs a title and a key' using errcode = '22023';
  end if;
  select v.contact_id into v_contact from public.conversations v where v.id = p_conversation_id and v.client_id = p_client_id for update;
  if v_contact is null then
    raise exception 'conversation not found' using errcode = 'CV001';
  end if;
  update public.conversations v set ai_pause = p_reason, ai_paused_at = now() where v.id = p_conversation_id;
  update public.contacts k set tags = k.tags || 'needs_a_person'::text
  where k.id = v_contact and k.client_id = p_client_id and not 'needs_a_person' = any (k.tags) and cardinality(k.tags) < 50;
  select k.owner_user_id into v_owner from public.contacts k where k.id = v_contact;
  update public.clients c set tag_options = c.tag_options || 'needs_a_person'::text where c.id = p_client_id and not 'needs_a_person' = any (c.tag_options);
  insert into public.tasks (client_id, contact_id, title, due_at, assignee_user_id, engine_key)
  select p_client_id, v_contact, btrim(p_title), now(), x.u, 'ai-handover:' || p_conversation_id || ':' || p_key || ':' || x.u
  from (select v_owner as u where v_owner is not null
        union all
        select m.user_id from public.agency_members m join public.clients c on c.agency_id = m.agency_id
        where c.id = p_client_id and m.role = 'owner' and v_owner is null) x
  on conflict (client_id, engine_key) do nothing;
end;
$$;
revoke execute on function public.ai_reply_handover(bigint, bigint, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.ai_reply_handover(bigint, bigint, text, text, text) to service_role;

-- public.ai_suggestion_store: as in 20261123080644_aio_1a_fix_1.sql (its newest body), with p_held: Auto-pilot's reply its second check held
-- back, offered with why. Such a reply is Auto-pilot's job, so the Auto-pilot switch decides it (Suggested replies' otherwise). A new
-- argument, so the old signature is dropped first (no overload).
drop function public.ai_suggestion_store(bigint, bigint, text, uuid);
create function public.ai_suggestion_store(p_client_id bigint, p_conversation_id bigint, p_body text, p_nonce uuid, p_held text default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  -- AIO-1 fix round 1 (security L1): AI, or Suggested replies, turned off while the suggestion was written: none is offered
  if private.ai_switched_off(p_client_id) then
    raise exception 'AI is off for this client.' using errcode = 'AI001';
  end if;
  if private.ai_job_off(p_client_id, case when p_held is null then 'suggest' else 'autopilot' end) then
    raise exception 'This AI job is off for this client.' using errcode = 'AI002';
  end if;
  if private.own_funding_client(p_client_id) and (private.mask_amounts(p_body) is distinct from p_body or private.mask_amounts(p_held) is distinct from p_held) then
    raise exception 'the suggestion holds an amount' using errcode = 'AR005';
  end if;
  if not exists (select 1 from public.conversations v where v.id = p_conversation_id and v.client_id = p_client_id) then
    raise exception 'conversation not found' using errcode = 'CV001';
  end if;
  insert into public.conversation_suggestions as s (conversation_id, client_id, body, nonce, held_reason)
  values (p_conversation_id, p_client_id, p_body, p_nonce, p_held)
  on conflict (conversation_id) do update set body = excluded.body, nonce = excluded.nonce, held_reason = excluded.held_reason, created_at = now();
  update public.conversations v set updated_at = now() where v.id = p_conversation_id;
end;
$$;
revoke execute on function public.ai_suggestion_store(bigint, bigint, text, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.ai_suggestion_store(bigint, bigint, text, uuid, text) to service_role;

-- ---------------------------------------------------------------- B1 approvals: Needs changes and Escalate

-- Whether the caller decides this approval now: once it is escalated (wait.escalated), an owner of the client; before, the person the step
-- names, or an owner or admin (private.approval_decider, unchanged). aal2 and a client not in Deleted either way.
create function private.approval_decides(p_client_id bigint, p_node jsonb, p_wait jsonb) returns boolean
language sql stable security definer set search_path = ''
as $$
  select case when jsonb_typeof(p_wait -> 'escalated') = 'object'
              then private.has_client_access(p_client_id)
                   and exists (select 1 from public.clients c join public.agency_members m on m.agency_id = c.agency_id
                               where c.id = p_client_id and m.user_id = (select auth.uid()) and m.role = 'owner')
              else private.approval_decider(p_client_id, p_node) end;
$$;
revoke execute on function private.approval_decides(bigint, jsonb, jsonb) from public, anon, authenticated, service_role;

-- The run at its approval for a person's decision: the caller reaches the client, the run waits there since `p_since`, the step is not a
-- prospecting email's (OB025), and the caller decides it (AP002 for a step that names someone else, CR007 for an admin's step or an
-- escalated one). Locked for update. Shared by enrollment_approve, enrollment_send_back and enrollment_escalate.
create function private.approval_for_decision(p_enrollment_id bigint, p_node_id text, p_since timestamptz) returns public.enrollments
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  r public.enrollments;
  v_node jsonb;
begin
  select e.client_id into v_client_id from public.enrollments e where e.id = p_enrollment_id;
  perform private.require_client_access(v_client_id); -- null (no such run) is refused like a client out of reach
  select * into r from public.enrollments e where e.id = p_enrollment_id and e.client_id = v_client_id for update;
  v_node := private.approval_node(r.version_id, p_node_id);
  if v_node is null or not private.approval_waiting(r, p_node_id) or (r.wait ->> 'since')::timestamptz is distinct from p_since then
    raise exception 'this message is no longer waiting for approval' using errcode = 'AP001';
  end if;
  if jsonb_typeof(r.wait -> 'escalated') = 'object' then
    perform private.require_client_owner(v_client_id, 'Only an owner can decide a message that was escalated.');
  elsif v_node -> 'approver' ? 'user_id' then
    if v_node #>> '{approver,user_id}' is distinct from (select auth.uid())::text then
      raise exception 'only the person this step names can decide it' using errcode = 'AP002';
    end if;
  else
    perform private.require_client_admin(v_client_id);
  end if;
  return r;
end;
$$;
revoke execute on function private.approval_for_decision(bigint, text, timestamptz) from public, anon, authenticated, service_role;

-- Whether one of the drafts this approval reviews is a prospecting email's (approved where both checks show: OB025).
create function private.approval_outreach(p_version_id bigint, p_node jsonb) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.workflow_versions ver
                 cross join lateral jsonb_path_query(ver.definition, '$.** ? (@.kind == "ai_draft" && @.params.mode == "outreach").params.name') n
                 cross join lateral jsonb_array_elements_text(p_node -> 'reviews') k
                 where ver.id = p_version_id and k in (n #>> '{}', (n #>> '{}') || '_subject'));
$$;
revoke execute on function private.approval_outreach(bigint, jsonb) from public, anon, authenticated, service_role;

-- public.approvals_waiting: as in 20261028003210_review_screens.sql (its newest body), with `escalated` (the wait's mark: who, when, a note
-- or a code) and the decider read through private.approval_decides. A new column, so it is dropped and made again; same grants.
drop function public.approvals_waiting(bigint);
create function public.approvals_waiting(p_client_id bigint default null)
returns table (enrollment_id bigint, client_id bigint, workflow_id bigint, node_id text, contact_id bigint, subject_type text, subject_id bigint,
               reviews jsonb, drafts jsonb, since timestamptz, timeout_at timestamptz, escalated jsonb)
language sql stable security definer set search_path = ''
as $$
  select e.id, e.client_id, e.workflow_id, e.node_id, e.contact_id, e.subject_type, e.subject_id,
         n.node -> 'reviews',
         coalesce((select jsonb_object_agg(k, e.vars -> ('draft_' || k))
                   from jsonb_array_elements_text(n.node -> 'reviews') k
                   where jsonb_typeof(e.vars -> ('draft_' || k)) = 'string'), '{}'),
         (e.wait ->> 'since')::timestamptz, (e.wait ->> 'timeout_at')::timestamptz,
         case when jsonb_typeof(e.wait -> 'escalated') = 'object' then e.wait -> 'escalated' end
  from public.enrollments e
  cross join lateral (select private.approval_node(e.version_id, e.node_id) as node) n
  where e.client_id = any (array(select private.accessible_client_ids()))
    and (p_client_id is null or e.client_id = p_client_id)
    and e.wait ->> 'event' = 'approval.decided'
    and private.approval_waiting(e, e.node_id)
    and n.node is not null
    and private.approval_decides(e.client_id, n.node, e.wait)
    -- R6b-4 fix round 1 (EN467, Q1): a prospecting email is approved in To review only, where both checks show (one draft, one queue)
    and not exists (select 1 from public.workflow_versions ver
                    cross join lateral jsonb_path_query(ver.definition, '$.** ? (@.kind == "ai_draft" && @.params.mode == "outreach").params.name') nm
                    cross join lateral jsonb_array_elements_text(n.node -> 'reviews') k
                    where ver.id = e.version_id and k in (nm #>> '{}', (nm #>> '{}') || '_subject'))
  order by e.id;
$$;
revoke execute on function public.approvals_waiting(bigint) from public, anon;
grant execute on function public.approvals_waiting(bigint) to authenticated;

-- public.enrollment_approve: as in 20261026120058_outreach_engine_hooks.sql (its newest body), with who decides read through
-- private.approval_for_decision (an escalated approval is an owner's) and AP008: a draft this step reviews that is missing or blank once the
-- edits are applied is never approved (a rejection needs none).
create or replace function public.enrollment_approve(p_enrollment_id bigint, p_node_id text, p_since timestamptz, p_approve boolean, p_edits jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  r public.enrollments;
  v_node jsonb;
  v_edits jsonb := coalesce(p_edits, '{}');
  v_key text;
  v_value jsonb;
  v_text text;
  v_approved jsonb := '{}';
  v_vars jsonb := '{}';
  v_edited int;
begin
  r := private.approval_for_decision(p_enrollment_id, p_node_id, p_since);
  v_client_id := r.client_id;
  v_node := private.approval_node(r.version_id, p_node_id);
  -- Task R6b-2 (EN428 C5): a prospecting email is approved through outreach_draft_approve, which needs both checks passed and sends the
  -- checked text; an approval here, edited or not, would skip them. Rejecting it here stays.
  if p_approve and private.approval_outreach(r.version_id, v_node) then
    raise exception 'approve this prospecting email where both checks show' using errcode = 'OB025';
  end if;

  if jsonb_typeof(v_edits) <> 'object' then
    raise exception 'only the drafts this step reviews can be edited' using errcode = 'AP003';
  end if;
  for v_key, v_value in select x.key, x.value from jsonb_each(v_edits) x loop
    if not (v_node -> 'reviews') ? v_key then
      raise exception 'only the drafts this step reviews can be edited' using errcode = 'AP003';
    end if;
    if jsonb_typeof(v_value) <> 'string' or btrim(v_value #>> '{}') = '' or char_length(v_value #>> '{}') > 1600
       or (v_value #>> '{}') ~ '[\x01-\x09\x0b-\x1f\x7f]' then
      raise exception 'an edit must be 1 to 1,600 characters with no control characters' using errcode = 'AP004';
    end if;
  end loop;
  -- the drafts whose text the person changed (the page sends every draft it shows)
  select count(*) into v_edited from jsonb_each_text(v_edits) x where x.value is distinct from r.vars ->> ('draft_' || x.key);

  if p_approve then
    for v_key in select jsonb_array_elements_text(v_node -> 'reviews') loop
      v_text := coalesce(v_edits ->> v_key, case when jsonb_typeof(r.vars -> ('draft_' || v_key)) = 'string' then r.vars ->> ('draft_' || v_key) end);
      -- AIO-1 B1: a blank or failed draft never runs
      if v_text is null or btrim(v_text) = '' then
        raise exception 'a draft this step reviews is missing or blank' using errcode = 'AP008';
      end if;
      v_vars := v_vars || jsonb_build_object('draft_' || v_key, v_text);
      v_approved := v_approved || jsonb_build_object(v_key, v_text);
    end loop;
    v_vars := v_vars || jsonb_build_object('approved', coalesce(r.vars -> 'approved', '{}') || v_approved);
  end if;

  update public.enrollments e
  set vars = e.vars || v_vars,
      wait = e.wait || case when p_approve then '{"fired": "approval.decided"}'::jsonb else '{"stop": "REJECTED"}'::jsonb end,
      next_run_at = now(),
      locked_until = null -- an executor that holds the run cannot write over the decision
  where e.id = r.id;
  update public.tasks t set done_at = now()
  where t.client_id = v_client_id and t.engine_key like 'approval:' || r.id || ':%' and t.done_at is null;

  perform private.engine_history(r.id, case when p_approve then 'approved' else 'rejected' end, null, (select auth.uid()),
                                 jsonb_build_object('edited', v_edited));
  perform private.audit(c.agency_id, c.id, case when p_approve then 'runs.approved' else 'runs.rejected' end, 'enrollment', r.id::text, null,
                        jsonb_build_object('node_id', p_node_id, 'edited', v_edited), (select auth.uid()))
  from public.clients c where c.id = v_client_id;
end;
$$;
revoke execute on function public.enrollment_approve(bigint, text, timestamptz, boolean, jsonb) from public, anon;
grant execute on function public.enrollment_approve(bigint, text, timestamptz, boolean, jsonb) to authenticated;

-- A person's note on an approval: 1 to 500 characters, line feeds but no other control characters (AP005). Null stays null when allowed.
create function private.approval_note(p_note text, p_required boolean) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := nullif(btrim(replace(coalesce(p_note, ''), E'\r\n', E'\n')), '');
begin
  if v is null and not p_required then
    return null;
  end if;
  if v is null or char_length(v) > 500 or v ~ '[\x01-\x09\x0b-\x1f\x7f]' then
    raise exception 'a note is 1 to 500 characters with no special characters' using errcode = 'AP005';
  end if;
  return v;
end;
$$;
revoke execute on function private.approval_note(text, boolean) from public, anon, authenticated, service_role;

-- "Needs changes": the person who decides sends the drafts back with a note. The run leaves the queue at once (wait.fired
-- 'approval.changes'), is due now, and its next claim writes each reviewed draft again with the note (src/lib/automation/step.ts), then waits
-- for a decision again with a new task; a failed or blank new draft escalates it to an owner with the reason. Needs a step that reviews a
-- draft (AP006). The note goes to the draft's writer only: never into history or the audit log.
create function public.enrollment_send_back(p_enrollment_id bigint, p_node_id text, p_since timestamptz, p_note text) returns void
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

-- "Escalate": the person who decides hands it to the client's owners, with an optional note. It stays in the queue for owners only, the
-- decider's task is done and the first owner gets one; it keeps its time limit. Once only (AP007).
create function public.enrollment_escalate(p_enrollment_id bigint, p_node_id text, p_since timestamptz, p_note text default null) returns void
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

-- ---------------------------------------------------------------- B11 after-call fields

alter table public.call_transcripts
  add column intent text check (intent in ('book', 'change_booking', 'quote', 'question', 'problem', 'billing', 'sales', 'other')),
  add column urgency text check (urgency in ('low', 'normal', 'urgent')),
  add column follow_up boolean;

-- public.results_month: as in 20261122104608_f2_p_own_agency.sql (its newest body), with 'calls' (B11) only: the month's calls with a summary,
-- by intent, and the urgent ones, by the call's own time.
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
                                                                            where t.client_id = p_client_id and t.intent is not null
                                                                              and k.created_at >= v_from and k.created_at < v_to
                                                                            group by t.intent) i), '{}'),
           'urgent', (select count(*)::int from public.call_transcripts t join public.calls k on k.id = t.call_id and k.client_id = t.client_id
                      where t.client_id = p_client_id and t.urgency = 'urgent' and k.created_at >= v_from and k.created_at < v_to))
  into v_calls;

  return jsonb_build_object('month', p_month, 'money', v_money, 'leads', v_leads, 'revenue', v_revenue, 'recovered', v_recovered, 'installments', v_installments,
                            'done', v_done, 'funding', v_funding, 'calls', v_calls);
end;
$$;
revoke execute on function public.results_month(bigint, date) from public, anon, authenticated, service_role;
grant execute on function public.results_month(bigint, date) to authenticated, service_role;

-- ---------------------------------------------------------------- B16 quotes checked against their source

-- a lender payment's payee is a quote of the statement: one its page does not hold word for word is dropped by code
-- (src/lib/funding/statements.ts verifyPayees), and the read keeps one flag naming the pages
alter table public.statement_flags drop constraint statement_flags_kind_check,
  add constraint statement_flags_kind_check check (kind in ('totals_mismatch', 'totals_missing', 'balance_mismatch', 'nsf_not_read', 'lender_not_read', 'tiny_text',
                                                            'instruction_text', 'file_changed', 'same_file', 'accounts_differ', 'months_gap', 'pages_not_read',
                                                            'not_statement', 'non_sales_exceed', 'account_missing', 'same_day_payments', 'payee_unconfirmed'));

-- ---------------------------------------------------------------- C610 Send later, masked like a sent message

alter table public.scheduled_messages add column amounts_kept boolean not null default false;
comment on column public.scheduled_messages.amounts_kept is
  'C610: stored on our own agency''s funding client with a figure in its words; read masked by members without the money power for good.';
-- the messages trigger's own function (C600 fix round 1, L3): it reads only client_id, subject, body and amounts_kept
create trigger redact_scheduled_amounts before insert or update on public.scheduled_messages
  for each row execute function private.message_amounts_kept();
-- the rows stored before this on our own funding clients
update public.scheduled_messages s set amounts_kept = true
where not s.amounts_kept and private.own_funding_client(s.client_id)
  and (private.mask_amounts(s.body) is distinct from s.body or private.mask_amounts(s.subject) is distinct from s.subject);

-- members read every column but subject, body and amounts_kept (as messages, C600)
revoke select on public.scheduled_messages from authenticated;
grant select (id, client_id, conversation_id, contact_id, channel, from_number, cc, bcc, send_at, status, error_code, request_id, locked_until, attempts,
              created_by, sent_message_id, created_at, updated_at, ai_assist, ai_nonce)
  on public.scheduled_messages to authenticated;

-- A scheduled message's subject and body, for the ids of the client the caller reaches, masked as message_texts masks a sent one.
create function public.scheduled_message_texts(p_client_id bigint, p_ids bigint[]) returns table (id bigint, subject text, body text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_money boolean;
  v_own boolean;
begin
  if cardinality(p_ids) > 1000 then
    raise exception 'at most 1,000 messages at a time' using errcode = '22023';
  end if;
  if not coalesce(p_client_id = any (array(select private.accessible_client_ids())), false) then
    return;
  end if;
  v_money := private.money_reader(p_client_id);
  v_own := private.own_funding_client(p_client_id);
  return query
  select s.id,
         case when not v_money and (v_own or s.amounts_kept) then private.mask_amounts(s.subject) else s.subject end,
         case when not v_money and (v_own or s.amounts_kept) then private.mask_amounts(s.body) else s.body end
  from public.scheduled_messages s
  where s.client_id = p_client_id and s.id = any (p_ids);
end;
$$;
revoke execute on function public.scheduled_message_texts(bigint, bigint[]) from public, anon;
grant execute on function public.scheduled_message_texts(bigint, bigint[]) to authenticated;

-- public.scheduled_message_edit: as in 20261020000632_ai_replies.sql (its newest body), with C610: a caller who reads this message masked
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
