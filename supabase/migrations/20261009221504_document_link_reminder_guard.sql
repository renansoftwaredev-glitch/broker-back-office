-- Funding & Credit pack Task 13, fix round 2. Members never write a link's reminder_task_id: not on insert, not null to a task, not a task
-- to another or to null. Only two paths write it:
--  * document_link_create, when it makes the link's reminder. It is security invoker (row-level security decides who makes a link), so its
--    update arrives as the member's. It marks that one write with a transaction-local setting naming the new link (trifecta.link_reminder),
--    which no API role can set: PostgREST exposes the public schema only, and set_config is in pg_catalog.
--  * the foreign key's set-null when the task is deleted. A definer keeps the request's role setting, and so does the referential action
--    (checked on the local stack: role "authenticated", current_user "postgres", trigger depth 2), so the guard lets a change to null
--    through when it runs under another trigger (pg_trigger_depth() > 1); a member's own update runs at depth 1.
-- Both functions keep their security mode, search_path and grants (restated).

-- As 20261009215708_document_link_review_reminder.sql, plus the member rules for reminder_task_id above (42501).
create or replace function private.document_links_guard_update() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := current_setting('role') = 'authenticated';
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
     or (new.uploads <> old.uploads and v_member)
     or (old.reminder_task_id is not null and new.reminder_task_id is distinct from old.reminder_task_id and new.reminder_task_id is not null)
     or (v_member and new.reminder_task_id is distinct from old.reminder_task_id
         -- the foreign key's set-null, under the delete of the task
         and not (new.reminder_task_id is null and pg_trigger_depth() > 1)
         -- document_link_create giving its new link the reminder it just made
         and not (old.reminder_task_id is null and current_setting('trifecta.link_reminder', true) = new.id::text)) then
    raise exception 'Only a link''s expiry changes, and a turned-off link stays off.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_links_guard_update() from public, anon, authenticated, service_role;

-- As 20261009215708_document_link_review_reminder.sql, except that the reminder's write is marked for the guard (and unmarked after).
create or replace function public.document_link_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_token_hash bytea,
  p_expires_at timestamptz, p_items jsonb, p_due_at timestamptz) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_item jsonb;
  v_scope jsonb;
  v_link_id bigint;
  v_documents bigint;
  v_task_id bigint;
begin
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
  values (p_client_id, p_contact_id, p_opportunity_id, p_token_hash, p_expires_at, (select auth.uid()))
  returning id into v_link_id;

  if not (p_expires_at > now()) then
    raise exception 'a link expires in the future' using errcode = '22023';
  end if;
  if p_opportunity_id is not null
     and not exists (select 1 from public.opportunities o
                     where o.client_id = p_client_id and o.id = p_opportunity_id and o.contact_id = p_contact_id) then
    raise exception 'the deal is not the contact''s' using errcode = '22023';
  end if;
  if coalesce(case when jsonb_typeof(p_items) = 'array' then jsonb_array_length(p_items) end, 0) not between 1 and 50 then
    raise exception 'a link asks for 1 to 50 items' using errcode = '22023';
  end if;

  for v_item in select e from jsonb_array_elements(p_items) e loop
    if coalesce(v_item ->> 'kind', '') not in ('document', 'stip', 'authorization') then
      raise exception 'a link asks for documents, stips and authorizations' using errcode = '22023';
    end if;
    if v_item ->> 'kind' = 'authorization'
       and not exists (select 1 from public.authorization_texts t where t.client_id = p_client_id and t.kind = v_item ->> 'authorization_kind') then
      raise exception 'no published text for this authorization' using errcode = '22023';
    end if;
    v_scope := coalesce(v_item -> 'scope', '{}');
    if jsonb_typeof(v_scope) <> 'object' then
      raise exception 'a scope is an object' using errcode = '22023';
    end if;
    if v_scope - public.authorization_scope_keys(case when v_item ->> 'kind' = 'authorization' then v_item ->> 'authorization_kind' end)
       <> '{}'::jsonb then
      raise exception 'a scope key that is not on the list for this item' using errcode = '22023';
    end if;
    if v_scope -> 'attested' is not null and p_opportunity_id is null then
      raise exception 'attested figures need the deal they are for' using errcode = '22023';
    end if;
  end loop;

  insert into public.document_requests (client_id, link_id, kind, position, title, class, authorization_kind, text_id, scope)
  select p_client_id, v_link_id, i.e ->> 'kind',
         row_number() over (order by i.e ->> 'kind' = 'authorization',
                                     array_position(array['e_records', 'data_sharing', 'credit_pull', 'application', 'fee_terms', 'texts',
                                                          'privacy_notice', 'report_import', 'share_summary'], i.e ->> 'authorization_kind'),
                                     i.n),
         case when i.e ->> 'kind' = 'authorization' then t.title else nullif(btrim(i.e ->> 'title'), '') end, -- an authorization: its text's
         i.e ->> 'class', i.e ->> 'authorization_kind', t.id,
         coalesce(i.e -> 'scope', '{}')
  from jsonb_array_elements(p_items) with ordinality i (e, n)
  left join lateral (select t.id, t.title from public.authorization_texts t
                     where i.e ->> 'kind' = 'authorization' and t.client_id = p_client_id and t.kind = i.e ->> 'authorization_kind'
                     order by t.version desc
                     limit 1) t on true;

  select count(*) into v_documents from public.document_requests r where r.link_id = v_link_id and r.kind in ('document', 'stip');
  if v_documents > 0 then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    values (p_client_id, p_contact_id, p_opportunity_id, format('Documents still missing: %s of %s', v_documents, v_documents), p_due_at,
            (select auth.uid()))
    returning id into v_task_id;
    perform set_config('trifecta.link_reminder', v_link_id::text, true);
    update public.document_links set reminder_task_id = v_task_id where id = v_link_id;
    perform set_config('trifecta.link_reminder', '', true);
  end if;
  return v_link_id;
end;
$$;

revoke execute on function public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz) from public, anon;
grant execute on function public.document_link_create(bigint, bigint, bigint, bytea, timestamptz, jsonb, timestamptz) to authenticated;
