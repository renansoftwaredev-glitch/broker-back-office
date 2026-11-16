-- Task F2-A0 (funding spec §5.2 h, G5; ruling EN881): the four F-2 client messages and their rules. Only adds rules.
--  * client_messages: content_class adds 'offer' (the TS ContentClass, src/lib/funding/templates.ts); the {link} check adds the two new
--    templates that carry the link (fee_agreement_ready, owner_sign_ready); client_messages_offer_check keeps the two offer emails
--    (renewal_ready, growth_steps) to rows a person approved, so client_message_queue (any member) never queues one past the Send dialog.
--  * public.client_message_approve re-created from its newest body (20261110142407_funding_f1_offer_fees.sql), every guard kept, and:
--    - the four templates go only on a business funding deal;
--    - fee_agreement_ready: an open deal, the deal's contact, the open link with an open fee_terms request, else FN010;
--    - owner_sign_ready: an open deal; the owner in p_values.contact_id (another contact of the deal's company with 20% or more) is the
--      message's contact, on that owner's open link with an application request, else FN010; contact_id is never stored;
--    - renewal_ready and growth_steps: class offer, a won or lost deal (the closed-deal refusal is not theirs), the deal's contact with
--      email marketing consent (the newest row granted), no link, no reminders;
--    - each new template has its own fallback task title, with the recipient's first name.
-- The send gate is not touched: its text list (gate 2a) holds no 'offer' and a funding client texts only status_update and
-- appointment_reminder, so an offer email is never texted; a demo client's every send is blocked first (DEMO_CLIENT, demo_no_sends).
-- The send (src/lib/connectors/client-messages.ts) sends the offer class by email only, as marketing.
-- search_path = ''; grants restated.

-- ---------------------------------------------------------------- client_messages

alter table public.client_messages
  drop constraint client_messages_content_class_check,
  add constraint client_messages_content_class_check check (content_class in ('status', 'document', 'stip', 'appointment', 'offer')),
  drop constraint client_messages_link_check,
  add constraint client_messages_link_check check (
    template not in ('documents_missing', 'stip_requested', 'offer_ready', 'application_ready', 'application_continue', 'link_new',
                     'fee_agreement_ready', 'owner_sign_ready')
    or (link_id is not null and (approval = 'system' or approved_at is not null))),
  add constraint client_messages_offer_check check (template not in ('renewal_ready', 'growth_steps') or approved_at is not null);

-- ---------------------------------------------------------------- client_message_approve (newest body: 20261110142407_funding_f1_offer_fees.sql)

-- As there, with the F2-A0 parts marked.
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
  v_template text := p_template; -- C480: the template the message goes with
  v_contact bigint; -- F2-A0: who the message goes to (the deal's contact, or the owner of owner_sign_ready)
  v_first text; -- F2-A0: the recipient's first name, as the refusals and fallback titles say it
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
  if p_template is null or p_template not in ('documents_missing', 'stip_requested', 'offer_ready', 'application_ready', 'status_update',
                                              'fee_agreement_ready', 'owner_sign_ready', 'renewal_ready', 'growth_steps') then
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
  -- F2-A0 (§5.2 h, G5): the four F-2 messages are business funding documents and offers; funding is never offered to consumers
  if p_template in ('fee_agreement_ready', 'owner_sign_ready', 'renewal_ready', 'growth_steps')
     and not exists (select 1 from public.pipelines p where p.client_id = v_deal.client_id and p.id = v_deal.pipeline_id and p.key = 'business_funding') then
    raise exception 'This message is for business funding deals only.' using errcode = '22023';
  end if;
  v_contact := v_deal.contact_id;
  -- F2-A0 (§5.2 h, §6.3): an owner's signature goes to that owner, another contact of the deal's company with a whole share of 20% or more
  -- (a JSON number, as private.funding_items_held counts owners)
  if p_template = 'owner_sign_ready' then
    v_contact := case when v_values ->> 'contact_id' ~ '^[1-9][0-9]{0,17}$' then (v_values ->> 'contact_id')::bigint end;
    if not exists (select 1 from public.contacts k
                   cross join lateral (select case when jsonb_typeof(k.custom -> 'ownership_percent') = 'number' then (k.custom ->> 'ownership_percent')::numeric end as share) s
                   where k.client_id = v_deal.client_id and k.id = v_contact and k.id <> v_deal.contact_id and k.company_id = v_deal.company_id
                     and s.share = trunc(s.share) and s.share between 20 and 100) then
      raise exception 'Only owners with 20%% or more are asked.' using errcode = '22023';
    end if;
  end if;
  select nullif(btrim(k.first_name), '') into v_first from public.contacts k where k.client_id = v_deal.client_id and k.id = v_contact;
  if p_template in ('renewal_ready', 'growth_steps') then
    -- F2-A0 (§5.2 h, G5): the two "other funding" emails go on a won or lost deal, under the contact's email marketing consent
    if v_deal.status not in ('won', 'lost') then
      raise exception 'This email goes only on a won or lost deal.' using errcode = '22023';
    end if;
    if coalesce((select c.status from public.consents c
                 where c.client_id = v_deal.client_id and c.contact_id = v_contact and c.channel = 'email' and c.purpose = 'marketing'
                 order by c.captured_at desc, c.id desc limit 1), '') <> 'granted' then
      raise exception '%', format('%s has not agreed to emails about other funding. Call instead.', coalesce(v_first, 'This contact')) using errcode = '22023';
    end if;
  -- fix round 1 (I2): nothing more goes to the client of a closed deal (the send would skip it, DEAL_CLOSED)
  elsif v_deal.status is distinct from 'open' then
    raise exception 'This deal is closed: nothing more goes to the client.' using errcode = '22023';
  end if;
  if p_template not in ('status_update', 'renewal_ready', 'growth_steps') then
    -- C480 (Task F1-2j, task-f1-8-review.md M3): a lender's item reminded with the stip email, while none of its keys still waits as a
    -- lender's item on an open link and an open link asks them as the catalogue's requests that wait (F1-2i's "Photo ID, owner 2 of 2"
    -- beside a condition of the key still Requested, or one whose file the client already sent), goes with the template of that open
    -- request's kind: the documents email, which lists them. Fix round 2 (EN763, M1): checked key by key, so mixed keys with a lender's
    -- item still waiting keep the stip email's own refusal (FN010). A key no open link asks is still FN010.
    if p_template = 'stip_requested'
       and not exists (select 1 from public.document_links l
                       where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                         and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                         and private.client_message_link_waits(l.client_id, l.id, 'stip_requested', v_keys))
       and exists (select 1 from public.document_links l
                   where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                     and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                     and private.client_message_link_asks(l.client_id, l.id, 'documents_missing', v_keys)
                     and private.client_message_link_waits(l.client_id, l.id, 'documents_missing', v_keys)) then
      v_template := 'documents_missing';
    end if;
    -- the deal's open links for its contact (F2-A0: the recipient's), as stip_ask_client and offer_publish find them (EN154: issued, or made
    -- in the last minute), newest first; fix round 1 (I2): the newest that asks for what the message names (the items the send reads), not
    -- just the newest
    select l.id into v_link_id
    from public.document_links l
    where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
      and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
      and case v_template
            when 'offer_ready' then true
            when 'application_ready' then exists (select 1 from public.document_requests r
                                                  where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application' and r.status <> 'done')
            -- F2-A0: the owner's own link that asks their signature; the link that asks the fee agreement
            when 'owner_sign_ready' then exists (select 1 from public.document_requests r
                                                 where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'application' and r.status <> 'done')
            when 'fee_agreement_ready' then exists (select 1 from public.document_requests r
                                                    where r.client_id = l.client_id and r.link_id = l.id and r.kind = 'authorization'
                                                      and r.authorization_kind = 'fee_terms' and r.status <> 'done')
            else private.client_message_link_asks(l.client_id, l.id, v_template, v_keys)
                 -- fix round 2 (RR-M3): "every item" goes where an item still waits; items named keep the newest link that asks them
                 and (cardinality(v_keys) > 0 or private.client_message_link_waits(l.client_id, l.id, v_template, v_keys)) end
    order by l.created_at desc, l.id desc
    limit 1;
    if v_link_id is null then
      -- F2-A0 (§5.2 h): the Ask button made the link, so pressing it again is the way out
      if v_template = 'fee_agreement_ready' then
        raise exception '%', format('No open link of this deal asks for the fee agreement. Press Ask %s again.', coalesce(v_first, 'the contact')) using errcode = 'FN010';
      elsif v_template = 'owner_sign_ready' then
        raise exception '%', format('No open link of this deal asks %s to sign the application. Press Ask %s again.', coalesce(v_first, 'the owner'), coalesce(v_first, 'the owner'))
          using errcode = 'FN010';
      elsif not exists (select 1 from public.document_links l
                     where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                       and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')) then
        raise exception 'This deal has no open link for its contact. Make one first.' using errcode = '22023';
      elsif v_template = 'application_ready' then
        raise exception 'This deal''s link has no application to sign.' using errcode = '22023';
      -- fix round 2 (RR-M3): "every item", and links ask for items but none of them waits any more
      elsif cardinality(v_keys) = 0
            and exists (select 1 from public.document_links l
                        where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_contact
                          and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
                          and private.client_message_link_asks(l.client_id, l.id, v_template, v_keys)) then
        raise exception 'We already have everything this message asks for.' using errcode = '22023';
      end if;
      raise exception 'No open link of this deal asks for these items. Ask for them on the client''s link first.' using errcode = 'FN010';
    end if;
    -- a message whose every item the client already sent would skip itself at once (RECEIVED): the member is told now; F1-2g fix round 1
    -- (M3): in plain words, whoever sent it (staff may hold it in the vault)
    if v_template in ('documents_missing', 'stip_requested')
       and not private.client_message_link_waits(v_deal.client_id, v_link_id, v_template, v_keys) then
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
    select v_deal.client_id, v_contact, v_deal.id, v_template,
           case v_template when 'stip_requested' then 'stip' when 'documents_missing' then 'document' when 'application_ready' then 'document'
                           when 'fee_agreement_ready' then 'document' when 'owner_sign_ready' then 'document'
                           when 'renewal_ready' then 'offer' when 'growth_steps' then 'offer' else 'status' end,
           v_values - array['business', 'first_name', 'link', 'missing', 'total', 'stip', 'count', 'contact_id'], -- F2-A0: the owner is the row's contact
           left(case v_template when 'fee_agreement_ready' then format('Send %s the fee agreement', coalesce(v_first, 'the contact'))
                                when 'owner_sign_ready' then format('Ask %s to sign the application', coalesce(v_first, 'the owner'))
                                when 'renewal_ready' then format('Call %s about a renewal', coalesce(v_first, 'the contact'))
                                when 'growth_steps' then format('Call %s about the growth steps', coalesce(v_first, 'the contact'))
                else 'Send the client: ' || case v_template when 'documents_missing' then 'Documents still missing' when 'stip_requested' then 'One more item'
                                                            when 'offer_ready' then 'Your offer is ready to review'
                                                            when 'application_ready' then 'Your application is ready to sign' else 'An update on your file' end end, 200),
           -- the deal owner while they work on the client, else the member who approved
           case when v_deal.client_id in (select private.client_ids_of(v_deal.owner_user_id)) then v_deal.owner_user_id else (select auth.uid()) end,
           now() + d.n * interval '1 day', 'person', (select auth.uid()), v_approved, v_link_id, v_keys
    from unnest(case when v_reminders then array[0, 1, 3, 7] else array[0] end) d (n)
    returning id
  )
  select array_agg(made.id order by made.id) into v_ids from made;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_deal.client_id), v_deal.client_id, 'funding.message_approve', 'opportunity',
                        v_deal.id::text, null,
                        jsonb_build_object('template', v_template, 'item_keys', to_jsonb(v_keys), 'reminders', v_reminders, 'messages', to_jsonb(v_ids)),
                        (select auth.uid()));
  return v_ids[1];
end;
$$;
revoke execute on function public.client_message_approve(bigint, text, jsonb, text[], boolean) from public, anon, authenticated, service_role;
grant execute on function public.client_message_approve(bigint, text, jsonb, text[], boolean) to authenticated;
