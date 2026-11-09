-- Task F1-2g (C463, ruling EN730; funding spec §14.1, §14.3, §13.4; task-f1-6b-review.md I1): an item counts once the deal's vault holds
-- it, whoever put it there and on any link or none, so staff never email a client for what they already hold. The committed migrations
-- stay as they are. One rule, read by the deal page, the portal and the send alike; only "held" leaves the vault (item keys, never a file
-- name or a value):
--  * private.funding_items_held (new): the items a deal's vault holds:
--      - bank_statements: the item asks for the last 3 months (§14.1). A read statement counts the months its saved periods end in; one not
--        read yet counts one month (§16.1: usually one file a month); one read as no statement counts none. Held at 3.
--      - owner_id and tax_return: one file of their own class (identity, tax_return). The business_document items share one class, so no
--        file can say which of them it is: they are never held.
--      - details: the deal's contact has an SSN or ITIN, a date of birth and an EIN, none disposed (link_vault_value_set's own done rule).
--    A file counts when it is stored on the deal (not on the contact only) and staff put it there, or a person accepted it on a request of
--    any link. A file the client sent counts not while it waits for review, nor once asked to replace (a replaced file stays stored on no
--    request).
--  * public.deal_items_held (new, members): the deal page's read; any member who reaches the client, the vault grant not needed.
--  * public.link_items_held (new, the service role): the portal's read for its link (src/lib/vault/link.ts linkView), only while the
--    deal is still the link's contact's, as link_portal_view shows the deal.
--  * private.client_message_link_items: re-created from its newest body (20261109020516_funding_f1_stips_fix.sql), every guard kept
--    (search_path ''): a request whose item the link's deal holds reads as accepted, so a queued reminder skips at send (RECEIVED), as
--    F1-2b's skip does, and the approval and the send read it as the deal page does.
--  * public.link_portal_view: re-created from its newest body (20261109110024_funding_f1_signed_text.sql), every guard kept (security
--    definer, search_path '', the service role only): it gives `held`, and items_accepted_at counts a held request as accepted.

create function private.funding_items_held(p_client_id bigint, p_opportunity_id bigint) returns text[]
language sql stable set search_path = ''
as $$
  with files as (
    select d.id, d.class
    from public.vault_documents d
    where d.client_id = p_client_id and d.opportunity_id = p_opportunity_id and d.status = 'stored'
      and d.class in ('bank_statement', 'identity', 'tax_return')
      and (d.source <> 'link'
           or exists (select 1 from public.document_requests r
                      where r.client_id = d.client_id and r.vault_document_id = d.id and r.status = 'accepted'))
  ),
  statements as (
    select f.id, exists (select 1 from public.statement_reads r
                         where r.client_id = p_client_id and r.vault_document_id = f.id and r.status = 'read') as read
    from files f where f.class = 'bank_statement'
  ),
  -- shortcut: any 3 months, not the latest 3; upgrade when staff keep old statements on a live deal
  months as (
    select (select count(distinct date_trunc('month', p.period_end))
            from public.statement_periods p
            join public.statement_reads r on r.client_id = p.client_id and r.id = p.read_id
            where p.client_id = p_client_id and r.status = 'read' and r.vault_document_id in (select s.id from statements s))
         + (select count(*) from statements s where not s.read) as n
  )
  select array_remove(array[
    case when (select n from months) >= 3 then 'bank_statements' end,
    -- shortcut: one photo ID holds "a photo ID for each owner"; upgrade when the file knows how many owners it has
    case when exists (select 1 from files f where f.class = 'identity') then 'owner_id' end,
    case when (select count(distinct case when v.kind in ('ssn', 'itin') then 'id' else v.kind end)
               from public.vault_values v
               join public.opportunities o on o.client_id = v.client_id and o.contact_id = v.contact_id
               where o.client_id = p_client_id and o.id = p_opportunity_id and v.disposed_at is null and v.kind in ('ssn', 'itin', 'dob', 'ein')) = 3
         then 'details' end,
    case when exists (select 1 from files f where f.class = 'tax_return') then 'tax_return' end], null);
$$;
revoke execute on function private.funding_items_held(bigint, bigint) from public, anon, authenticated, service_role;

create function public.deal_items_held(p_opportunity_id bigint) returns text[]
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client_id bigint := (select o.client_id from public.opportunities o where o.id = p_opportunity_id);
begin
  perform private.require_client_access(v_client_id); -- null (no such deal) is refused like a client out of reach
  return private.funding_items_held(v_client_id, p_opportunity_id);
end;
$$;
revoke execute on function public.deal_items_held(bigint) from public, anon, authenticated, service_role;
grant execute on function public.deal_items_held(bigint) to authenticated;

create function public.link_items_held(p_client_id bigint, p_link_id bigint) returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce((select private.funding_items_held(o.client_id, o.id)
                   from public.document_links l
                   join public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id and o.contact_id = l.contact_id
                   where l.client_id = p_client_id and l.id = p_link_id), '{}');
$$;
revoke execute on function public.link_items_held(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.link_items_held(bigint, bigint) to service_role;

create or replace function private.client_message_link_items(p_client_id bigint, p_link_id bigint, p_template text, p_item_keys text[]) returns jsonb
language sql stable set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('item_key', r.item_key, 'title', r.title,
                                               -- F1-2g (C463): the deal's vault holds the item
                                               'status', case when r.item_key = any (h.held) and r.status <> 'done' then 'accepted'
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
      -- (F1-2g): when the last one was
      'items_accepted_at', (select max(q.updated_at) from public.document_requests q
                            where q.client_id = p_client_id and q.link_id = v_link.id and q.kind in ('document', 'stip', 'authorization')
                              and private.funding_stip_asked(p_client_id, q.stip_id) -- C442
                            having count(*) > 0 and bool_and(q.status in ('accepted', 'done') or coalesce(q.item_key = any (v_held), false))),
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
