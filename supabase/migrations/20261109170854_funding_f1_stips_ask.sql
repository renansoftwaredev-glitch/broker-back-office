-- Task F1-2g, C464 (ruling EN731; task-f1-6b-rereview.md N2, N1). The committed migrations stay as they are.
--  * public.stips_ask_client (new): several of one deal's lender conditions asked in one call, each through stip_ask_client, so they all go
--    on the one link (the deal's open link, else the one the first makes, which the rest find as stip_ask_client's M3 calls do), all or
--    nothing. The action then approves one stip email for all their items (client_message_approve: its link, FN010, "already sent" and
--    cover rules), so the client gets one email chain that counts them, not one per condition. Security invoker, as stip_ask_client: the
--    member's row-level security decides which conditions they reach.
--  * public.stip_ask_client: re-created from its newest body (20261108232611_funding_f1_stips.sql), every guard kept (security invoker,
--    search_path '', authenticated only). N1: a condition asked only on links no longer open (turned off or expired), with nothing the
--    client sent there (every request still needed or asked to replace), may be asked again on an open link; one still asked on an open
--    link, or one the client answered, is still "already asked".

create or replace function public.stip_ask_client(p_stip_id bigint, p_expires_at timestamptz, p_due_at timestamptz) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_stip public.submission_stips;
  v_status text;
  v_deal_id bigint;
  v_contact_id bigint;
  v_link_id bigint;
  v_made boolean := false;
  v_position int;
  v_task_id bigint;
  v_missing bigint;
  v_total bigint;
begin
  select * into v_stip from public.submission_stips s where s.id = p_stip_id for update;
  if not found then
    raise exception 'stip not found' using errcode = '42501';
  end if;
  if v_stip.status <> 'requested'
     -- F1-2g (N1): asked only on links no longer open, and nothing sent there: it is asked again
     and not (v_stip.status = 'asked_of_client'
              and not exists (select 1 from public.document_requests r
                              join public.document_links l on l.client_id = r.client_id and l.id = r.link_id
                              where r.client_id = v_stip.client_id and r.stip_id = v_stip.id
                                and ((l.revoked_at is null and l.expires_at > now()) or r.status not in ('needed', 'replace')))) then
    raise exception 'This condition was already asked of the client.' using errcode = '22023';
  end if;
  select u.status, o.id, o.contact_id into v_status, v_deal_id, v_contact_id
  from public.submissions u
  join public.opportunities o on o.client_id = u.client_id and o.id = u.opportunity_id
  where u.client_id = v_stip.client_id and u.id = v_stip.submission_id;
  if v_status in ('declined', 'withdrawn') then
    raise exception 'This submission was declined or withdrawn: nothing more of it goes to the client.' using errcode = '22023';
  end if;

  -- M3: one link per deal, whoever asks or publishes at the same moment
  perform 1 from public.opportunities o where o.client_id = v_stip.client_id and o.id = v_deal_id for update;
  select l.id into v_link_id
  from public.document_links l
  where l.client_id = v_stip.client_id and l.opportunity_id = v_deal_id and l.contact_id = v_contact_id
    and l.revoked_at is null and l.expires_at > now()
    -- EN154: a link the server issued, or one made in the last minute whose issue is on its way (M3: calls at once share it)
    and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link_id is null then
    if v_contact_id is null then
      raise exception 'Add a contact to this deal first: the client answers on a link.' using errcode = '22023';
    end if;
    if not coalesce(p_expires_at > now(), false) then
      raise exception 'a new link needs a future expiry' using errcode = '22023';
    end if;
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_stip.client_id, v_contact_id, v_deal_id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), p_expires_at, (select auth.uid()))
    returning id into v_link_id;
    v_made := true;
  end if;

  select coalesce(max(r.position), 0) + 1 into v_position from public.document_requests r where r.client_id = v_stip.client_id and r.link_id = v_link_id;
  if v_position > 50 then -- LINK_MAX_ITEMS
    raise exception 'This link already asks for 50 items. Turn it off and ask again: a new link is made.' using errcode = '22023';
  end if;
  insert into public.document_requests (client_id, link_id, kind, position, title, class, stip_id, item_key)
  values (v_stip.client_id, v_link_id, 'stip', v_position, v_stip.title, 'business_document', v_stip.id, coalesce(v_stip.item_key, 'other'));

  -- M2: the link's reminder, made as document_link_create makes it (the trifecta.link_reminder marker for the guard)
  select l.reminder_task_id into v_task_id from public.document_links l where l.client_id = v_stip.client_id and l.id = v_link_id;
  if v_task_id is null then
    select count(*) filter (where r.status in ('needed', 'replace')), count(*) into v_missing, v_total
    from public.document_requests r
    where r.client_id = v_stip.client_id and r.link_id = v_link_id and r.kind in ('document', 'stip');
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    values (v_stip.client_id, v_contact_id, v_deal_id, format('Documents still missing: %s of %s', v_missing, v_total), p_due_at, (select auth.uid()))
    returning id into v_task_id;
    perform set_config('trifecta.link_reminder', v_link_id::text, true);
    update public.document_links set reminder_task_id = v_task_id where id = v_link_id;
    perform set_config('trifecta.link_reminder', '', true);
  end if;

  update public.submission_stips set status = 'asked_of_client' where id = v_stip.id;
  return case when v_made then v_link_id end;
end;
$$;
revoke execute on function public.stip_ask_client(bigint, timestamptz, timestamptz) from public, anon;
grant execute on function public.stip_ask_client(bigint, timestamptz, timestamptz) to authenticated;

create function public.stips_ask_client(p_stip_ids bigint[], p_expires_at timestamptz, p_due_at timestamptz) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_id bigint;
  v_link_id bigint;
  v_made bigint;
begin
  -- 20: the most items one approval names (client_message_approve)
  if coalesce(cardinality(p_stip_ids), 0) not between 1 and 20 or array_position(p_stip_ids, null) is not null
     or (select count(distinct x) from unnest(p_stip_ids) x) <> cardinality(p_stip_ids) then
    raise exception 'Choose the conditions to ask for.' using errcode = '22023';
  end if;
  if (select count(distinct u.opportunity_id)
      from public.submission_stips s join public.submissions u on u.client_id = s.client_id and u.id = s.submission_id
      where s.id = any (p_stip_ids)) > 1 then
    raise exception 'Ask for one deal''s conditions at a time.' using errcode = '22023';
  end if;
  foreach v_id in array p_stip_ids loop
    v_link_id := public.stip_ask_client(v_id, p_expires_at, p_due_at);
    v_made := coalesce(v_made, v_link_id); -- only the first call can make the link: the rest find it
  end loop;
  return v_made;
end;
$$;
revoke execute on function public.stips_ask_client(bigint[], timestamptz, timestamptz) from public, anon;
grant execute on function public.stips_ask_client(bigint[], timestamptz, timestamptz) to authenticated;
