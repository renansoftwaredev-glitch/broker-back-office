-- Funding & Credit pack Task 1, fix round 1: no update bypasses the grant audit. 20261009094940_client_grants.sql stays as committed.
-- A grant has no field that can change: its client, member and kind are what it is. So a grant changes only by a delete and an insert,
-- which the audit_client_grants trigger records (grant.removed, grant.added); an update is refused (0A000), whoever sends it (the service
-- role has the update privilege). Refusing keeps two audit codes and no row that could be rewritten silently; auditing updates would add a
-- third code for something the app never does.
-- The one update allowed is the foreign key clearing created_by when the account that gave the grant is deleted (on delete set null):
-- it changes no power, and refusing it would block deleting that account.

-- Security definer, owned by postgres, called only as a trigger (FC1).
create function private.freeze_client_grants() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not (old.created_by is not null and new.created_by is null
          and to_jsonb(new) - array['created_by', 'updated_at'] = to_jsonb(old) - array['created_by', 'updated_at']) then
    raise exception 'A grant is not changed in place: take it away and give it again.' using errcode = '0A000';
  end if;
  return new;
end;
$$;

revoke execute on function private.freeze_client_grants() from public, anon, authenticated, service_role;

create trigger freeze_client_grants before update on public.client_grants
  for each row execute function private.freeze_client_grants();
