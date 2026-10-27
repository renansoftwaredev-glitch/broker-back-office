-- Task R6a-7 (lead engine spec rev 8 "Screens", Screen decisions 1, 4, 5, 11, 13, 14; EN428 C3, C14; EN434 M1; Ruling EN458): what the
-- prospecting screens and the first-email wiring need of the database.
--  * A finished lead's CRM contact (step 10): the first email is written for a contact (R6b-2's outreachContext), the release enrols one
--    (R6c-3's outbound_release) and a test call rings one (R6a-6's call_start), but nothing made it. outbound_lead_contact makes it when the
--    lead reaches Ready (the find job's draftFirstEmail hook, just before the draft): the lead's address, its published main line and the
--    finder's company, source "Prospecting"; an address already a contact of the account drops the lead (in_crm). outbound_leads gains
--    contact_created_by_finder. A prospect's contact never starts the account's own workflows: its insert carries the session flag
--    trifecta.prospect_contact, which engine_contact_created skips, as it skips a partner's own contact and a booking page's partial lead.
--  * The 90-day clean-up (private.outbound_lead_remove) takes the finder's contact with its lead, unless something else points at it.
--  * Erase (EN434 M1): outbound_lead_erase gains p_remove_crm, the person's choice to remove the contact and company the lead created (when
--    nothing else points at them; never a contact that was sent an email: its send records count for the caps and gates), and records the
--    erasure in the audit log: who, when, which lead, what was removed; never the address.
--  * outbound_run_start_problems: why a run cannot start yet (private.outbound_start_problems, lane 1's from R6c-3), for the Start refused
--    state; members of the account.
--  * outbound_lead_place_set: the lead's Google place id, picked by a person on the lead's Show on Google (match only, spec "Data").
--  * outbound_lead_blocked: whether Do not contact or Do not call stops this lead (the source of the block, or null), for the lead drawer.
--  * outbound_state_settings: whether Texas prospecting and Florida sales calls are on, for the screens (no column grant for people).
--  * trifecta_client_ids: which of the member's accounts is Trifecta's own, in one read for the menu.
-- Fix round 1 (Ruling EN462; review task-r6a-7-review.md): R1 outbound_first_email_due (the find job writes a missed first email again) and
-- outbound_first_email_failed (the screens' "We could not write this email"); R2 Erase answers why what stays stays; R3 the lead's own
-- sequence, and a send that never left, keep no finder's contact; R5 an address already a contact drops the lead as in_crm, never linked.
-- Fix round 2 (Ruling EN464, re-review N1): the 90-day clean-up also keeps a finder's contact with a task, a person's note or a call in.
-- Newest bodies (grep of supabase/migrations at this task): private.outbound_lead_remove from 20261026180633_outbound_pipeline.sql;
-- public.outbound_lead_erase from 20261025192817_outbound_core.sql; the engine_contact_created trigger from 20261024223817_booking_page.sql.
-- Lane 1's R6c-3 re-creates none of them.

alter table public.outbound_leads add column contact_created_by_finder boolean not null default false;

-- As in 20261024223817_booking_page.sql, and not for a prospect's contact the finder makes (trifecta.prospect_contact).
drop trigger engine_contact_created on public.contacts;
create trigger engine_contact_created after insert on public.contacts
  for each row when (new.imported_at is null and coalesce(current_setting('trifecta.partner_contact', true), '') <> 'on'
                     and coalesce(current_setting('trifecta.booking_lead', true), '') <> 'on'
                     and coalesce(current_setting('trifecta.prospect_contact', true), '') <> 'on')
  execute function private.engine_contact_events();

-- ---------------------------------------------------------------- the finished lead's contact

-- The lead's contact, made once (a lead that has one answers it): a lead in Ready or approved with an address. A new contact with the
-- address, the lead's published main line (its phone fact) and the finder's company, source "Prospecting", which starts no workflow. Fix
-- round 1 (EN462, review R5): an address already a contact of the account (any case), say one that filled in a form since the pull, is never
-- linked (it would get the cold first email and the sequence): the lead is dropped as in_crm, as the pipeline's skip drops a lead (its
-- address cleared, its business seen), and the answer is null. Trifecta's own account only (OB001); service role (the find job).
create function public.outbound_lead_contact(p_client_id bigint, p_lead_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_lead public.outbound_leads;
  v_contact bigint;
  v_phone text;
begin
  perform private.require_own_account(p_client_id);
  select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id for update;
  if not found then
    raise exception 'lead not found' using errcode = '42501';
  end if;
  if v_lead.contact_id is not null then
    return v_lead.contact_id;
  end if;
  if v_lead.state not in ('ready', 'approved') or v_lead.email is null then
    raise exception 'Only a finished lead with an address gets a contact.' using errcode = '22023';
  end if;
  if exists (select 1 from public.contacts k where k.client_id = p_client_id and k.email_key = lower(v_lead.email)) then
    update public.outbound_leads l set state = 'skipped', reason = 'in_crm', decided_at = now(), email = null, email_personal = false, email_status = 'none',
      address_source = null
    where l.id = v_lead.id;
    perform private.outbound_seen_put(p_client_id, coalesce(v_lead.place_record_ids, '{}'), v_lead.id, 'not_finished');
    return null;
  end if;
  select f.value ->> 'phone' into v_phone from public.lead_facts f
  where f.client_id = p_client_id and f.lead_id = v_lead.id and f.kind = 'phone' and f.value ->> 'phone' ~ '^\+[1-9][0-9]{1,14}$'
  order by f.id limit 1;
  perform set_config('trifecta.prospect_contact', 'on', true);
  insert into public.contacts (client_id, company_id, email, phone, source) values (p_client_id, v_lead.company_id, v_lead.email, v_phone, 'Prospecting')
  returning id into v_contact;
  perform set_config('trifecta.prospect_contact', '', true);
  update public.outbound_leads l set contact_id = v_contact, contact_created_by_finder = true where l.id = v_lead.id;
  return v_contact;
end;
$$;
revoke execute on function public.outbound_lead_contact(bigint, bigint) from public, anon, authenticated;
grant execute on function public.outbound_lead_contact(bigint, bigint) to service_role;

-- Fix round 1 (EN462, review R1): step 10 is tried again for a Ready lead whose first email was not written (the model busy, the AI
-- add-on off, no written replies left, a stopped function). The run's Ready leads with an address, no step-1 draft yet and fewer than the
-- draft's 2 model calls taken (private.outreach_draft_calls; the draft makes no more), oldest first, at most p_limit (1 to 100). Trifecta's
-- own account only (OB001); service role (the find job).
create function public.outbound_first_email_due(p_client_id bigint, p_run_id bigint, p_limit int) returns bigint[]
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_own_account(p_client_id);
  return (select coalesce(array_agg(x.id order by x.id), '{}') from (
    select l.id from public.outbound_leads l
    where l.client_id = p_client_id and l.run_id = p_run_id and l.state = 'ready' and l.email is not null
      and not exists (select 1 from public.outreach_checks c where c.client_id = l.client_id and c.lead_id = l.id and c.kind = 'draft' and c.step = 1)
      and (select count(*) from private.outreach_draft_calls d where d.client_id = l.client_id and d.lead_id = l.id and d.step = 1) < 2
    order by l.id limit greatest(1, least(coalesce(p_limit, 20), 100))) x);
end;
$$;
revoke execute on function public.outbound_first_email_due(bigint, bigint, int) from public, anon, authenticated;
grant execute on function public.outbound_first_email_due(bigint, bigint, int) to service_role;

-- Of these leads (at most 500), the ones whose first email could not be written: Ready, no step-1 draft, and both of the draft's model calls
-- used. The screens say "We could not write this email", never "being written". Members of the account.
create function public.outbound_first_email_failed(p_client_id bigint, p_lead_ids bigint[]) returns bigint[]
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if cardinality(p_lead_ids) > 500 then
    raise exception 'At most 500 leads.' using errcode = '22023';
  end if;
  return (select coalesce(array_agg(l.id order by l.id), '{}') from public.outbound_leads l
    where l.client_id = p_client_id and l.id = any (coalesce(p_lead_ids, '{}')) and l.state = 'ready'
      and not exists (select 1 from public.outreach_checks c where c.client_id = l.client_id and c.lead_id = l.id and c.kind = 'draft' and c.step = 1)
      and (select count(*) from private.outreach_draft_calls d where d.client_id = l.client_id and d.lead_id = l.id and d.step = 1) >= 2);
end;
$$;
revoke execute on function public.outbound_first_email_failed(bigint, bigint[]) from public, anon;
grant execute on function public.outbound_first_email_failed(bigint, bigint[]) to authenticated;

-- Removes a contact the finder made, unless something else points at it; answers why it stays (null: it went). `message`: a message that
-- left or came in (the caps and gates count sends; a failed or blocked one never left), `deal`, `appointment`, `workflow`: a run of any
-- workflow but the lead's own run's (`p_workflow_id`; fix round 1, EN462, review R3: a released lead's own sequence never keeps its contact,
-- and the delete ends that run with it), `other_lead`.
create function private.outbound_finder_contact_remove(p_client_id bigint, p_contact_id bigint, p_workflow_id bigint) returns text
language plpgsql set search_path = ''
as $$
declare
  v_why text;
begin
  v_why := case
    when exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = p_contact_id and m.status not in ('failed', 'blocked')) then 'message'
    when exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id) then 'deal'
    when exists (select 1 from public.appointments a where a.client_id = p_client_id and a.contact_id = p_contact_id) then 'appointment'
    when exists (select 1 from public.enrollments e where e.client_id = p_client_id and e.contact_id = p_contact_id
                   and e.workflow_id is distinct from p_workflow_id) then 'workflow'
    when exists (select 1 from public.outbound_leads l where l.client_id = p_client_id and l.contact_id = p_contact_id) then 'other_lead'
  end;
  if v_why is null then
    delete from public.contacts k where k.client_id = p_client_id and k.id = p_contact_id;
  end if;
  return v_why;
end;
$$;

-- Removes the finder's company when nothing else points at it; answers why it stays (null: it went): `contact`, `deal`, `audit` (a full
-- audit), `other_lead`.
create function private.outbound_finder_company_remove(p_client_id bigint, p_company_id bigint) returns text
language plpgsql set search_path = ''
as $$
declare
  v_why text;
begin
  v_why := case
    when exists (select 1 from public.contacts k where k.client_id = p_client_id and k.company_id = p_company_id) then 'contact'
    when exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.company_id = p_company_id) then 'deal'
    when exists (select 1 from public.business_audits a where a.client_id = p_client_id and a.company_id = p_company_id and a.mode = 'full') then 'audit'
    when exists (select 1 from public.outbound_leads l where l.client_id = p_client_id and l.company_id = p_company_id) then 'other_lead'
  end;
  if v_why is null then
    delete from public.companies c where c.client_id = p_client_id and c.id = p_company_id;
  end if;
  return v_why;
end;
$$;

-- As in 20261026180633_outbound_pipeline.sql, and the finder's contact goes first (then the company's guard no longer counts it). Fix round 2
-- (EN464, re-review N1): the clean-up also keeps a contact a person worked on: a task, a note a person wrote, a call in from the business.
-- A test call (its call row and activity) keeps nothing. Erase removes all of these: they belong to the person who asked.
create or replace function private.outbound_lead_remove(p_client_id bigint, p_lead_id bigint) returns void
language plpgsql set search_path = ''
as $$
declare
  v_company bigint;
  v_finder boolean;
  v_contact bigint;
  v_made boolean;
  v_run bigint;
begin
  delete from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id
  returning l.company_id, l.company_created_by_finder, l.contact_id, l.contact_created_by_finder, l.run_id into v_company, v_finder, v_contact, v_made, v_run;
  if v_made and v_contact is not null
     and not exists (select 1 from public.tasks t where t.client_id = p_client_id and t.contact_id = v_contact)
     and not exists (select 1 from public.activities a where a.client_id = p_client_id and a.contact_id = v_contact and a.type = 'note'
                       and a.actor_user_id is not null)
     and not exists (select 1 from public.calls c where c.client_id = p_client_id and c.contact_id = v_contact and c.direction = 'in') then
    perform private.outbound_finder_contact_remove(p_client_id, v_contact,
      (select r.workflow_id from public.outbound_runs r where r.client_id = p_client_id and r.id = v_run));
  end if;
  if v_finder and v_company is not null then
    perform private.outbound_finder_company_remove(p_client_id, v_company);
  end if;
end;
$$;

revoke execute on function private.outbound_finder_contact_remove(bigint, bigint, bigint), private.outbound_finder_company_remove(bigint, bigint),
  private.outbound_lead_remove(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- Erase (EN434 M1)

-- As in 20261025192817_outbound_core.sql (owners and admins; the lead's data goes and its address is blocked for every account), and: with
-- p_remove_crm, the contact and company the lead created go too when nothing else points at them; the erasure is written to the audit log
-- (who, when, which lead, what went; no address). Answers what was removed, and why what stays stays (fix round 1, EN462, review R2, so the
-- person is told): {contact_removed, company_removed, contact_kept, company_kept}, a kept one's reason null when it went or there was none:
-- `not_asked`, `not_made` (the finder did not make it), or outbound_finder_contact_remove's / outbound_finder_company_remove's reason. One
-- signature: a call with two arguments (the earlier form) keeps the CRM records.
drop function public.outbound_lead_erase(bigint, bigint);
create function public.outbound_lead_erase(p_client_id bigint, p_lead_id bigint, p_remove_crm boolean default false) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text;
  v_company bigint;
  v_finder boolean;
  v_contact bigint;
  v_made boolean;
  v_run bigint;
  v_contact_kept text;
  v_company_kept text;
  v_result jsonb;
begin
  perform private.require_client_admin(p_client_id);
  update public.outbound_seen s set note = null where s.client_id = p_client_id and s.lead_id = p_lead_id;
  delete from public.outbound_leads l where l.client_id = p_client_id and l.id = p_lead_id
  returning l.email, l.company_id, l.company_created_by_finder, l.contact_id, l.contact_created_by_finder, l.run_id
  into v_email, v_company, v_finder, v_contact, v_made, v_run;
  if not found then
    raise exception 'lead not found' using errcode = '42501';
  end if;
  if v_email is not null then
    perform private.outreach_block_write('platform', null, 'email', v_email, 'erasure');
  end if;
  if v_contact is not null then
    v_contact_kept := case
      when not v_made then 'not_made'
      when not coalesce(p_remove_crm, false) then 'not_asked'
      else private.outbound_finder_contact_remove(p_client_id, v_contact,
             (select r.workflow_id from public.outbound_runs r where r.client_id = p_client_id and r.id = v_run)) end;
  end if;
  if v_company is not null then
    v_company_kept := case
      when not v_finder then 'not_made'
      when not coalesce(p_remove_crm, false) then 'not_asked'
      else private.outbound_finder_company_remove(p_client_id, v_company) end;
  end if;
  v_result := jsonb_build_object('contact_removed', v_contact is not null and v_contact_kept is null, 'company_removed', v_company is not null and v_company_kept is null,
                                 'contact_kept', v_contact_kept, 'company_kept', v_company_kept);
  perform private.audit(k.agency_id, k.id, 'outreach.lead_erased', 'outbound_lead', p_lead_id::text, null, v_result, (select auth.uid()))
  from public.clients k where k.id = p_client_id;
  return v_result;
end;
$$;
revoke execute on function public.outbound_lead_erase(bigint, bigint, boolean) from public, anon;
grant execute on function public.outbound_lead_erase(bigint, bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- the screens' reads and the place id

-- Why the run cannot start yet ({} when it can): private.outbound_start_problems, for members of Trifecta's own account.
create function public.outbound_run_start_problems(p_client_id bigint, p_run_id bigint) returns text[]
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.require_own_account(p_client_id);
  if not exists (select 1 from public.outbound_runs r where r.client_id = p_client_id and r.id = p_run_id) then
    raise exception 'run not found' using errcode = '42501';
  end if;
  return private.outbound_start_problems(p_client_id, p_run_id);
end;
$$;
revoke execute on function public.outbound_run_start_problems(bigint, bigint) from public, anon;
grant execute on function public.outbound_run_start_problems(bigint, bigint) to authenticated;

-- The lead's Google place, as a person matched it on Show on Google (null: none). Only the id is kept (spec "Data").
create function public.outbound_lead_place_set(p_client_id bigint, p_lead_id bigint, p_place_id text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.require_own_account(p_client_id);
  if p_place_id is not null and p_place_id !~ '^[A-Za-z0-9_-]{1,255}$' then
    raise exception 'Not a place id.' using errcode = '22023';
  end if;
  update public.outbound_leads l set place_id = p_place_id where l.client_id = p_client_id and l.id = p_lead_id;
  if not found then
    raise exception 'lead not found' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function public.outbound_lead_place_set(bigint, bigint, text) from public, anon;
grant execute on function public.outbound_lead_place_set(bigint, bigint, text) to authenticated;

-- What stops this lead: {contact: the source of a block on its address or its website's domain, call: the source of a block on its
-- published number}, each null when none. For members of the account.
create function public.outbound_lead_blocked(p_client_id bigint, p_lead_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_email text;
  v_domain text;
  v_phone text;
begin
  perform private.require_client_access(p_client_id);
  select l.email, c.domain into v_email, v_domain from public.outbound_leads l
  left join public.companies c on c.client_id = l.client_id and c.id = l.company_id
  where l.client_id = p_client_id and l.id = p_lead_id;
  if not found then
    raise exception 'lead not found' using errcode = '42501';
  end if;
  select f.value ->> 'phone' into v_phone from public.lead_facts f
  where f.client_id = p_client_id and f.lead_id = p_lead_id and f.kind = 'phone' and f.value ->> 'phone' ~ '^\+[1-9][0-9]{1,14}$'
  order by f.id limit 1;
  return jsonb_build_object(
    'contact', case when v_email is not null or v_domain is not null then private.outreach_blocked(p_client_id, v_email, v_domain, null) end,
    'call', case when v_phone is not null then private.outreach_blocked(p_client_id, null, null, v_phone) end);
end;
$$;
revoke execute on function public.outbound_lead_blocked(bigint, bigint) from public, anon;
grant execute on function public.outbound_lead_blocked(bigint, bigint) to authenticated;

-- Whether Texas prospecting and Florida sales calls are on, for the screens (New run's Texas areas, the home's "What is switched on"): the
-- state settings have no column grant for people (R6a-1), and the documents behind them stay out. Members of the account.
create function public.outbound_state_settings(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  perform private.require_client_access(p_client_id);
  select m.state_settings into v from public.messaging_settings m where m.client_id = p_client_id;
  return jsonb_build_object('texas_prospecting', coalesce((v ->> 'texas_prospecting')::boolean, false),
                            'florida_sales_calls', coalesce((v ->> 'florida_sales_calls')::boolean, false));
end;
$$;
revoke execute on function public.outbound_state_settings(bigint) from public, anon;
grant execute on function public.outbound_state_settings(bigint) to authenticated;

-- Which of the member's accounts is Trifecta's own (private.is_trifecta_account), in one read for the app shell's menu (Prospecting), so a
-- page never asks once per account.
create function public.trifecta_client_ids() returns bigint[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(c.id order by c.id), '{}')
  from public.clients c
  where c.id = any (array(select private.accessible_client_ids())) and c.pack_key = 'ai-agency' and private.is_trifecta_account(c.id);
$$;
revoke execute on function public.trifecta_client_ids() from public, anon;
grant execute on function public.trifecta_client_ids() to authenticated;
