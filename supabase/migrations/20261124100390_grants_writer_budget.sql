-- Grant writer Phase 4 Task 14 (spec §5.3, §12; ruling T9-a): the budget, in integer cents.
--  * grant_budgets: a proposal's budgets, numbered, exactly one current; 1 to 10 periods; draft or confirmed. Totals are never stored.
--  * grant_budget_lines: amount_cents is generated, (quantity_hundredths * unit_cost_cents + 50) / 100 in bigint (half up, never a float);
--    lineAmountCents (src/lib/grants/writer/budget/lines.ts) is its twin. A fact or quote basis is a ref of the budget's input (GR117): a
--    fact basis a client fact, a quote a rule the funder states. Indirect fields only on an indirect line.
--  * grant_budget_links: which narrative sentence explains a line (spec §12.4).
--  * grant_budget_totals: the sums per budget, period, category and funding source, read as the caller (the lines' row-level security).
--  * T9-a: grant_section_cites.budget_line_id gets its key to grant_budget_lines and loses its null check; a removed line takes its cites
--    by the key's cascade (T9-b: cascades may delete; no role changes or deletes a cite directly).
--  * Writers (members who reach the workspace, audited; T6-d: only while the application is at drafting, never for one prepared outside
--    the platform): grant_budget_new, grant_budget_line_save, grant_budget_line_remove, grant_budget_link_set and grant_budget_confirm
--    (GR107, GR108; a line no sentence explains needs a note). Any change to a line or its links returns a confirmed budget to draft. Only
--    the current budget changes, and only on the proposal's research (GR101: new research needs a new budget). Staff text calls no AI gate.
--  * Fix round 1 (edited in place; nothing has merged this migration): every form refusal (22023) carries a hint naming its field or rule,
--    which grant-budget.ts turns into words (review M4, src/lib/grants/writer/budget/refusals.ts); a line replaced whole names the
--    updated_at its page read and a stale save is refused (40001, review M7); a budget's total stays at most 2^53 - 1 cents, so it is exact
--    as a JavaScript number (review M8).

-- ---------------------------------------------------------------- the tables

create table public.grant_budgets (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  proposal_id bigint not null,
  version_no int not null check (version_no >= 1), -- per proposal
  input_id bigint not null, -- the research its fact and quote bases are refs of
  periods int not null check (periods between 1 and 10), -- BUDGET_PERIODS_MAX; usually years
  status text not null default 'draft' check (status in ('draft', 'confirmed')),
  confirmed_by uuid, -- no foreign key: the record outlives the account
  confirmed_at timestamptz,
  unlinked_notes jsonb not null default '[]' check (jsonb_typeof(unlinked_notes) = 'array'), -- [{lineId, note}]: explained in the budget justification only
  current boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_budgets_proposal_id_version_no_key unique (proposal_id, version_no),
  constraint grant_budgets_workspace_id_id_key unique (workspace_id, id),
  constraint grant_budgets_confirmed_check check ((status = 'confirmed') = (confirmed_at is not null) and (confirmed_by is null or confirmed_at is not null)),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, proposal_id) references public.grant_proposals (workspace_id, id) on delete cascade,
  foreign key (workspace_id, input_id) references public.grant_writer_inputs (workspace_id, id)
);
create index grant_budgets_client_workspace_idx on public.grant_budgets (client_id, workspace_id);
create index grant_budgets_workspace_proposal_idx on public.grant_budgets (workspace_id, proposal_id);
create index grant_budgets_workspace_input_idx on public.grant_budgets (workspace_id, input_id);
create unique index grant_budgets_current_idx on public.grant_budgets (proposal_id) where current;

create table public.grant_budget_lines (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  budget_id bigint not null,
  position int not null check (position between 1 and 500), -- BUDGET_LINES_MAX
  period int not null check (period between 1 and 10), -- and at most its budget's periods (grant_budget_line_save)
  category text not null check (category in ('personnel', 'fringe', 'travel', 'equipment', 'supplies', 'contractual', 'construction', 'other_direct', 'indirect')),
  description text not null check (char_length(btrim(description)) between 1 and 300), -- LINE_DESCRIPTION_MAX
  -- the limits keep the product inside bigint and an amount (at most 10^15 cents) inside a JavaScript safe integer
  quantity_hundredths bigint check (quantity_hundredths between 0 and 100000000), -- 2.5 trips is 250, 25% effort is 25
  unit_cost_cents bigint check (unit_cost_cents between 0 and 1000000000),
  amount_cents bigint generated always as ((quantity_hundredths * unit_cost_cents + 50) / 100) stored, -- half up; null until both are known
  funding_source text not null check (funding_source in ('request', 'cost_share')),
  basis_kind text not null check (basis_kind in ('fact', 'quote', 'staff_entry', 'client_to_provide')),
  basis_ref_key text,
  indirect_base_categories text[],
  indirect_rate_bp int check (indirect_rate_bp between 0 and 100000), -- basis points
  justification text check (char_length(justification) between 1 and 1000), -- LINE_JUSTIFICATION_MAX
  author_kind text not null default 'staff' check (author_kind in ('model', 'staff')),
  run_id bigint, -- the model run that proposed it (Task 15)
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_budget_lines_workspace_id_id_key unique (workspace_id, id),
  constraint grant_budget_lines_basis_check check ((basis_kind in ('fact', 'quote')) = (basis_ref_key is not null)),
  constraint grant_budget_lines_indirect_check check (category = 'indirect' or (indirect_base_categories is null and indirect_rate_bp is null)),
  constraint grant_budget_lines_base_check check (indirect_base_categories <@ array['personnel', 'fringe', 'travel', 'equipment', 'supplies', 'contractual',
                                                                                   'construction', 'other_direct']
                                                  and array_position(indirect_base_categories, null) is null),
  constraint grant_budget_lines_author_check check ((author_kind = 'model') = (run_id is not null)),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, budget_id) references public.grant_budgets (workspace_id, id) on delete cascade,
  foreign key (workspace_id, run_id) references public.grant_writing_runs (workspace_id, id)
);
create index grant_budget_lines_client_workspace_idx on public.grant_budget_lines (client_id, workspace_id);
create index grant_budget_lines_budget_workspace_idx on public.grant_budget_lines (budget_id, workspace_id); -- the writers read a budget's lines
create index grant_budget_lines_workspace_run_idx on public.grant_budget_lines (workspace_id, run_id);

create table public.grant_budget_links (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  line_id bigint not null,
  section_id bigint not null,
  sentence_id bigint not null check (sentence_id >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_budget_links_line_id_section_id_sentence_id_key unique (line_id, section_id, sentence_id),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, line_id) references public.grant_budget_lines (workspace_id, id) on delete cascade,
  foreign key (workspace_id, section_id) references public.grant_proposal_sections (workspace_id, id) on delete cascade
);
create index grant_budget_links_client_workspace_idx on public.grant_budget_links (client_id, workspace_id);
create index grant_budget_links_workspace_line_idx on public.grant_budget_links (workspace_id, line_id);
create index grant_budget_links_workspace_section_idx on public.grant_budget_links (workspace_id, section_id);

create trigger set_updated_at before update on public.grant_budgets
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_budget_lines
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_budget_links
  for each row execute function private.set_updated_at();
-- staff write a line's words and the confirmation's notes
create trigger reject_sensitive_description before insert or update of description on public.grant_budget_lines
  for each row execute function private.grant_reject_sensitive('description');
create trigger reject_sensitive_justification before insert or update of justification on public.grant_budget_lines
  for each row execute function private.grant_reject_sensitive('justification');
create trigger reject_sensitive_unlinked_notes before insert or update of unlinked_notes on public.grant_budgets
  for each row execute function private.grant_reject_sensitive('unlinked_notes');

alter table public.grant_budgets enable row level security;
alter table public.grant_budget_lines enable row level security;
alter table public.grant_budget_links enable row level security;
revoke all on public.grant_budgets, public.grant_budget_lines, public.grant_budget_links from public, anon, authenticated, service_role;
grant select on public.grant_budgets, public.grant_budget_lines, public.grant_budget_links to authenticated, service_role;
create policy grant_budgets_select on public.grant_budgets for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
create policy grant_budget_lines_select on public.grant_budget_lines for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
create policy grant_budget_links_select on public.grant_budget_links for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy and no write grant: the writers below (security definer) write.

-- Spec §5.3: totals are computed from the lines, never stored. Lines with no amount yet add nothing (they are GR107's).
create view public.grant_budget_totals with (security_invoker = true) as
  select l.budget_id, l.period, l.category, l.funding_source, sum(l.amount_cents)::bigint as amount_cents
  from public.grant_budget_lines l
  where l.amount_cents is not null
  group by l.budget_id, l.period, l.category, l.funding_source;
revoke all on public.grant_budget_totals from public, anon, authenticated, service_role;
grant select on public.grant_budget_totals to authenticated, service_role;

-- T9-a: a sentence may cite a line of the budget
alter table public.grant_section_cites
  drop constraint grant_section_cites_budget_line_id_check,
  add constraint grant_section_cites_budget_line_fkey foreign key (workspace_id, budget_line_id)
    references public.grant_budget_lines (workspace_id, id) on delete cascade;
create index grant_section_cites_workspace_budget_line_idx on public.grant_section_cites (workspace_id, budget_line_id);

-- ---------------------------------------------------------------- helpers

-- p as a whole number from 0 to p_max; null for a missing or null value; 22023 for anything else (a fraction, a sign, a string), its hint
-- the field p_field.
create function private.grant_budget_int(p jsonb, p_max bigint, p_field text) returns bigint
language plpgsql immutable set search_path = ''
as $$
begin
  if p is null or jsonb_typeof(p) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p) <> 'number' or p::text !~ '^[0-9]{1,18}$' or p::text::numeric > p_max then
    raise exception 'This budget line is not in the expected form.' using errcode = '22023', hint = p_field;
  end if;
  return p::text::bigint;
end;
$$;

-- The budget a writer changes, locked after its proposal: 42501 for one the caller does not reach; 22023 off drafting or outside the
-- platform (private.grant_plan_proposal) and for a budget that is not the proposal's current one; GR101 for a budget on research the
-- proposal has moved off (new research needs a new budget).
create function private.grant_budget_open(p_budget_id bigint) returns public.grant_budgets
language plpgsql security definer set search_path = ''
as $$
declare
  v public.grant_budgets;
  v_p public.grant_proposals;
begin
  select b.* into v from public.grant_budgets b where b.id = p_budget_id and b.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'budget not found' using errcode = '42501';
  end if;
  v_p := private.grant_plan_proposal(v.proposal_id); -- reach, drafting and the platform's track; the proposal locked first, as the other writers
  select b.* into v from public.grant_budgets b where b.id = p_budget_id for update;
  if not v.current then
    raise exception 'Only the current budget can change. Open the budget again.' using errcode = '22023', hint = 'not_current';
  end if;
  if v.input_id <> v_p.input_id then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101';
  end if;
  return v;
end;
$$;

revoke execute on function private.grant_budget_int(jsonb, bigint, text), private.grant_budget_open(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the writers

-- Starts a budget of p_periods (1 to 10) periods on the proposal's research: the proposal's current budget, numbered on from its last;
-- the one before stays as it was, no longer current. Returns its id. 42501 for a proposal the caller does not reach; 22023 off drafting
-- or outside the platform, or for another number of periods. Audited.
create function public.grant_budget_new(p_proposal_id bigint, p_periods int) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals := private.grant_plan_proposal(p_proposal_id);
  v_old bigint;
  v_no int;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  if p_periods is null or p_periods not between 1 and 10 then
    raise exception 'A budget has 1 to 10 periods.' using errcode = '22023', hint = 'periods';
  end if;
  update public.grant_budgets b set current = false where b.proposal_id = v_p.id and b.current returning b.id into v_old;
  select coalesce(max(b.version_no), 0) + 1 into v_no from public.grant_budgets b where b.proposal_id = v_p.id;
  insert into public.grant_budgets (client_id, workspace_id, proposal_id, version_no, input_id, periods, created_by)
  values (v_p.client_id, v_p.workspace_id, v_p.id, v_no, v_p.input_id, p_periods, v_me)
  returning id into v_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_budget.new', 'grant_budget',
    v_id::text, jsonb_build_object('budget_id', v_old),
    jsonb_build_object('proposal_id', v_p.id, 'version_no', v_no, 'periods', p_periods, 'input_id', v_p.input_id), v_me);
  return v_id;
end;
$$;

-- Saves one line of the current budget: a new line, or (p.id) a line of this budget replaced whole, with p.updatedAt its updated_at as the
-- page read it. p holds period, category, description, fundingSource and basisKind, and optionally position, quantityHundredths,
-- unitCostCents, basisRefKey (required for a fact or quote basis, else none), indirectBaseCategories and indirectRateBp (an indirect line
-- only) and justification; never an amount (it is worked out). The line is staff's from then on. Returns its id. 42501 for a budget the
-- caller does not reach; 22023 as private.grant_budget_open, and with its hint: form (unknown keys, types or values), id, position, period
-- (or a period past the budget's), quantityHundredths, unitCostCents, indirectRateBp, description, justification, basis_ref (a key a fact
-- or quote needs and no other basis takes), basis_fact (not a client fact), basis_quote (not a rule the funder states), indirect_only,
-- indirect_base, line (a line of another budget), updated_at, lines_max (a 501st line), total_max (the budget's total past 2^53 - 1
-- cents); 40001 for a line that changed since its page read it; GR117 for a basis that is not a ref of the budget's research; GR101 as
-- private.grant_budget_open; GR044 for a promise, odds or AI-tool word. Returns a confirmed budget to draft. Audited.
create function public.grant_budget_line_save(p_budget_id bigint, p jsonb) returns bigint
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
  v_ref public.grant_writer_refs;
  v_read timestamptz;
  v_new public.grant_budget_lines;
  v_me uuid := (select auth.uid());
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'This budget line is not in the expected form.' using errcode = '22023', hint = 'form';
  end if;
  if exists (select 1 from jsonb_object_keys(p) k
                where k not in ('id', 'position', 'period', 'category', 'description', 'quantityHundredths', 'unitCostCents', 'fundingSource',
                                'basisKind', 'basisRefKey', 'indirectBaseCategories', 'indirectRateBp', 'justification', 'updatedAt'))
     or jsonb_typeof(p -> 'category') is distinct from 'string' or jsonb_typeof(p -> 'description') is distinct from 'string'
     or jsonb_typeof(p -> 'fundingSource') is distinct from 'string' or jsonb_typeof(p -> 'basisKind') is distinct from 'string'
     or coalesce(jsonb_typeof(p -> 'basisRefKey'), 'null') not in ('null', 'string')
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
  perform private.grant_writer_banned_refuse(array[p ->> 'description', p ->> 'justification']);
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
        quantity_hundredths = v_q, unit_cost_cents = v_u, funding_source = p ->> 'fundingSource', basis_kind = p ->> 'basisKind', basis_ref_key = v_key,
        indirect_base_categories = v_base, indirect_rate_bp = v_rate, justification = nullif(btrim(p ->> 'justification'), ''), author_kind = 'staff',
        run_id = null
    where l.id = v_id
    returning l.* into v_new;
  else
    if (select count(*) from public.grant_budget_lines l where l.budget_id = v_b.id) >= 500 then
      raise exception 'A budget has at most 500 lines.' using errcode = '22023', hint = 'lines_max';
    end if;
    insert into public.grant_budget_lines (client_id, workspace_id, budget_id, position, period, category, description, quantity_hundredths, unit_cost_cents,
                                           funding_source, basis_kind, basis_ref_key, indirect_base_categories, indirect_rate_bp, justification, created_by)
    values (v_b.client_id, v_b.workspace_id, v_b.id,
            coalesce(v_pos, least((select coalesce(max(l.position), 0) + 1 from public.grant_budget_lines l where l.budget_id = v_b.id), 500)),
            v_period, p ->> 'category', btrim(p ->> 'description'), v_q, v_u, p ->> 'fundingSource', p ->> 'basisKind', v_key, v_base, v_rate,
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

-- Removes a line of the current budget, with its links (and any cite of it, by the key's cascade). 42501 for a line the caller does not
-- reach; 22023 and GR101 as private.grant_budget_open. Returns a confirmed budget to draft. Audited.
create function public.grant_budget_line_remove(p_line_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_l public.grant_budget_lines;
  v_b public.grant_budgets;
  v_me uuid := (select auth.uid());
begin
  select l.* into v_l from public.grant_budget_lines l where l.id = p_line_id and l.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'budget line not found' using errcode = '42501';
  end if;
  v_b := private.grant_budget_open(v_l.budget_id);
  delete from public.grant_budget_lines l where l.id = v_l.id;
  update public.grant_budgets b set status = 'draft', confirmed_by = null, confirmed_at = null where b.id = v_b.id and b.status = 'confirmed';
  perform private.audit((select c.agency_id from public.clients c where c.id = v_b.client_id), v_b.client_id, 'grant_budget.line_remove',
    'grant_budget_line', v_l.id::text,
    jsonb_build_object('budget_id', v_b.id, 'category', v_l.category, 'amount_cents', v_l.amount_cents, 'basis_kind', v_l.basis_kind), null, v_me);
end;
$$;

-- Sets which narrative sentences explain a line (spec §12.4): p_links, at most 50 distinct {sectionId, sentenceId}, each a sentence of the
-- current text of a section of the budget's proposal, replaces the line's links ([] removes them). 42501 for a line the caller does not
-- reach; 22023 as private.grant_budget_open, with hint links for another form, link_sentence for another section or sentence; GR101 as
-- private.grant_budget_open. Returns a confirmed budget to draft. Audited.
create function public.grant_budget_link_set(p_line_id bigint, p_links jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_l public.grant_budget_lines;
  v_b public.grant_budgets;
  v_before int;
  v_me uuid := (select auth.uid());
begin
  select l.* into v_l from public.grant_budget_lines l where l.id = p_line_id and l.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'budget line not found' using errcode = '42501';
  end if;
  v_b := private.grant_budget_open(v_l.budget_id);
  if jsonb_typeof(p_links) is distinct from 'array' or jsonb_array_length(p_links) > 50
     or exists (select 1 from jsonb_array_elements(p_links) e
                where case when jsonb_typeof(e) <> 'object' then true
                           else array(select k from jsonb_object_keys(e) k order by k collate "C") <> array['sectionId', 'sentenceId']
                                or jsonb_typeof(e -> 'sectionId') <> 'number' or jsonb_typeof(e -> 'sentenceId') <> 'number'
                                or (e ->> 'sectionId') !~ '^[0-9]{1,18}$' or (e ->> 'sentenceId') !~ '^[0-9]{1,15}$' end)
     or (select count(*) <> count(distinct e) from jsonb_array_elements(p_links) e) then
    raise exception 'These links are not in the expected form.' using errcode = '22023', hint = 'links';
  end if;
  if exists (select 1 from jsonb_array_elements(p_links) e
             where not exists (select 1 from public.grant_proposal_sections s join public.grant_section_versions v on v.id = s.current_version_id
                               where s.id = (e ->> 'sectionId')::bigint and s.proposal_id = v_b.proposal_id
                                 and exists (select 1 from jsonb_path_query(v.body, '$.paragraphs[*].sentences[*].id') i where i = e -> 'sentenceId'))) then
    raise exception 'Link a sentence of this application''s current text.' using errcode = '22023', hint = 'link_sentence';
  end if;
  delete from public.grant_budget_links k where k.line_id = v_l.id;
  get diagnostics v_before = row_count;
  insert into public.grant_budget_links (client_id, workspace_id, line_id, section_id, sentence_id)
  select v_l.client_id, v_l.workspace_id, v_l.id, (e ->> 'sectionId')::bigint, (e ->> 'sentenceId')::bigint from jsonb_array_elements(p_links) e;
  update public.grant_budgets b set status = 'draft', confirmed_by = null, confirmed_at = null where b.id = v_b.id and b.status = 'confirmed';
  perform private.audit((select c.agency_id from public.clients c where c.id = v_b.client_id), v_b.client_id, 'grant_budget.link_set',
    'grant_budget_line', v_l.id::text, jsonb_build_object('links', v_before),
    jsonb_build_object('budget_id', v_b.id, 'links', jsonb_array_length(p_links)), v_me);
end;
$$;

-- Confirms the current budget (spec §12.5): refused (GR107) while a line has no amount or is for the client to provide, and (GR108) while
-- the total request is under the award floor or over the ceiling the budget's research states (not checked where neither is stated).
-- A line no sentence of its section's current text explains needs a note (p_unlinked_notes: [{lineId, note}], a note of 10 to 1,000
-- characters for exactly those lines): "explained in the budget justification only". The workspace's staff are told. 42501, 22023 and
-- GR101 as private.grant_budget_open; 22023 with hint no_line for a budget with no line, notes for notes in another form, note_missing
-- for a missing note or a note on an explained line; GR044 for a promise, odds or AI-tool word. Audited.
create function public.grant_budget_confirm(p_budget_id bigint, p_unlinked_notes jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_b public.grant_budgets := private.grant_budget_open(p_budget_id);
  v_notes jsonb := coalesce(p_unlinked_notes, '[]');
  v_request bigint;
  v_floor bigint;
  v_ceiling bigint;
  v_unlinked bigint[];
  v_app bigint;
  v_title text;
  v_me uuid := (select auth.uid());
begin
  if not exists (select 1 from public.grant_budget_lines l where l.budget_id = v_b.id) then
    raise exception 'Add a line before confirming the budget.' using errcode = '22023', hint = 'no_line';
  end if;
  if exists (select 1 from public.grant_budget_lines l where l.budget_id = v_b.id and (l.amount_cents is null or l.basis_kind = 'client_to_provide')) then
    raise exception 'Every budget line needs an amount and where the amount comes from.' using errcode = 'GR107';
  end if;
  select coalesce(sum(l.amount_cents) filter (where l.funding_source = 'request'), 0) into v_request
  from public.grant_budget_lines l where l.budget_id = v_b.id;
  select (i.packet #>> '{opportunity,awardFloorCents}')::bigint, (i.packet #>> '{opportunity,awardCeilingCents}')::bigint into v_floor, v_ceiling
  from public.grant_writer_inputs i where i.id = v_b.input_id;
  if v_request < v_floor or v_request > v_ceiling then
    raise exception 'The budget total is outside the award range the funder states.' using errcode = 'GR108';
  end if;

  v_unlinked := array(
    select l.id from public.grant_budget_lines l
    where l.budget_id = v_b.id
      and not exists (select 1 from public.grant_budget_links k
                      join public.grant_proposal_sections s on s.id = k.section_id
                      join public.grant_section_versions v on v.id = s.current_version_id
                      where k.line_id = l.id
                        and exists (select 1 from jsonb_path_query(v.body, '$.paragraphs[*].sentences[*].id') i where i = to_jsonb(k.sentence_id))));
  if jsonb_typeof(v_notes) <> 'array' or jsonb_array_length(v_notes) > 500
     or exists (select 1 from jsonb_array_elements(v_notes) e
                where case when jsonb_typeof(e) <> 'object' then true
                           else array(select k from jsonb_object_keys(e) k order by k collate "C") <> array['lineId', 'note']
                                or jsonb_typeof(e -> 'lineId') <> 'number' or jsonb_typeof(e -> 'note') <> 'string'
                                or (e ->> 'lineId') !~ '^[0-9]{1,18}$' or char_length(btrim(e ->> 'note')) not between 10 and 1000 end)
     or (select count(*) <> count(distinct e -> 'lineId') from jsonb_array_elements(v_notes) e) then
    raise exception 'These notes are not in the expected form.' using errcode = '22023', hint = 'notes';
  end if;
  if exists (select 1 from jsonb_array_elements(v_notes) e where not (e ->> 'lineId')::bigint = any (v_unlinked))
     or exists (select 1 from unnest(v_unlinked) u where not exists (select 1 from jsonb_array_elements(v_notes) e where (e ->> 'lineId')::bigint = u)) then
    raise exception 'Each line the narrative does not explain needs a note saying the budget justification explains it.' using errcode = '22023',
      hint = 'note_missing';
  end if;
  perform private.grant_writer_banned_refuse(array(select e ->> 'note' from jsonb_array_elements(v_notes) e));

  update public.grant_budgets b
  set status = 'confirmed', confirmed_by = v_me, confirmed_at = now(),
      unlinked_notes = (select coalesce(jsonb_agg(jsonb_build_object('lineId', (e ->> 'lineId')::bigint, 'note', btrim(e ->> 'note'))
                                                  order by (e ->> 'lineId')::bigint), '[]')
                        from jsonb_array_elements(v_notes) e)
  where b.id = v_b.id;

  select p.application_id, o.title into v_app, v_title
  from public.grant_proposals p join public.grant_applications a on a.id = p.application_id join public.grant_opportunities o on o.id = a.opportunity_id
  where p.id = v_b.proposal_id;
  perform private.grant_notify(v_b.client_id,
    coalesce(nullif(private.grant_workspace_audience(v_b.workspace_id), '{}'), private.grant_admins(v_b.client_id)),
    'The budget for ' || left(v_title, 200) || ' is confirmed.',
    '/clients/' || v_b.client_id || '/grants/applications/' || v_app || '/writing',
    'grant_budget_confirm:' || v_b.id);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_b.client_id), v_b.client_id, 'grant_budget.confirm', 'grant_budget',
    v_b.id::text, jsonb_build_object('status', v_b.status),
    jsonb_build_object('status', 'confirmed', 'request_cents', v_request, 'unlinked', cardinality(v_unlinked)), v_me);
end;
$$;

revoke execute on function public.grant_budget_new(bigint, int), public.grant_budget_line_save(bigint, jsonb), public.grant_budget_line_remove(bigint),
  public.grant_budget_link_set(bigint, jsonb), public.grant_budget_confirm(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_budget_new(bigint, int), public.grant_budget_line_save(bigint, jsonb), public.grant_budget_line_remove(bigint),
  public.grant_budget_link_set(bigint, jsonb), public.grant_budget_confirm(bigint, jsonb) to authenticated;
