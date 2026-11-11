-- QF-3 SA4 (QA-2 findings-access.md): private.require_client_owner checked the membership and the owner role before aal, so a
-- password-only (aal1) session learned which client ids are its agency's and whether it owns them ("MFA required" for its own client,
-- "client not found" for another's). Now MFA, and the live session (SA2), come first: a password-only session gets "MFA required" for
-- any id. The owner refusal (CR007) takes the caller's own words; the default no longer speaks of deleting a client, which the DNC
-- upload, the state settings and the outreach domain calls showed for their own refusals. The DNC upload and the state settings pass
-- their own words. client_delete and client_restore keep the default: the app says its own words for them (src/lib/actions/clients.ts).

-- A new argument with a default: the old one-argument function goes first, so no call is ambiguous (plpgsql bodies call it by name).
drop function private.require_client_owner(bigint);
create function private.require_client_owner(p_client_id bigint, p_words text default 'Only an owner can do this.') returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' or not private.session_live() then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clients c join public.agency_members m on m.agency_id = c.agency_id
                 where c.id = p_client_id and m.user_id = (select auth.uid())) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clients c join public.agency_members m on m.agency_id = c.agency_id
                 where c.id = p_client_id and m.user_id = (select auth.uid()) and m.role = 'owner') then
    raise exception '%', p_words using errcode = 'CR007';
  end if;
end;
$$;
revoke execute on function private.require_client_owner(bigint, text) from public, anon, authenticated, service_role;

-- As in 20261026070325_outreach_calls.sql; new: the DNC upload's own words.
create or replace function private.dnc_open_import(p_client_id bigint, p_import_id bigint) returns void
language plpgsql stable set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.require_client_owner(p_client_id, 'Only an owner can upload the do-not-call lists.');
  perform private.require_own_account(p_client_id);
  if p_import_id is not null and not exists (select 1 from private.dnc_imports i
                                             where i.id = p_import_id and i.started_by = (select auth.uid()) and i.finished_at is null) then
    raise exception 'This upload is not open. Start it again.' using errcode = '22023';
  end if;
end;
$$;

-- As in 20261025192817_outbound_core.sql; new: the state settings' own words.
create or replace function public.state_setting_save(p_client_id bigint, p_setting text, p_on boolean, p_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.require_client_owner(p_client_id, 'Only an owner can change the state settings.');
  if p_setting is null or p_setting not in ('texas_prospecting', 'florida_sales_calls') or p_on is null then
    raise exception 'setting' using errcode = '22023';
  end if;
  if p_on and not exists (select 1 from public.vault_documents d where d.client_id = p_client_id and d.id = p_document_id and d.status = 'stored') then
    raise exception 'Attach the registration, licence or counsel''s letter first.' using errcode = '22023';
  end if;
  insert into public.messaging_settings (client_id) values (p_client_id) on conflict (client_id) do nothing;
  update public.messaging_settings m
  set state_settings = case when p_on
                         then jsonb_set(jsonb_set(m.state_settings, array[p_setting], 'true'), array['documents', p_setting], to_jsonb(p_document_id))
                         else jsonb_set(m.state_settings, array[p_setting], 'false') #- array['documents', p_setting] end
  where m.client_id = p_client_id;
end;
$$;
