-- Automation engine Task 3, review fixes. 20261010165720_engine_tables.sql stays as committed.
-- 1. EN25: tasks.engine_key is set by the engine only (service role, or a definer a member calls). A member cannot claim a key first.
-- 2. EN26: a workflow draft and a version definition are JSON objects of at most 512 KB.
-- 3. A run that is not a test run has a version.

-- ---------------------------------------------------------------- 1. engine keys

-- Security invoker on purpose: current_user is then the role that wrote the row. A member writing directly is 'authenticated'; inside
-- a postgres-owned definer a member calls it is 'postgres'; the engine route is 'service_role'. (A definer here would always see its
-- owner; auth.role() would read the member's claims inside a definer too.) The body reads no table. On insert old is null, so the one
-- test covers an insert that sets a key and an update that changes one.
create function private.tasks_engine_key_guard() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user = 'authenticated' and new.engine_key is distinct from old.engine_key then
    raise exception 'Only the automation engine sets a task''s engine key' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.tasks_engine_key_guard() from public, anon, authenticated;

create trigger engine_key_guard before insert or update of engine_key on public.tasks
  for each row execute function private.tasks_engine_key_guard();

-- ---------------------------------------------------------------- 2. size and shape of a definition

-- 512 × 1024 bytes of the database's text of the JSON (jsonb::text puts a space after every ':' and ','), DEFINITION_MAX_BYTES in
-- src/lib/automation/definition.ts. 100 steps fit easily.
alter table public.workflows
  add constraint workflows_draft_check check (octet_length(draft::text) <= 524288 and jsonb_typeof(draft) = 'object');
alter table public.workflow_versions
  add constraint workflow_versions_definition_check check (octet_length(definition::text) <= 524288 and jsonb_typeof(definition) = 'object');

-- ---------------------------------------------------------------- 3. a live run has a version

alter table public.enrollments add constraint enrollments_version_check check (test or version_id is not null);
