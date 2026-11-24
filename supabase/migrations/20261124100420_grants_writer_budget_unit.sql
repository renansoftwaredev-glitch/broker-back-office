-- Grant writer Phase 4 Task 15 fix round 1 (review I1, I2, M3; ruling T15-a).
--  * grant_budget_line_save (re-created, full body, as 20261124100390 with quantityUnit): a person sets, changes or clears what a line's
--    quantity counts. The line is replaced whole, so a save without quantityUnit (or with a blank one) clears it; one of more than 100
--    characters is refused (22023, hint quantityUnit); the sensitive-text trigger of 20261124100410 checks it, and so does the promise,
--    odds and AI-tool word check.
--  * grant_budget_proposal_save (re-created, full body, as 20261124100410): ruling T15-a, the model proposes no number, so a proposed line
--    is exactly {category, period, description, quantityUnit, justification, amountFrom, links} and enters with no quantity (only a line
--    copied from a matching_funds fact has one, quantity 1 at the fact's cents). Review M3: the fact value's cast sits behind a case, so a
--    value that is not a whole number enters for the client to provide instead of failing the save.

-- Saves one line of the current budget: a new line, or (p.id) a line of this budget replaced whole, with p.updatedAt its updated_at as the
-- page read it. p holds period, category, description, fundingSource and basisKind, and optionally position, quantityUnit (what the
-- quantity counts, 1 to 100 characters; none when left out or blank), quantityHundredths, unitCostCents, basisRefKey (required for a fact or
-- quote basis, else none), indirectBaseCategories and indirectRateBp (an indirect line only) and justification; never an amount (it is
-- worked out). The line is staff's from then on. Returns its id. 42501 for a budget the caller does not reach; 22023 as
-- private.grant_budget_open, and with its hint: form (unknown keys, types or values), id, position, period (or a period past the budget's),
-- quantityUnit, quantityHundredths, unitCostCents, indirectRateBp, description, justification, basis_ref (a key a fact or quote needs and no
-- other basis takes), basis_fact (not a client fact), basis_quote (not a rule the funder states), indirect_only, indirect_base, line (a line
-- of another budget), updated_at, lines_max (a 501st line), total_max (the budget's total past 2^53 - 1 cents); 40001 for a line that
-- changed since its page read it; GR117 for a basis that is not a ref of the budget's research; GR101 as private.grant_budget_open; GR044
-- for a promise, odds or AI-tool word. Returns a confirmed budget to draft. Audited.
create or replace function public.grant_budget_line_save(p_budget_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_b public.grant_budgets := private.grant_budget_open(p_budget_id);
  v_old public.grant_budget_lines;
  v_id bigint;
  v_pos bigint;
  v_period bigint;
  v_q bigint;
  v_u bigint;
  v_rate bigint;
  v_base text[];
  v_key text := p ->> 'basisRefKey';
  v_unit text := nullif(btrim(p ->> 'quantityUnit'), '');
  v_ref public.grant_writer_refs;
  v_read timestamptz;
  v_new public.grant_budget_lines;
  v_me uuid := (select auth.uid());
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'This budget line is not in the expected form.' using errcode = '22023', hint = 'form';
  end if;
  if exists (select 1 from jsonb_object_keys(p) k
                where k not in ('id', 'position', 'period', 'category', 'description', 'quantityUnit', 'quantityHundredths', 'unitCostCents',
                                'fundingSource', 'basisKind', 'basisRefKey', 'indirectBaseCategories', 'indirectRateBp', 'justification', 'updatedAt'))
     or jsonb_typeof(p -> 'category') is distinct from 'string' or jsonb_typeof(p -> 'description') is distinct from 'string'
     or jsonb_typeof(p -> 'fundingSource') is distinct from 'string' or jsonb_typeof(p -> 'basisKind') is distinct from 'string'
     or coalesce(jsonb_typeof(p -> 'basisRefKey'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(p -> 'quantityUnit'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(p -> 'justification'), 'null') not in ('null', 'string')
     or coalesce(jsonb_typeof(p -> 'indirectBaseCategories'), 'null') not in ('null', 'array')
     or p ->> 'category' not in ('personnel', 'fringe', 'travel', 'equipment', 'supplies', 'contractual', 'construction', 'other_direct', 'indirect')
     or p ->> 'fundingSource' not in ('request', 'cost_share')
     or p ->> 'basisKind' not in ('fact', 'quote', 'staff_entry', 'client_to_provide') then
    raise exception 'This budget line is not in the expected form.' using errcode = '22023', hint = 'form';
  end if;
  v_id := private.grant_budget_int(p -> 'id', 9223372036854775807, 'id');
  v_pos := private.grant_budget_int(p -> 'position', 500, 'position');
  v_period := private.grant_budget_int(p -> 'period', 10, 'period');
  v_q := private.grant_budget_int(p -> 'quantityHundredths', 100000000, 'quantityHundredths');
  v_u := private.grant_budget_int(p -> 'unitCostCents', 1000000000, 'unitCostCents');
  v_rate := private.grant_budget_int(p -> 'indirectRateBp', 100000, 'indirectRateBp');
  if v_pos = 0 then
    raise exception 'A line''s position is 1 to 500.' using errcode = '22023', hint = 'position';
  end if;
  if v_period is null or v_period not between 1 and v_b.periods then
    raise exception 'Choose a period this budget has.' using errcode = '22023', hint = 'period';
  end if;
  if char_length(btrim(p ->> 'description')) not between 1 and 300 then
    raise exception 'Say what the line pays for in 1 to 300 characters.' using errcode = '22023', hint = 'description';
  end if;
  if coalesce(char_length(v_unit) > 100, false) then -- a blank one is none
    raise exception 'Say what the quantity counts in 100 characters or fewer.' using errcode = '22023', hint = 'quantityUnit';
  end if;
  if coalesce(char_length(btrim(p ->> 'justification')) > 1000, false) then -- a blank one is none
    raise exception 'A justification is at most 1,000 characters.' using errcode = '22023', hint = 'justification';
  end if;
  if (p ->> 'basisKind' in ('fact', 'quote')) <> (v_key is not null) then
    raise exception 'A fact or quote basis names its source; no other basis does.' using errcode = '22023', hint = 'basis_ref';
  end if;
  if p ->> 'category' <> 'indirect' and (jsonb_typeof(p -> 'indirectBaseCategories') = 'array' or v_rate is not null) then
    raise exception 'Only an indirect line has a rate and base categories.' using errcode = '22023', hint = 'indirect_only';
  end if;
  if jsonb_typeof(p -> 'indirectBaseCategories') = 'array' then
    if exists (select 1 from jsonb_array_elements(p -> 'indirectBaseCategories') e where jsonb_typeof(e) <> 'string') then
      raise exception 'Base categories are direct cost categories, each once.' using errcode = '22023', hint = 'indirect_base';
    end if;
    v_base := array(select jsonb_array_elements_text(p -> 'indirectBaseCategories'));
    if not v_base <@ array['personnel', 'fringe', 'travel', 'equipment', 'supplies', 'contractual', 'construction', 'other_direct']
       or cardinality(v_base) <> (select count(distinct x) from unnest(v_base) x) then
      raise exception 'Base categories are direct cost categories, each once.' using errcode = '22023', hint = 'indirect_base';
    end if;
  end if;
  if v_key is not null then
    perform private.grant_plan_refs_require(v_b.input_id, array[v_key]); -- GR117
    select r.* into v_ref from public.grant_writer_refs r where r.input_id = v_b.input_id and r.ref_key = v_key;
    if p ->> 'basisKind' = 'fact' and v_ref.kind <> 'fact' then
      raise exception 'A fact basis is a confirmed client fact.' using errcode = '22023', hint = 'basis_fact';
    end if;
    if p ->> 'basisKind' = 'quote' and (v_ref.kind not in ('item', 'requirement', 'section') or v_ref.usable_for <> 'fact') then
      raise exception 'A quote basis is a rate or amount the funder states.' using errcode = '22023', hint = 'basis_quote';
    end if;
  end if;
  perform private.grant_writer_banned_refuse(array[p ->> 'description', v_unit, p ->> 'justification']);
  -- review M8: the page reads the totals as JavaScript numbers, exact up to 2^53 - 1
  if coalesce((select sum(l.amount_cents) from public.grant_budget_lines l where l.budget_id = v_b.id and l.id is distinct from v_id), 0)
     + coalesce((v_q * v_u + 50) / 100, 0) > 9007199254740991 then
    raise exception 'This line takes the budget past 9,007,199,254,740,991 cents.' using errcode = '22023', hint = 'total_max';
  end if;

  if v_id is not null then
    select l.* into v_old from public.grant_budget_lines l where l.id = v_id and l.budget_id = v_b.id for update;
    if not found then
      raise exception 'Choose a line of this budget.' using errcode = '22023', hint = 'line';
    end if;
    -- review M7: a line changed since its page read it is not overwritten
    begin
      v_read := case when jsonb_typeof(p -> 'updatedAt') = 'string' then (p ->> 'updatedAt')::timestamptz end;
    exception when others then
      v_read := null;
    end;
    if v_read is null then
      raise exception 'Name when the page read this line.' using errcode = '22023', hint = 'updated_at';
    end if;
    if v_old.updated_at <> v_read then
      raise exception 'This line changed while you were editing. Open the budget again.' using errcode = '40001';
    end if;
    update public.grant_budget_lines l
    set position = coalesce(v_pos, v_old.position), period = v_period, category = p ->> 'category', description = btrim(p ->> 'description'),
        quantity_unit = v_unit, quantity_hundredths = v_q, unit_cost_cents = v_u, funding_source = p ->> 'fundingSource', basis_kind = p ->> 'basisKind',
        basis_ref_key = v_key, indirect_base_categories = v_base, indirect_rate_bp = v_rate, justification = nullif(btrim(p ->> 'justification'), ''),
        author_kind = 'staff', run_id = null
    where l.id = v_id
    returning l.* into v_new;
  else
    if (select count(*) from public.grant_budget_lines l where l.budget_id = v_b.id) >= 500 then
      raise exception 'A budget has at most 500 lines.' using errcode = '22023', hint = 'lines_max';
    end if;
    insert into public.grant_budget_lines (client_id, workspace_id, budget_id, position, period, category, description, quantity_unit, quantity_hundredths,
                                           unit_cost_cents, funding_source, basis_kind, basis_ref_key, indirect_base_categories, indirect_rate_bp, justification,
                                           created_by)
    values (v_b.client_id, v_b.workspace_id, v_b.id,
            coalesce(v_pos, least((select coalesce(max(l.position), 0) + 1 from public.grant_budget_lines l where l.budget_id = v_b.id), 500)),
            v_period, p ->> 'category', btrim(p ->> 'description'), v_unit, v_q, v_u, p ->> 'fundingSource', p ->> 'basisKind', v_key, v_base, v_rate,
            nullif(btrim(p ->> 'justification'), ''), v_me)
    returning * into v_new;
  end if;
  update public.grant_budgets b set status = 'draft', confirmed_by = null, confirmed_at = null where b.id = v_b.id and b.status = 'confirmed';
  perform private.audit((select c.agency_id from public.clients c where c.id = v_b.client_id), v_b.client_id, 'grant_budget.line_save',
    'grant_budget_line', v_new.id::text,
    case when v_old.id is null then null else jsonb_build_object('amount_cents', v_old.amount_cents, 'basis_kind', v_old.basis_kind) end,
    jsonb_build_object('budget_id', v_b.id, 'period', v_new.period, 'category', v_new.category, 'funding_source', v_new.funding_source,
                       'amount_cents', v_new.amount_cents, 'basis_kind', v_new.basis_kind, 'basis_ref_key', v_new.basis_ref_key, 'status_before', v_b.status), v_me);
  return v_new.id;
end;
$$;
revoke execute on function public.grant_budget_line_save(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_budget_line_save(bigint, jsonb) to authenticated;

-- The model's proposed lines of a budget (spec §12.1), saved by the build_budget job after its post-check (checkProposal,
-- src/lib/grants/writer/budget/prompt.ts). p_lines: 1 to 60 lines, each exactly {category, period, description, quantityUnit,
-- justification, amountFrom, links}: amountFrom is "client_to_provide" or exactly {factKey}, links at most 10 {sectionId, sentenceId}. No
-- line carries an amount or a quantity (ruling T15-a: people enter every number). The AI gate is asked first
-- (private.grant_ai_drafting_require: GR043, GR046), so a rule recorded after the request still binds. GR101 when the proposal's input was
-- replaced by newer research or the budget is on other research; 22023 off drafting or outside the platform, for lines in another form (a
-- key that is not one of the seven, a period the budget does not have, words out of bounds or holding a money amount), a factKey that is a
-- ref but not a client fact, or a run that is not an answered budget run of this proposal or already holds lines; GR117 for a factKey that
-- is not a ref of the budget's input; GR044 for a promise, odds or AI-tool word; 40001 for a budget that is no longer current or has lines
-- (it changed while the job ran). Then each line, author_kind model, its run, created_by the person who asked: the first line naming a
-- matching_funds fact whose value is a whole number of cents from 0 to 1,000,000,000 is a cost-share line of quantity 1 (100 hundredths) at
-- that many cents, basis fact; every other line is a request for the client to provide, with no quantity. A link is kept only for a
-- sentence of the current text of a section of this proposal. The request is over and the person who asked is told. Returns how many lines
-- it saved. P0002 for a budget that is gone.
create or replace function public.grant_budget_proposal_save(p_budget_id bigint, p_lines jsonb, p_run_id bigint) returns int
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

  -- the form: no amount or quantity of any kind, and every field as the answer schema has it
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 60
     or exists (select 1 from jsonb_array_elements(p_lines) e
                where case when jsonb_typeof(e) <> 'object' then true
                           else array(select k from jsonb_object_keys(e) k order by k collate "C")
                                  <> array['amountFrom', 'category', 'description', 'justification', 'links', 'period', 'quantityUnit']
                                or jsonb_typeof(e -> 'category') <> 'string'
                                or e ->> 'category' not in ('personnel', 'fringe', 'travel', 'equipment', 'supplies', 'contractual', 'construction',
                                                            'other_direct', 'indirect')
                                -- each cast only after its form is known (a case fixes the order the or chain leaves open)
                                or case when jsonb_typeof(e -> 'period') = 'number' and (e ->> 'period') ~ '^[0-9]{1,2}$'
                                        then (e ->> 'period')::int not between 1 and v_b.periods else true end
                                or jsonb_typeof(e -> 'description') <> 'string' or char_length(btrim(e ->> 'description')) not between 1 and 300
                                or case jsonb_typeof(e -> 'quantityUnit') when 'null' then false
                                        when 'string' then char_length(btrim(e ->> 'quantityUnit')) not between 1 and 100 else true end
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
                                -- a money amount in the words: the model writes none (checkProposal drops such a line first, with the same pattern,
                                -- MONEY_IN_WORDS in prompt.ts)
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
  -- the cents a line takes from its fact: a matching_funds fact of the input's packet with a whole value a unit cost can hold, first line
  -- only; review M3: the cast only once the value's form is known, so any other value is not copied rather than failing the save
  priced as (
    select x.*, (select case when jsonb_typeof(f -> 'value') = 'number' and (f ->> 'value') ~ '^[0-9]{1,10}$'
                             then case when (f ->> 'value')::bigint <= 1000000000 then (f ->> 'value')::bigint end end
                 from public.grant_writer_inputs i, jsonb_array_elements(coalesce(i.packet #> '{packet,client,facts}', '[]')) f
                 where i.id = v_b.input_id and x.nth = 1 and 'fact:' || (f ->> 'id') = x.fact_key and f ->> 'fieldKey' = 'matching_funds'
                 limit 1) as cents
    from proposed x
  ),
  saved as (
    insert into public.grant_budget_lines (client_id, workspace_id, budget_id, position, period, category, description, quantity_unit, quantity_hundredths,
                                           unit_cost_cents, funding_source, basis_kind, basis_ref_key, justification, author_kind, run_id, created_by)
    select v_b.client_id, v_b.workspace_id, v_b.id, x.n, (x.v ->> 'period')::int, x.v ->> 'category', btrim(x.v ->> 'description'),
           nullif(btrim(x.v ->> 'quantityUnit'), ''),
           case when x.cents is not null then 100 end,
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
