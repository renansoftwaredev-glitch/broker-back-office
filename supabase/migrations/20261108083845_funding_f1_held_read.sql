-- Task F1-2e (rulings EN665, EN667, EN673, EN677, C430; funding spec revision 1.6 §7, §11.4, §13.2, §13.3, §13.5, §14.3, §17.0): the
-- portal's reads. Two new service-role definers beside the other link definers, each taking the client and the token's hash and finding
-- the link through the one check (private.document_link_by_token), so a dead, expired or other client's link reads nothing and says nothing
-- about why; and one private helper. Nothing is written and no existing function is re-created (EN673: a held box is unticked through
-- link_preferences_set as it is, whose newer consent row takes it off the list, as step 2 leaves it, R2-m2).
--  * link_held_boxes: the link contact's boxes held from step 1 on this link (channel, purpose, since), oldest first, leaving out a box that
--    has a consent row for its channel and purpose from when it was held or later. Never the evidence, another contact's or link's rows.
--  * link_portal_view: the file view's data (EN677, F1-5b's input in task-f1-5-report.md): the client's pack and the contact's two choices
--    on record (C430); the header and the specialist card; the deal's route facts while the deal is still the link contact's; the link's
--    items with who asked, the due date and the item key; each permission given on the link with its date and text version. A lender is
--    named only once the contact authorized sharing with that lender (by id, by name, or by its class: package_check's own rule); the
--    submission facts only with the lender hub on the plan (as the link's offers, PL17). Never staff notes, money figures, evidence, an IP
--    or another person's data.
--  * private.link_lender_name: that lender rule.
-- Every definer: search_path ''; the public ones revoked from public, anon and authenticated and granted to the service role only; the
-- private helper to no API role.

-- The lender's name when this contact has a data-sharing grant in force that covers it (20261011004306_lender_hub_gate.sql's package_check:
-- the lender by id, by name in a grant naming no ids, or its class in words); null otherwise.
create function private.link_lender_name(p_client_id bigint, p_contact_id bigint, p_lender_id bigint) returns text
language sql stable set search_path = ''
as $$
  select x.name from public.lenders x
  where x.client_id = p_client_id and x.id = p_lender_id
    and coalesce(
      private.authorization_in_force(p_client_id, p_contact_id, 'data_sharing', jsonb_build_object('lender_ids', jsonb_build_array(x.id))),
      (select a.id from public.authorizations a
       where a.id = private.authorization_in_force(p_client_id, p_contact_id, 'data_sharing', jsonb_build_object('lender_names', jsonb_build_array(x.name)))
         and not (a.scope ? 'lender_ids')),
      private.authorization_in_force(p_client_id, p_contact_id, 'data_sharing',
                                     jsonb_build_object('lender_classes', jsonb_build_array(private.lender_class_words(x.class))))) is not null;
$$;
revoke execute on function private.link_lender_name(bigint, bigint, bigint) from public, anon, authenticated, service_role;

-- (a) The boxes this link's contact ticked on step 1, held on this link until the first step 2 (§11.4), for step 2 and the preferences page
-- to show (C419, F1-4). A box with a consent row for its channel and purpose captured when it was held or later is left out, as step 2
-- leaves it (link_application_answers, 20261107193227_funding_f1_intake_fix_2.sql): the applicant already chose.
create function public.link_held_boxes(p_client_id bigint, p_token_hash bytea)
returns table (channel text, purpose text, since timestamptz)
language sql stable security definer set search_path = ''
as $$
  select h.channel, h.purpose, h.created_at
  from private.funding_intake_held_consents h
  join private.document_link_by_token(p_client_id, p_token_hash) l on l.id = h.link_id and l.contact_id = h.contact_id
  where h.client_id = p_client_id
    and not exists (select 1 from public.consents k
                    where k.client_id = h.client_id and k.contact_id = h.contact_id and k.channel = h.channel and k.purpose = h.purpose
                      and k.captured_at >= h.created_at)
  order by h.created_at, h.id;
$$;
revoke execute on function public.link_held_boxes(bigint, bytea) from public, anon, authenticated;
grant execute on function public.link_held_boxes(bigint, bytea) to service_role;

-- (e) to (h), (j) The portal's file view (§13.2, §13.3, §13.5, §14.3, §17.0): null for a dead link. Dates as stored (timestamps; funded_on
-- as the pack's date field), for the page to show in the client's time zone.
create function public.link_portal_view(p_client_id bigint, p_token_hash bytea) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_by_token(p_client_id, p_token_hash);
  v_deal public.opportunities;
  v_broker public.broker_profiles;
  v_hub boolean;
  v_file jsonb;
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
      -- every item the link asks (documents, conditions, permissions; as the deal page counts them) accepted: when the last one was
      'items_accepted_at', (select max(q.updated_at) from public.document_requests q
                            where q.client_id = p_client_id and q.link_id = v_link.id and q.kind in ('document', 'stip', 'authorization')
                            having count(*) > 0 and bool_and(q.status in ('accepted', 'done'))),
      'funded_on', case when v_deal.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$' then v_deal.custom ->> 'funded_on' end)
    into v_file
    from public.pipelines p where p.client_id = p_client_id and p.id = v_deal.pipeline_id;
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
                       where q.client_id = p_client_id and q.link_id = v_link.id and q.kind in ('document', 'stip')), '[]'),
    -- (h) each permission given on the link: when the contact agreed, and the version of the text agreed
    'signed', coalesce((select jsonb_agg(jsonb_build_object('request_id', q.id, 'agreed_at', a.captured_at, 'version', t.version) order by q.position, q.id)
                        from public.document_requests q
                        join public.authorizations a on a.client_id = q.client_id and a.id = q.authorization_id
                                                     and a.contact_id = v_link.contact_id and a.status = 'granted'
                        join public.authorization_texts t on t.client_id = a.client_id and t.id = a.text_id
                        where q.client_id = p_client_id and q.link_id = v_link.id and q.kind = 'authorization' and q.status = 'done'), '[]'));
end;
$$;
revoke execute on function public.link_portal_view(bigint, bytea) from public, anon, authenticated;
grant execute on function public.link_portal_view(bigint, bytea) to service_role;
