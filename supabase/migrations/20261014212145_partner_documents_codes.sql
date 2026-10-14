-- Task 94c: PostgREST reads a SQLSTATE of PT and three digits as the HTTP status to answer with (PT402 answers 402), so PT001, PT004,
-- PT007 and PT008 made it answer with status 1, 4, 7 or 8, which no HTTP client accepts: the caller waited about a minute, then got
-- "fetch failed". The two staff functions of 20261014210405_partner_documents.sql are re-created from their only bodies with codes that
-- PostgREST passes through as they are, and nothing else changed; grants restated.
-- Codes: PD001 no program yet; PD002 the partner is paused; PD003 the program has no template for this document yet; PD004 one is still
-- waiting to be signed.

-- As in 20261014210405_partner_documents.sql, with PD001 for PT001.
create or replace function public.partner_documents_save(p_client_id bigint, p_agreement_template_id bigint, p_w9_template_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.partner_programs;
begin
  perform private.require_client_admin(p_client_id);
  select * into v_before from public.partner_programs p where p.client_id = p_client_id for update;
  if not found then
    raise exception 'Start the partner program first.' using errcode = 'PD001';
  end if;
  if exists (select 1 from unnest(array[p_agreement_template_id, p_w9_template_id]) x (id)
             where x.id is not null
               and not exists (select 1 from public.signing_templates t where t.id = x.id and t.client_id = p_client_id and t.archived_at is null)) then
    raise exception 'not a template of this client' using errcode = '22023';
  end if;
  update public.partner_programs p set agreement_template_id = p_agreement_template_id, w9_template_id = p_w9_template_id where p.id = v_before.id;
  if (v_before.agreement_template_id, v_before.w9_template_id) is distinct from (p_agreement_template_id, p_w9_template_id) then
    perform private.audit(c.agency_id, c.id, 'partner.documents_set', 'partner_program', v_before.id::text,
                          jsonb_build_object('agreement_template_id', v_before.agreement_template_id, 'w9_template_id', v_before.w9_template_id),
                          jsonb_build_object('agreement_template_id', p_agreement_template_id, 'w9_template_id', p_w9_template_id), (select auth.uid()))
    from public.clients c where c.id = p_client_id;
  end if;
end;
$$;

-- As in 20261014210405_partner_documents.sql, with PD002, PD003 and PD004 for PT004, PT007 and PT008.
create or replace function public.partner_document_send(p_client_id bigint, p_partner_id bigint, p_kind text, p_expires_at timestamptz) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_partner public.partners;
  v_user public.partner_users;
  v_template bigint;
  v_last bigint;
  v_contact bigint;
  v_request bigint;
begin
  perform private.require_client_admin(p_client_id);
  if p_kind is null or p_kind not in ('agreement', 'w9') then
    raise exception 'the agreement or the W-9' using errcode = '22023';
  end if;
  select * into v_partner from public.partners x where x.client_id = p_client_id and x.id = p_partner_id for update;
  if not found then
    raise exception 'partner not found' using errcode = 'P0002';
  end if;
  if v_partner.status <> 'active' then
    raise exception 'This partner is paused.' using errcode = 'PD002';
  end if;
  select case p_kind when 'agreement' then p.agreement_template_id else p.w9_template_id end into v_template
  from public.partner_programs p where p.client_id = p_client_id;
  if v_template is null then
    raise exception 'Choose the partner documents in Program settings first.' using errcode = 'PD003';
  end if;
  v_last := case p_kind when 'agreement' then v_partner.agreement_request_id else v_partner.w9_request_id end;
  if exists (select 1 from public.signing_requests q where q.id = v_last and q.status in ('sent', 'viewed', 'partly_signed')) then
    raise exception 'This document is still waiting to be signed.' using errcode = 'PD004';
  end if;

  v_contact := v_partner.contact_id;
  if v_contact is null then
    select u.* into v_user from public.partner_users u where u.client_id = p_client_id and u.partner_id = p_partner_id order by u.id limit 1;
    if not found then
      raise exception 'Nobody signs in for this partner.' using errcode = 'P0002';
    end if;
    select k.id into v_contact from public.contacts k where k.client_id = p_client_id and k.email_key = v_user.email order by k.id limit 1;
    if v_contact is null then
      insert into public.contacts (client_id, first_name, last_name, email, source, tags)
      values (p_client_id, split_part(btrim(v_user.name), ' ', 1),
              nullif(btrim(substr(btrim(v_user.name), char_length(split_part(btrim(v_user.name), ' ', 1)) + 1)), ''), v_user.email, 'Partner',
              array['partner'])
      returning id into v_contact;
    end if;
  end if;

  v_request := public.signing_create_from_template(p_client_id, v_template, v_contact, null, p_expires_at, null, true);
  update public.partners x
  set contact_id = v_contact,
      agreement_request_id = case when p_kind = 'agreement' then v_request else x.agreement_request_id end,
      w9_request_id = case when p_kind = 'w9' then v_request else x.w9_request_id end
  where x.id = p_partner_id;
  perform private.audit(c.agency_id, c.id, 'partner.document_sent', 'partner', p_partner_id::text, null,
                        jsonb_build_object('kind', p_kind, 'request_id', v_request), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_request;
end;
$$;

revoke execute on function public.partner_documents_save(bigint, bigint, bigint) from public, anon, service_role;
revoke execute on function public.partner_document_send(bigint, bigint, text, timestamptz) from public, anon, service_role;
grant execute on function public.partner_documents_save(bigint, bigint, bigint) to authenticated;
grant execute on function public.partner_document_send(bigint, bigint, text, timestamptz) to authenticated;
