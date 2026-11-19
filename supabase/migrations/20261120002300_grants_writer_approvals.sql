-- Grant writer Phase 4 Task 23 (spec §5.5, §16.1, §16.4, §16.5; contract §8.1, §12 C-1; rulings T10-c, T12-d, T14-b, T14-c, T22-a; Task 4
-- M1 to M4): sign-offs, the professional points and every guard of the writing stage moves.
--  * grant_writer_signoffs: who signed off what, bound to the text and budget it was given on (versions_hash; budget_id plus the budget's
--    confirmed_at, T14-c). A sign-off counts only while all three equal the proposal's current ones, so any edit or re-confirmation after it
--    voids it on its own; it is never changed or deleted. client_release_approved is live data only (a trigger: the database owner too).
--  * private.grant_writer_points: professionalPoints' twin (src/lib/grants/writer/approve/points.ts), the same keys in the same order;
--    private.grant_writer_hand_checks: every "Check by hand" key (the plan's plan:<refKey>, and exportHandChecks' format:item:<id> and
--    pages:<sectionId>, src/lib/grants/writer/export/checklist.ts).
--  * grant_writer_signoff_add (members who reach the workspace, audited): professional_reviewed and hand_checks_done by staff;
--    professional_waived by an owner or admin only (GR113), acknowledging every point (GR112). internal_review_passed and
--    client_release_approved are written by the release only.
--  * grant_writing_stage_move (re-created; the newest definition was 20261120000400's): the only way between Phase 4's stages (C-1):
--    drafting -> internal_review (assigned staff), internal_review -> client_review, the release (owner or admin), and back to drafting
--    from internal_review or client_review (assigned staff, a note). Every other target or stage is refused, each in its own words (M1).
--    The release records internal_review_passed and client_release_approved; each move writes its event, its audit row and its notice.
--  * grant_export_create (re-created; the newest definition was 20261120002200's): a client package needs every release check and names the
--    sign-offs that count (T22-a); its versions and budget are the current ones (GR111).
--  * Fix round 1 (edited in place; nothing has merged this migration): grant_exports.consumed_at and the move's p_export_id (T23-a: only
--    the package the release just made, once); grant_budget_lines.ai_derived, set by grant_budget_proposal_save (re-created, full body,
--    as 20261120001510) and kept by every later save (T23-b), and listed by GR114; GR046 keeps its words at the release (M4); GR101 hint
--    ai_rule when the funder's rule or its disclosure wording is not the one the research froze (T23-c).

-- ---------------------------------------------------------------- the table

create table public.grant_writer_signoffs (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  proposal_id bigint not null,
  kind text not null check (kind in ('internal_review_passed', 'professional_reviewed', 'professional_waived', 'hand_checks_done', 'client_release_approved')),
  person_name text not null check (char_length(btrim(person_name)) between 1 and 200),
  person_role text not null check (char_length(btrim(person_role)) between 1 and 200), -- the reviewer's credential, or the owner's role
  covers jsonb not null default '[]' check (jsonb_typeof(covers) = 'array'), -- the point keys or hand-check keys it covers
  versions_hash text not null check (versions_hash ~ '^[0-9a-f]{64}$'), -- private.grant_versions_hash of the current versions when given
  budget_id bigint, -- the current budget when given (none: the proposal had none)
  budget_confirmed_at timestamptz, -- that budget's confirmation when given (T14-c)
  note text not null check (char_length(btrim(note)) between 10 and 1000),
  recorded_by uuid, -- no foreign key: the record outlives the account
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_writer_signoffs_workspace_id_id_key unique (workspace_id, id),
  constraint grant_writer_signoffs_budget_check check (budget_id is not null or budget_confirmed_at is null),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, proposal_id) references public.grant_proposals (workspace_id, id) on delete cascade,
  foreign key (workspace_id, budget_id) references public.grant_budgets (workspace_id, id) on delete cascade
);
create index grant_writer_signoffs_client_workspace_idx on public.grant_writer_signoffs (client_id, workspace_id);
create index grant_writer_signoffs_workspace_proposal_idx on public.grant_writer_signoffs (workspace_id, proposal_id);
create index grant_writer_signoffs_workspace_budget_idx on public.grant_writer_signoffs (workspace_id, budget_id);

create trigger set_updated_at before update on public.grant_writer_signoffs
  for each row execute function private.set_updated_at();
-- people write the name, the role and the note
create trigger reject_sensitive_person_name before insert or update of person_name on public.grant_writer_signoffs
  for each row execute function private.grant_reject_sensitive('person_name');
create trigger reject_sensitive_person_role before insert or update of person_role on public.grant_writer_signoffs
  for each row execute function private.grant_reject_sensitive('person_role');
create trigger reject_sensitive_note before insert or update of note on public.grant_writer_signoffs
  for each row execute function private.grant_reject_sensitive('note');

-- spec §6.3: test data never gets client_release_approved, whoever writes it
create function private.grant_writer_signoff_live() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.kind = 'client_release_approved' and exists (select 1 from public.grant_proposals p where p.id = new.proposal_id and p.data_origin <> 'live') then
    raise exception 'Test data cannot be released to the client or exported as a client package.' using errcode = 'GR102';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_writer_signoff_live() from public, anon, authenticated, service_role;
create trigger grant_writer_signoff_live before insert or update of kind, proposal_id on public.grant_writer_signoffs
  for each row execute function private.grant_writer_signoff_live();

alter table public.grant_writer_signoffs enable row level security;
revoke all on public.grant_writer_signoffs from public, anon, authenticated, service_role;
grant select on public.grant_writer_signoffs to authenticated, service_role;
create policy grant_writer_signoffs_select on public.grant_writer_signoffs for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy and no write grant: the functions below (security definer) write.

-- ---------------------------------------------------------------- fix round 1: a package is released once; AI-derived budget lines

-- ruling T23-a: the release that took a stored client package (set by grant_writing_stage_move only; no role writes the table)
alter table public.grant_exports
  add column consumed_at timestamptz,
  add constraint grant_exports_consumed_check check (consumed_at is null or grant_document_id is not null);

-- ruling T23-b: a line the model proposed stays AI-derived through a person's edits (grant_budget_line_save replaces a line whole and never
-- sets the column, so it keeps it); a line a person adds is not. A model line is always AI-derived, the database owner's write too.
alter table public.grant_budget_lines add column ai_derived boolean not null default false;
update public.grant_budget_lines set ai_derived = true where author_kind = 'model';
alter table public.grant_budget_lines add constraint grant_budget_lines_ai_derived_check check (author_kind <> 'model' or ai_derived);

-- As 20261120001510 (its comment there), and each proposed line is AI-derived (T23-b).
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
                                           unit_cost_cents, funding_source, basis_kind, basis_ref_key, justification, author_kind, run_id, created_by, ai_derived)
    select v_b.client_id, v_b.workspace_id, v_b.id, x.n, (x.v ->> 'period')::int, x.v ->> 'category', btrim(x.v ->> 'description'),
           nullif(btrim(x.v ->> 'quantityUnit'), ''),
           case when x.cents is not null then 100 end,
           x.cents,
           case when x.cents is not null then 'cost_share' else 'request' end,
           case when x.cents is not null then 'fact' else 'client_to_provide' end,
           case when x.cents is not null then x.fact_key end,
           nullif(btrim(x.v ->> 'justification'), ''), 'model', p_run_id, v_b.proposal_requested_by, true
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

-- ---------------------------------------------------------------- what a sign-off is bound to, and the points

-- The proposal's current versions' hash, its current budget and that budget's confirmation: what a sign-off is bound to.
create function private.grant_writer_binding(p_proposal_id bigint, out versions_hash text, out budget_id bigint, out budget_confirmed_at timestamptz)
language sql stable set search_path = ''
as $$
  select private.grant_versions_hash(private.grant_proposal_versions(p_proposal_id)), b.id, b.confirmed_at
  from (select 1) one left join public.grant_budgets b on b.proposal_id = p_proposal_id and b.current
$$;

-- The proposal's sign-offs that count: given on the current versions and the current budget's current confirmation.
create function private.grant_writer_signoffs_counting(p_proposal_id bigint) returns setof public.grant_writer_signoffs
language sql stable set search_path = ''
as $$
  select s.* from public.grant_writer_signoffs s, private.grant_writer_binding(p_proposal_id) b
  where s.proposal_id = p_proposal_id and s.versions_hash = b.versions_hash and s.budget_id is not distinct from b.budget_id
    and s.budget_confirmed_at is not distinct from b.budget_confirmed_at
$$;

-- Every "Check by hand" key of the proposal: each rule its plan does not apply (plan:<refKey>), each format rule of its research
-- (format:item:<id>, exportFormat), each section with a page limit (pages:<sectionId>, exportHandChecks); in that order.
create function private.grant_writer_hand_checks(p_proposal_id bigint) returns text[]
language sql stable set search_path = ''
as $$
  select array(select 'plan:' || (e.v ->> 'refKey') from jsonb_array_elements(p.plan_hand_checks) with ordinality e (v, n) order by e.n)
      || array(select 'format:item:' || (r.v ->> 'id')
               from jsonb_array_elements(coalesce(i.packet #> '{packet,requirements,submission}', '[]')) with ordinality r (v, n)
               where r.v #>> '{value,kind}' = 'format' order by r.n)
      || array(select 'pages:' || s.id from public.grant_proposal_sections s
               where s.proposal_id = p.id and s.limit_kind = 'pages' and s.limit_value is not null and s.limit_ref_key is not null order by s.position, s.id)
  from public.grant_proposals p join public.grant_writer_inputs i on i.id = p.input_id
  where p.id = p_proposal_id
$$;

-- professionalPoints' twin (spec §16.5): the keys in POINT_KEYS order. federal: the grant's funder (or an ancestor) is a federal agency, or
-- no funder is known for the grant (fail closed); ai_rule: the funder's rule now (grant_ai_drafting_scope) is not allowed; human_judgement:
-- the newest finished review round holds such a finding.
create function private.grant_writer_points(p_proposal_id bigint) returns text[]
language plpgsql stable set search_path = ''
as $$
declare
  v_p public.grant_proposals;
  v_packet jsonb;
  v_opportunity bigint;
  v_funders bigint[];
  v_budget bigint;
  v_rules text[];
  v_out text[] := '{}';
begin
  select p.* into v_p from public.grant_proposals p where p.id = p_proposal_id;
  select i.packet into v_packet from public.grant_writer_inputs i where i.id = v_p.input_id;
  select a.opportunity_id into v_opportunity from public.grant_applications a where a.id = v_p.application_id;
  v_funders := public.grant_funder_chain(public.grant_funder_of(v_opportunity));
  select b.id into v_budget from public.grant_budgets b where b.proposal_id = v_p.id and b.current;
  v_rules := array(select coalesce(r.v #>> '{value,kind}', '') from jsonb_array_elements(coalesce(v_packet #> '{packet,requirements,budgetRules}', '[]')) r (v));

  if v_budget is not null then v_out := array_append(v_out, 'budget'); end if;
  if coalesce(cardinality(v_funders), 0) = 0
     or exists (select 1 from public.grant_funders f where f.id = any (v_funders) and f.kind in ('federal_agency', 'federal_subagency')) then
    v_out := array_append(v_out, 'federal');
  end if;
  if v_packet #>> '{opportunity,costSharing}' = 'true' or exists (select 1 from unnest(v_rules) k where k ~ '(cost_share|match)') then
    v_out := array_append(v_out, 'cost_share');
  end if;
  if exists (select 1 from public.grant_budget_lines l where l.budget_id = v_budget and l.category = 'indirect')
     or exists (select 1 from unnest(v_rules) k where k ~ 'indirect') then
    v_out := array_append(v_out, 'indirect');
  end if;
  if coalesce(v_packet #>> '{opportunity,funderName}', '') ~* '\y(nih|nsf)\y|national institutes? of health|national science foundation' then
    v_out := array_append(v_out, 'nih_nsf');
  end if;
  if (select s.rule from public.grant_ai_drafting_scope(v_p.application_id) s) is distinct from 'allowed' then v_out := array_append(v_out, 'ai_rule'); end if;
  if exists (select 1 from public.grant_review_findings f
             where f.review_id = (select r.id from public.grant_reviews r where r.proposal_id = v_p.id and r.status = 'done' order by r.round_no desc limit 1)
               and f.severity = 'human_judgement') then
    v_out := array_append(v_out, 'human_judgement');
  end if;
  if cardinality(private.grant_writer_hand_checks(v_p.id)) > 0 then v_out := array_append(v_out, 'hand_checks'); end if;
  if v_packet #>> '{packet,strategy,professionalReview}' = 'waived' then v_out := array_append(v_out, 'strategy_waived'); end if;
  return v_out;
end;
$$;

revoke execute on function private.grant_writer_binding(bigint), private.grant_writer_signoffs_counting(bigint), private.grant_writer_hand_checks(bigint),
  private.grant_writer_points(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- recording a sign-off

-- Records a sign-off of the proposal's current text and budget: p is exactly {kind, personName, personRole, covers, note}. kind is
-- professional_reviewed (the points the grant professional reviewed), professional_waived (an owner or admin only, GR113, acknowledging
-- every point, GR112) or hand_checks_done (the "Check by hand" items ticked); covers names points or hand checks the proposal has now. A
-- one-person agency's owner records each with a note, and the row says who recorded it (spec §16.2). Returns its id. 42501 for a proposal
-- the caller does not reach; 22023 with hint outside (prepared outside the platform), stage (not at drafting or internal review), form,
-- kind (internal_review_passed and client_release_approved: the release's only), person, note (10 to 1,000 characters), covers; CR020 for
-- a sensitive number. Audited.
create function public.grant_writer_signoff_add(p_proposal_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals;
  v_app jsonb;
  v_kind text := p ->> 'kind';
  v_covers text[];
  v_has text[];
  v_b record;
  v_id bigint;
  v_me uuid := (select auth.uid());
begin
  select x.* into v_p from public.grant_proposals x where x.id = p_proposal_id and x.workspace_id in (select private.grant_workspace_ids()) for update;
  if not found then
    raise exception 'proposal not found' using errcode = '42501';
  end if;
  select to_jsonb(a) into v_app from public.grant_applications a where a.id = v_p.application_id;
  if v_app ->> 'prep_track' = 'outside' then
    raise exception 'This application is prepared outside the platform.' using errcode = '22023', hint = 'outside';
  end if;
  if coalesce(v_app ->> 'stage', '') not in ('drafting', 'internal_review') then
    raise exception 'Sign-offs are recorded at drafting or internal review.' using errcode = '22023', hint = 'stage';
  end if;
  if jsonb_typeof(p) is distinct from 'object'
     or array(select k from jsonb_object_keys(case jsonb_typeof(p) when 'object' then p else '{}' end) k order by k collate "C")
        <> array['covers', 'kind', 'note', 'personName', 'personRole']
     or jsonb_typeof(p -> 'kind') <> 'string' or jsonb_typeof(p -> 'personName') <> 'string' or jsonb_typeof(p -> 'personRole') <> 'string'
     or jsonb_typeof(p -> 'note') <> 'string' or jsonb_typeof(p -> 'covers') <> 'array' then
    raise exception 'This sign-off is not in the expected form.' using errcode = '22023', hint = 'form';
  end if;
  if v_kind in ('internal_review_passed', 'client_release_approved') then
    raise exception 'This sign-off is recorded by the release to the client only.' using errcode = '22023', hint = 'kind';
  end if;
  if v_kind not in ('professional_reviewed', 'professional_waived', 'hand_checks_done') then
    raise exception 'This sign-off is not in the expected form.' using errcode = '22023', hint = 'form';
  end if;
  if v_kind = 'professional_waived' and not private.is_client_admin(v_p.client_id) then
    raise exception 'Only an owner or admin can do this.' using errcode = 'GR113';
  end if;
  if char_length(btrim(p ->> 'personName')) not between 1 and 200 or char_length(btrim(p ->> 'personRole')) not between 1 and 200 then
    raise exception 'Name the person and their role, in 200 characters or fewer each.' using errcode = '22023', hint = 'person';
  end if;
  if char_length(btrim(p ->> 'note')) not between 10 and 1000 then
    raise exception 'Say what was checked, in 10 to 1,000 characters.' using errcode = '22023', hint = 'note';
  end if;
  if jsonb_array_length(p -> 'covers') not between 1 and 200
     or exists (select 1 from jsonb_array_elements(p -> 'covers') e where jsonb_typeof(e) <> 'string')
     or (select count(*) <> count(distinct e) from jsonb_array_elements(p -> 'covers') e) then
    raise exception 'Choose what this sign-off covers, each once.' using errcode = '22023', hint = 'covers';
  end if;
  v_covers := array(select e #>> '{}' from jsonb_array_elements(p -> 'covers') with ordinality x (e, n) order by x.n);
  v_has := case v_kind when 'hand_checks_done' then private.grant_writer_hand_checks(v_p.id) else private.grant_writer_points(v_p.id) end;
  if not (v_covers <@ v_has) then
    raise exception 'Choose points or items this application has now. Open the page again.' using errcode = '22023', hint = 'covers';
  end if;
  if v_kind = 'professional_waived' and not (v_has <@ v_covers) then
    raise exception 'A grant professional''s review, or an owner''s or admin''s waiver of each listed point, is needed before approval.' using errcode = 'GR112';
  end if;

  select * into v_b from private.grant_writer_binding(v_p.id);
  insert into public.grant_writer_signoffs (client_id, workspace_id, proposal_id, kind, person_name, person_role, covers, versions_hash, budget_id,
                                            budget_confirmed_at, note, recorded_by)
  values (v_p.client_id, v_p.workspace_id, v_p.id, v_kind, btrim(p ->> 'personName'), btrim(p ->> 'personRole'), to_jsonb(v_covers), v_b.versions_hash,
          v_b.budget_id, v_b.budget_confirmed_at, btrim(p ->> 'note'), v_me)
  returning id into v_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_writer_signoff.add', 'grant_writer_signoff',
    v_id::text, null, jsonb_build_object('proposal_id', v_p.id, 'kind', v_kind, 'covers', to_jsonb(v_covers), 'versions_hash', v_b.versions_hash,
                                         'budget_id', v_b.budget_id), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_writer_signoff_add(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_writer_signoff_add(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- the guards

-- drafting -> internal_review (spec §16.1), and again at the release: the plan confirmed (GR103); the research current, every section's
-- current version on it (T12-d) and the budget on it (T14-b) (GR101, hints input, sections, budget); every required section with text
-- (GR105 hint missing), no flag (GR105 hint flags), no gap (GR106), no section over its limit (GR104); a confirmed budget where the
-- proposal has one or the funder states budget rules (GR107 hints no_budget, not_confirmed), each line explained by a sentence of its
-- section's current text or by its note (T14-b; GR107 hint links). A list is in the detail: section ids, or line ids, comma-separated.
create function private.grant_writer_ready_check(p_p public.grant_proposals) returns void
language plpgsql set search_path = ''
as $$
declare
  v_ids bigint[];
  v_b public.grant_budgets;
  v_packet jsonb;
begin
  if p_p.plan_confirmed_at is null then
    raise exception 'Confirm the application plan before writing sections.' using errcode = 'GR103';
  end if;
  select i.packet into v_packet from public.grant_writer_inputs i where i.id = p_p.input_id and i.superseded_at is null;
  if not found then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'input';
  end if;
  v_ids := array(select s.id from public.grant_proposal_sections s join public.grant_section_versions v on v.id = s.current_version_id
                 where s.proposal_id = p_p.id and v.input_id <> p_p.input_id order by s.position, s.id);
  if cardinality(v_ids) > 0 then
    raise exception 'The research changed since this text was written. Take the new research before going on.'
      using errcode = 'GR101', hint = 'sections', detail = array_to_string(v_ids, ',');
  end if;
  v_ids := array(select s.id from public.grant_proposal_sections s left join public.grant_section_versions v on v.id = s.current_version_id
                 where s.proposal_id = p_p.id and s.required and coalesce(jsonb_array_length(v.body -> 'paragraphs'), 0) = 0 order by s.position, s.id);
  if cardinality(v_ids) > 0 then
    raise exception 'Some sentences are not linked to a verified source, or a required section has no text. Fix them before going on.'
      using errcode = 'GR105', hint = 'missing', detail = array_to_string(v_ids, ',');
  end if;
  v_ids := array(select s.id from public.grant_proposal_sections s join public.grant_section_versions v on v.id = s.current_version_id
                 where s.proposal_id = p_p.id and jsonb_array_length(v.flags) > 0 order by s.position, s.id);
  if cardinality(v_ids) > 0 then
    raise exception 'Some sentences are not linked to a verified source, or a required section has no text. Fix them before going on.'
      using errcode = 'GR105', hint = 'flags', detail = array_to_string(v_ids, ',');
  end if;
  v_ids := array(select s.id from public.grant_proposal_sections s join public.grant_section_versions v on v.id = s.current_version_id
                 where s.proposal_id = p_p.id and jsonb_path_exists(v.body, '$.paragraphs[*].sentences[*] ? (@.kind == "gap")') order by s.position, s.id);
  if cardinality(v_ids) > 0 then
    raise exception 'Some text still says information is needed. Fill it in or remove it before going on.'
      using errcode = 'GR106', detail = array_to_string(v_ids, ',');
  end if;
  v_ids := array(select s.id from public.grant_proposal_sections s join public.grant_section_versions v on v.id = s.current_version_id
                 where s.proposal_id = p_p.id and v.over_limit order by s.position, s.id);
  if cardinality(v_ids) > 0 then
    raise exception 'A section is over the funder''s limit. Shorten it before going on.' using errcode = 'GR104', detail = array_to_string(v_ids, ',');
  end if;

  select b.* into v_b from public.grant_budgets b where b.proposal_id = p_p.id and b.current;
  if not found then
    if jsonb_array_length(coalesce(v_packet #> '{packet,requirements,budgetRules}', '[]')) > 0 then
      raise exception 'Every budget line needs an amount and where the amount comes from.' using errcode = 'GR107', hint = 'no_budget';
    end if;
    return;
  end if;
  if v_b.input_id <> p_p.input_id then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'budget';
  end if;
  if v_b.status <> 'confirmed' then
    raise exception 'Every budget line needs an amount and where the amount comes from.' using errcode = 'GR107', hint = 'not_confirmed';
  end if;
  -- as grant_budget_confirm reads it: a line explained by a sentence of its section's current text, or noted
  v_ids := array(
    select l.id from public.grant_budget_lines l
    where l.budget_id = v_b.id
      and not exists (select 1 from public.grant_budget_links k
                      join public.grant_proposal_sections s on s.id = k.section_id
                      join public.grant_section_versions v on v.id = s.current_version_id
                      where k.line_id = l.id
                        and exists (select 1 from jsonb_path_query(v.body, '$.paragraphs[*].sentences[*].id') i where i = to_jsonb(k.sentence_id)))
      and not exists (select 1 from jsonb_array_elements(v_b.unlinked_notes) e where (e ->> 'lineId')::bigint = l.id)
    order by l.position, l.id);
  if cardinality(v_ids) > 0 then
    raise exception 'A budget line is no longer explained by the text. Link it again or note it, then confirm the budget again.'
      using errcode = 'GR107', hint = 'links', detail = array_to_string(v_ids, ',');
  end if;
end;
$$;

-- internal_review -> client_review (spec §16.1), but the stored package (the move's): live data (GR102, first, whatever else holds);
-- everything grant_writer_ready_check asks; the funder's AI rule still allows every AI-derived current version and every AI-derived line of
-- the current budget (GR114, the gate asked again, T10-c, fix round 1 T23-b; detail section:<id> and line:<id>; a rule not recorded keeps
-- the gate's own GR046, M4); the rule and its disclosure wording are the ones the research froze (GR101 hint ai_rule, fix round 1 T23-c:
-- the client's list prints them); the newest review round finished over the current versions (GR109); no open critical finding in it
-- (GR110 hint critical) and every human_judgement finding resolved (GR110 hint human_judgement); every point covered by a counting
-- professional_reviewed or professional_waived (GR112, detail the points); every "Check by hand" item by a counting hand_checks_done
-- (GR119, detail the items).
create function private.grant_writer_release_check(p_p public.grant_proposals) returns void
language plpgsql set search_path = ''
as $$
declare
  v_r public.grant_reviews;
  v_text text[];
  v_now record;
  v_missing text[];
begin
  if p_p.data_origin <> 'live'
     or exists (select 1 from public.grant_writer_inputs i where i.id = p_p.input_id and i.data_origin <> 'live')
     or exists (select 1 from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id
                where a.id = p_p.application_id and o.data_origin <> 'live') then
    raise exception 'Test data cannot be released to the client or exported as a client package.' using errcode = 'GR102';
  end if;
  perform private.grant_writer_ready_check(p_p);

  v_text := array(select 'section:' || s.id from public.grant_proposal_sections s join public.grant_section_versions v on v.id = s.current_version_id
                  where s.proposal_id = p_p.id and v.ai_derived order by s.position, s.id)
         || array(select 'line:' || l.id from public.grant_budget_lines l join public.grant_budgets b on b.id = l.budget_id
                  where b.proposal_id = p_p.id and b.current and l.ai_derived order by l.position, l.id);
  if cardinality(v_text) > 0 then
    begin
      perform private.grant_ai_drafting_require(p_p.application_id);
    exception
      when sqlstate 'GR043' then
        raise exception 'This funder''s rule does not allow AI-written text. Rewrite the marked sections by hand.'
          using errcode = 'GR114', detail = array_to_string(v_text, ',');
      when sqlstate 'GR046' then
        raise exception 'This funder''s rule on AI-written text has not been recorded. Find it in the funder''s documents and record it before drafting sections.'
          using errcode = 'GR046', detail = array_to_string(v_text, ',');
    end;
  end if;
  select s.rule, (select r.disclosure_text from public.grant_ai_use_rules r where r.id = s.rule_id) as disclosure into v_now
  from public.grant_ai_drafting_scope(p_p.application_id) s;
  if exists (select 1 from public.grant_writer_inputs i where i.id = p_p.input_id
             and (i.packet #>> '{packet,aiUse,rule}' is distinct from v_now.rule or i.packet #>> '{packet,aiUse,disclosureText}' is distinct from v_now.disclosure)) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101', hint = 'ai_rule';
  end if;

  select r.* into v_r from public.grant_reviews r where r.proposal_id = p_p.id order by r.round_no desc limit 1;
  if not found or v_r.status <> 'done' or v_r.versions_hash <> private.grant_versions_hash(private.grant_proposal_versions(p_p.id)) then
    raise exception 'Run the internal review on the current text before this step.' using errcode = 'GR109';
  end if;
  if exists (select 1 from public.grant_review_findings f where f.review_id = v_r.id and f.severity = 'critical' and f.status = 'open') then
    raise exception 'Resolve every critical review finding before this step.' using errcode = 'GR110', hint = 'critical';
  end if;
  if exists (select 1 from public.grant_review_findings f where f.review_id = v_r.id and f.severity = 'human_judgement' and f.status = 'open') then
    raise exception 'Note every finding that needs a person''s judgement before this step.' using errcode = 'GR110', hint = 'human_judgement';
  end if;

  v_missing := array(select k from unnest(private.grant_writer_points(p_p.id)) with ordinality x (k, n)
                     where not exists (select 1 from private.grant_writer_signoffs_counting(p_p.id) s
                                       where s.kind in ('professional_reviewed', 'professional_waived') and s.covers ? x.k)
                     order by x.n);
  if cardinality(v_missing) > 0 then
    raise exception 'A grant professional''s review, or an owner''s or admin''s waiver of each listed point, is needed before approval.'
      using errcode = 'GR112', detail = array_to_string(v_missing, ',');
  end if;
  v_missing := array(select k from unnest(private.grant_writer_hand_checks(p_p.id)) with ordinality x (k, n)
                     where not exists (select 1 from private.grant_writer_signoffs_counting(p_p.id) s where s.kind = 'hand_checks_done' and s.covers ? x.k)
                     order by x.n);
  if cardinality(v_missing) > 0 then
    raise exception 'Tick each item that must be checked by hand before approval.' using errcode = 'GR119', detail = array_to_string(v_missing, ',');
  end if;
end;
$$;

-- Whether manifest p_m names exactly the proposal's research, current versions, current budget and counting sign-offs.
create function private.grant_writer_package_current(p_p public.grant_proposals, p_m jsonb) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(
    (p_m -> 'inputId')::text = p_p.input_id::text
    and array(select x::text::bigint from jsonb_array_elements(p_m -> 'versionIds') x order by 1) = private.grant_proposal_versions(p_p.id)
    and (p_m -> 'budgetId')::text is not distinct from coalesce((select b.id::text from public.grant_budgets b where b.proposal_id = p_p.id and b.current), 'null')
    and array(select x::text::bigint from jsonb_array_elements(p_m -> 'signoffIds') x order by 1)
        = array(select s.id from private.grant_writer_signoffs_counting(p_p.id) s
                where s.kind in ('professional_reviewed', 'professional_waived', 'hand_checks_done') order by s.id),
    false)
$$;

revoke execute on function private.grant_writer_ready_check(public.grant_proposals), private.grant_writer_release_check(public.grant_proposals),
  private.grant_writer_package_current(public.grant_proposals, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the stage move

-- Moves an application between Phase 4's stages (spec §16.1, C-1): to internal_review from drafting (anyone who reaches the workspace;
-- grant_writer_ready_check; the owners and admins told a release waits), to client_review from internal_review ("Release to the client":
-- an owner or admin, GR113; grant_writer_release_check, then a stored client package of exactly the current versions, budget and counting
-- sign-offs, GR111; internal_review_passed and client_release_approved recorded; the workspace's staff told), and back to drafting from
-- internal_review or client_review (the client's "changes needed", R-a; the workspace's staff told why; the sign-offs stay recorded and
-- stop counting once the text changes). A note of 10 to 500 characters is needed to release and to go back, and optional to internal
-- review. prep_track is read through to_jsonb and never written (R-b). 42501 for an application the caller does not reach; 22023 with hint
-- outside, target (anything but drafting, internal_review or client_review: ready_to_submit and later are Phase 5's), not_writing (an
-- application at no stage of Phase 4's), stage (no such move from its stage), no_proposal, note, note_long, note_sensitive; then the codes
-- of the guards. Audited (grant_writing.release for the release, grant_writing.stage_move for the rest).
-- Fix round 1 (ruling T23-a): the release names the package it just made (p_export_id), and the move takes only that one: a client package
-- of this proposal, stored, not taken by a release yet (GR111 hint package_used), the newest such package not yet taken (hint
-- package_other, also for none named), made by the caller within the last 15 minutes (hint package_old), and of the current text (GR111),
-- then marks it consumed. So a package left over from a refused move is never released later around releaseToClient's own checks.
drop function public.grant_writing_stage_move(bigint, text, text);
create function public.grant_writing_stage_move(p_application_id bigint, p_to_stage text, p_note text, p_export_id bigint default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_p public.grant_proposals;
  v_note text := nullif(btrim(p_note), '');
  v_title text;
  v_writing text;
  v_export bigint;
  v_e public.grant_exports;
  v_b record;
  v_name text;
  v_role text;
  v_ids bigint[];
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if to_jsonb(v_app) ->> 'prep_track' = 'outside' then
    raise exception 'This application is prepared outside the platform.' using errcode = '22023', hint = 'outside';
  end if;
  if p_to_stage is null or p_to_stage not in ('drafting', 'internal_review', 'client_review') then
    raise exception 'Writing moves only to drafting, internal review or client review.' using errcode = '22023', hint = 'target';
  end if;
  if v_app.stage not in ('drafting', 'internal_review', 'client_review') then
    raise exception 'This application is not at a writing stage.' using errcode = '22023', hint = 'not_writing';
  end if;
  if not ((v_app.stage = 'drafting' and p_to_stage = 'internal_review') or (v_app.stage = 'internal_review' and p_to_stage = 'client_review')
          or (v_app.stage in ('internal_review', 'client_review') and p_to_stage = 'drafting')) then
    raise exception 'This move is not allowed from the application''s stage.' using errcode = '22023', hint = 'stage';
  end if;
  select p.* into v_p from public.grant_proposals p where p.application_id = v_app.id for update;
  if not found then
    raise exception 'Start the writing for this application first.' using errcode = '22023', hint = 'no_proposal';
  end if;
  if v_note is null and p_to_stage <> 'internal_review' or char_length(v_note) < 10 then
    raise exception 'Say why, in 10 to 500 characters.' using errcode = '22023', hint = 'note';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'Use 500 characters or fewer for the note.' using errcode = '22023', hint = 'note_long';
  end if;
  if private.grant_sensitive_kind(v_note) is not null then
    raise exception 'Take the ID, card or tax number out of the note.' using errcode = '22023', hint = 'note_sensitive';
  end if;

  if p_to_stage = 'client_review' then
    if not private.is_client_admin(v_p.client_id) then
      raise exception 'Only an owner or admin can do this.' using errcode = 'GR113';
    end if;
    perform private.grant_writer_release_check(v_p);
    select e.* into v_e from public.grant_exports e
    where e.id = p_export_id and e.proposal_id = v_p.id and e.purpose = 'client_package' and e.grant_document_id is not null
    for update;
    if found and v_e.consumed_at is not null then
      raise exception 'This client package was released already.' using errcode = 'GR111', hint = 'package_used';
    end if;
    if not found or exists (select 1 from public.grant_exports x where x.proposal_id = v_p.id and x.purpose = 'client_package' and x.consumed_at is null
                                                                    and x.id > v_e.id) then
      raise exception 'This is not the client package this release made.' using errcode = 'GR111', hint = 'package_other';
    end if;
    if v_e.created_by is distinct from v_me or v_e.created_at < now() - interval '15 minutes' then
      raise exception 'This client package was made more than 15 minutes ago, or by someone else.' using errcode = 'GR111', hint = 'package_old';
    end if;
    if not private.grant_writer_package_current(v_p, v_e.manifest) then
      raise exception 'Build the client package from the current text, and let it pass every check, before releasing it to the client.' using errcode = 'GR111';
    end if;
    v_export := v_e.id;
    update public.grant_exports e set consumed_at = now() where e.id = v_e.id;
  elsif p_to_stage = 'internal_review' then
    perform private.grant_writer_ready_check(v_p);
  end if;

  update public.grant_applications a set stage = p_to_stage where a.id = v_app.id;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, v_app.stage, p_to_stage, v_note);
  select o.title into v_title from public.grant_opportunities o where o.id = v_app.opportunity_id;
  v_writing := '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id || '/writing';

  if p_to_stage = 'client_review' then
    select coalesce(left(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 200), left(u.email, 200), 'An owner or admin') into v_name
    from (select 1) one left join auth.users u on u.id = v_me;
    select initcap(m.role) into v_role from public.agency_members m join public.clients c on c.agency_id = m.agency_id
    where c.id = v_p.client_id and m.user_id = v_me;
    select * into v_b from private.grant_writer_binding(v_p.id);
    with made as (
      insert into public.grant_writer_signoffs (client_id, workspace_id, proposal_id, kind, person_name, person_role, covers, versions_hash, budget_id,
                                                budget_confirmed_at, note, recorded_by)
      select v_p.client_id, v_p.workspace_id, v_p.id, k.kind, coalesce(v_name, 'An owner or admin'), coalesce(v_role, 'Owner or admin'),
             jsonb_build_array('export:' || v_export), v_b.versions_hash, v_b.budget_id, v_b.budget_confirmed_at, v_note, v_me
      from unnest(array['internal_review_passed', 'client_release_approved']) k (kind)
      returning id)
    select array_agg(id order by id) into v_ids from made;
    perform private.grant_notify(v_app.client_id,
      coalesce(nullif(private.grant_workspace_audience(v_app.workspace_id), '{}'), private.grant_admins(v_app.client_id)),
      left(v_title, 200) || ' was released to the client.', v_writing || '/approve', 'grant_writing_release:' || v_app.id);
    perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_writing.release',
      'grant_application', v_app.id::text, jsonb_build_object('stage', v_app.stage),
      jsonb_build_object('stage', p_to_stage, 'export_id', v_export, 'signoff_ids', to_jsonb(v_ids), 'note', v_note), v_me);
    return;
  end if;

  if p_to_stage = 'internal_review' then
    perform private.grant_notify(v_app.client_id, private.grant_admins(v_app.client_id),
      left(v_title, 200) || ' is ready for release to the client.', v_writing || '/approve', 'grant_writing_release_waits:' || v_app.id);
  else
    perform private.grant_notify(v_app.client_id,
      coalesce(nullif(private.grant_workspace_audience(v_app.workspace_id), '{}'), private.grant_admins(v_app.client_id)),
      left(v_title, 200) || ' went back to drafting: ' || v_note, v_writing, 'grant_writing_back:' || v_app.id);
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_writing.stage_move',
    'grant_application', v_app.id::text, jsonb_build_object('stage', v_app.stage), jsonb_build_object('stage', p_to_stage, 'note', v_note), v_me);
end;
$$;
revoke execute on function public.grant_writing_stage_move(bigint, text, text, bigint) from public, anon, service_role;
grant execute on function public.grant_writing_stage_move(bigint, text, text, bigint) to authenticated;

-- ---------------------------------------------------------------- making an export (T22-a)

-- As 20261120002200 (its comment there), and: an internal draft names no sign-off; a client package names whole-number sign-off ids
-- (22023 hint manifest otherwise), passes grant_writer_release_check (its codes), and names exactly the proposal's current versions and
-- budget (GR111 hint not_current) and the sign-offs that count (GR111 hint signoffs).
create or replace function public.grant_export_create(p_proposal_id bigint, p_manifest jsonb, p_content_hash text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals;
  v_app jsonb;
  v_m jsonb := p_manifest;
  v_purpose text := p_manifest ->> 'purpose';
  v_versions bigint[];
  v_origins text[];
  v_id bigint;
  v_me uuid := (select auth.uid());
  c_id constant text := '^[1-9][0-9]{0,17}$';
begin
  select p.* into v_p from public.grant_proposals p where p.id = p_proposal_id and p.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'proposal not found' using errcode = '42501';
  end if;
  select to_jsonb(a) into v_app from public.grant_applications a where a.id = v_p.application_id;
  if v_app ->> 'prep_track' = 'outside' then
    raise exception 'This application is prepared outside the platform.' using errcode = '22023';
  end if;
  if v_purpose = 'client_package' and not private.is_client_admin(v_p.client_id) then
    raise exception 'Only an owner or admin can do this.' using errcode = 'GR113';
  end if;
  -- each test below is true or false, never null, once the ten keys are there (a JSON null fails its type test first)
  if jsonb_typeof(v_m) is distinct from 'object'
     or array(select k from jsonb_object_keys(case jsonb_typeof(v_m) when 'object' then v_m else '{}' end) k order by k collate "C")
        <> array['budgetId', 'createdAt', 'dataOrigin', 'format', 'inputId', 'proposalId', 'purpose', 'rendererVersion', 'signoffIds', 'versionIds']
     or v_purpose is null or v_purpose not in ('internal_draft', 'client_package')
     or (case v_purpose when 'client_package' then v_m ->> 'format' = 'zip' else v_m ->> 'format' in ('docx', 'pdf') end) is not true
     or jsonb_typeof(v_m -> 'proposalId') <> 'number' or (v_m -> 'proposalId')::text <> v_p.id::text
     or jsonb_typeof(v_m -> 'inputId') <> 'number' or (v_m -> 'inputId')::text <> v_p.input_id::text
     or (v_m ->> 'dataOrigin') is distinct from v_p.data_origin
     or jsonb_typeof(v_m -> 'signoffIds') <> 'array'
     or (v_purpose = 'internal_draft' and v_m -> 'signoffIds' <> '[]'::jsonb)
     or (v_purpose = 'client_package' and (jsonb_array_length(v_m -> 'signoffIds') > 1000
         or exists (select 1 from jsonb_array_elements(v_m -> 'signoffIds') e where jsonb_typeof(e) <> 'number' or e::text !~ c_id)))
     or (v_m ->> 'rendererVersion') is distinct from 'grants-export-1'
     or jsonb_typeof(v_m -> 'createdAt') <> 'string' or (v_m ->> 'createdAt') !~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9](\.[0-9]{3})?Z$'
     or jsonb_typeof(v_m -> 'versionIds') <> 'array'
     or jsonb_typeof(v_m -> 'budgetId') not in ('null', 'number')
     or p_content_hash is null or p_content_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'This export is not in the expected form.' using errcode = '22023', hint = 'manifest';
  end if;

  if v_purpose = 'client_package' then
    -- the proposal, its research and its grant are all live (spec §6.3, fail closed)
    select array[i.data_origin, o.data_origin] into v_origins
    from public.grant_writer_inputs i, public.grant_opportunities o where i.id = v_p.input_id and o.id = (v_app ->> 'opportunity_id')::bigint;
    if v_p.data_origin <> 'live' or ('live' = all (v_origins)) is not true then
      raise exception 'Test data cannot be released to the client or exported as a client package.' using errcode = 'GR102';
    end if;
    if v_app ->> 'stage' is distinct from 'internal_review' then
      raise exception 'A client package is made at internal review.' using errcode = '22023', hint = 'stage';
    end if;
  elsif coalesce(v_app ->> 'stage', '') not in ('drafting', 'internal_review', 'client_review', 'ready_to_submit', 'submitted', 'awarded', 'declined',
                                                'withdrawn') then
    raise exception 'A draft file is made from drafting onward.' using errcode = '22023', hint = 'stage';
  end if;

  if exists (select 1 from jsonb_array_elements(v_m -> 'versionIds') e where jsonb_typeof(e) <> 'number' or e::text !~ c_id)
     or jsonb_array_length(v_m -> 'versionIds') > 1000 then
    raise exception 'Choose versions of this proposal''s sections, one a section.' using errcode = '22023', hint = 'versions';
  end if;
  v_versions := array(select e::text::bigint from jsonb_array_elements(v_m -> 'versionIds') e);
  if (select count(distinct v.section_id) from public.grant_section_versions v join public.grant_proposal_sections s on s.id = v.section_id
      where v.id = any (v_versions) and s.proposal_id = v_p.id) <> cardinality(v_versions) then
    raise exception 'Choose versions of this proposal''s sections, one a section.' using errcode = '22023', hint = 'versions';
  end if;
  if jsonb_typeof(v_m -> 'budgetId') = 'number'
     and not exists (select 1 from public.grant_budgets b where b.id::text = (v_m -> 'budgetId')::text and b.proposal_id = v_p.id) then
    raise exception 'Choose a budget of this proposal.' using errcode = '22023', hint = 'budget';
  end if;

  if v_purpose = 'client_package' then
    perform private.grant_writer_release_check(v_p);
    if not private.grant_writer_package_current(v_p, v_m || jsonb_build_object('signoffIds', (
         select coalesce(jsonb_agg(s.id order by s.id), '[]') from private.grant_writer_signoffs_counting(v_p.id) s
         where s.kind in ('professional_reviewed', 'professional_waived', 'hand_checks_done')))) then
      raise exception 'Build the client package from the current text, and let it pass every check, before releasing it to the client.'
        using errcode = 'GR111', hint = 'not_current';
    end if;
    if not private.grant_writer_package_current(v_p, v_m) then
      raise exception 'Build the client package from the current text, and let it pass every check, before releasing it to the client.'
        using errcode = 'GR111', hint = 'signoffs';
    end if;
  end if;

  insert into public.grant_exports (client_id, workspace_id, proposal_id, purpose, format, manifest, manifest_hash, content_hash, data_origin, created_by)
  values (v_p.client_id, v_p.workspace_id, v_p.id, v_purpose, v_m ->> 'format', v_m,
          encode(sha256(convert_to(private.grant_json_canonical(v_m), 'UTF8')), 'hex'), p_content_hash, v_p.data_origin, v_me)
  returning id into v_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_export.create', 'grant_export',
    v_id::text, null, jsonb_build_object('proposal_id', v_p.id, 'purpose', v_purpose, 'format', v_m ->> 'format', 'content_hash', p_content_hash,
                                         'data_origin', v_p.data_origin, 'signoff_ids', v_m -> 'signoffIds'), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_export_create(bigint, jsonb, text) from public, anon, service_role;
grant execute on function public.grant_export_create(bigint, jsonb, text) to authenticated;
