-- Task F1-2b fix round 1 (ruling EN704; task-f1-2b-review.md I1, I2, M1, M2). 20261108232611_funding_f1_stips.sql, 20261108235609 and
-- 20261109000100 stay as committed. Re-created from their newest bodies (20261108232611), every guard kept (search_path '', security definer,
-- the grants: approve to authenticated only, items to the service role only):
--  * private.client_message_link_items (new): what a message of a template and items asks for on one link, with each item's status now, the
--    one read both the approval and the send use. It is client_message_items' former items part, plus:
--      - C442 through private.funding_stip_asked (20261109000100): a stip whose submission was declined or withdrawn, or of a file another
--        lender funded, is no item asked;
--      - M2: a stip staff cleared is no item asked, and one staff marked received or sent on to the lender reads as received, whatever its
--        request on the link says.
--    private.client_message_link_asks (new): whether a link asks for every item named ("every item": any document or stip).
--  * public.client_message_items: its items read through the helper, and "replaced" fixed (I1): a newer approval replaces a message only when
--    it covers it ("every item" covers every list; a list covers a list it contains, never "every item"), and a reminder gives way to an
--    older approval still running that covers it more broadly. So an older "every item" chain and a newer one-item approval never run two
--    reminder chains, and the one-item approval never stops the older message's reminders for the other items.
--  * public.client_message_approve (I2): refuses a deal that is not open; puts a documents or stip message on the newest open link that asks
--    for its items (the application on the newest that asks for it), refusing with FN010 when an open link exists but none asks for them;
--    refuses a message whose items the client already sent all of; and drops a typed {count} (filled at send, concern 4).

create function private.client_message_link_items(p_client_id bigint, p_link_id bigint, p_template text, p_item_keys text[]) returns jsonb
language sql stable set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('item_key', r.item_key, 'title', r.title,
                                               'status', case when st.status in ('received', 'sent_to_lender') and r.status in ('needed', 'replace')
                                                              then 'received' else r.status end)
                            order by r.position, r.id), '[]')
  from public.document_requests r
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

create function private.client_message_link_asks(p_client_id bigint, p_link_id bigint, p_template text, p_item_keys text[]) returns boolean
language sql stable set search_path = ''
as $$
  select case when cardinality(p_item_keys) = 0 then jsonb_array_length(x.items) > 0
              else not exists (select 1 from unnest(p_item_keys) k where not (x.items @> jsonb_build_array(jsonb_build_object('item_key', k)))) end
  from (select private.client_message_link_items(p_client_id, p_link_id, p_template, p_item_keys) as items) x;
$$;
revoke execute on function private.client_message_link_asks(bigint, bigint, text, text[]) from public, anon, authenticated, service_role;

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
            else private.client_message_link_asks(l.client_id, l.id, p_template, v_keys) end
    order by l.created_at desc, l.id desc
    limit 1;
    if v_link_id is null then
      if not exists (select 1 from public.document_links l
                     where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
                       and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')) then
        raise exception 'This deal has no open link for its contact. Make one first.' using errcode = '22023';
      elsif p_template = 'application_ready' then
        raise exception 'This deal''s link has no application to sign.' using errcode = '22023';
      end if;
      raise exception 'No open link of this deal asks for these items. Ask for them on the client''s link first.' using errcode = 'FN010';
    end if;
    -- a message whose every item the client already sent would skip itself at once (RECEIVED): the member is told now
    if p_template in ('documents_missing', 'stip_requested')
       and not exists (select 1 from jsonb_array_elements(private.client_message_link_items(v_deal.client_id, v_link_id, p_template, v_keys)) i
                       where i ->> 'status' in ('needed', 'replace')) then
      raise exception 'The client already sent everything this message asks for.' using errcode = '22023';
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

create or replace function public.client_message_items(p_client_id bigint, p_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'link_off', l.id is null or l.revoked_at is not null,
    'deal_open', coalesce(o.status = 'open', false),
    -- fix round 1 (I1): a reminder chain stops for a newer approval that covers it ("every item" covers all; a list covers a list it
    -- contains), and a reminder gives way to an older approval still running that covers it more broadly: one chain at a time, and an
    -- "every item" chain never stops for a one-item approval
    'replaced', exists (select 1 from public.client_messages n
                        where n.client_id = m.client_id and n.opportunity_id = m.opportunity_id and n.template = m.template and n.approval = 'person'
                          and n.approved_at > m.approved_at and n.status <> 'cancelled'
                          and (cardinality(n.item_keys) = 0 or (cardinality(m.item_keys) > 0 and n.item_keys @> m.item_keys)))
                or (m.id <> (select min(x.id) from public.client_messages x
                             where x.client_id = m.client_id and x.opportunity_id = m.opportunity_id and x.template = m.template
                               and x.approved_at = m.approved_at)
                    and exists (select 1 from public.client_messages o
                                where o.client_id = m.client_id and o.opportunity_id = m.opportunity_id and o.template = m.template
                                  and o.approval = 'person' and o.approved_at < m.approved_at and o.status = 'queued'
                                  and (cardinality(o.item_keys) = 0 or (cardinality(m.item_keys) > 0 and o.item_keys @> m.item_keys))
                                  and not (cardinality(m.item_keys) = 0 or (cardinality(o.item_keys) > 0 and m.item_keys @> o.item_keys)))),
    'items', private.client_message_link_items(m.client_id, m.link_id, m.template, m.item_keys))
  from public.client_messages m
  left join public.document_links l on l.client_id = m.client_id and l.id = m.link_id
  left join public.opportunities o on o.client_id = m.client_id and o.id = m.opportunity_id
  where m.client_id = p_client_id and m.id = p_id;
$$;
revoke execute on function public.client_message_items(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.client_message_items(bigint, bigint) to service_role;
