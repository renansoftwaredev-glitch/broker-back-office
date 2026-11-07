-- Task F1-2a fix round 1 (rulings EN661, EN662; task-f1-2a-review.md): the online application's and the portal's definers, each
-- re-created from its F1-2a body (20261107135809_funding_f1_intake.sql) with every guard kept and only these changes:
--  * EN662 (I-1 option B, Renan: "Emailed link"): every step-1 submit answers the same. A new email gets the application_continue email
--    at the typed address, as Save and finish later did; funding_intake_submit takes no token hash any more, so the browser that
--    submitted never holds a token (this also closes C-1 at its root: no path issues an 'intake' token, so no token-ending update is
--    needed). Its signature changes: the 7-argument function is dropped and the 6-argument one created.
--  * C1's on-file path: an advisory lock on (client, email) before the lookup (m-2); a deal whose link staff turned off gets no new link
--    and no email, only the deal note and a staff task (I-2); the note says what was typed is not verified (m-4).
--  * link_application_answers: the pack's states only (m-3); at most 3 other owners made by the online application on a company (I-3 a);
--    one business-name task per deal (I-3 b).
--  * link_offer_choice: choosing never waits on an attached disclosure (m-7; revision 1.5 and EN642). Its F1-2a body, minus the
--    "Open the disclosure first." refusal.
-- Every definer: search_path ''; revoked from public, anon and authenticated, granted to the service role only.

drop function public.funding_intake_submit(text, jsonb, text, text, int, bytea, bytea);

-- Step 1 of the online application (§11.4), after the route's honeypot, take and zod; the bounds checked again here. 'gone' for a page that
-- does not exist; else 'email' (Check your email), whatever the email:
--  * a new person (no contact of the client has the email, matched on lower(email)): the contact, a business funding deal at New
--    Application, the portal link (online_application) with its first requests, the consent rows with their evidence, one audit row
--    (actor null, source form) and the continue email to the typed address (EN662: no token for the browser);
--  * C1: a contact already has the email. Nothing typed touches that contact: the continue email goes to the address on file, on the newest
--    open business deal's live link (a new deal and link when it has none; a link with the first requests when the deal never had one; a
--    staff task and no email when its link is turned off, I-2), and what was typed is a deal note for staff. With several contacts on the
--    email, the one with the newest open business funding deal, else the most recently updated (m2).
create function public.funding_intake_submit(p_client text, p_answers jsonb, p_ip text, p_user_agent text, p_form_version int, p_form_sha256 bytea)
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
  v_save boolean := coalesce((p_answers ->> 'save')::boolean, false); -- checked as a boolean; since EN662 every submit is a save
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
      if v_link.id is null and exists (select 1 from public.document_links l where l.client_id = c.id and l.opportunity_id = v_deal) then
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
  from (values ('email', 'transactional', true), ('voice', 'transactional', true), ('email', 'marketing', v_marketing), ('voice', 'marketing', v_marketing),
               ('sms', 'transactional', v_texts)) x (channel, purpose, given)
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

-- As 20261107135809_funding_f1_intake.sql, plus: the pack's states only (m-3), at most 3 other owners made by the online application on a
-- company (I-3 a), and one business-name task per deal on engine key business_name:<deal> (I-3 b).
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
end;
$$;
revoke execute on function public.link_application_answers(bigint, bytea, int, jsonb) from public, anon, authenticated;
grant execute on function public.link_application_answers(bigint, bytea, int, jsonb) to service_role;

-- As 20261107135809_funding_f1_intake.sql, except that a choice no longer waits on an attached disclosure (EN661 m-7).
create or replace function public.link_offer_choice(p_client_id bigint, p_token_hash bytea, p_offer_id bigint, p_choice text, p_user_agent text) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_offer public.offers;
  v_link_id bigint := (private.document_link_by_token(p_client_id, p_token_hash)).id; -- F1-2a: the one check
begin
  select o.* into v_offer
  from public.document_links l
  join public.clients c on c.id = l.client_id
  join public.opportunities deal on deal.client_id = l.client_id and deal.id = l.opportunity_id and deal.contact_id = l.contact_id
  join public.offers o on o.client_id = l.client_id and o.opportunity_id = l.opportunity_id
  join public.submissions u on u.client_id = o.client_id and u.id = o.submission_id
  where l.client_id = p_client_id and l.id = v_link_id
    and o.id = p_offer_id and o.published_at is not null
    and u.status not in ('declined', 'withdrawn')
    and (o.expires_on is null or o.expires_on >= (now() at time zone c.timezone)::date)
  for update of o;
  if v_offer.id is null then
    raise exception 'offer not found' using errcode = '22023';
  end if;
  perform private.require_module(p_client_id, 'lender_hub'); -- PL17: offers are the lender hub's, on the link too
  if coalesce(p_choice, '') not in ('accepted', 'declined') then
    raise exception 'a choice is accepted or declined' using errcode = '22023';
  end if;
  if v_offer.client_choice is not null then
    raise exception 'This offer''s choice is already recorded.' using errcode = '22023';
  end if;
  update public.offers
  set client_choice = p_choice, chosen_at = now(), chosen_user_agent = left(p_user_agent, 300)
  where id = p_offer_id;
end;
$$;
revoke execute on function public.link_offer_choice(bigint, bytea, bigint, text, text) from public, anon, authenticated;
grant execute on function public.link_offer_choice(bigint, bytea, bigint, text, text) to service_role;
