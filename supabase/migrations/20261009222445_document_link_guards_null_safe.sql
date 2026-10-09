-- Funding & Credit pack Task 13, fix round 3 (re-review of 75e5cd4). Both guards keep their security mode, search_path and revokes.
--  * Important: the link guard failed open. In a session that has never run document_link_create, the marker
--    current_setting('trifecta.link_reminder', true) is null, so the exemption evaluated to null, the whole condition to null, and
--    `if null` did not raise: a member could give a link a reminder. Every branch is now null-safe (the marker is coalesced to '').
--  * The nested change to null is the foreign key's set-null only when the old task is really gone.
--  * M2 in the request guard too: a member's change of a document or stip to "accepted" needs its file stored (22023), as
--    document_request_review does, so a direct update cannot accept a file still uploading.

-- As 20261009221504_document_link_reminder_guard.sql, with the null-safe marker and the tighter set-null exemption.
create or replace function private.document_links_guard_update() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := coalesce(current_setting('role', true) = 'authenticated', false);
begin
  if tg_op = 'INSERT' then
    if v_member then
      if new.reminder_task_id is not null then
        raise exception 'A link''s reminder is set by document_link_create only.' using errcode = '42501';
      end if;
      new.created_at := now();
    end if;
    return new;
  end if;
  if (new.client_id, new.contact_id, new.token_hash, new.created_by, new.created_at)
       is distinct from (old.client_id, old.contact_id, old.token_hash, old.created_by, old.created_at)
     or (new.opportunity_id is distinct from old.opportunity_id and new.opportunity_id is not null)
     or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at)
     or (new.uploads is distinct from old.uploads and v_member)
     or (old.reminder_task_id is not null and new.reminder_task_id is distinct from old.reminder_task_id and new.reminder_task_id is not null)
     or (v_member and new.reminder_task_id is distinct from old.reminder_task_id
         -- the foreign key's set-null, under the delete of the task: nested, and the task is gone
         and not (new.reminder_task_id is null and pg_trigger_depth() > 1
                  and not exists (select 1 from public.tasks t where t.client_id = old.client_id and t.id = old.reminder_task_id))
         -- document_link_create giving its new link the reminder it just made (the marker is unset in a cold session: '')
         and not (old.reminder_task_id is null and coalesce(current_setting('trifecta.link_reminder', true), '') = new.id::text)) then
    raise exception 'Only a link''s expiry changes, and a turned-off link stays off.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_links_guard_update() from public, anon, authenticated, service_role;

-- As 20261009215708_document_link_review_reminder.sql, plus M2 for a member's direct change: "accepted" needs the request's file stored.
create or replace function private.document_requests_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := current_setting('role') = 'authenticated';
begin
  if tg_op = 'INSERT' then
    if v_member and (new.status <> 'needed'
                     or num_nonnulls(new.received_at, new.vault_document_id, new.authorization_id, new.reason, new.stip_id, new.offer_id) > 0) then
      raise exception 'A request starts as needed.' using errcode = '42501';
    end if;
    if v_member and not private.authorization_scope_valid(new.scope) then
      raise exception 'a scope value is not valid' using errcode = '22023';
    end if;
    return new;
  end if;
  if not exists (select 1 from public.clients c where c.id = old.client_id) then
    return new;
  end if;
  if (new.client_id, new.link_id, new.kind, new.position, new.authorization_kind, new.text_id, new.scope)
       is distinct from (old.client_id, old.link_id, old.kind, old.position, old.authorization_kind, old.text_id, old.scope)
     or (old.kind = 'authorization' and (new.class, new.title) is distinct from (old.class, old.title))
     or (v_member
         and (to_jsonb(new) - array['status', 'reason', 'updated_at'] is distinct from to_jsonb(old) - array['status', 'reason', 'updated_at']
              or ((new.status, new.reason) is distinct from (old.status, old.reason)
                  and not (old.kind in ('document', 'stip') and old.status in ('received', 'accepted', 'replace')
                           and new.status in ('accepted', 'replace'))))) then
    raise exception 'What a client is asked does not change; staff review a received file only.' using errcode = '42501';
  end if;
  if v_member and (new.status, new.reason) is distinct from (old.status, old.reason)
     and not (old.client_id in (select private.vault_client_ids())) then
    raise exception 'Only someone who can open the file reviews it.' using errcode = 'CR007';
  end if;
  if v_member and new.status = 'accepted' and old.status is distinct from 'accepted'
     and not exists (select 1 from public.vault_documents d
                     where d.client_id = new.client_id and d.id = new.vault_document_id and d.status = 'stored') then
    raise exception 'accept a stored file' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_requests_guard() from public, anon, authenticated, service_role;
