-- Grant writer Phase 4 Task 4 (spec §5.2, §16.1): the proposal of an application, and starting the writing.
--  * grant_proposals: one per application. input_id is the current input; the plan columns are filled by Task 5's plan writers;
--    data_origin is copied from the input at the start and never changes (a proposal never turns from fixture to live). Only the
--    writer functions write it (no member or service-role write grant). It holds no text a person writes.
--  * grant_writing_start (members who reach the workspace): strategy_approval plus a current input (GR100 otherwise) -> drafting, one
--    proposal, one event, a notice to the workspace's staff. The same call again returns the same proposal and changes nothing.
--  * grant_writing_stage_move: in this task only the way back to drafting, with a note; Task 23 re-creates it with every guard.
-- Both refuse an application prepared outside the platform (Phase 5 C-1). prep_track is read through to_jsonb because the column does not
-- exist on this branch, and is never written here.

create table public.grant_proposals (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  workspace_id bigint not null,
  application_id bigint not null,
  input_id bigint not null,
  plan_confirmed_by uuid, -- no foreign key: the record outlives the account
  plan_confirmed_at timestamptz,
  plan_hash text check (plan_hash ~ '^[0-9a-f]{64}$'),
  data_origin text not null check (data_origin in ('live', 'simulated', 'fixture')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grant_proposals_application_id_key unique (application_id),
  constraint grant_proposals_workspace_id_id_key unique (workspace_id, id),
  foreign key (client_id, workspace_id) references public.grant_workspaces (client_id, id) on delete cascade,
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id) on delete cascade,
  foreign key (workspace_id, input_id) references public.grant_writer_inputs (workspace_id, id)
);
create index grant_proposals_client_workspace_idx on public.grant_proposals (client_id, workspace_id);
create index grant_proposals_workspace_application_idx on public.grant_proposals (workspace_id, application_id);
create index grant_proposals_workspace_input_idx on public.grant_proposals (workspace_id, input_id);

create trigger set_updated_at before update on public.grant_proposals
  for each row execute function private.set_updated_at();

alter table public.grant_proposals enable row level security;
revoke all on public.grant_proposals from public, anon, authenticated, service_role;
grant select on public.grant_proposals to authenticated, service_role;
create policy grant_proposals_select on public.grant_proposals for select to authenticated
  using (workspace_id = any (array(select private.grant_workspace_ids())));

-- ---------------------------------------------------------------- start

-- Starts the writing for an application and returns its proposal's id. 42501 for an application the caller does not reach (or none);
-- 22023 for an application prepared outside the platform; GR100 at any stage but strategy_approval, or with no current input. A proposal
-- that exists is returned as it is. Audited.
create function public.grant_writing_start(p_application_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_input public.grant_writer_inputs;
  v_id bigint;
  v_title text;
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if to_jsonb(v_app) ->> 'prep_track' = 'outside' then
    raise exception 'This application is prepared outside the platform.' using errcode = '22023';
  end if;
  select p.id into v_id from public.grant_proposals p where p.application_id = v_app.id;
  if found then
    return v_id;
  end if;
  select i.* into v_input from public.grant_writer_inputs i where i.application_id = v_app.id and i.superseded_at is null;
  if v_app.stage <> 'strategy_approval' or not found then
    raise exception 'The research for this application is not ready for writing.' using errcode = 'GR100';
  end if;

  insert into public.grant_proposals (client_id, workspace_id, application_id, input_id, data_origin, created_by)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_input.id, v_input.data_origin, v_me)
  returning id into v_id;
  update public.grant_applications a set stage = 'drafting' where a.id = v_app.id;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, 'strategy_approval', 'drafting', 'Writing started');

  select o.title into v_title from public.grant_opportunities o where o.id = v_app.opportunity_id;
  perform private.grant_notify(v_app.client_id,
    coalesce(nullif(private.grant_workspace_audience(v_app.workspace_id), '{}'), private.grant_admins(v_app.client_id)),
    'Writing started for ' || left(v_title, 200) || '.',
    '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id || '/writing',
    'grant_writing_start:' || v_app.id);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_writing.start',
    'grant_proposal', v_id::text, jsonb_build_object('stage', 'strategy_approval'),
    jsonb_build_object('stage', 'drafting', 'application_id', v_app.id, 'input_id', v_input.id, 'data_origin', v_input.data_origin), v_me);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- stage move

-- Task 4: only the way back to drafting, from internal_review or client_review, with a note of 10 to 500 characters.
-- 42501 for an application the caller does not reach; 22023 for an application prepared outside the platform, a target but drafting, a
-- stage it does not leave from, and a short note. Task 23 re-creates this function with every guard. Audited.
create function public.grant_writing_stage_move(p_application_id bigint, p_to_stage text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_note text := nullif(btrim(p_note), '');
  v_me uuid := (select auth.uid());
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids())
  for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if to_jsonb(v_app) ->> 'prep_track' = 'outside' then
    raise exception 'This application is prepared outside the platform.' using errcode = '22023';
  end if;
  if p_to_stage is distinct from 'drafting' or v_app.stage not in ('internal_review', 'client_review') then
    raise exception 'This move is not allowed.' using errcode = '22023';
  end if;
  if v_note is null or char_length(v_note) < 10 or char_length(v_note) > 500 or private.sensitive_kind(v_note) is not null then
    raise exception 'Say why the text goes back to drafting, in 10 to 500 characters and with no ID or card number.' using errcode = '22023';
  end if;

  update public.grant_applications a set stage = 'drafting' where a.id = v_app.id;
  insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_me, v_app.stage, 'drafting', v_note);
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_writing.stage_move',
    'grant_application', v_app.id::text, jsonb_build_object('stage', v_app.stage), jsonb_build_object('stage', 'drafting', 'note', v_note), v_me);
end;
$$;

revoke execute on function public.grant_writing_start(bigint), public.grant_writing_stage_move(bigint, text, text) from public, anon;
grant execute on function public.grant_writing_start(bigint), public.grant_writing_stage_move(bigint, text, text) to authenticated;
