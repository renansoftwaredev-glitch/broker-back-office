-- Task 94c fix round 1 (task-94c-review.md; Rulings EN211, EN212, EN212b). Every changed function is re-created from its newest body (named
-- above each), grants restated, no overloads (a changed signature is dropped first).
--  * EN211: PostgREST answers a SQLSTATE of PT and three digits with that number as the HTTP status, so the 94a/94b refusals PT001-PT006 (in six functions: partner_claim_decide raises PT006 too) hung
--    and failed with "fetch failed". They become PD001 (no program yet), PD005 (not a funding client), PD006 (email already used), PD002
--    (paused), PD007 (3 live links), PD008 (the program's pipeline is missing). New: PD009 (no W-9 for a partner who earns no commission).
--  * Review I2: a partner's documents and taxpayer ID belong to the person signed in. partner_documents_read shows a document as theirs only
--    when its signer's email is the session's, and the TIN only when the contact's is; partner_tin_save refuses another person's contact;
--    partner_document_send makes or finds the contact of the current sign-in email when the stored one has another email.
--  * EN212, EN212b: partners.earns_commission (default no, existing partners no). No: no W-9 is read, saved or sent (PD009), and the
--    agreement goes from partner_programs.unpaid_agreement_template_id (the agreement without the pay clause). partner_set_commission
--    (owners and admins, audited partner.commission_set) and partner_add's p_earns_commission set it.

-- ---------------------------------------------------------------- columns

alter table public.partners add column earns_commission boolean not null default false;
alter table public.partner_programs
  add column unpaid_agreement_template_id bigint,
  add constraint partner_programs_unpaid_agreement_template_fkey foreign key (client_id, unpaid_agreement_template_id)
    references public.signing_templates (client_id, id) on delete set null (unpaid_agreement_template_id);
create index partner_programs_unpaid_agreement_template_idx on public.partner_programs (client_id, unpaid_agreement_template_id);

-- ---------------------------------------------------------------- EN211: the 94a and 94b refusals

-- As in 20261014173820_partner_portal.sql, with PD005 for PT002.
create or replace function public.partner_program_save(p_client_id bigint, p_name text, p_kind text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.partner_programs;
  v_id bigint;
begin
  perform private.require_client_admin(p_client_id);
  if (select c.pack_key from public.clients c where c.id = p_client_id) is distinct from 'funding' then
    raise exception 'Partner programs are for funding clients.' using errcode = 'PD005';
  end if;
  select * into v_before from public.partner_programs p where p.client_id = p_client_id for update;
  insert into public.partner_programs as p (client_id, name, kind)
  values (p_client_id, btrim(p_name), p_kind)
  on conflict (client_id) do update set name = excluded.name, kind = excluded.kind
  returning p.id into v_id;
  perform private.audit(c.agency_id, c.id, 'partner.program_saved', 'partner_program', v_id::text,
                        case when v_before.id is not null then jsonb_build_object('name', v_before.name, 'kind', v_before.kind) end,
                        jsonb_build_object('name', btrim(p_name), 'kind', p_kind), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_id;
end;
$$;

-- As in 20261014173820_partner_portal.sql, with PD001 and PD006 for PT001 and PT003, and p_earns_commission (EN212b: no unless said).
drop function public.partner_add(bigint, text, text, text, text);
create function public.partner_add(p_client_id bigint, p_name text, p_kind text, p_person_name text, p_email text,
  p_earns_commission boolean default false) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_code text;
  v_partner bigint;
  v_user bigint;
  v_email text := lower(btrim(p_email));
begin
  perform private.require_client_admin(p_client_id);
  -- the program row's lock makes the next code one at a time
  perform 1 from public.partner_programs p where p.client_id = p_client_id for update;
  if not found then
    raise exception 'Start the partner program first.' using errcode = 'PD001';
  end if;
  select 'P-' || lpad((coalesce(max(substring(x.code from 3)::bigint), 0) + 1)::text, 4, '0') into v_code
  from public.partners x where x.client_id = p_client_id and x.code ~ '^P-[0-9]{1,9}$';
  insert into public.partners (client_id, code, name, kind, earns_commission)
  values (p_client_id, v_code, btrim(p_name), p_kind, coalesce(p_earns_commission, false)) returning id into v_partner;
  begin
    insert into public.partner_users (client_id, partner_id, name, email) values (p_client_id, v_partner, btrim(p_person_name), v_email)
    returning id into v_user;
  exception when unique_violation then
    raise exception 'That email is already used in this program.' using errcode = 'PD006';
  end;
  perform private.audit(c.agency_id, c.id, 'partner.added', 'partner', v_partner::text, null,
                        jsonb_build_object('code', v_code, 'name', btrim(p_name), 'kind', p_kind, 'person', btrim(p_person_name), 'email', v_email,
                                           'earns_commission', coalesce(p_earns_commission, false)),
                        (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return jsonb_build_object('partner_id', v_partner, 'user_id', v_user);
end;
$$;

-- As in 20261014173820_partner_portal.sql, with PD006 for PT003.
create or replace function public.partner_user_update(p_client_id bigint, p_user_id bigint, p_name text, p_email text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before public.partner_users;
  v_email text := lower(btrim(p_email));
begin
  perform private.require_client_admin(p_client_id);
  select * into v_before from public.partner_users u where u.client_id = p_client_id and u.id = p_user_id for update;
  if not found then
    raise exception 'person not found' using errcode = 'P0002';
  end if;
  begin
    update public.partner_users u set name = btrim(p_name), email = v_email where u.id = p_user_id;
  exception when unique_violation then
    raise exception 'That email is already used in this program.' using errcode = 'PD006';
  end;
  if v_before.email is distinct from v_email then
    delete from public.partner_sessions s where s.client_id = p_client_id and s.partner_user_id = p_user_id;
    delete from public.partner_login_links l where l.client_id = p_client_id and l.partner_user_id = p_user_id;
  end if;
  if (v_before.name, v_before.email) is distinct from (btrim(p_name), v_email) then
    perform private.audit(c.agency_id, c.id, 'partner.user_updated', 'partner', v_before.partner_id::text,
                          jsonb_build_object('person', v_before.name, 'email', v_before.email), jsonb_build_object('person', btrim(p_name), 'email', v_email),
                          (select auth.uid()))
    from public.clients c where c.id = p_client_id;
  end if;
end;
$$;

-- As in 20261014173820_partner_portal.sql, with PD002 and PD007 for PT004 and PT005.
create or replace function public.partner_link_issue(p_client_id bigint, p_user_id bigint, p_token_hash bytea, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user public.partner_users;
  v_status text;
  v_program text;
begin
  select u.* into v_user from public.partner_users u where u.client_id = p_client_id and u.id = p_user_id for update;
  if not found then
    raise exception 'person not found' using errcode = 'P0002';
  end if;
  select x.status into v_status from public.partners x where x.client_id = p_client_id and x.id = v_user.partner_id;
  if v_status <> 'active' then
    raise exception 'This partner is paused.' using errcode = 'PD002';
  end if;
  select p.name into v_program from public.partner_programs p where p.client_id = p_client_id;
  delete from public.partner_login_links l
  where l.client_id = p_client_id and l.partner_user_id = p_user_id and (l.expires_at <= now() or l.used_at is not null);
  if (select count(*) from public.partner_login_links l where l.client_id = p_client_id and l.partner_user_id = p_user_id) >= 3 then
    raise exception '3 sign-in links still work.' using errcode = 'PD007';
  end if;
  insert into public.partner_login_links (client_id, partner_user_id, token_hash, expires_at)
  values (p_client_id, p_user_id, p_token_hash, now() + interval '15 minutes');
  perform private.audit(c.agency_id, c.id, 'partner.link_sent', 'partner', v_user.partner_id::text, null, null, p_actor)
  from public.clients c where c.id = p_client_id;
  return jsonb_build_object('to', v_user.email, 'name', v_user.name, 'program', v_program);
end;
$$;

-- As in 20261014203040_partner_referrals_review.sql, with PD008 for PT006.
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
      raise exception 'The program''s pipeline is missing.' using errcode = 'PD008';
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

-- As in 20261014203040_partner_referrals_review.sql, with PD008 for PT006.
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
        raise exception 'The program''s pipeline is missing.' using errcode = 'PD008';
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

-- ---------------------------------------------------------------- 94c: commission, the unpaid agreement, the person signed in

-- Says whether a partner earns commission (EN212; owners and admins, after MFA). Audited when it changes.
create function public.partner_set_commission(p_client_id bigint, p_partner_id bigint, p_earns boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before boolean;
begin
  perform private.require_client_admin(p_client_id);
  if p_earns is null then
    raise exception 'yes or no' using errcode = '22023';
  end if;
  select x.earns_commission into v_before from public.partners x where x.client_id = p_client_id and x.id = p_partner_id for update;
  if not found then
    raise exception 'partner not found' using errcode = 'P0002';
  end if;
  if v_before = p_earns then
    return;
  end if;
  update public.partners x set earns_commission = p_earns where x.id = p_partner_id;
  perform private.audit(c.agency_id, c.id, 'partner.commission_set', 'partner', p_partner_id::text, jsonb_build_object('earns_commission', v_before),
                        jsonb_build_object('earns_commission', p_earns), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
end;
$$;

-- As in 20261014212145_partner_documents_codes.sql, with the unpaid agreement's template (EN212).
drop function public.partner_documents_save(bigint, bigint, bigint);
create function public.partner_documents_save(p_client_id bigint, p_agreement_template_id bigint, p_w9_template_id bigint,
  p_unpaid_agreement_template_id bigint default null) returns void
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
  if exists (select 1 from unnest(array[p_agreement_template_id, p_w9_template_id, p_unpaid_agreement_template_id]) x (id)
             where x.id is not null
               and not exists (select 1 from public.signing_templates t where t.id = x.id and t.client_id = p_client_id and t.archived_at is null)) then
    raise exception 'not a template of this client' using errcode = '22023';
  end if;
  update public.partner_programs p set agreement_template_id = p_agreement_template_id, w9_template_id = p_w9_template_id,
      unpaid_agreement_template_id = p_unpaid_agreement_template_id where p.id = v_before.id;
  if (v_before.agreement_template_id, v_before.w9_template_id, v_before.unpaid_agreement_template_id)
     is distinct from (p_agreement_template_id, p_w9_template_id, p_unpaid_agreement_template_id) then
    perform private.audit(c.agency_id, c.id, 'partner.documents_set', 'partner_program', v_before.id::text,
                          jsonb_build_object('agreement_template_id', v_before.agreement_template_id, 'w9_template_id', v_before.w9_template_id,
                                             'unpaid_agreement_template_id', v_before.unpaid_agreement_template_id),
                          jsonb_build_object('agreement_template_id', p_agreement_template_id, 'w9_template_id', p_w9_template_id,
                                             'unpaid_agreement_template_id', p_unpaid_agreement_template_id), (select auth.uid()))
    from public.clients c where c.id = p_client_id;
  end if;
end;
$$;

-- As in 20261014212145_partner_documents_codes.sql, with PD009 and the unpaid agreement (EN212), and the contact of the current email (I2).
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
  if p_kind = 'w9' and not v_partner.earns_commission then
    raise exception 'This partner earns no commission, so no W-9 is asked for.' using errcode = 'PD009';
  end if;
  -- EN212: a partner who earns no commission signs the agreement without the pay clause
  select case when p_kind = 'w9' then p.w9_template_id when v_partner.earns_commission then p.agreement_template_id
              else p.unpaid_agreement_template_id end into v_template
  from public.partner_programs p where p.client_id = p_client_id;
  if v_template is null then
    raise exception 'Choose the partner documents first.' using errcode = 'PD003';
  end if;
  -- review I2: the signer is the contact of the current sign-in email; a stale one (the email changed) is replaced, never changed
  select u.* into v_user from public.partner_users u where u.client_id = p_client_id and u.partner_id = p_partner_id order by u.id limit 1;
  if not found then
    raise exception 'Nobody signs in for this partner.' using errcode = 'P0002';
  end if;
  v_contact := v_partner.contact_id;
  if v_contact is null or not exists (select 1 from public.contacts k where k.id = v_contact and k.email_key = v_user.email) then
    v_contact := null;
    select k.id into v_contact from public.contacts k where k.client_id = p_client_id and k.email_key = v_user.email order by k.id limit 1;
    if v_contact is null then
      insert into public.contacts (client_id, first_name, last_name, email, source, tags)
      values (p_client_id, split_part(btrim(v_user.name), ' ', 1),
              nullif(btrim(substr(btrim(v_user.name), char_length(split_part(btrim(v_user.name), ' ', 1)) + 1)), ''), v_user.email, 'Partner',
              array['partner'])
      returning id into v_contact;
    end if;
  end if;
  -- one open request per document and signer: one to a former contact does not block the new person's
  v_last := case p_kind when 'agreement' then v_partner.agreement_request_id else v_partner.w9_request_id end;
  if exists (select 1 from public.signing_requests q where q.id = v_last and q.contact_id = v_contact and q.status in ('sent', 'viewed', 'partly_signed')) then
    raise exception 'This document is still waiting to be signed.' using errcode = 'PD004';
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

-- As in 20261014210405_partner_documents.sql, with the session's email: another person's signer reads closed (I2); a request with no
-- signer for this contact reads closed too.
drop function private.partner_document_state(bigint, bigint, bigint);
create function private.partner_document_state(p_client_id bigint, p_contact_id bigint, p_request_id bigint, p_email text) returns jsonb
language sql stable set search_path = ''
as $$
  select coalesce(
    (select case when lower(x.email) is distinct from p_email then '{"state": "closed"}'::jsonb -- review I2: another person's
            else jsonb_build_object(
              'state', case when x.status = 'signed' then 'signed'
                            when x.status in ('sent', 'viewed', 'consented') and x.expires_at > now() then 'to_sign'
                            when x.status = 'waiting' then 'not_sent'
                            else 'closed' end,
              'signed_at', x.signed_at, 'signer_id', x.id, 'expires_at', x.expires_at) end
     from public.signing_signers x
     where x.client_id = p_client_id and x.request_id = p_request_id and x.contact_id = p_contact_id
     order by x.position limit 1),
    case when p_request_id is null then '{"state": "not_sent"}'::jsonb else '{"state": "closed"}'::jsonb end);
$$;

-- As in 20261014210405_partner_documents.sql, with the session's email (I2) and earns_commission (EN212: no W-9, no TIN when no).
create or replace function public.partner_documents_read(p_code text, p_session_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'client_id', x.client_id,
    'contact_id', x.contact_id,
    'earns_commission', x.earns_commission,
    'agreement', (select private.partner_document_state(x.client_id, x.contact_id, x.agreement_request_id, u.email)),
    'w9', case when x.earns_commission then (select private.partner_document_state(x.client_id, x.contact_id, x.w9_request_id, u.email)) end,
    'tin', case when x.earns_commission then
             (select v.kind from public.vault_values v join public.contacts k on k.client_id = v.client_id and k.id = v.contact_id
              where v.client_id = x.client_id and v.contact_id = x.contact_id and v.kind in ('ssn', 'ein') and v.disposed_at is null
                and k.email_key = u.email
                and exists (select 1 from private.vault_secrets s where s.value_id = v.id)
              order by v.updated_at desc limit 1) end)
  from public.partner_sessions s
  join public.partner_programs p on p.client_id = s.client_id
  join public.clients c on c.id = s.client_id
  join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
  where s.id_hash = p_session_hash and p.code = p_code and s.expires_at > now() and x.status = 'active' and c.deleted_at is null;
$$;

-- As in 20261014210405_partner_documents.sql, refusing another person's contact (I2) and a partner who earns no commission (EN212).
create or replace function public.partner_tin_save(p_code text, p_session_hash bytea, p_contact_id bigint, p_kind text, p_last4 text, p_ciphertext bytea,
  p_wrapped_key bytea, p_kek_version text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_partner public.partners;
  v_email text;
  v_id bigint;
  v_held boolean;
  v_action text := 'replace';
begin
  if p_kind is null or p_kind not in ('ssn', 'ein') or p_last4 is null or p_last4 !~ '^[0-9]{4}$' then
    raise exception 'an SSN or an EIN' using errcode = '22023';
  end if;
  select x.* into v_partner
  from public.partner_sessions s
  join public.partner_programs p on p.client_id = s.client_id
  join public.clients c on c.id = s.client_id
  join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
  where s.id_hash = p_session_hash and p.code = p_code and s.expires_at > now() and x.status = 'active' and c.deleted_at is null
  for update of x;
  select u.email into v_email
  from public.partner_sessions s join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  where s.id_hash = p_session_hash;
  if v_partner.id is null or v_partner.contact_id is distinct from p_contact_id or not v_partner.earns_commission
     -- review I2: only onto the contact of the person signed in
     or not exists (select 1 from public.contacts k where k.id = v_partner.contact_id and k.email_key = v_email) then
    return 'none';
  end if;
  if v_partner.w9_request_id is null then
    return 'not_ready';
  end if;
  if exists (select 1 from public.vault_values v
             where v.client_id = v_partner.client_id and v.contact_id = v_partner.contact_id and v.kind in ('ssn', 'ein') and v.disposed_at is null
               and exists (select 1 from private.vault_secrets s where s.value_id = v.id)) then
    return 'on_file';
  end if;

  select v.id, v.legal_hold into v_id, v_held
  from public.vault_values v
  where v.client_id = v_partner.client_id and v.contact_id = v_partner.contact_id and v.kind = p_kind
  for update;
  if v_held then
    raise exception 'A vault item under legal hold cannot be changed.' using errcode = '55000';
  end if;
  if v_id is null then
    v_action := 'upload';
    insert into public.vault_values (client_id, contact_id, kind, last4, received_on, updated_by)
    values (v_partner.client_id, v_partner.contact_id, p_kind, p_last4, current_date, null)
    returning id into v_id;
  else
    update public.vault_values v set last4 = p_last4, received_on = current_date, updated_by = null, disposed_at = null where v.id = v_id;
  end if;
  insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
  values (v_partner.client_id, v_id, p_wrapped_key, p_ciphertext, p_kek_version)
  on conflict (value_id) do update set wrapped_key = excluded.wrapped_key, ciphertext = excluded.ciphertext, kek_version = excluded.kek_version;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (v_partner.client_id, null, 'value', v_id, v_action);
  perform private.audit(c.agency_id, c.id, 'partner.tin_saved', 'partner', v_partner.id::text, null, jsonb_build_object('kind', p_kind), null)
  from public.clients c where c.id = v_partner.client_id;
  return 'saved';
end;
$$;

-- ---------------------------------------------------------------- function grants (restated)

revoke execute on function public.partner_program_save(bigint, text, text) from public, anon, service_role;
revoke execute on function public.partner_add(bigint, text, text, text, text, boolean) from public, anon, service_role;
revoke execute on function public.partner_user_update(bigint, bigint, text, text) from public, anon, service_role;
revoke execute on function public.partner_set_commission(bigint, bigint, boolean) from public, anon, service_role;
revoke execute on function public.partner_claim_decide(bigint, bigint, boolean) from public, anon, service_role;
revoke execute on function public.partner_documents_save(bigint, bigint, bigint, bigint) from public, anon, service_role;
revoke execute on function public.partner_document_send(bigint, bigint, text, timestamptz) from public, anon, service_role;
grant execute on function public.partner_program_save(bigint, text, text) to authenticated;
grant execute on function public.partner_add(bigint, text, text, text, text, boolean) to authenticated;
grant execute on function public.partner_user_update(bigint, bigint, text, text) to authenticated;
grant execute on function public.partner_set_commission(bigint, bigint, boolean) to authenticated;
grant execute on function public.partner_claim_decide(bigint, bigint, boolean) to authenticated;
grant execute on function public.partner_documents_save(bigint, bigint, bigint, bigint) to authenticated;
grant execute on function public.partner_document_send(bigint, bigint, text, timestamptz) to authenticated;

revoke execute on function public.partner_link_issue(bigint, bigint, bytea, uuid) from public, anon, authenticated;
revoke execute on function public.partner_referral_submit(text, bytea, text, jsonb, jsonb, bytea) from public, anon, authenticated;
revoke execute on function public.partner_documents_read(text, bytea) from public, anon, authenticated;
revoke execute on function public.partner_tin_save(text, bytea, bigint, text, text, bytea, bytea, text) from public, anon, authenticated;
grant execute on function public.partner_link_issue(bigint, bigint, bytea, uuid) to service_role;
grant execute on function public.partner_referral_submit(text, bytea, text, jsonb, jsonb, bytea) to service_role;
grant execute on function public.partner_documents_read(text, bytea) to service_role;
grant execute on function public.partner_tin_save(text, bytea, bigint, text, text, bytea, bytea, text) to service_role;

revoke execute on function private.partner_document_state(bigint, bigint, bigint, text) from public, anon, authenticated, service_role;
