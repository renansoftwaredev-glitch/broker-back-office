-- Task 94b fix round 1 (review I1-I3, minor 4; Rulings EN209, EN210; spec §9.2, §9.3, §9.6):
--  * EN210, double opt-in everywhere: a referral from a partner's public link now works like the form. The contact and deal (or the claim)
--    are made as before, but the owner's consent is recorded only when they press the button in the confirmation email (the same
--    server-issued, hash-only, one-use, 14-day link). A link referral writes no consent row by itself.
--  * I1: giving a partner credit for a claim writes no consent row (an existing contact is never changed), and private.referral_consent
--    never grants a channel whose newest consent row is revoked (the missed-call guard of 20261014131504_text_back.sql).
--  * EN209: every referral alerts the client's owners and admins in the app at once, outside any workflow (notification_add, one key per
--    referral and person, so a retry adds nothing). The words name the partner and the business typed, never the owner's email or phone.
--  * Minor 4: referrals.confirm_sent_at, set by the server once the confirmation email went, so staff can see "Confirmation email not sent".
-- Bodies from 20261014190601_partner_referrals.sql (their only ones). Grants restated.

alter table public.referrals add column confirm_sent_at timestamptz;

-- As before, but a channel whose newest consent row (any purpose) is revoked is left alone: an opt-out is never undone by a referral.
create or replace function private.referral_consent(p_client_id bigint, p_contact_id bigint, p_referral_id bigint, p_evidence jsonb) returns void
language sql set search_path = ''
as $$
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select p_client_id, p_contact_id, ch, 'marketing', 'granted', 'partner_referral',
         (jsonb_build_object('referral_id', p_referral_id) || coalesce(p_evidence, '{}'::jsonb))::text
  from unnest(array['email', 'voice']) as ch
  where p_contact_id is not null
    and (select x.status from public.consents x where x.client_id = p_client_id and x.contact_id = p_contact_id and x.channel = ch
         order by x.captured_at desc, x.id desc limit 1) is distinct from 'revoked';
$$;
revoke execute on function private.referral_consent(bigint, bigint, bigint, jsonb) from public, anon, authenticated, service_role;

-- EN209: one alert in the app for each owner and admin of the client's agency, keyed per referral and person.
create function private.referral_alert(p_client_id bigint, p_referral_id bigint, p_text text, p_link text) returns void
language sql set search_path = ''
as $$
  select public.notification_add(p_client_id, m.user_id, p_text, p_link, 'referral:' || p_referral_id || ':' || m.user_id)
  from public.agency_members m join public.clients c on c.agency_id = m.agency_id
  where c.id = p_client_id and m.role in ('owner', 'admin');
$$;
revoke execute on function private.referral_alert(bigint, bigint, text, text) from public, anon, authenticated, service_role;

-- A referral from the partner's form (p_session_hash) or the partner's public link (p_ref_code). As before, with: a new contact keeps the
-- confirmation link's hash from either source (no consent until the owner presses its button, EN210), the send gate is asked for both,
-- the owners and admins are alerted (EN209), and the result says the source.
create or replace function public.partner_referral_submit(p_code text, p_session_hash bytea, p_ref_code text, p_referral jsonb, p_consent jsonb, p_confirm_hash bytea)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_program public.partner_programs;
  v_partner public.partners;
  v_user public.partner_users;
  v_source text;
  v_ip text := left(nullif(btrim(p_consent ->> 'ip'), ''), 100);
  v_email text := lower(btrim(p_referral ->> 'email'));
  v_phone text := btrim(p_referral ->> 'phone');
  v_first text := btrim(p_referral ->> 'first_name');
  v_last text := btrim(p_referral ->> 'last_name');
  v_business text := btrim(p_referral ->> 'business_name');
  v_purpose text := btrim(p_referral ->> 'purpose');
  v_notes text := nullif(btrim(p_referral ->> 'notes'), '');
  v_contact bigint;
  v_company bigint;
  v_deal bigint;
  v_pipeline bigint;
  v_stage bigint;
  v_referral bigint;
  v_gate jsonb;
  v_owner_mail boolean := false;
begin
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
     or v_phone is null or v_phone !~ '^\+1[2-9][0-9]{9}$' then
    raise exception 'invalid referral' using errcode = '22023';
  end if;
  select p.* into v_program from public.partner_programs p join public.clients c on c.id = p.client_id
  where p.code = p_code and c.deleted_at is null;
  if not found then
    return jsonb_build_object('result', 'none');
  end if;
  if p_session_hash is not null then
    v_source := 'form';
    select u.* into v_user from public.partner_sessions s
    join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
    where s.id_hash = p_session_hash and s.client_id = v_program.client_id and s.expires_at > now();
    select x.* into v_partner from public.partners x
    where x.client_id = v_program.client_id and x.id = v_user.partner_id and x.status = 'active'
    for update;
  else
    v_source := 'link';
    select x.* into v_partner from public.partners x
    where x.client_id = v_program.client_id and x.ref_code = p_ref_code and x.status = 'active'
    for update;
    select u.* into v_user from public.partner_users u where u.client_id = v_partner.client_id and u.partner_id = v_partner.id order by u.id limit 1;
  end if;
  if v_partner.id is null then
    return jsonb_build_object('result', 'none');
  end if;
  -- the partner row's lock makes the count and the insert one step per partner
  if (select count(*) from public.referrals r where r.client_id = v_partner.client_id and r.partner_id = v_partner.id
      and r.created_at > now() - interval '1 hour') >= 20
     or (v_source = 'link' and (select count(*) from public.referrals r where r.source = 'link' and r.owner_ip = coalesce(v_ip, 'unknown')
                                and r.created_at > now() - interval '1 hour') >= 5) then
    return jsonb_build_object('result', 'limited');
  end if;

  select k.id into v_contact from public.contacts k where k.client_id = v_partner.client_id and k.email_key = v_email order by k.id limit 1;
  if v_contact is null then
    select k.id into v_contact from public.contacts k where k.client_id = v_partner.client_id and k.phone = v_phone order by k.id limit 1;
  end if;

  if v_contact is not null then
    -- an existing contact is never changed and gets no email: the referral waits as a claim. owner_ip: the link's address, for its limit.
    insert into public.referrals (client_id, partner_id, partner_user_id, source, contact_id, first_name, last_name, business_name, purpose, notes,
                                  outcome, consent_version, consent_sha256, owner_ip, owner_user_agent)
    values (v_partner.client_id, v_partner.id, case when v_source = 'form' then v_user.id end, v_source, v_contact, v_first, v_last, v_business,
            v_purpose, v_notes, 'existing_contact', p_consent ->> 'version', p_consent ->> 'sha256',
            case when v_source = 'link' then coalesce(v_ip, 'unknown') end,
            case when v_source = 'link' then left(p_consent ->> 'user_agent', 500) end)
    returning id into v_referral;
    perform private.engine_emit(v_partner.client_id, 'referral.received', 'contact', v_contact, v_contact,
                                jsonb_build_object('match', jsonb_build_object('source', v_source),
                                                   'vars', jsonb_build_object('partner', v_partner.name, 'partner_code', v_partner.code)));
    perform private.referral_alert(v_partner.client_id, v_referral,
                                   v_partner.name || ' referred ' || v_business || '. They are already a contact: decide the credit on Partners.',
                                   '/clients/' || v_partner.client_id || '/funding/partners');
  else
    select p.id into v_pipeline from public.pipelines p where p.client_id = v_partner.client_id and p.key = v_program.pipeline_keys[1];
    select s.id into v_stage from public.pipeline_stages s where s.pipeline_id = v_pipeline order by s.position, s.id limit 1;
    if v_stage is null then
      raise exception 'The program''s pipeline is missing.' using errcode = 'PT006';
    end if;
    insert into public.companies (client_id, name) values (v_partner.client_id, v_business) returning id into v_company;
    insert into public.contacts (client_id, company_id, first_name, last_name, email, phone, source, tags)
    values (v_partner.client_id, v_company, v_first, v_last, v_email, v_phone, 'Partner referral', array['partner_referral'])
    returning id into v_contact;
    insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name, custom)
    values (v_partner.client_id, v_pipeline, v_stage, v_contact, v_company, v_business, jsonb_build_object('use_of_funds', v_purpose))
    returning id into v_deal;
    if v_notes is not null then
      insert into public.activities (client_id, contact_id, opportunity_id, type, body)
      values (v_partner.client_id, v_contact, v_deal, 'note', jsonb_build_object('text', 'Note from partner ' || v_partner.name || ': ' || v_notes));
    end if;
    insert into public.referrals (client_id, partner_id, partner_user_id, source, contact_id, opportunity_id, first_name, last_name, business_name,
                                  purpose, notes, outcome, consent_version, consent_sha256, owner_ip, owner_user_agent, confirm_hash, confirm_expires_at)
    values (v_partner.client_id, v_partner.id, case when v_source = 'form' then v_user.id end, v_source, v_contact, v_deal, v_first, v_last,
            v_business, v_purpose, v_notes, 'created', p_consent ->> 'version', p_consent ->> 'sha256',
            case when v_source = 'link' then coalesce(v_ip, 'unknown') end, case when v_source = 'link' then left(p_consent ->> 'user_agent', 500) end,
            p_confirm_hash, case when p_confirm_hash is not null then now() + interval '14 days' end)
    returning id into v_referral;
    if p_confirm_hash is not null then
      -- the confirmation is a requested transactional email (send anyway: a closed day does not hold it); the gate still refuses it on a
      -- counsel hold, a bounced address or Do not disturb
      v_gate := private.send_gate(v_partner.client_id, v_contact, 'email', 'transactional', null, 'referral_confirm', null, true, now());
      v_owner_mail := v_gate ->> 'decision' = 'send';
    end if;
    perform private.engine_emit(v_partner.client_id, 'referral.received', 'opportunity', v_deal, v_contact,
                                jsonb_build_object('match', jsonb_build_object('source', v_source),
                                                   'vars', jsonb_build_object('partner', v_partner.name, 'partner_code', v_partner.code)));
    perform private.referral_alert(v_partner.client_id, v_referral, v_partner.name || ' referred ' || v_business || '. Call the business owner soon.',
                                   '/clients/' || v_partner.client_id || '/opportunities/' || v_deal);
  end if;

  return jsonb_build_object('result', 'ok', 'referral_id', v_referral, 'client_id', v_partner.client_id, 'program', v_program.name,
                            'partner', v_partner.name, 'partner_to', v_user.email, 'partner_person', v_user.name, 'source', v_source,
                            'owner_to', case when v_owner_mail then v_email end, 'owner_first', v_first);
end;
$$;

-- As before, without the consent rows (I1): staff decide credit, never consent.
create or replace function public.partner_claim_decide(p_client_id bigint, p_referral_id bigint, p_approve boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.referrals;
  v_keys text[];
  v_deal bigint;
  v_pipeline bigint;
  v_stage bigint;
begin
  perform private.require_client_admin(p_client_id);
  if p_approve is null then
    raise exception 'approve or decline' using errcode = '22023';
  end if;
  select x.* into r from public.referrals x where x.client_id = p_client_id and x.id = p_referral_id and x.outcome = 'existing_contact' for update;
  if not found then
    raise exception 'claim not found' using errcode = 'P0002';
  end if;
  if p_approve and r.contact_id is not null then
    select p.pipeline_keys into v_keys from public.partner_programs p where p.client_id = p_client_id;
    select o.id into v_deal from public.opportunities o join public.pipelines p on p.id = o.pipeline_id
    where o.client_id = p_client_id and o.contact_id = r.contact_id and o.status = 'open' and p.key = any (v_keys)
      and not exists (select 1 from public.referrals y where y.client_id = o.client_id and y.opportunity_id = o.id)
    order by o.created_at desc, o.id desc limit 1;
    if v_deal is null then
      select p.id into v_pipeline from public.pipelines p where p.client_id = p_client_id and p.key = v_keys[1];
      select s.id into v_stage from public.pipeline_stages s where s.pipeline_id = v_pipeline order by s.position, s.id limit 1;
      if v_stage is null then
        raise exception 'The program''s pipeline is missing.' using errcode = 'PT006';
      end if;
      insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name, custom)
      select p_client_id, v_pipeline, v_stage, k.id, k.company_id, r.business_name, jsonb_build_object('use_of_funds', r.purpose)
      from public.contacts k where k.client_id = p_client_id and k.id = r.contact_id
      returning id into v_deal;
    end if;
  end if;
  update public.referrals x set outcome = case when p_approve then 'claim_approved' else 'claim_declined' end, opportunity_id = v_deal,
         decided_by = (select auth.uid()), decided_at = now()
  where x.id = r.id;
  perform private.audit(c.agency_id, c.id, case when p_approve then 'partner.claim_approved' else 'partner.claim_declined' end, 'partner',
                        r.partner_id::text, null, jsonb_build_object('referral_id', r.id, 'opportunity_id', v_deal), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
end;
$$;

-- Minor 4: the server marks a referral's confirmation email as sent once it went (service role, after the send).
create function public.partner_referral_confirm_sent(p_referral_id bigint) returns void
language sql security definer set search_path = ''
as $$
  update public.referrals r set confirm_sent_at = now() where r.id = p_referral_id and r.confirm_hash is not null and r.confirm_sent_at is null;
$$;

revoke execute on function public.partner_referral_submit(text, bytea, text, jsonb, jsonb, bytea) from public, anon, authenticated;
grant execute on function public.partner_referral_submit(text, bytea, text, jsonb, jsonb, bytea) to service_role;
revoke execute on function public.partner_referral_confirm_sent(bigint) from public, anon, authenticated;
grant execute on function public.partner_referral_confirm_sent(bigint) to service_role;
revoke execute on function public.partner_claim_decide(bigint, bigint, boolean) from public, anon, service_role;
grant execute on function public.partner_claim_decide(bigint, bigint, boolean) to authenticated;
