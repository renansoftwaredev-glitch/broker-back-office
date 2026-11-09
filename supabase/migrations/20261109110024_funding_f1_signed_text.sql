-- Task F1-2f (portal reads 2; funding spec §12, §13.2, §13.4, §13.5; ruling EN702, carry C441): the exact text the applicant signs on the
-- portal's step 5 is kept at sign time and given back to the portal's What you signed, so the application's card can offer View. F1-2d's
-- records hold only the PDFs' ids, their SHA-256s, the page count and the date, and §13.2 forbids showing a stored file.
--  * private.funding_application_texts: one row per application request the portal signs: the lines step 5 showed, as the sign route
--    composed them (the application's own words as its PDF prints them, each box ticked with it in its published words and its scope in
--    words, the e-records box with its disclosure, the small print), tied to the request and its PDF's SHA-256. Never the deal's current
--    fields (it is kept from what was composed for the signature), never an identity number in full (the document prints only a last 4;
--    a sensitive number is refused, CR020). In schema private and revoked from every API role and the service role: only
--    link_application_text writes it, only link_portal_view reads it.
--  * public.link_application_text(p_client_id, p_token_hash, p_request_id, p_lines) (service role): the sign route keeps the text of the
--    request link_application_sign just made or reused, before any permission, consent or signature is written, so no signature stands
--    without its text. The link through private.document_link_take and private.link_application_check like every link definer (§19); the
--    request must be this link's own unsigned application request (its deal, its contact the one signer). A later try of the same unsigned
--    request (a reuse) keeps that try's text.
--  * private.funding_application_text_frozen: once the request is signed its text never changes, whoever writes (a trigger on update).
--    Deletes are left to the cascade from the request and the client.
--  * public.link_portal_view re-created from its body in 20261109000100_funding_f1_stip_off_link.sql, every guard kept (the one link check, the
--    deal only while it is still the link contact's, the lender hub, C440, C442), plus `applications`: each application of the deal signed by
--    the link's contact (the rule `file.signed_at` uses), oldest first, with its text or null for one signed before this task (no View).

-- ---------------------------------------------------------------- the kept text

create table private.funding_application_texts (
  client_id bigint not null,
  request_id bigint not null,
  original_sha256 bytea not null check (octet_length(original_sha256) = 32), -- the PDF signed (signing_requests.original_sha256)
  lines text[] not null check (cardinality(lines) between 1 and 1000 and array_position(lines, null) is null),
  kept_at timestamptz not null default now(),
  primary key (client_id, request_id),
  foreign key (client_id, request_id) references public.signing_requests (client_id, id) on delete cascade
);
revoke all on private.funding_application_texts from public, anon, authenticated, service_role;

create function private.funding_application_text_frozen() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if exists (select 1 from public.signing_requests r where r.client_id = old.client_id and r.id = old.request_id and r.status = 'signed') then
    raise exception 'a signed application''s text never changes' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function private.funding_application_text_frozen() from public, anon, authenticated, service_role;
create trigger frozen before update on private.funding_application_texts for each row execute function private.funding_application_text_frozen();

create function public.link_application_text(p_client_id bigint, p_token_hash bytea, p_request_id bigint, p_lines text[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities := private.link_application_check(p_client_id, v_link);
  v_request public.signing_requests;
begin
  -- the link's own unsigned application request: its deal, its contact, and that contact its one signer (link_application_sign's request)
  select r.* into v_request from public.signing_requests r
  where r.client_id = p_client_id and r.id = p_request_id and r.opportunity_id = v_deal.id and r.contact_id = v_link.contact_id
    and r.purpose = 'funding_application' and r.status in ('sent', 'viewed')
    and exists (select 1 from public.signing_signers x where x.request_id = r.id and x.position = 1 and x.contact_id = v_link.contact_id)
    and not exists (select 1 from public.signing_signers y where y.request_id = r.id and y.position > 1)
  for update;
  if not found then
    raise exception 'not this link''s application to sign' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_lines), 0) not between 1 and 1000
     or exists (select 1 from unnest(p_lines) l where l is null or char_length(l) not between 1 and 20000 or l ~ '[[:cntrl:]]')
     or (select sum(char_length(l)) from unnest(p_lines) l) > 200000 then
    raise exception 'not a text' using errcode = '22023';
  end if;
  if private.sensitive_kind(array_to_string(p_lines, E'\n')) is not null then -- §13.4: only the last 4 the document prints
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  insert into private.funding_application_texts (client_id, request_id, original_sha256, lines)
  values (p_client_id, v_request.id, v_request.original_sha256, p_lines)
  on conflict (client_id, request_id) do update set lines = excluded.lines, kept_at = now();
end;
$$;
revoke execute on function public.link_application_text(bigint, bytea, bigint, text[]) from public, anon, authenticated;
grant execute on function public.link_application_text(bigint, bytea, bigint, text[]) to service_role;

-- ---------------------------------------------------------------- the portal's view gives it back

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
                              and private.funding_stip_asked(p_client_id, q.stip_id) -- C442
                            having count(*) > 0 and bool_and(q.status in ('accepted', 'done'))),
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
    'applications', v_applications);
end;
$$;
revoke execute on function public.link_portal_view(bigint, bytea) from public, anon, authenticated;
grant execute on function public.link_portal_view(bigint, bytea) to service_role;
