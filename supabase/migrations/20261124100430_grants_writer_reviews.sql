-- Grant writer Phase 4 Task 17 (spec §5.4, §7.1 to §7.3, §13; rulings T16-d, T8-g): independent review rounds and the people who resolve
-- their findings.
--  * grant_reviews: one per round of a proposal, over the sections' current versions (version_ids, sorted, and their sha-256, versions_hash),
--    with the AI scope when it was asked for. Running until every review_proposal job has reported, then done with the internal practice
--    score (points only, null with no published weights) and open_critical_major: the open critical plus major findings at that moment, the
--    count noGainStreak (src/lib/grants/writer/review/loop.ts) reads for each done round. Failed when a job of it fails for good.
--  * grant_review_criteria: one result per job: a published criterion of the round's input, or (no published rubric, spec §13.2) one section
--    with text, judged against its instruction and never weighted. weight_points is weightsOf's (fractional weights kept, no integer column),
--    points is the criterion's share of the score (half points rounded down).
--  * grant_review_findings: the code compliance findings the request brings (origin code, code_rule naming its check) and the model's
--    (origin model, with their run). suggested_text only on a full_drafting round (grant_review_suggestion_check, a trigger reading the round).
--  * grant_writing_runs gains criterion_ref_key (the criterion a review run judged, so a job run again after its lock ran out makes no second
--    call for work already paid for) and the key of review_id; grant_writing_run_add takes it.
--  * grant_section_versions takes action review_suggestion: a model version ("Use this wording", spec §13.6).
--  * private.grant_practice_score: practiceScore's twin (src/lib/grants/writer/review/score.ts), tested on one case table with it.
--  * grant_review_request (members who reach the workspace, audited): the round, the code findings (a rejected or noted code finding of the
--    round before whose rule and subject recur keeps its status, T16-d; fixed never carries) and one review_proposal job per result.
--  * grant_review_save (service role, the review_proposal job): one result and its findings; the round done when the last reports, the
--    requester and the client's owners and admins told "Review round N is done: X critical, Y major findings."
--  * grant_finding_set (members, audited): fixed (with a version of the finding's section newer than the one reviewed), rejected or noted
--    (each with a note of 10 or more characters); closing a critical finding without a fix needs an owner or admin (GR113).
--  * grant_finding_apply (members, audited): "Use this wording", through the AI gate first (GR043, GR046), as a model version.
--  * The trigger grant_writer_review_failed: a review_proposal job that fails for good fails its round and tells the requester.
--  * Fix round 1 (edited in place; nothing has merged this migration): grant_review_request takes the version ids the compliance pass read
--    and refuses others (40001, M3), and reviews no section without words (M5); per-criterion points go through the twin (M10); a round
--    stopped by the monthly limit tells the owners and admins too (M11).

-- ---------------------------------------------------------------- the tables

create table public.grant_reviews (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  proposal_id bigint not null,
  round_no int not null check (round_no >= 1), -- per proposal
  input_id bigint not null, -- the research the round's text is on
  version_ids bigint[] not null check (cardinality(version_ids) between 1 and 1000 and array_position(version_ids, null) is null), -- sorted
  versions_hash text not null check (versions_hash ~ '^[0-9a-f]{64}$'), -- private.grant_versions_hash(version_ids)
  scope text not null check (scope in ('full_drafting', 'strategy_outline_review_only')), -- the AI scope when the round was asked for
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  error text check (error ~ '^[A-Za-z0-9_]{1,40}$'), -- a failed round: the code its job ended with
  points numeric check (points >= 0), -- the internal practice score (spec §13.3); null with no published weights
  points_possible numeric check (points_possible >= 0),
  not_judged_points numeric check (not_judged_points >= 0),
  open_critical_major int check (open_critical_major >= 0), -- at the moment the round was done
  requested_by uuid, -- no foreign key: the record outlives the account
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_reviews_proposal_id_round_no_key unique (proposal_id, round_no),
  constraint grant_reviews_workspace_id_id_key unique (workspace_id, id),
  constraint grant_reviews_round_check check ((status = 'done') = (done_at is not null) and (status = 'done') = (open_critical_major is not null)
                                               and (status = 'failed') = (error is not null) and (status = 'done' or points is null)
                                               and num_nulls(points, points_possible, not_judged_points) in (0, 3)),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, proposal_id) references public.grant_proposals (workspace_id, id) on delete cascade,
  foreign key (workspace_id, input_id) references public.grant_writer_inputs (workspace_id, id)
);
create index grant_reviews_client_workspace_idx on public.grant_reviews (client_id, workspace_id);
create index grant_reviews_workspace_proposal_idx on public.grant_reviews (workspace_id, proposal_id);
create index grant_reviews_workspace_input_idx on public.grant_reviews (workspace_id, input_id);
create unique index grant_reviews_running_idx on public.grant_reviews (proposal_id) where status = 'running'; -- one round at a time

create table public.grant_review_criteria (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  review_id bigint not null,
  criterion_ref_key text check (criterion_ref_key ~ '^item:-?[0-9]{1,19}$'), -- a published criterion of the round's input
  section_id bigint, -- no published rubric: the section judged against its instruction (spec §13.2)
  weight_points numeric check (weight_points > 0 and weight_points <= 1000000), -- weightsOf; null: carries no weight
  level text check (level in ('meets', 'partly', 'does_not_meet', 'cannot_judge')),
  points numeric check (points >= 0), -- meets the weight, partly half rounded down, does_not_meet 0; null for cannot_judge or no weight
  reason text check (char_length(btrim(reason)) between 1 and 600),
  run_id bigint, -- the run whose answer it is
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_review_criteria_review_id_criterion_ref_key_key unique (review_id, criterion_ref_key),
  constraint grant_review_criteria_review_id_section_id_key unique (review_id, section_id),
  constraint grant_review_criteria_subject_check check (num_nonnulls(criterion_ref_key, section_id) = 1 and (section_id is null or weight_points is null)),
  constraint grant_review_criteria_result_check check ((level is null) = (reason is null) and (level is null) = (run_id is null)
                                                       and (level is not null or (weight_points is null and points is null))),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, review_id) references public.grant_reviews (workspace_id, id) on delete cascade,
  foreign key (workspace_id, section_id) references public.grant_proposal_sections (workspace_id, id) on delete cascade,
  foreign key (workspace_id, run_id) references public.grant_writing_runs (workspace_id, id)
);
create index grant_review_criteria_client_workspace_idx on public.grant_review_criteria (client_id, workspace_id);
create index grant_review_criteria_workspace_review_idx on public.grant_review_criteria (workspace_id, review_id);
create index grant_review_criteria_workspace_section_idx on public.grant_review_criteria (workspace_id, section_id);
create index grant_review_criteria_workspace_run_idx on public.grant_review_criteria (workspace_id, run_id);

create table public.grant_review_findings (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  review_id bigint not null,
  criterion_ref_key text check (criterion_ref_key ~ '^item:-?[0-9]{1,19}$'), -- the criterion whose job raised it; null for compliance and no rubric
  severity text not null check (severity in ('critical', 'major', 'minor', 'human_judgement')),
  kind text not null check (kind in ('unmet_requirement', 'limit', 'unsupported_claim', 'missing_evidence', 'weak_evidence', 'alignment', 'clarity',
                                     'consistency', 'budget', 'compliance')),
  section_id bigint,
  sentence_ids int[] not null default '{}' check (cardinality(sentence_ids) <= 50 and array_position(sentence_ids, null) is null),
  evidence_ref_keys text[] not null default '{}' check (cardinality(evidence_ref_keys) <= 50 and array_position(evidence_ref_keys, null) is null),
  text text not null check (char_length(btrim(text)) between 1 and 600), -- the problem
  advice text not null check (char_length(btrim(advice)) between 1 and 600), -- what to change
  suggested_text text check (char_length(btrim(suggested_text)) between 1 and 2000), -- full_drafting rounds only (the trigger below)
  origin text not null check (origin in ('code', 'model')),
  code_rule text check (code_rule ~ '^[a-z_]{1,40}$'), -- a code finding's check (compliance.ts), matched with its subject next round (T16-d)
  run_id bigint, -- a model finding's run
  status text not null default 'open' check (status in ('open', 'fixed', 'rejected', 'noted')),
  fixed_version_id bigint,
  status_note text check (char_length(btrim(status_note)) between 10 and 1000),
  status_by uuid, -- no foreign key: the record outlives the account
  status_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_review_findings_source_check check ((origin = 'model') = (run_id is not null) and (origin = 'code') = (code_rule is not null)
    and (origin = 'model' or (criterion_ref_key is null and severity in ('critical', 'major') and kind in ('compliance', 'limit', 'missing_evidence')
                              and suggested_text is null))),
  constraint grant_review_findings_state_check check ((status = 'fixed') = (fixed_version_id is not null) and (status = 'open') = (status_at is null)
    and (status not in ('rejected', 'noted') or status_note is not null) and (section_id is not null or (cardinality(sentence_ids) = 0 and fixed_version_id is null))),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, review_id) references public.grant_reviews (workspace_id, id) on delete cascade,
  foreign key (workspace_id, section_id) references public.grant_proposal_sections (workspace_id, id) on delete cascade,
  foreign key (workspace_id, run_id) references public.grant_writing_runs (workspace_id, id),
  foreign key (section_id, fixed_version_id) references public.grant_section_versions (section_id, id) -- a version of the finding's own section
);
create index grant_review_findings_client_workspace_idx on public.grant_review_findings (client_id, workspace_id);
create index grant_review_findings_workspace_review_idx on public.grant_review_findings (workspace_id, review_id);
create index grant_review_findings_workspace_section_idx on public.grant_review_findings (workspace_id, section_id);
create index grant_review_findings_workspace_run_idx on public.grant_review_findings (workspace_id, run_id);
create index grant_review_findings_section_fixed_idx on public.grant_review_findings (section_id, fixed_version_id);

create trigger set_updated_at before update on public.grant_reviews
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_review_criteria
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.grant_review_findings
  for each row execute function private.set_updated_at();
-- people write a finding's note; the model and code write the rest, held to the same rule
create trigger reject_sensitive_reason before insert or update of reason on public.grant_review_criteria
  for each row execute function private.grant_reject_sensitive('reason');
create trigger reject_sensitive_text before insert or update of text on public.grant_review_findings
  for each row execute function private.grant_reject_sensitive('text');
create trigger reject_sensitive_advice before insert or update of advice on public.grant_review_findings
  for each row execute function private.grant_reject_sensitive('advice');
create trigger reject_sensitive_suggested_text before insert or update of suggested_text on public.grant_review_findings
  for each row execute function private.grant_reject_sensitive('suggested_text');
create trigger reject_sensitive_status_note before insert or update of status_note on public.grant_review_findings
  for each row execute function private.grant_reject_sensitive('status_note');

-- spec §5.4: replacement text only on a round whose AI scope was full_drafting, whoever writes it (23514, as a check would)
create function private.grant_review_suggestion_check() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.suggested_text is not null and not exists (select 1 from public.grant_reviews r where r.id = new.review_id and r.scope = 'full_drafting') then
    raise exception 'Replacement text is kept only where the funder''s rule allows AI-written text.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.grant_review_suggestion_check() from public, anon, authenticated, service_role;
create trigger grant_review_suggestion_check before insert or update of suggested_text, review_id on public.grant_review_findings
  for each row execute function private.grant_review_suggestion_check();

alter table public.grant_reviews enable row level security;
alter table public.grant_review_criteria enable row level security;
alter table public.grant_review_findings enable row level security;
revoke all on public.grant_reviews, public.grant_review_criteria, public.grant_review_findings from public, anon, authenticated, service_role;
grant select on public.grant_reviews, public.grant_review_criteria, public.grant_review_findings to authenticated, service_role;
create policy grant_reviews_select on public.grant_reviews for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
create policy grant_review_criteria_select on public.grant_review_criteria for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
create policy grant_review_findings_select on public.grant_review_findings for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy and no write grant: the functions below (security definer) write.

-- ---------------------------------------------------------------- the runs' criterion and review

alter table public.grant_writing_runs
  add column criterion_ref_key text check (criterion_ref_key ~ '^item:-?[0-9]{1,19}$'), -- a review run's criterion
  add constraint grant_writing_runs_review_fkey foreign key (workspace_id, review_id)
    references public.grant_reviews (workspace_id, id) on delete set null (review_id);
create index grant_writing_runs_workspace_review_idx on public.grant_writing_runs (workspace_id, review_id);

-- As 20261124100300 (its comment there), and it takes criterion_ref_key.
create or replace function public.grant_writing_run_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'a run is a JSON object' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(p) k
             where k not in ('client_id', 'workspace_id', 'application_id', 'proposal_id', 'section_id', 'review_id', 'criterion_ref_key', 'workflow',
                             'prompt_version', 'model', 'input_tokens', 'output_tokens', 'cost_microcents', 'outcome', 'error_code', 'dropped')) then
    raise exception 'unknown key in a writing run' using errcode = '22023';
  end if;

  insert into public.grant_writing_runs (client_id, workspace_id, application_id, proposal_id, section_id, review_id, criterion_ref_key, workflow,
                                         prompt_version, model, input_tokens, output_tokens, cost_microcents, outcome, error_code, dropped)
  select r.client_id, r.workspace_id, r.application_id, r.proposal_id, r.section_id, r.review_id, r.criterion_ref_key, r.workflow, r.prompt_version,
         r.model, coalesce(r.input_tokens, 0), coalesce(r.output_tokens, 0), coalesce(r.cost_microcents, 0), r.outcome, r.error_code, coalesce(r.dropped, 0)
  from jsonb_to_record(p) as r (client_id bigint, workspace_id bigint, application_id bigint, proposal_id bigint, section_id bigint, review_id bigint,
                                criterion_ref_key text, workflow text, prompt_version text, model text, input_tokens bigint, output_tokens bigint,
                                cost_microcents bigint, outcome text, error_code text, dropped int)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.grant_writing_run_add(jsonb) from public, anon, authenticated;
grant execute on function public.grant_writing_run_add(jsonb) to service_role;

-- ---------------------------------------------------------------- "Use this wording" is a model version

alter table public.grant_section_versions
  drop constraint grant_section_versions_action_check,
  add constraint grant_section_versions_action_check check (action in ('draft', 'regenerate', 'improve_clarity', 'strengthen_evidence', 'align_criteria',
                                                                       'manual_edit', 'revert', 'rebase', 'review_suggestion')),
  drop constraint grant_section_versions_author_check,
  add constraint grant_section_versions_author_check check ((author_kind = 'model') = (action in ('draft', 'regenerate', 'improve_clarity', 'strengthen_evidence',
                                                                                                'align_criteria', 'review_suggestion'))
                                                            and (author_kind = 'model') = (run_id is not null) and (author_kind = 'model' or dropped = 0));

-- ---------------------------------------------------------------- helpers

-- practiceScore's twin (spec §13.3): p_results is [{weightPoints, level}]; meets gives the full weight, partly half rounded down to whole
-- points, does_not_meet none, cannot_judge leaves the weight out of points and possible and counts it as not judged. Numeric throughout, so a
-- fractional weight is kept as it is. Returns {points, possible, notJudged}.
create function private.grant_practice_score(p_results jsonb) returns jsonb
language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'points', coalesce(sum(case r.level when 'meets' then r.w when 'partly' then floor(r.w / 2) else 0 end) filter (where r.level <> 'cannot_judge'), 0),
    'possible', coalesce(sum(r.w) filter (where r.level <> 'cannot_judge'), 0),
    'notJudged', coalesce(sum(r.w) filter (where r.level = 'cannot_judge'), 0))
  from (select (e ->> 'weightPoints')::numeric as w, e ->> 'level' as level from jsonb_array_elements(p_results) e) r
$$;

-- The current version ids of a proposal's sections, sorted; and their sha-256 (spec §5.4 versions_hash): the ids joined by commas.
create function private.grant_proposal_versions(p_proposal_id bigint) returns bigint[]
language sql stable set search_path = ''
as $$
  select coalesce(array_agg(s.current_version_id order by s.current_version_id), '{}')
  from public.grant_proposal_sections s where s.proposal_id = p_proposal_id and s.current_version_id is not null
$$;
create function private.grant_versions_hash(p_ids bigint[]) returns text
language sql immutable set search_path = ''
as $$
  select encode(sha256(convert_to(array_to_string(p_ids, ','), 'UTF8')), 'hex')
$$;

-- Whether f is one of compliance()'s findings (src/lib/grants/writer/review/compliance.ts) for proposal p_proposal_id: exactly its nine
-- keys, origin code, critical or major, a code kind, a rule, words of 1 to 600 characters, at most 50 sentence ids and ref keys, and a
-- section of this proposal (or none, with no sentences). Each step guards the next.
create function private.grant_review_code_finding_ok(p_proposal_id bigint, f jsonb) returns boolean
language plpgsql stable set search_path = ''
as $$
begin
  if jsonb_typeof(f) is distinct from 'object' then
    return false;
  end if;
  if array(select k from jsonb_object_keys(f) k order by k collate "C")
     <> array['advice', 'evidenceRefKeys', 'kind', 'origin', 'rule', 'sectionId', 'sentenceIds', 'severity', 'text'] then
    return false;
  end if;
  if jsonb_typeof(f -> 'sentenceIds') <> 'array' or jsonb_typeof(f -> 'evidenceRefKeys') <> 'array' or jsonb_typeof(f -> 'text') <> 'string'
     or jsonb_typeof(f -> 'advice') <> 'string' or jsonb_typeof(f -> 'rule') <> 'string' then
    return false;
  end if;
  return f ->> 'origin' = 'code' and f ->> 'severity' in ('critical', 'major') and f ->> 'kind' in ('compliance', 'limit', 'missing_evidence')
    and f ->> 'rule' ~ '^[a-z_]{1,40}$'
    and char_length(btrim(f ->> 'text')) between 1 and 600 and char_length(btrim(f ->> 'advice')) between 1 and 600
    and jsonb_array_length(f -> 'sentenceIds') <= 50 and jsonb_array_length(f -> 'evidenceRefKeys') <= 50
    and not exists (select 1 from jsonb_array_elements(f -> 'sentenceIds') i where jsonb_typeof(i) <> 'number' or (i #>> '{}') !~ '^[1-9][0-9]{0,8}$')
    and not exists (select 1 from jsonb_array_elements(f -> 'evidenceRefKeys') k where jsonb_typeof(k) <> 'string' or (k #>> '{}') !~ '^[a-z]+:-?[0-9]{1,19}$')
    and case when jsonb_typeof(f -> 'sectionId') = 'null' then jsonb_array_length(f -> 'sentenceIds') = 0
             when jsonb_typeof(f -> 'sectionId') = 'number' and (f ->> 'sectionId') ~ '^[1-9][0-9]{0,17}$'
               then exists (select 1 from public.grant_proposal_sections s where s.proposal_id = p_proposal_id and s.id = (f ->> 'sectionId')::bigint)
             else false end;
end;
$$;

-- Whether f is one of the model's checked findings (checkReview, src/lib/grants/writer/review/prompt.ts) for round p_r: exactly its eight
-- keys, a severity and kind of the lists, a section whose version the round reviewed, sentence ids of that version, at most 50 distinct
-- sentence ids and ref keys, words of 1 to 600 characters, replacement text of 1 to 2,000 or null. Each step guards the next.
create function private.grant_review_finding_ok(p_r public.grant_reviews, f jsonb) returns boolean
language plpgsql stable set search_path = ''
as $$
declare
  v_body jsonb;
begin
  if jsonb_typeof(f) is distinct from 'object' then
    return false;
  end if;
  if array(select k from jsonb_object_keys(f) k order by k collate "C")
     <> array['advice', 'evidenceRefKeys', 'kind', 'sectionId', 'sentenceIds', 'severity', 'suggestedText', 'text'] then
    return false;
  end if;
  if jsonb_typeof(f -> 'sentenceIds') <> 'array' or jsonb_typeof(f -> 'evidenceRefKeys') <> 'array' or jsonb_typeof(f -> 'sectionId') <> 'number'
     or jsonb_typeof(f -> 'text') <> 'string' or jsonb_typeof(f -> 'advice') <> 'string' or jsonb_typeof(f -> 'suggestedText') not in ('string', 'null') then
    return false;
  end if;
  if (f ->> 'sectionId') !~ '^[1-9][0-9]{0,17}$' then
    return false;
  end if;
  select v.body into v_body from public.grant_section_versions v where v.id = any (p_r.version_ids) and v.section_id = (f ->> 'sectionId')::bigint;
  if not found then
    return false;
  end if;
  return f ->> 'severity' in ('critical', 'major', 'minor', 'human_judgement')
    and f ->> 'kind' in ('unmet_requirement', 'limit', 'unsupported_claim', 'missing_evidence', 'weak_evidence', 'alignment', 'clarity', 'consistency',
                         'budget', 'compliance')
    and char_length(btrim(f ->> 'text')) between 1 and 600 and char_length(btrim(f ->> 'advice')) between 1 and 600
    and (jsonb_typeof(f -> 'suggestedText') = 'null' or char_length(btrim(f ->> 'suggestedText')) between 1 and 2000)
    and jsonb_array_length(f -> 'sentenceIds') <= 50 and jsonb_array_length(f -> 'evidenceRefKeys') <= 50
    and not exists (select 1 from jsonb_array_elements(f -> 'sentenceIds') i
                    where not exists (select 1 from jsonb_path_query(v_body, '$.paragraphs[*].sentences[*].id') s where s = i))
    and not exists (select 1 from jsonb_array_elements(f -> 'evidenceRefKeys') k where jsonb_typeof(k) <> 'string' or (k #>> '{}') !~ '^[a-z]+:-?[0-9]{1,19}$')
    and (select count(*) = count(distinct i) from jsonb_array_elements(f -> 'sentenceIds') i)
    and (select count(*) = count(distinct k) from jsonb_array_elements(f -> 'evidenceRefKeys') k);
end;
$$;

-- jsonb array of whole numbers or strings, in order, as SQL arrays
create function private.grant_json_int_array(p jsonb) returns int[]
language sql immutable set search_path = ''
as $$
  select coalesce(array_agg((e.v #>> '{}')::int order by e.n), '{}') from jsonb_array_elements(p) with ordinality e (v, n)
$$;
create function private.grant_json_text_array(p jsonb) returns text[]
language sql immutable set search_path = ''
as $$
  select coalesce(array_agg(e.v #>> '{}' order by e.n), '{}') from jsonb_array_elements(p) with ordinality e (v, n)
$$;

revoke execute on function private.grant_practice_score(jsonb), private.grant_proposal_versions(bigint), private.grant_versions_hash(bigint[]),
  private.grant_review_code_finding_ok(bigint, jsonb), private.grant_review_finding_ok(public.grant_reviews, jsonb), private.grant_json_int_array(jsonb),
  private.grant_json_text_array(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- asking for a review

-- A review round of the proposal's current text (spec §13): p_code_findings are compliance()'s findings, which the Review action works out
-- from the proposal's research and the workspace's documents. The round records the current version ids and their hash and the AI scope
-- now; it runs under every scope (no gate: review is allowed under strategy_outline_review_only, spec §7.1). Each code finding is saved
-- open, unless the round before holds a code finding of the same rule and subject (section, sentences, sources; for a gap, or a finding on
-- no section and no source, its words too) that a person rejected or noted: that status, note and person carry over (ruling T16-d; fixed
-- never carries, the check is recomputed).
-- Then one result to come and one review_proposal job per published criterion of the input, or, with no published rubric, per section with
-- words. Fix round 1 (M3): p_version_ids are the current version ids the action's compliance pass read; when the current ones differ (a
-- section was saved in between) the request is refused with 40001, so the round never covers text the pass did not read. Fix round 1
-- (M5): a section whose current version has no words (no paragraph, such as one started over by hand) is in the round's versions, so the
-- round still covers the whole current text, but it is not reviewed: no paid call, no result row, and no criterion job is given it (the
-- review_proposal job leaves it out); the compliance pass still lists it when it is required. Returns the round's id. 42501 for a
-- proposal the caller does not reach; 22023 off drafting and internal review or outside the platform, with hint no_text when no section
-- has words, with hint code_findings for findings in another form, with hint no_criteria for a published rubric whose criteria cannot be
-- read; GR101 on research a newer input replaced; 55000 while a round is running; 40001 as above; GR044 for a promise, odds or AI-tool word
-- in a finding. Audited.
create function public.grant_review_request(p_proposal_id bigint, p_code_findings jsonb, p_version_ids bigint[]) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_p public.grant_proposals;
  v_app jsonb;
  v_packet jsonb;
  v_ids bigint[];
  v_no int;
  v_prev bigint;
  v_id bigint;
  v_jobs int := 0;
  r record;
  v_me uuid := (select auth.uid());
begin
  select p.* into v_p from public.grant_proposals p
  where p.id = p_proposal_id and p.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'proposal not found' using errcode = '42501';
  end if;
  select to_jsonb(a) into v_app from public.grant_applications a where a.id = v_p.application_id;
  if v_app ->> 'prep_track' = 'outside' or coalesce(v_app ->> 'stage', '') not in ('drafting', 'internal_review') then
    raise exception 'A review runs while the application is at drafting or internal review, on the platform.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_writer_inputs i where i.id = v_p.input_id and i.superseded_at is not null) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101';
  end if;
  if exists (select 1 from public.grant_reviews x where x.proposal_id = v_p.id and x.status = 'running') then
    raise exception 'A review of this application is running. Its findings appear here when it is done.' using errcode = '55000';
  end if;
  v_ids := private.grant_proposal_versions(v_p.id);
  if v_ids is distinct from (select coalesce(array_agg(x order by x), '{}') from unnest(p_version_ids) x) then
    raise exception 'A section changed while the review was being set up. Ask for the review again.' using errcode = '40001';
  end if;
  if not exists (select 1 from public.grant_section_versions v where v.id = any (v_ids) and jsonb_array_length(v.body -> 'paragraphs') > 0) then
    raise exception 'Write a section before asking for a review.' using errcode = '22023', hint = 'no_text';
  end if;
  if jsonb_typeof(p_code_findings) is distinct from 'array' then
    raise exception 'These compliance findings are not in the expected form.' using errcode = '22023', hint = 'code_findings';
  end if;
  if jsonb_array_length(p_code_findings) > 500
     or exists (select 1 from jsonb_array_elements(p_code_findings) f where not private.grant_review_code_finding_ok(v_p.id, f)) then
    raise exception 'These compliance findings are not in the expected form.' using errcode = '22023', hint = 'code_findings';
  end if;
  perform private.grant_writer_banned_refuse(array(select f ->> 'text' from jsonb_array_elements(p_code_findings) f)
                                             || array(select f ->> 'advice' from jsonb_array_elements(p_code_findings) f));

  v_no := coalesce((select max(x.round_no) from public.grant_reviews x where x.proposal_id = v_p.id), 0) + 1;
  select x.id into v_prev from public.grant_reviews x where x.proposal_id = v_p.id and x.round_no = v_no - 1;
  insert into public.grant_reviews (client_id, workspace_id, proposal_id, round_no, input_id, version_ids, versions_hash, scope, requested_by)
  values (v_p.client_id, v_p.workspace_id, v_p.id, v_no, v_p.input_id, v_ids, private.grant_versions_hash(v_ids),
          (select s.scope from public.grant_ai_drafting_scope(v_p.application_id) s), v_me)
  returning id into v_id;

  insert into public.grant_review_findings (client_id, workspace_id, review_id, severity, kind, section_id, sentence_ids, evidence_ref_keys, text, advice,
                                            origin, code_rule, status, status_note, status_by, status_at)
  select v_p.client_id, v_p.workspace_id, v_id, x.f ->> 'severity', x.f ->> 'kind', x.section, x.sentences, x.refs, btrim(x.f ->> 'text'),
         btrim(x.f ->> 'advice'), 'code', x.f ->> 'rule', coalesce(c.status, 'open'), c.status_note, c.status_by, c.status_at
  from (select e.f, e.n, (e.f ->> 'sectionId')::bigint as section, private.grant_json_int_array(e.f -> 'sentenceIds') as sentences,
               private.grant_json_text_array(e.f -> 'evidenceRefKeys') as refs
        from jsonb_array_elements(p_code_findings) with ordinality e (f, n)) x
  left join lateral (
    select o.status, o.status_note, o.status_by, o.status_at from public.grant_review_findings o
    where o.review_id = v_prev and o.origin = 'code' and o.status in ('rejected', 'noted') and o.code_rule = x.f ->> 'rule'
      and o.section_id is not distinct from x.section and o.sentence_ids = x.sentences and o.evidence_ref_keys = x.refs
      -- a gap's subject is its sentence's words, and a finding on no section and no source (a deadline line) is its words
      and (o.text = btrim(x.f ->> 'text') or (o.kind <> 'missing_evidence' and (o.section_id is not null or cardinality(o.evidence_ref_keys) > 0)))
    order by o.id
    limit 1) c on true
  order by x.n;

  select i.packet into v_packet from public.grant_writer_inputs i where i.id = v_p.input_id;
  if v_packet #>> '{packet,rubric,published}' = 'true' and jsonb_typeof(v_packet #> '{packet,rubric,criteria}') = 'array' then
    insert into public.grant_review_criteria (client_id, workspace_id, review_id, criterion_ref_key)
    select v_p.client_id, v_p.workspace_id, v_id, 'item:' || (c.v ->> 'id')
    from jsonb_array_elements(v_packet #> '{packet,rubric,criteria}') with ordinality c (v, n)
    where (c.v ->> 'id') ~ '^-?[0-9]{1,19}$'
    order by c.n;
  else
    insert into public.grant_review_criteria (client_id, workspace_id, review_id, section_id)
    select v_p.client_id, v_p.workspace_id, v_id, s.id from public.grant_proposal_sections s
    join public.grant_section_versions v on v.id = s.current_version_id
    where s.proposal_id = v_p.id and jsonb_array_length(v.body -> 'paragraphs') > 0 -- M5: a section with no words is not reviewed
    order by s.position, s.id;
  end if;
  for r in select c.criterion_ref_key, c.section_id from public.grant_review_criteria c where c.review_id = v_id order by c.id loop
    perform private.grant_job_enqueue('review_proposal', jsonb_build_object('reviewId', v_id, 'criterionRefKey', r.criterion_ref_key, 'sectionId', r.section_id),
                                      v_p.client_id, null, null);
    v_jobs := v_jobs + 1;
  end loop;
  if v_jobs = 0 then -- with sections that have words, only a published rubric whose criteria cannot be read gives none
    raise exception 'The research lists no criteria to review against.' using errcode = '22023', hint = 'no_criteria';
  end if;

  perform private.audit((select c.agency_id from public.clients c where c.id = v_p.client_id), v_p.client_id, 'grant_review.request', 'grant_review',
    v_id::text, null,
    jsonb_build_object('proposal_id', v_p.id, 'round_no', v_no, 'versions_hash', private.grant_versions_hash(v_ids), 'jobs', v_jobs,
                       'code_findings', jsonb_array_length(p_code_findings)), v_me);
  return v_id;
end;
$$;
revoke execute on function public.grant_review_request(bigint, jsonb, bigint[]) from public, anon, service_role;
grant execute on function public.grant_review_request(bigint, jsonb, bigint[]) to authenticated;

-- ---------------------------------------------------------------- a criterion's result (the review_proposal job)

-- One job's result (spec §13.2), saved by the review_proposal job after checkReview: p is exactly {criterionRefKey, sectionId (one of the
-- two, the other null), weightPoints (weightsOf's, or null), level, reason, runId, findings}, each finding exactly {severity, kind, sectionId,
-- sentenceIds, evidenceRefKeys, text, advice, suggestedText}. The result's points are its share of the score; its findings are saved open,
-- of its criterion and run (replacement text only on a full_drafting round, 23514). When the round's last result is saved the round is done:
-- its score from the SQL twin over the weighted results (null when none is weighted), its open critical and major findings counted, and the
-- requester and the client's owners and admins told. P0002 for a round that is gone; 22023 for a round that is over, a result the round does
-- not wait for, a run that is not an answered review run of this result or already holds one, or p in another form (a finding on a section
-- or sentence the round did not review); GR117 for a finding citing a key that is neither a ref of the round's input nor a line of the
-- proposal's current budget; GR044 for a promise, odds or AI-tool word.
create function public.grant_review_save(p_review_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_r public.grant_reviews;
  v_c public.grant_review_criteria;
  v_run bigint;
  v_w numeric;
  v_level text := p ->> 'level';
  v_score jsonb;
  v_critical int;
  v_major int;
begin
  select x.* into v_r from public.grant_reviews x where x.id = p_review_id for update;
  if not found then
    raise exception 'review not found' using errcode = 'P0002';
  end if;
  if v_r.status <> 'running' then
    raise exception 'This review round is over.' using errcode = '22023';
  end if;
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'A result is a JSON object.' using errcode = '22023';
  end if;
  if array(select k from jsonb_object_keys(p) k order by k collate "C")
     <> array['criterionRefKey', 'findings', 'level', 'reason', 'runId', 'sectionId', 'weightPoints'] then
    raise exception 'This result is not in the expected form.' using errcode = '22023';
  end if;
  select c.* into v_c from public.grant_review_criteria c
  where c.review_id = v_r.id
    and case when jsonb_typeof(p -> 'criterionRefKey') = 'string' and jsonb_typeof(p -> 'sectionId') = 'null' then c.criterion_ref_key = p ->> 'criterionRefKey'
             when jsonb_typeof(p -> 'criterionRefKey') = 'null' and jsonb_typeof(p -> 'sectionId') = 'number' and (p ->> 'sectionId') ~ '^[1-9][0-9]{0,17}$'
               then c.section_id = (p ->> 'sectionId')::bigint
             else false end
  for update;
  if not found or v_c.level is not null then
    raise exception 'This result is not one the round waits for.' using errcode = '22023';
  end if;
  v_run := case when jsonb_typeof(p -> 'runId') = 'number' and (p ->> 'runId') ~ '^[1-9][0-9]{0,17}$' then (p ->> 'runId')::bigint end;
  if v_run is null
     or not exists (select 1 from public.grant_writing_runs w
                    where w.id = v_run and w.workspace_id = v_r.workspace_id and w.review_id = v_r.id and w.workflow = 'review' and w.outcome = 'ok'
                      and w.criterion_ref_key is not distinct from v_c.criterion_ref_key and w.section_id is not distinct from v_c.section_id)
     or exists (select 1 from public.grant_review_criteria c where c.workspace_id = v_r.workspace_id and c.run_id = v_run) then
    raise exception 'This is not an answered review run of this result, or its result is saved already.' using errcode = '22023';
  end if;
  if v_level is null or v_level not in ('meets', 'partly', 'does_not_meet', 'cannot_judge')
     or jsonb_typeof(p -> 'reason') is distinct from 'string' or char_length(btrim(p ->> 'reason')) not between 1 and 600
     or jsonb_typeof(p -> 'weightPoints') not in ('number', 'null') or jsonb_typeof(p -> 'findings') is distinct from 'array' then
    raise exception 'This result is not in the expected form.' using errcode = '22023';
  end if;
  v_w := case when jsonb_typeof(p -> 'weightPoints') = 'number' then (p ->> 'weightPoints')::numeric end;
  if v_w <= 0 or v_w > 1000000 or (v_c.section_id is not null and v_w is not null)
     or jsonb_array_length(p -> 'findings') > 30
     or exists (select 1 from jsonb_array_elements(p -> 'findings') f where not private.grant_review_finding_ok(v_r, f)) then
    raise exception 'This result is not in the expected form.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p -> 'findings') f, jsonb_array_elements_text(f -> 'evidenceRefKeys') k (key)
             where not exists (select 1 from public.grant_writer_refs x where x.input_id = v_r.input_id and x.ref_key = k.key)
               and not exists (select 1 from public.grant_budget_lines l join public.grant_budgets b on b.id = l.budget_id
                               where b.proposal_id = v_r.proposal_id and b.current and 'budget:' || l.id = k.key)) then
    raise exception 'This source is not part of the research this text was written from.' using errcode = 'GR117';
  end if;
  perform private.grant_writer_banned_refuse(array[p ->> 'reason']
                                             || array(select f ->> 'text' from jsonb_array_elements(p -> 'findings') f)
                                             || array(select f ->> 'advice' from jsonb_array_elements(p -> 'findings') f)
                                             || array(select f ->> 'suggestedText' from jsonb_array_elements(p -> 'findings') f));

  update public.grant_review_criteria c
  set weight_points = v_w, level = v_level, reason = btrim(p ->> 'reason'), run_id = v_run,
      -- fix round 1 (M10): the criterion's own share through the twin, so the half-points rule is written once
      points = case when v_w is not null and v_level <> 'cannot_judge'
                    then (private.grant_practice_score(jsonb_build_array(jsonb_build_object('weightPoints', v_w, 'level', v_level))) ->> 'points')::numeric end
  where c.id = v_c.id;
  insert into public.grant_review_findings (client_id, workspace_id, review_id, criterion_ref_key, severity, kind, section_id, sentence_ids, evidence_ref_keys,
                                            text, advice, suggested_text, origin, run_id)
  select v_r.client_id, v_r.workspace_id, v_r.id, v_c.criterion_ref_key, x.f ->> 'severity', x.f ->> 'kind', (x.f ->> 'sectionId')::bigint,
         private.grant_json_int_array(x.f -> 'sentenceIds'), private.grant_json_text_array(x.f -> 'evidenceRefKeys'), btrim(x.f ->> 'text'),
         btrim(x.f ->> 'advice'), nullif(btrim(coalesce(x.f ->> 'suggestedText', '')), ''), 'model', v_run
  from jsonb_array_elements(p -> 'findings') with ordinality x (f, n)
  order by x.n;

  if exists (select 1 from public.grant_review_criteria c where c.review_id = v_r.id and c.level is null) then
    return;
  end if;
  v_score := (select private.grant_practice_score(jsonb_agg(jsonb_build_object('weightPoints', c.weight_points, 'level', c.level)))
              from public.grant_review_criteria c where c.review_id = v_r.id and c.weight_points is not null
              having count(*) > 0);
  select count(*) filter (where f.severity = 'critical'), count(*) filter (where f.severity = 'major') into v_critical, v_major
  from public.grant_review_findings f where f.review_id = v_r.id and f.status = 'open';
  update public.grant_reviews x
  set status = 'done', done_at = now(), open_critical_major = v_critical + v_major, points = (v_score ->> 'points')::numeric,
      points_possible = (v_score ->> 'possible')::numeric, not_judged_points = (v_score ->> 'notJudged')::numeric
  where x.id = v_r.id;
  perform private.grant_notify(v_r.client_id, array[v_r.requested_by] || private.grant_admins(v_r.client_id),
    'Review round ' || v_r.round_no || ' is done: ' || v_critical || ' critical, ' || v_major || ' major findings.',
    '/clients/' || v_r.client_id || '/grants/applications/' || (select x.application_id from public.grant_proposals x where x.id = v_r.proposal_id)
      || '/writing/review',
    'grant_review:' || v_r.proposal_id);
end;
$$;
revoke execute on function public.grant_review_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_review_save(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- a round that cannot finish

-- Fails p_review_id (if it is of p_client_id and still running) with the code its job ended with, and tells the person who asked (fix round
-- 1, M11: and, for the monthly limit, the client's owners and admins, who can raise it), keyed by the proposal so a later round refreshes
-- the notice. No API role calls it.
create function private.grant_review_ended(p_review_id bigint, p_client_id bigint, p_error text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_r public.grant_reviews;
  v_code text := coalesce(nullif(left(regexp_replace(coalesce(p_error, ''), '[^A-Za-z0-9_]', '', 'g'), 40), ''), 'failed');
begin
  update public.grant_reviews x set status = 'failed', error = v_code
  where x.id = p_review_id and x.client_id = p_client_id and x.status = 'running'
  returning x.* into v_r;
  if not found then
    return;
  end if;
  perform private.grant_notify(v_r.client_id,
    array[v_r.requested_by] || case when v_code = 'cap_reached' then private.grant_admins(v_r.client_id) else '{}'::uuid[] end,
    'Review round ' || v_r.round_no || case v_code
      when 'cap_reached' then ' could not be finished: this month''s AI allowance is used up. An owner or admin can raise it.'
      when 'stale' then ' stopped. The research changed. Take the new research to go on.'
      else ' could not be finished. Ask for a new review.' end,
    '/clients/' || v_r.client_id || '/grants/applications/' || (select x.application_id from public.grant_proposals x where x.id = v_r.proposal_id)
      || '/writing/review',
    'grant_review:' || v_r.proposal_id);
end;
$$;
revoke execute on function private.grant_review_ended(bigint, bigint, text) from public, anon, authenticated, service_role;

-- As grant_writer_section_failed: a review_proposal job that ends failed (a refusal, a bad or cut-off answer, the monthly limit, research
-- that changed, a run paid for whose result was lost; its last try; a lock that ran out on its last try) fails its round with the job's code,
-- if the round is still running. Best effort: it never stops the job's own end.
create function private.grant_writer_review_failed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.payload ->> 'reviewId' ~ '^[1-9][0-9]{0,17}$' then
    perform private.grant_review_ended((new.payload ->> 'reviewId')::bigint, new.client_id, new.last_error_code);
  end if;
  return null;
exception when others then
  return null;
end;
$$;
revoke execute on function private.grant_writer_review_failed() from public, anon, authenticated, service_role;
create trigger grant_writer_review_failed after update of status on public.grant_jobs
  for each row when (new.kind = 'review_proposal' and new.status = 'failed' and old.status is distinct from 'failed')
  execute function private.grant_writer_review_failed();

-- ---------------------------------------------------------------- people resolve findings (spec §13.6)

-- Sets a finding's status: fixed with p_version_id, a version of the finding's section newer than the one the round reviewed (any version of
-- it when the round saw none); rejected or noted with p_note, 10 to 1,000 characters. A finding never closes on its own, and is never set back
-- to open here. Rejecting or noting a critical finding (closing it without a fix) needs an owner or admin (GR113). Only while the
-- application is at drafting or internal review, on the platform. 42501 for a finding the caller does not reach; 22023 for another status
-- (hint status), a missing or short note (hint note), a version that is not a newer one of the finding's section (hint version), or off
-- those stages; GR044 for a promise, odds or AI-tool word in the note. Audited.
create function public.grant_finding_set(p_finding_id bigint, p_status text, p_note text, p_version_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_f public.grant_review_findings;
  v_r public.grant_reviews;
  v_app jsonb;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_me uuid := (select auth.uid());
begin
  select f.* into v_f from public.grant_review_findings f
  where f.id = p_finding_id and f.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'finding not found' using errcode = '42501';
  end if;
  select x.* into v_r from public.grant_reviews x where x.id = v_f.review_id;
  select to_jsonb(a) into v_app from public.grant_applications a join public.grant_proposals x on x.application_id = a.id where x.id = v_r.proposal_id;
  if v_app ->> 'prep_track' = 'outside' or coalesce(v_app ->> 'stage', '') not in ('drafting', 'internal_review') then
    raise exception 'Findings change while the application is at drafting or internal review, on the platform.' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('fixed', 'rejected', 'noted') then
    raise exception 'A finding is fixed, rejected or noted.' using errcode = '22023', hint = 'status';
  end if;
  if (p_status <> 'fixed' and v_note is null) or char_length(v_note) not between 10 and 1000 then
    raise exception 'Say why, in 10 characters or more.' using errcode = '22023', hint = 'note';
  end if;
  if p_status <> 'fixed' and v_f.severity = 'critical' and not private.is_client_admin(v_f.client_id) then
    raise exception 'Only an owner or admin can do this.' using errcode = 'GR113';
  end if;
  if (p_status = 'fixed') <> (p_version_id is not null)
     or (p_status = 'fixed' and not exists (
           select 1 from public.grant_section_versions v
           where v.id = p_version_id and v.section_id = v_f.section_id
             and v.version_no > coalesce((select o.version_no from public.grant_section_versions o
                                          where o.id = any (v_r.version_ids) and o.section_id = v_f.section_id), 0))) then
    raise exception 'Choose a version of this section saved after the review.' using errcode = '22023', hint = 'version';
  end if;
  perform private.grant_writer_banned_refuse(array[v_note]);

  update public.grant_review_findings f
  set status = p_status, status_note = v_note, status_by = v_me, status_at = now(), fixed_version_id = p_version_id
  where f.id = v_f.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_f.client_id), v_f.client_id, 'grant_finding.set', 'grant_review_finding',
    v_f.id::text, jsonb_build_object('status', v_f.status, 'fixed_version_id', v_f.fixed_version_id),
    jsonb_build_object('status', p_status, 'fixed_version_id', p_version_id, 'note', v_note), v_me);
end;
$$;
revoke execute on function public.grant_finding_set(bigint, text, text, bigint) from public, anon, service_role;
grant execute on function public.grant_finding_set(bigint, text, text, bigint) to authenticated;

-- "Use this wording" (spec §13.6): the finding's replacement text takes the place of its one sentence's text in the section's current
-- version, which must be the version the round reviewed; the sentence keeps its id, kind and sources. Model-written text, so the AI gate is
-- asked first (GR043, GR046) and the version is the model's (action review_suggestion, the run that wrote the wording), saved through the
-- shared version write (which asks the gate again and runs every sentence rule; p_trace_flags are the number and name flags the action's
-- checkAnswer found on the sentences it kept as they were). The finding is then fixed by that version. Only while the application is at
-- drafting, on the platform. Returns the version's id. 42501 for a finding the caller does not reach; 22023 off drafting or outside the
-- platform, with hint no_suggestion for a finding with no wording for one sentence, with hint not_open for one closed already; GR101 on
-- research a newer input replaced; 40001 when the section changed since the review. Audited.
create function public.grant_finding_apply(p_finding_id bigint, p_trace_flags jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_f public.grant_review_findings;
  v_r public.grant_reviews;
  v_p public.grant_proposals;
  v_s public.grant_proposal_sections;
  v_body jsonb;
  v_new jsonb;
  v_w record;
  v_me uuid := (select auth.uid());
begin
  select f.* into v_f from public.grant_review_findings f where f.id = p_finding_id and f.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'finding not found' using errcode = '42501';
  end if;
  select x.* into v_r from public.grant_reviews x where x.id = v_f.review_id;
  v_p := private.grant_plan_proposal(v_r.proposal_id); -- reach, drafting and the platform's track; the proposal locked
  perform private.grant_ai_drafting_require(v_p.application_id); -- GR043, GR046: before anything else is checked
  select f.* into v_f from public.grant_review_findings f where f.id = p_finding_id for update;
  if v_f.origin <> 'model' or v_f.suggested_text is null or v_f.section_id is null or cardinality(v_f.sentence_ids) <> 1 then
    raise exception 'This finding has no wording to use.' using errcode = '22023', hint = 'no_suggestion';
  end if;
  if v_f.status <> 'open' then
    raise exception 'This finding is closed already.' using errcode = '22023', hint = 'not_open';
  end if;
  if exists (select 1 from public.grant_writer_inputs i where i.id = v_p.input_id and i.superseded_at is not null) then
    raise exception 'The research changed since this text was written. Take the new research before going on.' using errcode = 'GR101';
  end if;
  select s.* into v_s from public.grant_proposal_sections s where s.id = v_f.section_id for update;
  select v.body into v_body from public.grant_section_versions v where v.id = v_s.current_version_id;
  if v_s.current_version_id is null or not (v_s.current_version_id = any (v_r.version_ids))
     or not exists (select 1 from jsonb_path_query(v_body, '$.paragraphs[*].sentences[*].id') i where i = to_jsonb(v_f.sentence_ids[1])) then
    raise exception 'This section changed since the review. Ask for a new review, or change it by hand.' using errcode = '40001';
  end if;
  select jsonb_build_object('paragraphs', jsonb_agg(jsonb_build_object('sentences',
           (select jsonb_agg(case when x.s -> 'id' = to_jsonb(v_f.sentence_ids[1]) then jsonb_set(x.s, '{text}', to_jsonb(v_f.suggested_text)) else x.s end
                             order by x.m)
            from jsonb_array_elements(g.v -> 'sentences') with ordinality x (s, m))) order by g.n))
  into v_new
  from jsonb_array_elements(v_body -> 'paragraphs') with ordinality g (v, n);

  select * into v_w from private.grant_section_version_write(v_s, v_p, v_new, 'review_suggestion', 'model', v_f.run_id, v_s.current_version_id,
                                                             p_trace_flags, 0, v_me);
  update public.grant_review_findings f
  set status = 'fixed', fixed_version_id = v_w.o_id, status_note = null, status_by = v_me, status_at = now()
  where f.id = v_f.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_f.client_id), v_f.client_id, 'grant_finding.apply', 'grant_review_finding',
    v_f.id::text, jsonb_build_object('status', v_f.status, 'version_id', v_s.current_version_id),
    jsonb_build_object('status', 'fixed', 'version_id', v_w.o_id, 'version_no', v_w.o_no, 'flags', v_w.o_flags), v_me);
  return v_w.o_id;
end;
$$;
revoke execute on function public.grant_finding_apply(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_finding_apply(bigint, jsonb) to authenticated;
