-- Task 94b (Rulings EN181, EN182, EN207; spec: ledger design/partner-portal-spec.md §9): partner referrals, the owner's consent and the
-- status words partners see.
--  * partner_programs.pipeline_keys: the pipelines a program's deals live in (a new referral's deal goes to the first one's first stage);
--    partners only ever get a word for a deal in one of them.
--  * partners.ref_code: the random code of the partner's public referral link /partners/<program code>/r/<ref_code>.
--  * referrals: one row per referral. Staff read them (accessible_client_ids); every write goes through the definers below. The partner
--    side reaches them only through service-role definers that take the program code and the session's hash and filter by that session's
--    own partner in SQL (as partner_session_read). They return words only: never a stage name, an amount, a fee or a rate.
--  * Business owners only, with their own consent, never by text (funding-offer-policy): a referral link writes the owner's email and
--    voice consent at once; a partner's form writes none until the owner presses the button in the confirmation email. No path writes an
--    sms consent row.
--  * An existing contact (same email, else the same phone) is never changed: the referral waits as a claim for staff (Give credit or No
--    credit, audited).
--  * referral.received is emitted for every referral (subject the deal, else the contact). funded_at is set the first time the deal
--    enters a won stage of a program pipeline, so a funded referral stays Funded.
--  * Limits: 20 referrals per partner per hour (under the partner row's lock), 5 per address per hour on the referral link [A].
-- Codes: PT006 the program's pipeline is missing; P0002 not found.

-- ---------------------------------------------------------------- tables

alter table public.partner_programs
  add column pipeline_keys text[] not null default '{business_funding}' check (cardinality(pipeline_keys) between 1 and 10 and array_position(pipeline_keys, null) is null);

-- volatile default: each existing partner gets its own code
alter table public.partners
  add column ref_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16) check (ref_code ~ '^[a-z0-9]{12,32}$');

create table public.referrals (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  partner_id bigint not null,
  partner_user_id bigint,
  source text not null check (source in ('form', 'link')),
  contact_id bigint,
  opportunity_id bigint,
  first_name text not null check (char_length(btrim(first_name)) between 1 and 50 and first_name !~ '[[:cntrl:]<>]'),
  last_name text not null check (char_length(btrim(last_name)) between 1 and 50 and last_name !~ '[[:cntrl:]<>]'),
  business_name text not null check (char_length(btrim(business_name)) between 1 and 200 and business_name !~ '[[:cntrl:]<>]'),
  purpose text not null check (char_length(purpose) between 1 and 60 and purpose !~ '[[:cntrl:]<>]'),
  notes text check (char_length(notes) <= 1000),
  outcome text not null check (outcome in ('created', 'existing_contact', 'claim_approved', 'claim_declined')),
  consent_version text not null check (consent_version ~ '^v[0-9]{1,3}$'),
  consent_sha256 text not null check (consent_sha256 ~ '^[0-9a-f]{64}$'),
  owner_consent_at timestamptz,
  owner_ip text check (char_length(owner_ip) <= 100),
  owner_user_agent text check (char_length(owner_user_agent) <= 500),
  confirm_hash bytea unique check (octet_length(confirm_hash) = 32),
  confirm_expires_at timestamptz,
  funded_at timestamptz,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, opportunity_id),
  foreign key (client_id, partner_id) references public.partners (client_id, id) on delete cascade,
  foreign key (client_id, partner_user_id) references public.partner_users (client_id, id) on delete set null (partner_user_id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id)
);
create index referrals_partner_idx on public.referrals (client_id, partner_id, created_at desc);
create index referrals_partner_user_idx on public.referrals (client_id, partner_user_id);
create index referrals_contact_idx on public.referrals (client_id, contact_id);
create index referrals_link_ip_idx on public.referrals (owner_ip, created_at) where source = 'link';
create index referrals_claims_idx on public.referrals (client_id, created_at) where outcome = 'existing_contact';
create index referrals_decided_by_idx on public.referrals (decided_by);
create trigger set_updated_at before update on public.referrals for each row execute function private.set_updated_at();
create trigger reject_sensitive before insert or update of notes on public.referrals for each row execute function private.reject_sensitive('notes');

alter table public.referrals enable row level security;
revoke all on public.referrals from anon, authenticated, service_role;
grant select on public.referrals to authenticated;
grant select, insert, update, delete on public.referrals to service_role;
create policy referrals_select on public.referrals for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- the status word

-- What the partner sees for a referral (spec §9.4): Funded once its deal entered a won stage of a program pipeline; else, from its deal,
-- Not a fit (lost), Approved (offer_accepted, closing), Received (the pipeline's first stage, or no deal), In review (any other stage, or a
-- deal outside the program pipelines, whose stage is never named).
-- ponytail: the Approved keys are the funding pack's; a per-stage word column comes when a second kind of program needs its own words.
create function private.partner_word(p_client_id bigint, p_opportunity_id bigint, p_funded_at timestamptz, p_pipeline_keys text[]) returns text
language sql stable set search_path = ''
as $$
  select case
    when p_funded_at is not null then 'Funded'
    when s.id is null then 'Received'
    when not (p.key = any (p_pipeline_keys)) then 'In review'
    when s.kind = 'lost' then 'Not a fit'
    when s.kind = 'won' then 'Funded'
    when s.key in ('offer_accepted', 'closing') then 'Approved'
    when not exists (select 1 from public.pipeline_stages t where t.pipeline_id = s.pipeline_id and (t.position, t.id) < (s.position, s.id)) then 'Received'
    else 'In review'
  end
  from (select 1) as one
  left join public.opportunities o on o.client_id = p_client_id and o.id = p_opportunity_id
  left join public.pipeline_stages s on s.id = o.stage_id
  left join public.pipelines p on p.id = s.pipeline_id;
$$;
revoke execute on function private.partner_word(bigint, bigint, timestamptz, text[]) from public, anon, authenticated, service_role;

-- funded_at, once: the first time a referral's deal enters a won stage of a program pipeline. Security definer, owned by postgres: members
-- move deals, and they write no referral.
create function private.referral_funded() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.referrals r set funded_at = now()
  from public.pipeline_stages s
  join public.pipelines p on p.id = s.pipeline_id
  join public.partner_programs g on g.client_id = p.client_id
  where s.id = new.stage_id and s.kind = 'won' and p.key = any (g.pipeline_keys)
    and r.client_id = new.client_id and r.opportunity_id = new.id and r.funded_at is null;
  return null;
end;
$$;
revoke execute on function private.referral_funded() from public, anon, authenticated, service_role;
create trigger referral_funded after insert or update of stage_id on public.opportunities
  for each row execute function private.referral_funded();

-- ---------------------------------------------------------------- the owner's consent

-- The owner's email and voice consent (marketing, granted), with its evidence. Never sms.
create function private.referral_consent(p_client_id bigint, p_contact_id bigint, p_referral_id bigint, p_evidence jsonb) returns void
language sql set search_path = ''
as $$
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select p_client_id, p_contact_id, ch, 'marketing', 'granted', 'partner_referral',
         (jsonb_build_object('referral_id', p_referral_id) || coalesce(p_evidence, '{}'::jsonb))::text
  from unnest(array['email', 'voice']) as ch
  where p_contact_id is not null;
$$;
revoke execute on function private.referral_consent(bigint, bigint, bigint, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the partner side (service role)

-- A referral from the partner's form (p_session_hash) or the partner's public link (p_ref_code). p_referral: first_name, last_name,
-- business_name, email, phone (+1 and 10 digits), purpose (a word), notes. p_consent: version, sha256 (the exact text ticked), ip,
-- user_agent. p_confirm_hash: the owner's confirmation link's hash (a form referral of a new contact keeps it, 14 days [A]).
-- Returns {result: none | limited | ok, ...}; ok carries what the emails need: the partner's person (the "Referral received" email),
-- and for a form referral of a new contact the owner's address and whether the send gate lets the confirmation go.
create function public.partner_referral_submit(p_code text, p_session_hash bytea, p_ref_code text, p_referral jsonb, p_consent jsonb, p_confirm_hash bytea)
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
    -- an existing contact is never changed and gets no email: the referral waits as a claim
    insert into public.referrals (client_id, partner_id, partner_user_id, source, contact_id, first_name, last_name, business_name, purpose, notes,
                                  outcome, consent_version, consent_sha256, owner_consent_at, owner_ip, owner_user_agent)
    values (v_partner.client_id, v_partner.id, case when v_source = 'form' then v_user.id end, v_source, v_contact, v_first, v_last, v_business,
            v_purpose, v_notes, 'existing_contact', p_consent ->> 'version', p_consent ->> 'sha256',
            case when v_source = 'link' then now() end, case when v_source = 'link' then coalesce(v_ip, 'unknown') end,
            case when v_source = 'link' then left(p_consent ->> 'user_agent', 500) end)
    returning id into v_referral;
    perform private.engine_emit(v_partner.client_id, 'referral.received', 'contact', v_contact, v_contact,
                                jsonb_build_object('match', jsonb_build_object('source', v_source),
                                                   'vars', jsonb_build_object('partner', v_partner.name, 'partner_code', v_partner.code)));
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
                                  purpose, notes, outcome, consent_version, consent_sha256, owner_consent_at, owner_ip, owner_user_agent,
                                  confirm_hash, confirm_expires_at)
    values (v_partner.client_id, v_partner.id, case when v_source = 'form' then v_user.id end, v_source, v_contact, v_deal, v_first, v_last,
            v_business, v_purpose, v_notes, 'created', p_consent ->> 'version', p_consent ->> 'sha256',
            case when v_source = 'link' then now() end, case when v_source = 'link' then coalesce(v_ip, 'unknown') end,
            case when v_source = 'link' then left(p_consent ->> 'user_agent', 500) end,
            case when v_source = 'form' then p_confirm_hash end, case when v_source = 'form' and p_confirm_hash is not null then now() + interval '14 days' end)
    returning id into v_referral;
    if v_source = 'link' then
      perform private.referral_consent(v_partner.client_id, v_contact, v_referral,
                                       jsonb_build_object('version', p_consent ->> 'version', 'sha256', p_consent ->> 'sha256',
                                                          'ip', coalesce(v_ip, 'unknown'), 'user_agent', left(p_consent ->> 'user_agent', 500)));
    elsif p_confirm_hash is not null then
      -- the confirmation is a requested transactional email (send anyway: a closed day does not hold it); the gate still refuses it on a
      -- counsel hold, a bounced address or Do not disturb
      v_gate := private.send_gate(v_partner.client_id, v_contact, 'email', 'transactional', null, 'referral_confirm', null, true, now());
      v_owner_mail := v_gate ->> 'decision' = 'send';
    end if;
    perform private.engine_emit(v_partner.client_id, 'referral.received', 'opportunity', v_deal, v_contact,
                                jsonb_build_object('match', jsonb_build_object('source', v_source),
                                                   'vars', jsonb_build_object('partner', v_partner.name, 'partner_code', v_partner.code)));
  end if;

  return jsonb_build_object('result', 'ok', 'referral_id', v_referral, 'client_id', v_partner.client_id, 'program', v_program.name,
                            'partner', v_partner.name, 'partner_to', v_user.email, 'partner_person', v_user.name,
                            'owner_to', case when v_owner_mail then v_email end, 'owner_first', v_first);
end;
$$;

-- The button in the owner's confirmation email: records the owner's own consent (email and voice) once, while the link works (14 days).
-- False for anything else, the same for every case.
create function public.partner_referral_owner_confirm(p_code text, p_token_hash bytea, p_consent jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  r public.referrals;
begin
  select x.* into r from public.referrals x
  join public.partner_programs p on p.client_id = x.client_id
  join public.clients c on c.id = x.client_id
  where x.confirm_hash = p_token_hash and p.code = p_code and x.confirm_expires_at > now() and c.deleted_at is null
  for update of x;
  if not found then
    return false;
  end if;
  update public.referrals x set owner_consent_at = now(), owner_ip = coalesce(left(nullif(btrim(p_consent ->> 'ip'), ''), 100), 'unknown'),
         owner_user_agent = left(p_consent ->> 'user_agent', 500), confirm_hash = null, confirm_expires_at = null
  where x.id = r.id;
  perform private.referral_consent(r.client_id, r.contact_id, r.id,
                                   jsonb_build_object('version', p_consent ->> 'version', 'sha256', p_consent ->> 'sha256',
                                                      'ip', coalesce(left(nullif(btrim(p_consent ->> 'ip'), ''), 100), 'unknown'),
                                                      'user_agent', left(p_consent ->> 'user_agent', 500)));
  return true;
end;
$$;

-- What the confirmation page shows before the button: the program, the partner and the business; null when the link does not work.
create function public.partner_referral_confirm_read(p_code text, p_token_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('program', p.name, 'partner', x.name, 'business', r.business_name)
  from public.referrals r
  join public.partner_programs p on p.client_id = r.client_id
  join public.partners x on x.client_id = r.client_id and x.id = r.partner_id
  join public.clients c on c.id = r.client_id
  where r.confirm_hash = p_token_hash and p.code = p_code and r.confirm_expires_at > now() and c.deleted_at is null;
$$;

-- The referral link page: the active partner of this program with that link code, or null.
create function public.partner_referral_link_read(p_code text, p_ref_code text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('partner', x.name, 'program', p.name)
  from public.partners x
  join public.partner_programs p on p.client_id = x.client_id
  join public.clients c on c.id = x.client_id
  where p.code = p_code and x.ref_code = p_ref_code and x.status = 'active' and c.deleted_at is null;
$$;

-- The signed-in partner's referrals (newest first, p_limit from p_offset, optionally those whose names or business contain p_search),
-- with the total, this month's sent and funded counts (the client's time zone) and the partner's own referral link code. Filtered by the
-- session's own partner in SQL. Null for a session that does not read (as partner_session_read).
create function public.partner_referrals_list(p_code text, p_session_hash bytea, p_search text, p_limit int, p_offset int) returns jsonb
language sql stable security definer set search_path = ''
as $$
  with me as (
    select x.client_id, x.id as partner_id, x.ref_code, p.pipeline_keys, coalesce(c.timezone, 'America/New_York') as zone
    from public.partner_sessions s
    join public.partner_programs p on p.client_id = s.client_id
    join public.clients c on c.id = s.client_id
    join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
    join public.partners x on x.client_id = u.client_id and x.id = u.partner_id
    where s.id_hash = p_session_hash and p.code = p_code and s.expires_at > now() and x.status = 'active' and c.deleted_at is null
  ), mine as (
    select r.*, me.pipeline_keys, me.zone from public.referrals r join me on r.client_id = me.client_id and r.partner_id = me.partner_id
  ), found as (
    select m.* from mine m
    where coalesce(btrim(p_search), '') = ''
       or strpos(lower(m.first_name || ' ' || m.last_name || ' ' || m.business_name), lower(left(btrim(p_search), 100))) > 0
  )
  select jsonb_build_object(
    'ref_code', me.ref_code,
    'total', (select count(*) from found),
    'month_sent', (select count(*) from mine m where date_trunc('month', m.created_at at time zone m.zone) = date_trunc('month', now() at time zone m.zone)),
    'month_funded', (select count(*) from mine m where date_trunc('month', m.funded_at at time zone m.zone) = date_trunc('month', now() at time zone m.zone)),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('date', f.created_at, 'owner', f.first_name || ' ' || left(f.last_name, 1) || '.', 'business', f.business_name,
                                          'word', private.partner_word(f.client_id, f.opportunity_id, f.funded_at, f.pipeline_keys)) order by f.created_at desc, f.id desc)
      from (select * from found order by created_at desc, id desc limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) f
    ), '[]'::jsonb))
  from me;
$$;

-- ---------------------------------------------------------------- staff: claims

-- Give credit (p_approve) or none for a referral of an existing contact (owners and admins, after MFA; CR007 for staff). Giving credit
-- links the contact's newest open deal in a program pipeline that no referral holds yet, else makes one in the first stage, and writes
-- the owner's consent rows when the owner gave it on the link. Audited.
create function public.partner_claim_decide(p_client_id bigint, p_referral_id bigint, p_approve boolean) returns void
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
    if r.source = 'link' and r.owner_consent_at is not null then
      perform private.referral_consent(p_client_id, r.contact_id, r.id,
                                       jsonb_build_object('version', r.consent_version, 'sha256', r.consent_sha256, 'ip', r.owner_ip,
                                                          'user_agent', r.owner_user_agent, 'at', r.owner_consent_at));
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

-- ---------------------------------------------------------------- function grants

revoke execute on function public.partner_referral_submit(text, bytea, text, jsonb, jsonb, bytea) from public, anon, authenticated;
revoke execute on function public.partner_referral_owner_confirm(text, bytea, jsonb) from public, anon, authenticated;
revoke execute on function public.partner_referral_confirm_read(text, bytea) from public, anon, authenticated;
revoke execute on function public.partner_referral_link_read(text, text) from public, anon, authenticated;
revoke execute on function public.partner_referrals_list(text, bytea, text, int, int) from public, anon, authenticated;
grant execute on function public.partner_referral_submit(text, bytea, text, jsonb, jsonb, bytea) to service_role;
grant execute on function public.partner_referral_owner_confirm(text, bytea, jsonb) to service_role;
grant execute on function public.partner_referral_confirm_read(text, bytea) to service_role;
grant execute on function public.partner_referral_link_read(text, text) to service_role;
grant execute on function public.partner_referrals_list(text, bytea, text, int, int) to service_role;

revoke execute on function public.partner_claim_decide(bigint, bigint, boolean) from public, anon, service_role;
grant execute on function public.partner_claim_decide(bigint, bigint, boolean) to authenticated;
