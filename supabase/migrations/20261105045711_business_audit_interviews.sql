-- Task AR-1 (spec ai-readiness-spec.md revision 2.1, §14, §15; EN560-EN564): the owner interview's data. Staff take a short interview on
-- a call (AR-2's card) and its answers make page 2 of the audit's report (AR-4a). Only adds; re-creates no function.
--  * public.business_audit_interviews: one row per audit (unique (client_id, audit_id)), deleted with its audit, the audit's company or its
--    client (cascade; no retention job of its own, spec §14.5). No free text: answers holds numbers and choices only (the shape below), at
--    most 4,000 bytes [A]. Who and when each confirmation was first ticked, who took the interview (its first save) and when it was finished:
--    staff ids with no foreign key, as calls.placed_by, so the record outlives a person's removal.
--  * Members who reach the client read it (private.accessible_client_ids(), as the audit's own tables); nobody writes it directly, the
--    service role included: business_audit_interview_save and business_audit_interview_clear are its only writers.
--  * Both: private.require_client_access first (aal2; a client in Deleted is no member's, EN100), then private.business_audit_open (a full
--    audit of this client, running or in review). The save also refuses, in this order: BA012 outside Trifecta's own account
--    (private.is_trifecta_account) or a demo agency's account (agencies.is_demo, which no API role writes); BA009 when any version of the
--    audit's pack holds hipaa (as private.refuse_healthcare_pack reads it); a business type when the audit's industry sets it; any answer
--    outside the shape; finishing without the owner's agreement (BA010) or the not-a-health-provider line (BA011).
--  * The shape (spec §14.1, 2.1 I3): an object of at most 60 keys matching ^[a-z_]{1,40}$, each value a number from 0 to 500 in steps of
--    0.5, a token matching ^[a-z_]{1,40}$ or an array of at most 14 such tokens; anything else 22023. So no free text is stored, and no value
--    holds a long number (an account, card or tax number). Accepted (decision 20): a token can still spell a word, and a long number split
--    across several keys (a card as eight numbers of two digits) is kept; only an assigned member calls the save, and the report reads the
--    answers through AR-3a's schema (unknown keys dropped), never trusting the row. A key list from AR-3a's registry would close both (C359).
--  * Fix round 1 (EN570, M1): a table check's refusal (the business type, how, the size cap, finishing) leaves the save as 22023 with plain
--    words and the check's name (it holds no data; re-check R1, EN575) and no detail, so the row, and with it the answers, never reaches the
--    error or the server log.
-- Grants restated; search_path '' everywhere; no overloads.

-- ---------------------------------------------------------------- the table

create table public.business_audit_interviews (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  audit_id bigint not null,
  status text not null default 'draft' check (status in ('draft', 'done')),
  -- asked only when the audit has no industry (spec §6.2 row 0b): job and estimate, appointment, membership, high-ticket consult,
  -- hospitality and retail, B2B and coaching, property management [A: the keys]
  business_type text check (business_type in ('job_estimate', 'appointment', 'membership', 'consult', 'hospitality_retail', 'b2b_coaching', 'property')),
  answers jsonb not null default '{}' check (jsonb_typeof(answers) = 'object' and octet_length(answers::text) <= 4000),
  how text check (how in ('phone', 'video', 'in_person')),
  owner_agreed_by uuid,
  owner_agreed_at timestamptz,
  not_health_by uuid,
  not_health_at timestamptz,
  taken_by uuid,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_audit_interviews_audit_key unique (client_id, audit_id),
  -- finished: both confirmations, when, and how the owner was reached (spec §6.2 row 0a; fix round 1, N2)
  constraint business_audit_interviews_done_check
    check (status = 'draft' or (owner_agreed_at is not null and not_health_at is not null and finished_at is not null and how is not null)),
  foreign key (client_id, audit_id) references public.business_audits (client_id, id) on delete cascade
);
create trigger set_updated_at before update on public.business_audit_interviews for each row execute function private.set_updated_at();

alter table public.business_audit_interviews enable row level security;
revoke all on public.business_audit_interviews from public, anon, authenticated, service_role;
grant select on public.business_audit_interviews to authenticated, service_role; -- only its definers write it
create policy business_audit_interviews_select on public.business_audit_interviews for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- the people's functions

-- Saves the interview as the form holds it (a draft, or done with p_done), one per audit, and returns its id. A confirmation keeps who first
-- ticked it and when; unticked, it is cleared. Finished: when it was first saved done since its last draft.
create function public.business_audit_interview_save(p_client_id bigint, p_audit_id bigint, p_business_type text, p_answers jsonb, p_how text,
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
create function public.business_audit_interview_clear(p_client_id bigint, p_audit_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.business_audit_open(p_client_id, p_audit_id);
  delete from public.business_audit_interviews i where i.client_id = p_client_id and i.audit_id = p_audit_id;
end;
$$;

revoke execute on function public.business_audit_interview_save(bigint, bigint, text, jsonb, text, boolean, boolean, boolean)
  from public, anon, authenticated, service_role;
revoke execute on function public.business_audit_interview_clear(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.business_audit_interview_save(bigint, bigint, text, jsonb, text, boolean, boolean, boolean) to authenticated;
grant execute on function public.business_audit_interview_clear(bigint, bigint) to authenticated;
