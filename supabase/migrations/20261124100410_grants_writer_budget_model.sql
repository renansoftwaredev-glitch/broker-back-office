-- Grant writer Phase 4 Task 15 (spec §5.3, §7.1 to §7.3, §12.1; contract §8.1): the model's budget proposal, behind Phase 3's AI-use gate.
-- The model proposes structure and words only: its answer has no amount field, and an amount is copied here, in SQL, only from a cited
-- client fact's typed cents value.
--  * grant_budgets gains the open proposal request: proposal_requested_by and proposal_requested_at (set while a build_budget job for the
--    budget is to run, as write_requested_* for a section) and proposal_error (how the last request ended without lines).
--  * grant_budget_lines gains quantity_unit: what a line's quantity counts ("months of effort", "trips"). The model proposes it; a staff
--    save of the line keeps it (grant_budget_line_save does not name it).
--  * grant_budget_proposal_request (members who reach the workspace, audited): asks the AI gate first (GR043, GR046), so nothing is queued
--    or spent for a funder whose rule bars AI-written text or is not recorded; then one build_budget job for an empty current budget.
--  * grant_budget_proposal_save (service role, the build_budget job): the AI gate first, GR101 on research that was replaced, then the
--    lines with author_kind model and their run, and the links to sentences of the sections' current text. A line's amount is copied only
--    from a matching_funds fact (the cash a client has for a cost share, FACT_CATALOGUE), as a cost-share line of one unit at that fact's
--    cents, and only on the first line that names the fact; every other line enters for the client to provide. The person who asked is
--    told "A budget structure is ready. Fill in the amounts marked for the client."
--  * grant_budget_proposal_end (service role) and the trigger grant_writer_budget_failed: a request that ends without lines is closed and
--    the person who asked is told what to do next.

-- ---------------------------------------------------------------- the columns

alter table public.grant_budgets
  add column proposal_requested_by uuid, -- no foreign key: the record outlives the account
  add column proposal_requested_at timestamptz, -- set while a build_budget job for this budget is to run
  -- a run's outcome; not_saved: an answer that was lost or refused at the save; changed: the budget changed since the request; failed:
  -- the job ended with no run to say why
  add column proposal_error text check (proposal_error in ('refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused', 'stale', 'not_saved',
                                                           'changed', 'failed'));
alter table public.grant_budget_lines
  add column quantity_unit text check (char_length(btrim(quantity_unit)) between 1 and 100);
create trigger reject_sensitive_quantity_unit before insert or update of quantity_unit on public.grant_budget_lines
  for each row execute function private.grant_reject_sensitive('quantity_unit');

-- ---------------------------------------------------------------- asking for a proposal

-- Asks for the model's proposed structure of a budget (the screen asks the spend question of spec §7.3 first). The AI gate is asked before
-- the budget is opened or anything queued or spent. The budget is marked requested by the caller and gets one build_budget job. 42501 for
-- a budget the caller does not reach; GR043 or GR046 (the gate); 22023 as private.grant_budget_open, and with hint has_lines for a budget
-- that has lines (a proposal is a budget's first lines); GR101 as private.grant_budget_open, and for research a newer input replaced;
-- 55000 while a request for the budget is open. Audited. No dedupe key, as grant_section_write_request.
create function public.grant_budget_proposal_request(p_budget_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_b public.grant_budgets;
  v_me uuid := (select auth.uid());
begin
  select b.* into v_b from public.grant_budgets b where b.id = p_budget_id and b.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'budget not found' using errcode = '42501';
  end if;
  perform private.grant_ai_drafting_require((select p.application_id from public.grant_proposals p where p.id = v_b.proposal_id)); -- before anything is queued
  v_b := private.grant_budget_open(p_budget_id); -- reach, drafting, the platform's track and the current budget, locked
  if exists (select 1 from public.grant_writer_inputs i where i.id = v_b.input_id and i.superseded_at is not null) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101';
  end if;
  if exists (select 1 from public.grant_budget_lines l where l.budget_id = v_b.id) then
    raise exception 'A proposed structure is a budget''s first lines. Start a new budget for one.' using errcode = '22023', hint = 'has_lines';
  end if;
  if v_b.proposal_requested_at is not null then
    raise exception 'A structure for this budget is being proposed. It appears here when it is ready.' using errcode = '55000';
  end if;

  update public.grant_budgets b set proposal_requested_by = v_me, proposal_requested_at = now(), proposal_error = null where b.id = v_b.id;
  perform private.grant_job_enqueue('build_budget', jsonb_build_object('proposalId', v_b.proposal_id, 'budgetId', v_b.id), v_b.client_id, null, null);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_b.client_id), v_b.client_id, 'grant_budget.proposal_request',
    'grant_budget', v_b.id::text, null, jsonb_build_object('proposal_id', v_b.proposal_id), v_me);
end;
$$;
revoke execute on function public.grant_budget_proposal_request(bigint) from public, anon, service_role;
grant execute on function public.grant_budget_proposal_request(bigint) to authenticated;

-- ---------------------------------------------------------------- ending a request without lines

-- Ends p_budget_id's open proposal request (if it is of p_client_id and still open) with proposal_error p_error, and tells the person who
-- asked what to do next, keyed by the budget so a later round refreshes the notice. No API role calls it.
create function private.grant_budget_proposal_ended(p_budget_id bigint, p_client_id bigint, p_error text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_b public.grant_budgets;
begin
  update public.grant_budgets b set proposal_error = p_error, proposal_requested_at = null
  where b.id = p_budget_id and b.client_id = p_client_id and b.proposal_requested_at is not null
  returning b.* into v_b;
  if not found then
    return;
  end if;
  perform private.grant_notify(v_b.client_id, array[v_b.proposal_requested_by],
    case p_error
      when 'cap_reached' then 'A budget structure could not be proposed: this month''s AI allowance is used up. An owner or admin can raise it.'
      when 'scope_refused' then 'A budget structure was not proposed: this funder''s rule does not allow AI-written text, or it is not recorded yet. Add the lines by hand.'
      else 'A budget structure could not be proposed. Open the budget to try again, or add the lines by hand.' end,
    '/clients/' || v_b.client_id || '/grants/applications/' || (select p.application_id from public.grant_proposals p where p.id = v_b.proposal_id)
      || '/writing/budget',
    'grant_budget_proposal:' || v_b.id);
end;
$$;
revoke execute on function private.grant_budget_proposal_ended(bigint, bigint, text) from public, anon, authenticated, service_role;

-- The build_budget job's end without lines (service role; scopedDb passes the job's client): the run's outcome (refused, bad_output,
-- http_error, cap_reached, scope_refused, stale), not_saved for an answered run whose lines were lost or refused at the save, or changed for
-- a budget that changed since the request. A request already over is left as it is. 22023 for any other p_error.
create function public.grant_budget_proposal_end(p_client_id bigint, p_budget_id bigint, p_error text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_error is null or p_error not in ('refused', 'bad_output', 'http_error', 'cap_reached', 'scope_refused', 'stale', 'not_saved', 'changed') then
    raise exception 'A proposal request ends with a run''s outcome, not_saved or changed.' using errcode = '22023';
  end if;
  perform private.grant_budget_proposal_ended(p_budget_id, p_client_id, p_error);
end;
$$;
revoke execute on function public.grant_budget_proposal_end(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.grant_budget_proposal_end(bigint, bigint, text) to service_role;

-- As grant_writer_section_failed: a build_budget job that ends failed (a refusal before any end; its last try; a lock that ran out on its
-- last try) ends its budget's request if it is still open and was opened no later than the job was queued (so an older job never ends a
-- newer request): proposal_error failed, the requester told. Best effort: it never stops the job's own end.
create function private.grant_writer_budget_failed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.payload ->> 'budgetId' ~ '^[1-9][0-9]{0,17}$'
     and exists (select 1 from public.grant_budgets b
                 where b.id = (new.payload ->> 'budgetId')::bigint and b.proposal_requested_at <= new.created_at) then
    perform private.grant_budget_proposal_ended((new.payload ->> 'budgetId')::bigint, new.client_id, 'failed');
  end if;
  return null;
exception when others then
  return null;
end;
$$;
revoke execute on function private.grant_writer_budget_failed() from public, anon, authenticated, service_role;
create trigger grant_writer_budget_failed after update of status on public.grant_jobs
  for each row when (new.kind = 'build_budget' and new.status = 'failed' and old.status is distinct from 'failed')
  execute function private.grant_writer_budget_failed();

-- ---------------------------------------------------------------- the model's save

-- The model's proposed lines of a budget (spec §12.1), saved by the build_budget job after its post-check (checkProposal,
-- src/lib/grants/writer/budget/prompt.ts). p_lines: 1 to 60 lines, each exactly {category, period, description, quantityUnit,
-- quantityHundredths, justification, amountFrom, links}: amountFrom is "client_to_provide" or exactly {factKey}, links at most 10
-- {sectionId, sentenceId}. No line carries an amount. The AI gate is asked first (private.grant_ai_drafting_require: GR043, GR046), so a
-- rule recorded after the request still binds. GR101 when the proposal's input was replaced by newer research or the budget is on other
-- research; 22023 off drafting or outside the platform, for lines in another form (a key that is not one of the eight, an amount of any
-- kind, a period the budget does not have, words out of bounds or holding a money amount), a factKey that is a ref but not a client fact,
-- or a run that is not an answered budget run of this proposal or already holds lines; GR117 for a factKey that is not a ref of the
-- budget's input; GR044 for a promise, odds or AI-tool word; 40001 for a budget that is no longer current or has lines (it changed while
-- the job ran). Then each line, author_kind model, its run, created_by the person who asked: the first line naming a matching_funds fact
-- whose value is a whole number of cents from 0 to 1,000,000,000 is a cost-share line of quantity 1 (100 hundredths) at that many cents,
-- basis fact; every other line is a request for the client to provide, its proposed quantity kept. A link is kept only for a sentence of
-- the current text of a section of this proposal. The request is over and the person who asked is told. Returns how many lines it saved.
-- P0002 for a budget that is gone.
create function public.grant_budget_proposal_save(p_budget_id bigint, p_lines jsonb, p_run_id bigint) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_b public.grant_budgets;
  v_p public.grant_proposals;
  v_app jsonb;
  v_n int;
  v_key text;
begin
  select b.* into v_b from public.grant_budgets b where b.id = p_budget_id;
  if not found then
    raise exception 'budget not found' using errcode = 'P0002';
  end if;
  select p.* into v_p from public.grant_proposals p where p.id = v_b.proposal_id for update;
  perform private.grant_ai_drafting_require(v_p.application_id);
  if v_b.input_id <> v_p.input_id
     or exists (select 1 from public.grant_writer_inputs i where i.id = v_p.input_id and i.superseded_at is not null) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101';
  end if;
  select to_jsonb(a) into v_app from public.grant_applications a where a.id = v_p.application_id;
  if v_app ->> 'prep_track' = 'outside' or v_app ->> 'stage' is distinct from 'drafting' then
    raise exception 'A budget changes only while the application is at drafting, on the platform.' using errcode = '22023';
  end if;
  select b.* into v_b from public.grant_budgets b where b.id = p_budget_id for update;
  if not v_b.current or exists (select 1 from public.grant_budget_lines l where l.budget_id = v_b.id) then
    raise exception 'This budget changed while its structure was being proposed.' using errcode = '40001';
  end if;
  if not exists (select 1 from public.grant_writing_runs r
                 where r.id = p_run_id and r.workspace_id = v_b.workspace_id and r.proposal_id = v_p.id and r.workflow = 'budget' and r.outcome = 'ok')
     or exists (select 1 from public.grant_budget_lines l where l.workspace_id = v_b.workspace_id and l.run_id = p_run_id) then
    raise exception 'This is not an answered budget run of this proposal, or its lines are saved already.' using errcode = '22023';
  end if;

  -- the form: no amount of any kind, and every field as the answer schema has it
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 60
     or exists (select 1 from jsonb_array_elements(p_lines) e
                where case when jsonb_typeof(e) <> 'object' then true
                           else array(select k from jsonb_object_keys(e) k order by k collate "C")
                                  <> array['amountFrom', 'category', 'description', 'justification', 'links', 'period', 'quantityHundredths', 'quantityUnit']
                                or jsonb_typeof(e -> 'category') <> 'string'
                                or e ->> 'category' not in ('personnel', 'fringe', 'travel', 'equipment', 'supplies', 'contractual', 'construction',
                                                            'other_direct', 'indirect')
                                -- each cast only after its form is known (a case fixes the order the or chain leaves open)
                                or case when jsonb_typeof(e -> 'period') = 'number' and (e ->> 'period') ~ '^[0-9]{1,2}$'
                                        then (e ->> 'period')::int not between 1 and v_b.periods else true end
                                or jsonb_typeof(e -> 'description') <> 'string' or char_length(btrim(e ->> 'description')) not between 1 and 300
                                or case jsonb_typeof(e -> 'quantityUnit') when 'null' then false
                                        when 'string' then char_length(btrim(e ->> 'quantityUnit')) not between 1 and 100 else true end
                                or case when jsonb_typeof(e -> 'quantityHundredths') = 'null' then false
                                        when jsonb_typeof(e -> 'quantityHundredths') = 'number' and (e ->> 'quantityHundredths') ~ '^[0-9]{1,9}$'
                                        then (e ->> 'quantityHundredths')::bigint > 100000000 else true end
                                or case jsonb_typeof(e -> 'justification') when 'null' then false
                                        when 'string' then char_length(btrim(e ->> 'justification')) not between 1 and 1000 else true end
                                or case when e -> 'amountFrom' = '"client_to_provide"' then false
                                        when jsonb_typeof(e -> 'amountFrom') = 'object'
                                        then array(select k from jsonb_object_keys(e -> 'amountFrom') k) <> array['factKey']
                                             or jsonb_typeof(e #> '{amountFrom,factKey}') is distinct from 'string'
                                        else true end
                                or case when jsonb_typeof(e -> 'links') = 'array'
                                        then jsonb_array_length(e -> 'links') > 10
                                             or exists (select 1 from jsonb_array_elements(e -> 'links') k
                                                        where case when jsonb_typeof(k) <> 'object' then true
                                                                   else array(select x from jsonb_object_keys(k) x order by x collate "C") <> array['sectionId', 'sentenceId']
                                                                        or jsonb_typeof(k -> 'sectionId') <> 'number' or jsonb_typeof(k -> 'sentenceId') <> 'number'
                                                                        or (k ->> 'sectionId') !~ '^[0-9]{1,18}$' or (k ->> 'sentenceId') !~ '^[0-9]{1,15}$' end)
                                        else true end
                                -- a money amount in the words: the model writes none (checkProposal drops such a line first)
                                or concat_ws(' ', e ->> 'description', e ->> 'quantityUnit', e ->> 'justification')
                                     ~* '[$€£][[:space:]]*[0-9]|[0-9][[:space:]]*(dollars|usd)([^[:alpha:]]|$)' end) then
    raise exception 'These lines are not in the expected form.' using errcode = '22023';
  end if;
  perform private.grant_plan_refs_require(v_b.input_id, array(select e #>> '{amountFrom,factKey}' from jsonb_array_elements(p_lines) e
                                                               where jsonb_typeof(e -> 'amountFrom') = 'object')); -- GR117
  select k into v_key from (select e #>> '{amountFrom,factKey}' as k from jsonb_array_elements(p_lines) e where jsonb_typeof(e -> 'amountFrom') = 'object') x
  where not exists (select 1 from public.grant_writer_refs r where r.input_id = v_b.input_id and r.ref_key = x.k and r.kind = 'fact')
  limit 1;
  if found then
    raise exception 'An amount comes only from a confirmed client fact.' using errcode = '22023';
  end if;
  perform private.grant_writer_banned_refuse(array(select x from jsonb_array_elements(p_lines) e,
                                                    unnest(array[e ->> 'description', e ->> 'quantityUnit', e ->> 'justification']) x
                                                    where x is not null)); -- GR044

  with proposed as (
    select e.v, e.n, e.v #>> '{amountFrom,factKey}' as fact_key,
           row_number() over (partition by e.v #>> '{amountFrom,factKey}' order by e.n) as nth
    from jsonb_array_elements(p_lines) with ordinality e (v, n)
  ),
  -- the cents a line takes from its fact: a matching_funds fact of the input's packet with a whole value a unit cost can hold, first line only
  priced as (
    select x.*, (select (f ->> 'value')::bigint
                 from public.grant_writer_inputs i, jsonb_array_elements(coalesce(i.packet #> '{packet,client,facts}', '[]')) f
                 where i.id = v_b.input_id and x.nth = 1 and 'fact:' || (f ->> 'id') = x.fact_key and f ->> 'fieldKey' = 'matching_funds'
                   and jsonb_typeof(f -> 'value') = 'number' and (f ->> 'value') ~ '^[0-9]{1,10}$' and (f ->> 'value')::bigint <= 1000000000
                 limit 1) as cents
    from proposed x
  ),
  saved as (
    insert into public.grant_budget_lines (client_id, workspace_id, budget_id, position, period, category, description, quantity_unit, quantity_hundredths,
                                           unit_cost_cents, funding_source, basis_kind, basis_ref_key, justification, author_kind, run_id, created_by)
    select v_b.client_id, v_b.workspace_id, v_b.id, x.n, (x.v ->> 'period')::int, x.v ->> 'category', btrim(x.v ->> 'description'),
           nullif(btrim(x.v ->> 'quantityUnit'), ''),
           case when x.cents is not null then 100 else (x.v ->> 'quantityHundredths')::bigint end,
           x.cents,
           case when x.cents is not null then 'cost_share' else 'request' end,
           case when x.cents is not null then 'fact' else 'client_to_provide' end,
           case when x.cents is not null then x.fact_key end,
           nullif(btrim(x.v ->> 'justification'), ''), 'model', p_run_id, v_b.proposal_requested_by
    from priced x
    order by x.n
    returning id, position
  )
  insert into public.grant_budget_links (client_id, workspace_id, line_id, section_id, sentence_id)
  select distinct v_b.client_id, v_b.workspace_id, s.id, (k ->> 'sectionId')::bigint, (k ->> 'sentenceId')::bigint
  from saved s
  join proposed x on x.n = s.position
  cross join lateral jsonb_array_elements(x.v -> 'links') k
  where exists (select 1 from public.grant_proposal_sections c join public.grant_section_versions v on v.id = c.current_version_id
                where c.id = (k ->> 'sectionId')::bigint and c.proposal_id = v_p.id
                  and exists (select 1 from jsonb_path_query(v.body, '$.paragraphs[*].sentences[*].id') i where i = k -> 'sentenceId'));
  select count(*) into v_n from public.grant_budget_lines l where l.budget_id = v_b.id;

  update public.grant_budgets b set proposal_requested_at = null, proposal_error = null where b.id = v_b.id;
  perform private.grant_notify(v_b.client_id, array[v_b.proposal_requested_by],
    'A budget structure is ready. Fill in the amounts marked for the client.',
    '/clients/' || v_b.client_id || '/grants/applications/' || v_p.application_id || '/writing/budget',
    'grant_budget_proposal:' || v_b.id);
  return v_n;
end;
$$;
revoke execute on function public.grant_budget_proposal_save(bigint, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.grant_budget_proposal_save(bigint, jsonb, bigint) to service_role;
