-- Task F1-2a fix round 2 (ruling EN665; task-f1-2a-rereview-1.md). The two earlier F1-2a migrations are untouched; each re-created
-- function is its newest body (funding_intake_submit and link_application_answers from 20261107155059_funding_f1_intake_fix.sql,
-- funding_intake_trim from 20261107135809_funding_f1_intake.sql) with every guard kept and only these changes:
--  * note (a): a new person's email-marketing, voice-marketing and sms-transactional rows are held in private.funding_intake_held_consents
--    (no API role reads it) until the first step 2 posted through the emailed link, then written with the submit's evidence plus when and
--    how they were confirmed; the email and voice transactional rows stay at submit. A later choice (the portal's preferences) stands.
--    An applicant who never posts step 2 gets no marketing and no texts; held rows left 30 days [A] go with the nightly trim.
--  * R-m1: the I-2 check (a turned-off file) reads only this contact's links on the deal.
--  * R-m5: funding_intake_submit no longer reads the save box (every submit is a save since EN662).
-- Every definer: search_path ''; public ones revoked from public, anon and authenticated and granted to the service role only.

create table private.funding_intake_held_consents (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  contact_id bigint not null,
  link_id bigint not null,
  channel text not null check (channel in ('email', 'voice', 'sms')),
  purpose text not null check (purpose in ('marketing', 'transactional')),
  evidence text not null check (char_length(evidence) <= 1000),
  created_at timestamptz not null default now(),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade,
  foreign key (client_id, link_id) references public.document_links (client_id, id) on delete cascade
);
comment on table private.funding_intake_held_consents is
  'Boxes a new applicant ticked on the public form (EN665): consent rows only once the first step 2 is posted through the emailed link.';
create index funding_intake_held_consents_link_idx on private.funding_intake_held_consents (client_id, link_id);
create index funding_intake_held_consents_contact_idx on private.funding_intake_held_consents (client_id, contact_id);
revoke all on private.funding_intake_held_consents from public, anon, authenticated, service_role; -- definers only

-- As 20261107155059_funding_f1_intake_fix.sql, plus: the optional boxes are held (note a), the I-2 check reads this contact's links only
-- (R-m1), and the save box is no longer read (R-m5).
create or replace function public.funding_intake_submit(p_client text, p_answers jsonb, p_ip text, p_user_agent text, p_form_version int, p_form_sha256 bytea)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  c public.clients := private.funding_intake_client(p_client);
  v_first text;
  v_last text;
  v_email text := lower(btrim(coalesce(p_answers ->> 'email', '')));
  v_phone text := btrim(coalesce(p_answers ->> 'phone', ''));
  v_share bigint;
  v_texts boolean := coalesce((p_answers ->> 'texts')::boolean, false);
  v_marketing boolean := coalesce((p_answers ->> 'marketing')::boolean, false);
  v_utm text;
  v_evidence text;
  v_pipeline bigint;
  v_stage bigint;
  v_contact bigint;
  v_deal bigint;
  v_link public.document_links;
  v_name text;
begin
  if c.id is null then
    return 'gone';
  end if;
  if jsonb_typeof(p_answers) is distinct from 'object' or p_form_version is null or octet_length(p_form_sha256) is distinct from 32 then
    raise exception 'not an application' using errcode = '22023';
  end if;
  v_first := private.intake_text(p_answers, 'first_name', 1, 100);
  v_last := private.intake_text(p_answers, 'last_name', 1, 100);
  if char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or v_phone !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'an answer out of bounds: email or phone' using errcode = '22023';
  end if;
  v_share := private.intake_int(p_answers, 'ownership_percent', 1, 100);
  v_utm := concat_ws(' / ', private.intake_text(p_answers, 'utm_source', 0, 100), private.intake_text(p_answers, 'utm_medium', 0, 100),
                     private.intake_text(p_answers, 'utm_campaign', 0, 100));
  select p.id, s.id into v_pipeline, v_stage from public.pipelines p join public.pipeline_stages s on s.pipeline_id = p.id and s.key = 'new_application'
  where p.client_id = c.id and p.key = 'business_funding';
  if v_stage is null then
    raise exception 'the client has no business funding pipeline' using errcode = '22023';
  end if;

  -- EN661 m-2: two first submits of one new email at the same instant run in turn, so the second finds the first's contact
  perform pg_advisory_xact_lock(hashtextextended('funding_intake:' || c.id || ':' || v_email, 0));
  -- C1: any contact of this client with this email, whatever it has
  select k.id into v_contact
  from public.contacts k
  left join lateral (select max(o.created_at) as newest from public.opportunities o
                     where o.client_id = k.client_id and o.contact_id = k.id and o.pipeline_id = v_pipeline and o.status = 'open') d on true
  where k.client_id = c.id and k.email_key = v_email
  order by d.newest desc nulls last, k.updated_at desc, k.id desc
  limit 1;

  if v_contact is not null then
    select o.id into v_deal from public.opportunities o
    where o.client_id = c.id and o.contact_id = v_contact and o.pipeline_id = v_pipeline and o.status = 'open'
    order by o.created_at desc, o.id desc limit 1;
    if v_deal is null then
      select coalesce(nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), ''), 'Online application') into v_name from public.contacts k where k.id = v_contact;
      insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name) values (c.id, v_pipeline, v_stage, v_contact, left(v_name, 200))
      returning id into v_deal;
      v_link := private.funding_link_make(c.id, v_contact, v_deal, 'online_application');
    else
      select l.* into v_link from public.document_links l
      where l.client_id = c.id and l.opportunity_id = v_deal and l.contact_id = v_contact and l.revoked_at is null
      order by l.created_at desc, l.id desc limit 1;
      -- EN665 R-m1: only this contact's links on the deal count (members can change a deal's contact)
      if v_link.id is null and exists (select 1 from public.document_links l where l.client_id = c.id and l.opportunity_id = v_deal and l.contact_id = v_contact) then
        -- EN661 I-2: staff turned this file's link off; no new link and no email, a staff task instead (and the note below, as always)
        insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
        select c.id, v_contact, v_deal, 'Someone asked to continue this file on the online application; its link is turned off', now(), o.owner_user_id,
               'intake_link_off:' || v_deal
        from public.opportunities o where o.client_id = c.id and o.id = v_deal
        on conflict (client_id, engine_key) do update set done_at = null;
      elsif v_link.id is null then
        v_link := private.funding_link_make(c.id, v_contact, v_deal, 'staff'); -- a deal that never had a link; a staff-entered file stays one (I13)
      end if;
    end if;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body)
    values (c.id, v_contact, v_deal, 'note', jsonb_build_object('text', left(format('Typed on the online application, not verified: name %s, phone %s%s.', concat_ws(' ', v_first, v_last), v_phone,
      concat(case when v_texts then '; texts box ticked' end, case when v_marketing then '; other funding options box ticked' end)), 2000)));
    if v_link.id is not null then
      perform private.link_system_email(v_link, 'application_continue');
    end if;
    perform private.audit(c.agency_id, c.id, 'funding.intake', 'opportunity', v_deal::text, null, jsonb_build_object('source', 'form', 'path', 'on_file'), null);
    return 'email';
  end if;

  insert into public.contacts (client_id, first_name, last_name, email, phone, source, custom)
  values (c.id, v_first, v_last, v_email, v_phone, 'Online application',
          jsonb_build_object('ownership_percent', v_share, 'lead_source_detail', concat_ws(' · ', 'Online application', nullif(v_utm, ''))))
  returning id into v_contact;
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  values (c.id, v_pipeline, v_stage, v_contact, left(concat_ws(' ', v_first, v_last), 200))
  returning id into v_deal;
  v_link := private.funding_link_make(c.id, v_contact, v_deal, 'online_application');
  v_evidence := left(format('online application form v%s, text sha256 %s, ip %s, browser %s', p_form_version, encode(p_form_sha256, 'hex'),
                            coalesce(left(nullif(btrim(p_ip), ''), 100), 'unknown'), coalesce(left(nullif(btrim(p_user_agent), ''), 300), 'unknown')), 1000);
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select c.id, v_contact, x.channel, x.purpose, 'granted', 'online application', v_evidence
  from (values ('email', 'transactional'), ('voice', 'transactional')) x (channel, purpose);
  -- EN665 note (a): the optional boxes wait for the inbox: written when the first step 2 is posted through the emailed link
  insert into private.funding_intake_held_consents (client_id, contact_id, link_id, channel, purpose, evidence)
  select c.id, v_contact, v_link.id, x.channel, x.purpose, v_evidence
  from (values ('email', 'marketing', v_marketing), ('voice', 'marketing', v_marketing), ('sms', 'transactional', v_texts)) x (channel, purpose, given)
  where x.given;
  perform private.audit(c.agency_id, c.id, 'funding.intake', 'opportunity', v_deal::text, null, jsonb_build_object('source', 'form', 'path', 'new'), null);
  -- EN662 (I-1 option B): a new person continues from the emailed link, as Save and finish later always did: the browser that submitted
  -- holds no token, so whoever typed the email gets nothing the inbox does not
  perform private.link_system_email(v_link, 'application_continue');
  return 'email';
end;
$$;
revoke execute on function public.funding_intake_submit(text, jsonb, text, text, int, bytea) from public, anon, authenticated;
grant execute on function public.funding_intake_submit(text, jsonb, text, text, int, bytea) to service_role;

-- As 20261107155059_funding_f1_intake_fix.sql, plus: step 2 confirms this link's held boxes (note a).
create or replace function public.link_application_answers(p_client_id bigint, p_token_hash bytea, p_step int, p_answers jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities;
  v_contact public.contacts;
  v_company public.companies;
  v_legal text;
  v_started text;
  v_owner jsonb;
  v_email text;
  v_name text;
  v_set jsonb;
begin
  if jsonb_typeof(p_answers) is distinct from 'object' or p_step is null or p_step not in (2, 3) then
    raise exception 'not a step' using errcode = '22023';
  end if;
  if not exists (select 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = v_link.id and r.kind = 'application' and r.status <> 'done') then
    raise exception 'no application to answer' using errcode = '22023'; -- none asked, or signed (a change after signing goes through staff)
  end if;
  select * into v_deal from public.opportunities o
  where o.client_id = p_client_id and o.id = v_link.opportunity_id and o.contact_id = v_link.contact_id and o.status = 'open'
  for update;
  if not found then
    raise exception 'no open file' using errcode = '22023';
  end if;

  if p_step = 3 then
    if p_answers -> 'business_purpose' is distinct from 'true'::jsonb
       or (p_answers ->> 'product' is not null and p_answers ->> 'product' not in ('Term loan', 'Line of credit', 'Equipment', 'SBA', 'Business credit card'))
       or (p_answers ->> 'needed_by' is not null and (p_answers ->> 'needed_by' !~ '^\d{4}-\d{2}-\d{2}$' or (p_answers ->> 'needed_by')::date < current_date)) then
      raise exception 'an answer out of bounds: step 3' using errcode = '22023';
    end if;
    v_set := jsonb_build_object('amount_requested', private.intake_int(p_answers, 'amount_cents', 1, 100000000000),
                                'use_of_funds', private.intake_text(p_answers, 'use_of_funds', 1, 500));
    update public.opportunities o
    set custom = (o.custom - 'needed_by' - 'product') || v_set
                 || jsonb_strip_nulls(jsonb_build_object('needed_by', p_answers ->> 'needed_by', 'product', p_answers ->> 'product'))
    where o.id = v_deal.id;
    return;
  end if;

  v_legal := private.intake_text(p_answers, 'legal_name', 1, 200);
  v_started := p_answers ->> 'started';
  if v_started is null or v_started !~ '^\d{4}-(0[1-9]|1[0-2])$' or v_started > to_char(now(), 'YYYY-MM') or v_started < '1900-01'
     or p_answers ->> 'entity_type' is null or p_answers ->> 'entity_type' not in ('LLC', 'Corporation', 'S corporation', 'Partnership', 'Sole proprietorship', 'Nonprofit')
     or not (coalesce(p_answers ->> 'state', '') = any (array['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'])) -- EN661 m-3: the funding pack's states
     or p_answers ->> 'credit_range' is null or p_answers ->> 'credit_range' not in ('Under 550', '550-599', '600-649', '650-699', '700-749', '750 and up')
     or jsonb_typeof(coalesce(p_answers -> 'owners', '[]')) <> 'array' or jsonb_array_length(coalesce(p_answers -> 'owners', '[]')) > 3 then
    raise exception 'an answer out of bounds: step 2' using errcode = '22023';
  end if;
  v_set := jsonb_build_object(
    'entity_type', p_answers ->> 'entity_type', 'industry', private.intake_text(p_answers, 'industry', 1, 100), 'state', p_answers ->> 'state',
    'business_started_on', v_started || '-01',
    'months_in_business', (extract(year from now())::int - left(v_started, 4)::int) * 12 + extract(month from now())::int - right(v_started, 2)::int,
    'monthly_revenue_stated', private.intake_int(p_answers, 'monthly_sales_cents', 0, 100000000000),
    'existing_advances', private.intake_int(p_answers, 'existing_advances', 0, 2), 'credit_range_stated', p_answers ->> 'credit_range');
  perform private.intake_text(p_answers, 'dba', 0, 200);

  select * into v_contact from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id for update;
  select * into v_company from public.companies x where x.client_id = p_client_id and x.id = v_contact.company_id;
  if v_company.id is null then
    insert into public.companies (client_id, name, custom)
    values (p_client_id, v_legal, jsonb_strip_nulls(jsonb_build_object('dba', private.intake_text(p_answers, 'dba', 0, 200))))
    returning * into v_company;
    update public.contacts k set company_id = v_company.id where k.id = v_contact.id;
  elsif lower(btrim(v_company.name)) <> lower(v_legal) then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
    values (p_client_id, v_contact.id, v_deal.id, left(format('Check the business name: typed %s, on file %s', v_legal, v_company.name), 200), now(), v_deal.owner_user_id,
            'business_name:' || v_deal.id) -- EN661 I-3 (b): one task per deal, naming the newest typed name
    on conflict (client_id, engine_key) do update set title = excluded.title, done_at = null;
  end if;
  update public.opportunities o set custom = o.custom || v_set, name = v_legal, company_id = coalesce(o.company_id, v_company.id) where o.id = v_deal.id;

  for v_owner in select e from jsonb_array_elements(coalesce(p_answers -> 'owners', '[]')) e loop
    v_name := private.intake_text(v_owner, 'name', 1, 100);
    v_email := lower(btrim(coalesce(v_owner ->> 'email', '')));
    if char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'an answer out of bounds: an owner''s email' using errcode = '22023';
    end if;
    if not exists (select 1 from public.contacts k where k.client_id = p_client_id and k.email_key = v_email) -- C1: a contact on file is left as it is
       -- EN661 I-3 (a): at most 3 other owners made by the online application on the company, however many times step 2 is posted
       and (select count(*) from public.contacts k where k.client_id = p_client_id and k.company_id = v_company.id and k.id <> v_contact.id
            and k.source = 'Online application') < 3 then
      insert into public.contacts (client_id, company_id, first_name, last_name, email, source, custom)
      values (p_client_id, v_company.id, split_part(v_name, ' ', 1), nullif(btrim(substr(v_name, char_length(split_part(v_name, ' ', 1)) + 1)), ''), v_email,
              'Online application', jsonb_build_object('ownership_percent', private.intake_int(v_owner, 'ownership_percent', 1, 100)));
    end if;
  end loop;

  -- EN665 note (a): the first step 2 posted through the emailed link is a person's act (a page open is not: mail scanners open links by
  -- themselves), so it confirms the boxes this link's contact ticked at submit. Each is written once, with the submit's evidence and when
  -- and how it was confirmed, unless a later choice for that channel and purpose is already on file (the portal's preferences).
  with held as (
    delete from private.funding_intake_held_consents h
    where h.client_id = p_client_id and h.link_id = v_link.id and h.contact_id = v_link.contact_id
    returning h.*)
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select h.client_id, h.contact_id, h.channel, h.purpose, 'granted', 'online application',
         left(h.evidence || '; confirmed by the emailed link at ' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || ' (step 2 answers posted)', 1000)
  from held h
  where not exists (select 1 from public.consents k where k.client_id = h.client_id and k.contact_id = h.contact_id and k.channel = h.channel
                    and k.purpose = h.purpose and k.captured_at >= h.created_at);
end;
$$;
revoke execute on function public.link_application_answers(bigint, bytea, int, jsonb) from public, anon, authenticated;
grant execute on function public.link_application_answers(bigint, bytea, int, jsonb) to service_role;

-- As 20261107135809_funding_f1_intake.sql, plus: held boxes never confirmed in 30 days [A] go (note a).
create or replace function private.funding_intake_trim() returns void
language sql set search_path = ''
as $$
  delete from private.document_link_tokens t where t.expires_at < now() - interval '30 days';
  update public.tasks t set done_at = now()
  from public.vault_value_reviews r
  where r.received_at < now() - interval '30 days' and t.client_id = r.client_id and t.engine_key = 'vault_review:' || r.id and t.done_at is null;
  delete from public.vault_value_reviews r where r.received_at < now() - interval '30 days';
  delete from private.funding_intake_held_consents h where h.created_at < now() - interval '30 days'; -- EN665 (a): never confirmed [A]
$$;
revoke execute on function private.funding_intake_trim() from public, anon, authenticated, service_role;
