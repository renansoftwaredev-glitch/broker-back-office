-- Task F1-2a fix round 3 (ruling EN667; task-f1-2a-rereview-2.md). The three earlier F1-2a migrations are untouched;
-- funding_intake_submit is re-created from its newest body (20261107193227_funding_f1_intake_fix_2.sql) with every guard kept and only:
--  * R2-I1: the on-file path drops this contact's held boxes the newest submit did not tick, so a box stays held only while every submit
--    of the email ticked it (a stranger's ticks never become the real person's consent when she applies herself);
--  * R2-m2: the new-person path writes one deal note naming the boxes it holds (only when one was ticked), so staff can see them.
-- search_path ''; revoked from public, anon and authenticated, granted to the service role only.

-- As 20261107193227_funding_f1_intake_fix_2.sql, plus R2-I1 and R2-m2.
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
    -- EN667 R2-I1: a held box stays held only while every submit of this email ticked it, so boxes a stranger ticked first never ride on
    -- the person's own later submit (only a new person's submit holds boxes; a later one can only drop them)
    delete from private.funding_intake_held_consents h
    where h.client_id = c.id and h.contact_id = v_contact and not (case when h.channel = 'sms' then v_texts else v_marketing end);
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
  -- EN667 R2-m2: one deal note names the boxes held, so staff can see them before the applicant continues
  if v_marketing or v_texts then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body)
    values (c.id, v_contact, v_deal, 'note', jsonb_build_object('text', 'Ticked on the online application, waiting for the applicant to continue from the emailed link: '
      || concat_ws('; ', case when v_marketing then 'other funding options by email and phone' end, case when v_texts then 'texts' end) || '.'));
  end if;
  perform private.audit(c.agency_id, c.id, 'funding.intake', 'opportunity', v_deal::text, null, jsonb_build_object('source', 'form', 'path', 'new'), null);
  -- EN662 (I-1 option B): a new person continues from the emailed link, as Save and finish later always did: the browser that submitted
  -- holds no token, so whoever typed the email gets nothing the inbox does not
  perform private.link_system_email(v_link, 'application_continue');
  return 'email';
end;
$$;
revoke execute on function public.funding_intake_submit(text, jsonb, text, text, int, bytea) from public, anon, authenticated;
grant execute on function public.funding_intake_submit(text, jsonb, text, text, int, bytea) to service_role;
