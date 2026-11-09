-- Task F1-2g fix round 1 (ruling EN734; task-f1-2g-review.md I1, M2, M3). The committed migrations stay as they are; each re-created
-- function starts from its newest body, every guard and grant kept.
--  * I1: what the deal's vault holds fills the catalogue's own asks, never a lender's condition. A lender asking for the newest statement,
--    a second owner's ID or a newer tax return wants a new file, so a request with a stip keeps its own status:
--      - private.client_message_link_items (newest body: 20261109165647_funding_f1_vault_held.sql): held only when r.stip_id is null, so the
--        approval finds the condition waiting and the email names and counts it, one condition or several in one press;
--      - public.link_portal_view (newest body: the same migration): items_accepted_at holds only requests with no stip.
--    (linkView and missingItems follow in src/lib/vault/link.ts and src/lib/funding/missing.ts.)
--  * M2: the link's "Documents still missing" staff task counts what the vault holds, by the same rule (a waiting request with no stip
--    whose item is held is not missing):
--      - private.document_link_reminder_recount (new): the recount, in one place;
--      - private.document_link_reminder_sync (newest body: 20261010081337_offer_choice.sql): calls it;
--      - private.document_link_reminder_vault (new) and its two triggers: a statement, photo ID or tax return file stored, disposed or moved
--        on a deal, or a statement read saved or discarded, recounts the tasks of that deal's links (never reopening a done task).
--  * M3: public.client_message_approve (newest body: 20261109030309_funding_f1_stips_fix_2.sql): a refusal because every item is in hand
--    says "We already have everything this message asks for." (staff may hold it in the vault), never that the client sent it.

create or replace function private.client_message_link_items(p_client_id bigint, p_link_id bigint, p_template text, p_item_keys text[]) returns jsonb
language sql stable set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('item_key', r.item_key, 'title', r.title,
                                               -- F1-2g (C463): the deal's vault holds the item; fix round 1 (I1): never a lender's condition
                                               'status', case when r.item_key = any (h.held) and r.stip_id is null and r.status <> 'done' then 'accepted'
                                                              when st.status in ('received', 'sent_to_lender') and r.status in ('needed', 'replace')
                                                              then 'received' else r.status end)
                            order by r.position, r.id), '[]')
  from public.document_requests r
  cross join (select private.funding_items_held(p_client_id, (select l.opportunity_id from public.document_links l
                                                              where l.client_id = p_client_id and l.id = p_link_id)) as held) h
  left join public.submission_stips st on st.client_id = r.client_id and st.id = r.stip_id
  where r.client_id = p_client_id and r.link_id = p_link_id
    and case p_template
          when 'application_ready' then r.kind = 'application'
          when 'stip_requested' then r.kind = 'stip' and r.item_key = any (p_item_keys)
          when 'documents_missing' then
            case when cardinality(p_item_keys) = 0 then r.kind in ('document', 'stip')
                 else r.kind in ('document', 'stip', 'details') and r.item_key = any (p_item_keys) end
          else false end
    and private.funding_stip_asked(r.client_id, r.stip_id)
    and st.status is distinct from 'cleared';
$$;
revoke execute on function private.client_message_link_items(bigint, bigint, text, text[]) from public, anon, authenticated, service_role;

create or replace function public.link_portal_view(p_client_id bigint, p_token_hash bytea) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_by_token(p_client_id, p_token_hash);
  v_deal public.opportunities;
  v_broker public.broker_profiles;
  v_hub boolean;
  v_file jsonb;
  v_applications jsonb := '[]';
  v_held text[] := '{}';
begin
  if v_link.id is null then
    return null;
  end if;
  v_hub := private.client_has_module(p_client_id, 'lender_hub');
  select * into v_broker from public.broker_profiles b where b.client_id = p_client_id;
  -- the deal only while it is still the link's contact's (as the link's offers, final review M1)
  select * into v_deal from public.opportunities o
  where o.client_id = p_client_id and o.id = v_link.opportunity_id and o.contact_id = v_link.contact_id;
  if v_deal.id is not null then
    v_held := private.funding_items_held(p_client_id, v_deal.id); -- F1-2g (C463)
    select jsonb_build_object(
      'pipeline', p.key,
      'stage', (select jsonb_build_object('key', s.key, 'kind', s.kind) from public.pipeline_stages s where s.client_id = p_client_id and s.id = v_deal.stage_id),
      'stage_order', coalesce((select jsonb_agg(jsonb_build_object('key', s.key, 'kind', s.kind) order by s.position, s.id)
                               from public.pipeline_stages s where s.client_id = p_client_id and s.pipeline_id = v_deal.pipeline_id), '[]'),
      'status', v_deal.status,
      'accepted', v_hub and exists (select 1 from public.submissions u
                                    where u.client_id = p_client_id and u.opportunity_id = v_deal.id and u.status in ('accepted', 'funded')),
      'accepted_lender', case when v_hub then
        (select private.link_lender_name(p_client_id, v_link.contact_id, u.lender_id) from public.submissions u
         where u.client_id = p_client_id and u.opportunity_id = v_deal.id and u.status in ('accepted', 'funded') order by u.id desc limit 1) end,
      'sent', case when v_hub then
        (select count(*) from public.submissions u where u.client_id = p_client_id and u.opportunity_id = v_deal.id and u.submitted_at is not null) else 0 end,
      'first_sent_at', case when v_hub then
        (select min(u.submitted_at) from public.submissions u where u.client_id = p_client_id and u.opportunity_id = v_deal.id) end,
      -- the application request signed by the applicant (F1-2d: only their own signature ends the link's step)
      'signed_at', (select min(r.signed_at) from public.signing_requests r
                    where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.contact_id = v_link.contact_id
                      and r.purpose = 'funding_application' and r.status = 'signed'
                      and exists (select 1 from public.signing_signers g where g.request_id = r.id and g.contact_id = r.contact_id and g.status = 'signed')),
      -- every item the link asks (documents, conditions, permissions; as the deal page counts them) accepted, or held by the deal's vault
      -- (F1-2g; fix round 1, I1: never a lender's condition): when the last one was
      'items_accepted_at', (select max(q.updated_at) from public.document_requests q
                            where q.client_id = p_client_id and q.link_id = v_link.id and q.kind in ('document', 'stip', 'authorization')
                              and private.funding_stip_asked(p_client_id, q.stip_id) -- C442
                            having count(*) > 0 and bool_and(q.status in ('accepted', 'done') or (q.stip_id is null and coalesce(q.item_key = any (v_held), false)))),
      'funded_on', case when v_deal.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$' then v_deal.custom ->> 'funded_on' end)
    into v_file
    from public.pipelines p where p.client_id = p_client_id and p.id = v_deal.pipeline_id;
    -- C441: each application the applicant signed (signed_at's rule), with the exact text kept at sign, or null for one signed before
    v_applications := coalesce((select jsonb_agg(jsonb_build_object('request_id', r.id, 'signed_at', r.signed_at, 'text', to_jsonb(t.lines))
                                                 order by r.signed_at, r.id)
                                from public.signing_requests r
                                left join private.funding_application_texts t on t.client_id = r.client_id and t.request_id = r.id
                                where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.contact_id = v_link.contact_id
                                  and r.purpose = 'funding_application' and r.status = 'signed'
                                  and exists (select 1 from public.signing_signers g where g.request_id = r.id and g.contact_id = r.contact_id and g.status = 'signed')),
                               '[]');
  end if;

  return jsonb_build_object(
    'pack', (select c.pack_key from public.clients c where c.id = p_client_id),
    -- C430: the two choices the preferences page saves, as on record (the newest row of each), so the form shows them
    'consents', jsonb_build_object(
      'email_marketing', (select jsonb_build_object('status', k.status, 'since', k.captured_at) from public.consents k
                          where k.client_id = p_client_id and k.contact_id = v_link.contact_id and k.channel = 'email' and k.purpose = 'marketing'
                          order by k.captured_at desc, k.id desc limit 1),
      'texts', (select jsonb_build_object('status', k.status, 'since', k.captured_at) from public.consents k
                where k.client_id = p_client_id and k.contact_id = v_link.contact_id and k.channel = 'sms' and k.purpose = 'transactional'
                order by k.captured_at desc, k.id desc limit 1)),
    -- the deal owner's name (never their sign-in address), the broker profile's phone and email, the business hours (§17.6 R7)
    'specialist', jsonb_build_object(
      'name', case when v_deal.id is not null then
        (select left(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 200) from auth.users u where u.id = v_deal.owner_user_id) end,
      'phone', v_broker.phone,
      'email', v_broker.email,
      'hours', coalesce((select jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI'))
                                          order by h.weekday, h.opens)
                         from public.client_business_hours h where h.client_id = p_client_id), '[]')),
    'logo_url', (select s.logo_url from public.payment_settings s where s.client_id = p_client_id and s.logo_url ~ '^https://\S+$'), -- as /b/ shows it
    'privacy_url', case when v_broker.privacy_policy_url ~* '^https?://\S+$' then v_broker.privacy_policy_url end,
    'file', v_file,
    -- (g) each document or condition the link asks: its key, its due date, and the lender that asked, named only once authorized
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                                'request_id', q.id, 'item_key', q.item_key, 'due_on', st.due_on,
                                'lender', case when v_hub then private.link_lender_name(p_client_id, v_link.contact_id, u.lender_id) end,
                                'from_lender', u.id is not null)
                              order by q.position, q.id)
                       from public.document_requests q
                       left join public.submission_stips st on st.client_id = q.client_id and st.id = q.stip_id
                       left join public.submissions u on u.client_id = st.client_id and u.id = st.submission_id
                       where q.client_id = p_client_id and q.link_id = v_link.id and q.kind in ('document', 'stip')
                         and private.funding_stip_asked(p_client_id, q.stip_id)), '[]'), -- C442
    -- (h) each permission given on the link: when the contact agreed, and the version of the text agreed; C440: when it stopped (null while in
    -- force), by private.authorization_in_force's rule: the first revocation naming it, or of its kind for that contact captured after it
    'signed', coalesce((select jsonb_agg(jsonb_build_object('request_id', q.id, 'agreed_at', a.captured_at, 'version', t.version,
                                                            'stopped_at', (select min(r.captured_at) from public.authorizations r
                                                                           where r.client_id = a.client_id and r.status = 'revoked'
                                                                             and (r.revokes_id = a.id
                                                                                  or (r.contact_id = a.contact_id and r.kind = a.kind
                                                                                      and r.captured_at > a.captured_at))))
                                         order by q.position, q.id)
                        from public.document_requests q
                        join public.authorizations a on a.client_id = q.client_id and a.id = q.authorization_id
                                                     and a.contact_id = v_link.contact_id and a.status = 'granted'
                        join public.authorization_texts t on t.client_id = a.client_id and t.id = a.text_id
                        where q.client_id = p_client_id and q.link_id = v_link.id and q.kind = 'authorization' and q.status = 'done'), '[]'),
    'applications', v_applications,
    'held', to_jsonb(v_held)); -- F1-2g (C463): the items the deal's vault holds, never a file or a value
end;
$$;
revoke execute on function public.link_portal_view(bigint, bytea) from public, anon, authenticated;
grant execute on function public.link_portal_view(bigint, bytea) to service_role;

create or replace function public.client_message_approve(p_opportunity_id bigint, p_template text, p_values jsonb, p_item_keys text[], p_reminders boolean)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_keys text[] := coalesce(p_item_keys, '{}');
  v_values jsonb := coalesce(p_values, '{}');
  v_reminders boolean := coalesce(p_reminders, false);
  v_approved timestamptz := clock_timestamp();
  v_link_id bigint;
  v_ids bigint[];
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clients c where c.id = v_deal.client_id and c.pack_key = 'funding') then
    raise exception 'Messages to clients are for deals of clients on the funding pack.' using errcode = '22023';
  end if;
  perform private.require_module(v_deal.client_id, 'lender_hub');
  if p_template in ('application_continue', 'link_new') then
    raise exception 'The system sends this message itself.' using errcode = '22023';
  end if;
  if p_template is null or p_template not in ('documents_missing', 'stip_requested', 'offer_ready', 'application_ready', 'status_update') then
    raise exception 'not a message staff approve' using errcode = '22023';
  end if;
  if v_reminders and p_template not in ('documents_missing', 'stip_requested', 'application_ready') then
    raise exception 'Reminders go only with documents, a lender''s item or the application.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_values) is distinct from 'object' then
    raise exception 'values are an object' using errcode = '22023';
  end if;
  if not (v_keys <@ private.funding_item_keys()) or cardinality(v_keys) > 20 or array_position(v_keys, null) is not null
     or (p_template = 'stip_requested' and cardinality(v_keys) = 0)
     or (p_template not in ('documents_missing', 'stip_requested') and cardinality(v_keys) > 0) then
    raise exception 'Choose the items this message asks for.' using errcode = '22023';
  end if;
  if v_deal.contact_id is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023';
  end if;
  -- fix round 1 (I2): nothing more goes to the client of a closed deal (the send would skip it, DEAL_CLOSED)
  if v_deal.status is distinct from 'open' then
    raise exception 'This deal is closed: nothing more goes to the client.' using errcode = '22023';
  end if;
  if p_template <> 'status_update' then
    -- the deal's open links for its contact, as stip_ask_client and offer_publish find them (EN154: issued, or made in the last minute), newest
    -- first; fix round 1 (I2): the newest that asks for what the message names (the items the send reads), not just the newest
    select l.id into v_link_id
    from public.document_links l
    where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
      and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
      and case p_template
            when 'offer_ready' then true
            when 'application_ready' then exists (select 1 from public.document_requests r
                                                  where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application' and r.status <> 'done')
            else private.client_message_link_asks(l.client_id, l.id, p_template, v_keys)
                 -- fix round 2 (RR-M3): "every item" goes where an item still waits; items named keep the newest link that asks them
                 and (cardinality(v_keys) > 0 or private.client_message_link_waits(l.client_id, l.id, p_template, v_keys)) end
    order by l.created_at desc, l.id desc
    limit 1;
    if v_link_id is null then
      if not exists (select 1 from public.document_links l
                     where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
                       and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')) then
        raise exception 'This deal has no open link for its contact. Make one first.' using errcode = '22023';
      elsif p_template = 'application_ready' then
        raise exception 'This deal''s link has no application to sign.' using errcode = '22023';
      -- fix round 2 (RR-M3): "every item", and links ask for items but none of them waits any more
      elsif cardinality(v_keys) = 0
            and exists (select 1 from public.document_links l
                        where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
                          and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                          and private.client_message_link_asks(l.client_id, l.id, p_template, v_keys)) then
        raise exception 'We already have everything this message asks for.' using errcode = '22023';
      end if;
      raise exception 'No open link of this deal asks for these items. Ask for them on the client''s link first.' using errcode = 'FN010';
    end if;
    -- a message whose every item the client already sent would skip itself at once (RECEIVED): the member is told now; F1-2g fix round 1
    -- (M3): in plain words, whoever sent it (staff may hold it in the vault)
    if p_template in ('documents_missing', 'stip_requested')
       and not private.client_message_link_waits(v_deal.client_id, v_link_id, p_template, v_keys) then
      raise exception 'We already have everything this message asks for.' using errcode = '22023';
    end if;
  end if;
  if p_template = 'offer_ready'
     and not exists (select 1 from public.offers f
                     join public.submissions u on u.client_id = f.client_id and u.id = f.submission_id
                     where f.client_id = v_deal.client_id and f.opportunity_id = v_deal.id and f.published_at is not null
                       and u.status not in ('declined', 'withdrawn')) then
    raise exception 'Publish the offer first.' using errcode = '22023';
  end if;

  with made as (
    insert into public.client_messages (client_id, contact_id, opportunity_id, template, content_class, "values", fallback_title, assignee_user_id, due_at,
                                        approval, approved_by, approved_at, link_id, item_keys)
    select v_deal.client_id, v_deal.contact_id, v_deal.id, p_template,
           case p_template when 'stip_requested' then 'stip' when 'documents_missing' then 'document' when 'application_ready' then 'document' else 'status' end,
           v_values - array['business', 'first_name', 'link', 'missing', 'total', 'stip', 'count'],
           'Send the client: ' || case p_template when 'documents_missing' then 'Documents still missing' when 'stip_requested' then 'One more item'
                                                  when 'offer_ready' then 'Your offer is ready to review'
                                                  when 'application_ready' then 'Your application is ready to sign' else 'An update on your file' end,
           -- the deal owner while they work on the client, else the member who approved
           case when v_deal.client_id in (select private.client_ids_of(v_deal.owner_user_id)) then v_deal.owner_user_id else (select auth.uid()) end,
           now() + d.n * interval '1 day', 'person', (select auth.uid()), v_approved, v_link_id, v_keys
    from unnest(case when v_reminders then array[0, 1, 3, 7] else array[0] end) d (n)
    returning id
  )
  select array_agg(made.id order by made.id) into v_ids from made;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_deal.client_id), v_deal.client_id, 'funding.message_approve', 'opportunity',
                        v_deal.id::text, null,
                        jsonb_build_object('template', p_template, 'item_keys', to_jsonb(v_keys), 'reminders', v_reminders, 'messages', to_jsonb(v_ids)),
                        (select auth.uid()));
  return v_ids[1];
end;
$$;
revoke execute on function public.client_message_approve(bigint, text, jsonb, text[], boolean) from public, anon, authenticated, service_role;
grant execute on function public.client_message_approve(bigint, text, jsonb, text[], boolean) to authenticated;

create function private.document_link_reminder_recount(p_client_id bigint, p_link_id bigint, p_reopen boolean) returns void
language plpgsql set search_path = ''
as $$
declare
  v_task_id bigint;
  v_held text[];
  v_missing bigint;
  v_total bigint;
begin
  select l.reminder_task_id into v_task_id from public.document_links l where l.client_id = p_client_id and l.id = p_link_id;
  if v_task_id is null then
    return;
  end if;
  perform 1 from public.tasks t where t.client_id = p_client_id and t.id = v_task_id for update;
  v_held := private.funding_items_held(p_client_id, (select l.opportunity_id from public.document_links l
                                                     where l.client_id = p_client_id and l.id = p_link_id));
  select count(*) filter (where r.status in ('needed', 'replace') and not (r.stip_id is null and coalesce(r.item_key = any (v_held), false))),
         count(*)
  into v_missing, v_total
  from public.document_requests r
  where r.client_id = p_client_id and r.link_id = p_link_id and r.kind in ('document', 'stip');
  update public.tasks t
  set title = format('Documents still missing: %s of %s', v_missing, v_total),
      done_at = case when v_missing = 0 then coalesce(t.done_at, now()) when p_reopen then null else t.done_at end
  where t.client_id = p_client_id and t.id = v_task_id;
end;
$$;
revoke execute on function private.document_link_reminder_recount(bigint, bigint, boolean) from public, anon, authenticated, service_role;

create or replace function private.document_link_reminder_sync() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_link_id bigint;
  v_reopen boolean;
begin
  if tg_op = 'DELETE' then
    v_client_id := old.client_id;
    v_link_id := old.link_id;
    v_reopen := false;
  else
    v_client_id := new.client_id;
    v_link_id := new.link_id;
    v_reopen := tg_op = 'INSERT' or new.status = 'replace';
  end if;
  if not exists (select 1 from public.clients c where c.id = v_client_id) then
    return null; -- a client or agency delete: its tasks go too
  end if;
  perform private.document_link_reminder_recount(v_client_id, v_link_id, v_reopen); -- F1-2g fix round 1 (M2): the count, in one place
  return null;
end;
$$;

revoke execute on function private.document_link_reminder_sync() from public, anon, authenticated, service_role;

-- A file of a held class, or a statement read, changed on a deal: the deal's link tasks recount (never reopened: a disposed file is an old
-- deal's). Security definer, owned by postgres, called only as a trigger.
create function private.document_link_reminder_vault() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.document_link_reminder_recount(l.client_id, l.id, false)
  from public.document_links l
  where l.client_id = new.client_id and l.reminder_task_id is not null
    and l.opportunity_id in (new.opportunity_id, case when tg_op = 'UPDATE' then old.opportunity_id end);
  return null;
end;
$$;
revoke execute on function private.document_link_reminder_vault() from public, anon, authenticated, service_role;

create trigger document_link_reminder_vault after insert or update of status, opportunity_id on public.vault_documents
  for each row when (new.class in ('bank_statement', 'identity', 'tax_return'))
  execute function private.document_link_reminder_vault();
create trigger document_link_reminder_read after insert or update of status on public.statement_reads
  for each row execute function private.document_link_reminder_vault();
