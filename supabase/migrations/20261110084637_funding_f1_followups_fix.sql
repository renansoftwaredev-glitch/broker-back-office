-- Task F1-2h fix round 1 (ruling EN749; task-f1-2h-review.md I1, M1, M3, M4). The committed migrations stay as they are.
--  * I1: the condition that owns a shared request (C474) can stop waiting while the request is open: its submission is declined or
--    withdrawn, another lender funds the file (C442), or staff clear it. The request then passes to a condition sharing it that still waits
--    (the earliest due, then the lowest id): document_requests.stip_id becomes that condition and its shared_request_id is cleared; the
--    other sharers already point at the same request. Every reader (the portal, the email, the approval, Remind, missingItems) then reads a
--    condition that waits, as it read the first one. With no condition waiting, nothing changes and the request leaves the link (C442).
--      - private.stip_request_handoff (new, search_path '', no API role's): the hand-off for one deal's open stip requests;
--      - private.stip_request_handoff_fire (new, security definer trigger, search_path '', no API role's) and two triggers: a submission's
--        status changing, and a condition leaving asked_of_client;
--      - private.document_requests_guard: re-created from its newest body (20261107020142_funding_fx0_fixes.sql), every guard kept: in a
--        member's session the hand-off may change a request's stip_id, and nothing else, while trifecta.stip_handoff names that request.
--  * M1 and M3: public.link_portal_view re-created from its newest body (20261110063821_funding_f1_portal_statements.sql), every guard kept
--    (security definer, search_path '', the service role only): a card's due date is the earliest of the waiting conditions'; the
--    statements line gives `months` (oldest first) and first_month/last_month only when the months run without a gap.
--  * private.months_apart (new, immutable, search_path '', no API role's): whole calendar months from one month's first day to another's.
--  * M4 is tests only: a statement counts the month its period ends in.

create function private.months_apart(p_from date, p_to date) returns int
language sql immutable set search_path = ''
as $$
  select ((extract(year from p_to) - extract(year from p_from)) * 12 + extract(month from p_to) - extract(month from p_from))::int;
$$;
revoke execute on function private.months_apart(date, date) from public, anon, authenticated, service_role;

create function private.stip_request_handoff(p_client_id bigint, p_opportunity_id bigint) returns void
language plpgsql set search_path = ''
as $$
declare
  v record;
begin
  for v in
    select q.id as request_id, w.id as stip_id
    from public.document_requests q
    join public.document_links l on l.client_id = q.client_id and l.id = q.link_id
    join public.submission_stips p on p.client_id = q.client_id and p.id = q.stip_id
    cross join lateral (select x.id from public.submission_stips x
                        where x.client_id = q.client_id and x.shared_request_id = q.id and x.status = 'asked_of_client'
                          and private.funding_stip_asked(x.client_id, x.id)
                        order by x.due_on nulls last, x.id
                        limit 1) w
    where q.client_id = p_client_id and l.opportunity_id = p_opportunity_id and q.kind = 'stip' and q.status in ('needed', 'replace')
      and (p.status <> 'asked_of_client' or not private.funding_stip_asked(q.client_id, q.stip_id))
    for update of q
  loop
    perform set_config('trifecta.stip_handoff', v.request_id::text, true);
    update public.document_requests set stip_id = v.stip_id where client_id = p_client_id and id = v.request_id;
    perform set_config('trifecta.stip_handoff', '', true);
    update public.submission_stips set shared_request_id = null where client_id = p_client_id and id = v.stip_id;
  end loop;
end;
$$;
revoke execute on function private.stip_request_handoff(bigint, bigint) from public, anon, authenticated, service_role;

-- Owned by postgres, called only as a trigger: a submission's status changed (its conditions may have ended, or another lender's, when it
-- funds), or a condition left asked_of_client (staff cleared it, or it was answered: then its request is no longer open and nothing moves).
create function private.stip_request_handoff_fire() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.clients c where c.id = new.client_id) then
    return null; -- a client or agency delete
  end if;
  if tg_table_name = 'submissions' then
    perform private.stip_request_handoff(new.client_id, new.opportunity_id);
  else
    perform private.stip_request_handoff(new.client_id, (select u.opportunity_id from public.submissions u where u.client_id = new.client_id and u.id = new.submission_id));
  end if;
  return null;
end;
$$;
revoke execute on function private.stip_request_handoff_fire() from public, anon, authenticated, service_role;

create trigger submissions_stip_handoff after update of status on public.submissions
  for each row when (old.status is distinct from new.status) execute function private.stip_request_handoff_fire();
create trigger submission_stips_handoff after update of status on public.submission_stips
  for each row when (old.status = 'asked_of_client' and new.status is distinct from old.status) execute function private.stip_request_handoff_fire();

create or replace function private.document_requests_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := current_setting('role') = 'authenticated';
  -- F1-2h fix round 1 (I1): private.stip_request_handoff names the request it hands to another condition; only stip_id may change then
  v_handoff text := case when tg_op = 'UPDATE' and coalesce(current_setting('trifecta.stip_handoff', true), '') = old.id::text then 'stip_id' else '' end;
begin
  if tg_op = 'INSERT' then
    if v_member and not (new.client_id = any (array(select private.accessible_client_ids()))) then
      raise exception 'new row violates row-level security policy for table "document_requests"' using errcode = '42501';
    end if;
    if v_member and (new.status <> 'needed'
                     or num_nonnulls(new.received_at, new.vault_document_id, new.authorization_id, new.reason) > 0
                     or (new.offer_id is not null
                         and coalesce(current_setting('trifecta.offer_publish', true), '') is distinct from new.offer_id::text)) then
      raise exception 'A request starts as needed.' using errcode = '42501';
    end if;
    if v_member and new.stip_id is not null
       and not exists (select 1
                       from public.submission_stips s
                       join public.submissions u on u.client_id = s.client_id and u.id = s.submission_id
                       join public.document_links l on l.client_id = new.client_id and l.id = new.link_id
                       where s.client_id = new.client_id and s.id = new.stip_id and u.opportunity_id = l.opportunity_id) then
      raise exception 'a stip is asked on a link of its deal' using errcode = '22023';
    end if;
    if v_member and not private.authorization_scope_valid(new.scope, new.client_id) then
      raise exception 'a scope value is not valid' using errcode = '22023';
    end if;
    if v_member and new.authorization_kind = 'fee_terms' then
      if not (new.scope ? 'fee_cents' or new.scope ? 'fee_bp') then
        raise exception 'a fee consent names the fee' using errcode = '22023';
      end if;
      if not (new.client_id in (select private.money_client_ids())) then
        raise exception 'Only owners, admins and staff with money access set the client''s fee.' using errcode = 'CR007';
      end if;
    end if;
    return new;
  end if;
  if not exists (select 1 from public.clients c where c.id = old.client_id) then
    return new;
  end if;
  if (new.client_id, new.link_id, new.kind, new.position, new.authorization_kind, new.text_id, new.scope)
       is distinct from (old.client_id, old.link_id, old.kind, old.position, old.authorization_kind, old.text_id, old.scope)
     or (old.kind = 'authorization' and (new.class, new.title) is distinct from (old.class, old.title))
     or (v_member
         and (to_jsonb(new) - array['status', 'reason', 'updated_at', v_handoff] is distinct from to_jsonb(old) - array['status', 'reason', 'updated_at', v_handoff]
              or ((new.status, new.reason) is distinct from (old.status, old.reason)
                  and not (old.kind in ('document', 'stip') and old.status in ('received', 'accepted', 'replace')
                           and new.status in ('accepted', 'replace'))))) then
    raise exception 'What a client is asked does not change; staff review a received file only.' using errcode = '42501';
  end if;
  if v_member and (new.status, new.reason) is distinct from (old.status, old.reason)
     and not (old.client_id in (select private.vault_client_ids())) then
    raise exception 'Only someone who can open the file reviews it.' using errcode = 'CR007';
  end if;
  if v_member and new.status = 'accepted' and old.status is distinct from 'accepted'
     and not exists (select 1 from public.vault_documents d
                     where d.client_id = new.client_id and d.id = new.vault_document_id and d.status = 'stored') then
    raise exception 'accept a stored file' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_requests_guard() from public, anon, authenticated, service_role;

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
  v_statements jsonb; -- C470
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
    -- C470: the statements line's facts, months and a date only (never a number): the first and last of the newest 3 months read (the
    -- months the six numbers are worked out over), and when the six were confirmed, only while all six are confirmed since the newest read
    -- was saved or discarded (Funding HQ's rule, figuresWaitingFrom), so the portal never says the team confirmed what staff see waiting
    -- fix round 1 (M3): the months as a list, oldest first, and a first and last month only when they run without a gap (never a range
    -- over a month not read)
    select jsonb_build_object('months', jsonb_agg(to_char(m.month, 'YYYY-MM') order by m.month),
                              'first_month', case when private.months_apart(min(m.month), max(m.month)) = count(*) - 1 then to_char(min(m.month), 'YYYY-MM') end,
                              'last_month', case when private.months_apart(min(m.month), max(m.month)) = count(*) - 1 then to_char(max(m.month), 'YYYY-MM') end,
                              'confirmed_at', (select max(f.confirmed_at) from public.statement_figures f
                                               where f.client_id = p_client_id and f.opportunity_id = v_deal.id
                                               having count(*) filter (where f.confirmed_at >= (select max(case r.status when 'read' then r.read_at else r.discarded_at end)
                                                                                                  from public.statement_reads r
                                                                                                  where r.client_id = p_client_id and r.opportunity_id = v_deal.id
                                                                                                    and r.status in ('read', 'discarded'))) = 6))
    into v_statements
    from (select distinct date_trunc('month', p.period_end)::date as month -- the month a statement ends in (M4), as a date
          from public.statement_periods p
          join public.statement_reads r on r.client_id = p.client_id and r.id = p.read_id
          where p.client_id = p_client_id and p.opportunity_id = v_deal.id and r.opportunity_id = v_deal.id and r.status = 'read'
          order by 1 desc limit 3) m
    having count(*) > 0;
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
                                -- fix round 1 (M1): the earliest due date of the request's condition and of the conditions sharing it that
                                -- still wait (C474)
                                'request_id', q.id, 'item_key', q.item_key,
                                'due_on', least(st.due_on, (select min(x.due_on) from public.submission_stips x
                                                            where x.client_id = q.client_id and x.shared_request_id = q.id and x.status = 'asked_of_client'
                                                              and private.funding_stip_asked(x.client_id, x.id))),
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
    'held', to_jsonb(v_held), -- F1-2g (C463): the items the deal's vault holds, never a file or a value
    'statements', v_statements); -- C470: null with no read statement, or once the deal is no longer the link contact's
end;
$$;
revoke execute on function public.link_portal_view(bigint, bytea) from public, anon, authenticated;
grant execute on function public.link_portal_view(bigint, bytea) to service_role;
