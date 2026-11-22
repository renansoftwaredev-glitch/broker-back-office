-- Grant intelligence Phase 3 Task 31 (spec §4.7, §11; Review Focus 5; rulings P7; task-31-carries.md): stored assessments.
--  * grant_assessments: one row per computation of the three assessments (Grant Match, Application Readiness, Research Confidence), like
--    grant_eligibility_checks: the check it was computed under, the brief it read (null before one exists), the numbers, every component with
--    its inputs and reason (components), the hash of its inputs and the engine version. Written by code only (src/lib/grants/assess/run.ts);
--    F4: no column of its own holds source data, and test data shows as research_confidence = 'test_data', with no band.
--  * grant_applications.latest_assessment_id: the assessment shown. A trigger clears it whenever latest_check_id changes, so an old match is
--    never shown beside a new decision ("Being recalculated" until the re-check's assessment is saved).
--  * Service role: grant_assessment_save. It refuses points on an INELIGIBLE check (and a hidden match on any other), and makes the row the
--    one shown only when it cites the application's latest check and read its data after the one shown now.

-- ---------------------------------------------------------------- the table

create table public.grant_assessments (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  eligibility_check_id bigint not null,
  brief_id bigint,
  -- spec §11.1: points out of the points that could be assessed (100 in all), never a percentage
  match_points numeric(5, 1) check (match_points >= 0),
  match_possible numeric(5, 1) check (match_possible between 0 and 100),
  match_band text check (match_band in ('strong', 'moderate', 'weak')),
  match_hidden_reason text check (match_hidden_reason in ('ineligible')),
  package_in_hand int not null check (package_in_hand >= 0),
  package_total int not null check (package_total >= package_in_hand),
  research_confidence text not null check (research_confidence in ('high', 'medium', 'low', 'insufficient', 'test_data')),
  components jsonb not null check (jsonb_typeof(components) = 'object'),
  inputs_hash text not null check (inputs_hash ~ '^[0-9a-f]{64}$'),
  engine_version text not null check (char_length(engine_version) between 1 and 100),
  computed_at timestamptz not null, -- when it read its data
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- null points with no reason fail (spec §4.7); the two are null together, and a band needs points within the possible
  constraint grant_assessments_hidden_check check ((match_hidden_reason is not distinct from 'ineligible') = (match_points is null and match_possible is null)),
  constraint grant_assessments_points_check check (num_nulls(match_points, match_possible) in (0, 2) and (match_points is null or match_points <= match_possible)
                                                   and (match_band is null or match_points is not null)),
  constraint grant_assessments_workspace_id_id_key unique (workspace_id, id),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (workspace_id, eligibility_check_id) references public.grant_eligibility_checks (workspace_id, id) on delete cascade,
  foreign key (workspace_id, brief_id) references public.grant_strategy_briefs (workspace_id, id) on delete set null (brief_id)
);
create index grant_assessments_client_workspace_idx on public.grant_assessments (client_id, workspace_id);
create index grant_assessments_application_idx on public.grant_assessments (workspace_id, application_id);
create index grant_assessments_check_idx on public.grant_assessments (workspace_id, eligibility_check_id);
create index grant_assessments_brief_idx on public.grant_assessments (workspace_id, brief_id);
create trigger set_updated_at before update on public.grant_assessments for each row execute function private.set_updated_at();

alter table public.grant_assessments enable row level security;
revoke all on public.grant_assessments from public, anon, authenticated, service_role;
grant select on public.grant_assessments to authenticated, service_role;
create policy grant_assessments_select on public.grant_assessments for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));
-- No write policy: grant_assessment_save (security definer) writes.

-- ---------------------------------------------------------------- the assessment shown

alter table public.grant_applications add column latest_assessment_id bigint;
alter table public.grant_applications add constraint grant_applications_latest_assessment_fkey
  foreign key (workspace_id, latest_assessment_id) references public.grant_assessments (workspace_id, id) on delete set null (latest_assessment_id);
create index grant_applications_latest_assessment_idx on public.grant_applications (workspace_id, latest_assessment_id);

-- spec §4.7: a new latest check makes the assessment shown out of date, whoever saves the check
create function private.grant_application_assessment_clear() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.latest_assessment_id := null;
  return new;
end;
$$;
revoke execute on function private.grant_application_assessment_clear() from public, anon, authenticated, service_role;
create trigger grant_applications_assessment_clear before update of latest_check_id on public.grant_applications
  for each row when (old.latest_check_id is distinct from new.latest_check_id) execute function private.grant_application_assessment_clear();

-- ---------------------------------------------------------------- the writer (service role, ruling P7)

-- p: eligibility_check_id (a check of this application), brief_id (one of its briefs, or null), match_points, match_possible, match_band,
-- match_hidden_reason, package_in_hand, package_total, research_confidence, components, inputs_hash, engine_version and computed_at (when it
-- read its data, with its offset). 22023 for a bad payload or a check or brief of another application; 23514 for points on an INELIGIBLE
-- check, a hidden match on any other, or a row the table's checks refuse. Returns the new id. Under the application's lock, as
-- grant_check_save, so a check saved meanwhile is seen.
create function public.grant_assessment_save(p_application_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_bad text;
  v_at timestamptz;
  v_app public.grant_applications;
  v_check public.grant_eligibility_checks;
  v_brief bigint;
  v_shown timestamptz;
  v_id bigint;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'An assessment is a JSON object.' using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (array['eligibility_check_id', 'brief_id', 'match_points', 'match_possible', 'match_band', 'match_hidden_reason', 'package_in_hand',
                        'package_total', 'research_confidence', 'components', 'inputs_hash', 'engine_version', 'computed_at']) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  perform private.grant_instants_check(p, array['computed_at']);
  v_at := (p ->> 'computed_at')::timestamptz;
  if v_at is null or v_at > now() + interval '1 minute' then
    raise exception 'An assessment needs the time it read its data, and not one in the future.' using errcode = '22023';
  end if;
  select * into v_app from public.grant_applications a where a.id = p_application_id for update;
  if not found then
    raise exception 'application not found' using errcode = '22023';
  end if;
  select * into v_check from public.grant_eligibility_checks k where k.id = (p ->> 'eligibility_check_id')::bigint and k.application_id = v_app.id;
  if not found then
    raise exception 'An assessment cites a check of its own application.' using errcode = '22023';
  end if;
  v_brief := (p ->> 'brief_id')::bigint;
  if v_brief is not null and not exists (select 1 from public.grant_strategy_briefs b where b.id = v_brief and b.application_id = v_app.id) then
    raise exception 'An assessment cites a brief of its own application.' using errcode = '22023';
  end if;
  -- spec §11.1: an INELIGIBLE customer is shown no match, and only one (the table refuses points beside the reason)
  if (v_check.decision = 'ineligible') <> (p ->> 'match_hidden_reason' is not distinct from 'ineligible') then
    raise exception 'A match is hidden exactly when the check it was computed under is Ineligible.' using errcode = '23514';
  end if;

  insert into public.grant_assessments (client_id, workspace_id, application_id, eligibility_check_id, brief_id, match_points, match_possible,
    match_band, match_hidden_reason, package_in_hand, package_total, research_confidence, components, inputs_hash, engine_version, computed_at)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_check.id, v_brief, (p ->> 'match_points')::numeric, (p ->> 'match_possible')::numeric,
          p ->> 'match_band', p ->> 'match_hidden_reason', (p ->> 'package_in_hand')::int, (p ->> 'package_total')::int, p ->> 'research_confidence',
          coalesce(nullif(p -> 'components', 'null'), '{}'), p ->> 'inputs_hash', p ->> 'engine_version', v_at)
  returning id into v_id;

  -- shown only when computed under the latest check (spec §4.7), and only a newer reading replaces the one shown
  if v_check.id is distinct from v_app.latest_check_id then
    return v_id;
  end if;
  select s.computed_at into v_shown from public.grant_assessments s where s.id = v_app.latest_assessment_id;
  if v_shown is not null and v_shown >= v_at then
    return v_id;
  end if;
  update public.grant_applications a set latest_assessment_id = v_id where a.id = v_app.id;
  return v_id;
end;
$$;
revoke execute on function public.grant_assessment_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_assessment_save(bigint, jsonb) to service_role;
