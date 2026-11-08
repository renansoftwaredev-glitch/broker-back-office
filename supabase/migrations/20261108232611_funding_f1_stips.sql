-- Task F1-2b (funding spec revision 1.7 §14.2, §14.3, §15, §17.6 R5, §18.2's F1-2b part; I15, I16, FN003, D21, D22, D23, M9; ruling EN700):
-- stips by item, person-approved client messages, and the offer figures as the lender states them.
--  * lender_criteria.required_items (the catalogue's keys a lender asks for a product) and submission_stips.item_key (null: a stip with a
--    title only) and phase (underwriting or funding: a funding stip on the accepted submission is a condition to fund), each held to
--    private.funding_item_keys() by a trigger (a member's write cannot reach schema private from a check), as document_requests.item_key is.
--  * client_messages: approved_by, approved_at, item_keys; status skipped; the {link} check (FN003, I16): a template whose body holds {link}
--    has its link and either a person's approval (approved_at) or is one of the two system templates. The list is the twin of
--    src/lib/funding/templates.ts (tests/unit/funding/templates.test.ts reads it here).
--  * public.client_message_approve (members): the Send dialog's approval of one message, with reminders on day 1, 3 and 7 for documents, a
--    lender's item and the application (D22); never the two system templates (I16). It stores only staff-typed values; the system values
--    (missing, total, stip) are filled at send (I15). public.client_message_cancel (members): Cancel reminders.
--  * public.client_message_items (service role): what a claimed message asks for at send: its link turned off, its deal still open, a newer
--    approval of the same template and items, and each item with its status now (I15: received or accepted counts as given); a stip whose
--    submission ended (declined, withdrawn, or another lender funded the file) is no item asked (C442's rule).
--  * public.client_message_done re-created from 20261014055449_client_messages.sql with the skipped outcome. The claim
--    (engine_claim_client_messages) returns setof client_messages, so it already returns link_id and item_keys: not re-created.
--  * stip_ask_client (from 20261013182135_link_tokens_2.sql) puts the stip's item key on its request (other for a title-only stip), and
--    document_link_create (from 20261013175307_link_tokens.sql) keeps a document's item key: so what is asked can be matched to what is
--    missing (§14.3) and a reminder to what it asks for.
--  * offers: lender_fees_cents, payoff_cents, term_text, factor_rate, apr_bp with apr_basis (stated or estimate), holdback_bp. A published
--    offer's new figures change for no writer: private.offers_guard (20261010061300) compares the whole row but the client's choice, and
--    offers_update matches no published offer for a member (M9); nothing is re-created for it.
-- Definers: search_path '', revoked from public and anon (and the roles not named), granted only to the role named.

-- ---------------------------------------------------------------- 1. item keys on lender criteria and stips (§14.2)

alter table public.lender_criteria
  add column required_items text[] not null default '{}' check (cardinality(required_items) <= 20);
alter table public.submission_stips
  add column item_key text,
  add column phase text not null default 'underwriting' check (phase in ('underwriting', 'funding'));

-- A lender's required items and a stip's item are keys of the catalogue (23514), never other: other has only the title staff type on a stip,
-- which is a stip with no item key. A trigger, owned by postgres, as private.document_requests_item_key is.
create function private.funding_item_keys_held() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_keys text[] := array_remove(private.funding_item_keys(), 'other');
begin
  if tg_table_name = 'lender_criteria' then
    if not (new.required_items <@ v_keys) then
      raise exception 'not an item of the catalogue' using errcode = '23514';
    end if;
  elsif new.item_key is not null and not (new.item_key = any (v_keys)) then
    raise exception 'not an item of the catalogue' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.funding_item_keys_held() from public, anon, authenticated, service_role;
create trigger funding_item_keys before insert or update of required_items on public.lender_criteria
  for each row execute function private.funding_item_keys_held();
create trigger funding_item_keys before insert or update of item_key on public.submission_stips
  for each row execute function private.funding_item_keys_held();

-- ---------------------------------------------------------------- 2. client_messages: approval, items, skipped, the {link} check

alter table public.client_messages
  add column approved_by uuid references auth.users (id) on delete set null,
  add column approved_at timestamptz,
  add column item_keys text[] not null default '{}' check (cardinality(item_keys) <= 20),
  drop constraint client_messages_status_check,
  add constraint client_messages_status_check check (status in ('queued', 'sent', 'task', 'cancelled', 'skipped')),
  add constraint client_messages_link_check check (
    template not in ('documents_missing', 'stip_requested', 'offer_ready', 'application_ready', 'application_continue', 'link_new')
    or (link_id is not null and (approval = 'system' or approved_at is not null)));
create index client_messages_approved_by_idx on public.client_messages (approved_by);

-- As 20261014055449_client_messages.sql, plus 'skipped': the send found the message no longer needed (every item it asks for received or
-- accepted, the link turned off, the deal closed, or a newer approval replaced it; I15). Nothing is sent and no task is made.
create or replace function public.client_message_done(p_client_id bigint, p_id bigint, p_lock timestamptz, p_status text, p_message_id bigint,
                                                      p_reason text, p_until timestamptz default null) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  m public.client_messages;
  v_task bigint;
begin
  if p_status is null or p_status not in ('sent', 'held', 'task', 'skipped') or (p_status = 'held' and p_until is null) then
    raise exception 'p_status must be sent, held (with p_until), task or skipped' using errcode = '22023';
  end if;
  select * into m from public.client_messages x
  where x.client_id = p_client_id and x.id = p_id and x.status = 'queued' and x.locked_until = p_lock
  for update;
  if not found then
    return false;
  end if;
  if p_status = 'sent' then
    update public.client_messages x set status = 'sent', message_id = p_message_id, reason_code = p_reason, locked_until = null
    where x.id = m.id;
    if p_message_id is not null and m.opportunity_id is not null then
      update public.activities a set opportunity_id = m.opportunity_id
      where a.client_id = p_client_id and a.contact_id = m.contact_id and a.type in ('sms', 'email') and a.opportunity_id is null
        and a.body = jsonb_build_object('message_id', p_message_id);
    end if;
  elsif p_status = 'held' then
    update public.client_messages x set due_at = p_until, reason_code = p_reason, locked_until = null, attempts = 0 where x.id = m.id;
  elsif p_status = 'skipped' then
    update public.client_messages x set status = 'skipped', reason_code = p_reason, locked_until = null where x.id = m.id;
  else
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
    values (p_client_id, m.contact_id, m.opportunity_id, m.fallback_title, now(),
            case when p_client_id in (select private.client_ids_of(m.assignee_user_id)) then m.assignee_user_id end,
            'client_message:' || m.id)
    on conflict (client_id, engine_key) do nothing
    returning id into v_task;
    if v_task is null then
      select t.id into v_task from public.tasks t where t.client_id = p_client_id and t.engine_key = 'client_message:' || m.id;
    end if;
    update public.client_messages x set status = 'task', task_id = v_task, message_id = p_message_id, reason_code = p_reason, locked_until = null
    where x.id = m.id;
  end if;
  return true;
end;
$$;
revoke execute on function public.client_message_done(bigint, bigint, timestamptz, text, bigint, text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.client_message_done(bigint, bigint, timestamptz, text, bigint, text, timestamptz) to service_role;

-- ---------------------------------------------------------------- 3. the Send dialog's approval (§15.2, §15.4, I15, I16, D22)

-- One message on a funding deal, approved by the member who presses Send: due now and, with reminders, again at +1, +3 and +7 days, each with
-- the person's approval, the deal's open link (for a {link} template) and the items it asks for. Any member who reaches the client may
-- approve (as status updates today, §15.4), with MFA, on the funding pack, with the lender hub; an offer email only for a published offer
-- still on the client's link; the application only while the link asks for it. The two system templates are refused (I16): only their
-- service-role definers queue them. Only staff-typed values are stored (missing, total and stip are filled at send, I15). One audit row.
-- The approval time is the clock's, so two approvals in one transaction stay apart (a reminder's batch is its deal, template and approval
-- time); due times run from the transaction's now(). Returns the first message's id.
create function public.client_message_approve(p_opportunity_id bigint, p_template text, p_values jsonb, p_item_keys text[], p_reminders boolean)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_keys text[] := coalesce(p_item_keys, '{}');
  v_values jsonb := coalesce(p_values, '{}');
  v_reminders boolean := coalesce(p_reminders, false);
  v_approved timestamptz := clock_timestamp();
  v_link_id bigint;
  v_ids bigint[];
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clients c where c.id = v_deal.client_id and c.pack_key = 'funding') then
    raise exception 'Messages to clients are for deals of clients on the funding pack.' using errcode = '22023';
  end if;
  perform private.require_module(v_deal.client_id, 'lender_hub');
  if p_template in ('application_continue', 'link_new') then
    raise exception 'The system sends this message itself.' using errcode = '22023';
  end if;
  if p_template is null or p_template not in ('documents_missing', 'stip_requested', 'offer_ready', 'application_ready', 'status_update') then
    raise exception 'not a message staff approve' using errcode = '22023';
  end if;
  if v_reminders and p_template not in ('documents_missing', 'stip_requested', 'application_ready') then
    raise exception 'Reminders go only with documents, a lender''s item or the application.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_values) is distinct from 'object' then
    raise exception 'values are an object' using errcode = '22023';
  end if;
  if not (v_keys <@ private.funding_item_keys()) or cardinality(v_keys) > 20 or array_position(v_keys, null) is not null
     or (p_template = 'stip_requested' and cardinality(v_keys) = 0)
     or (p_template not in ('documents_missing', 'stip_requested') and cardinality(v_keys) > 0) then
    raise exception 'Choose the items this message asks for.' using errcode = '22023';
  end if;
  if v_deal.contact_id is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023';
  end if;
  if p_template <> 'status_update' then
    -- the deal's open link for its contact, as stip_ask_client and offer_publish find it (EN154: issued, or made in the last minute)
    select l.id into v_link_id
    from public.document_links l
    where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
      and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
    order by l.created_at desc, l.id desc
    limit 1;
    if v_link_id is null then
      raise exception 'This deal has no open link for its contact. Make one first.' using errcode = '22023';
    end if;
  end if;
  if p_template = 'application_ready'
     and not exists (select 1 from public.document_requests r
                     where r.client_id = v_deal.client_id and r.link_id = v_link_id and r.kind = 'application' and r.status <> 'done') then
    raise exception 'This deal''s link has no application to sign.' using errcode = '22023';
  end if;
  if p_template = 'offer_ready'
     and not exists (select 1 from public.offers f
                     join public.submissions u on u.client_id = f.client_id and u.id = f.submission_id
                     where f.client_id = v_deal.client_id and f.opportunity_id = v_deal.id and f.published_at is not null
                       and u.status not in ('declined', 'withdrawn')) then
    raise exception 'Publish the offer first.' using errcode = '22023';
  end if;

  with made as (
    insert into public.client_messages (client_id, contact_id, opportunity_id, template, content_class, "values", fallback_title, assignee_user_id, due_at,
                                        approval, approved_by, approved_at, link_id, item_keys)
    select v_deal.client_id, v_deal.contact_id, v_deal.id, p_template,
           case p_template when 'stip_requested' then 'stip' when 'documents_missing' then 'document' when 'application_ready' then 'document' else 'status' end,
           v_values - array['business', 'first_name', 'link', 'missing', 'total', 'stip'],
           'Send the client: ' || case p_template when 'documents_missing' then 'Documents still missing' when 'stip_requested' then 'One more item'
                                                  when 'offer_ready' then 'Your offer is ready to review'
                                                  when 'application_ready' then 'Your application is ready to sign' else 'An update on your file' end,
           -- the deal owner while they work on the client, else the member who approved
           case when v_deal.client_id in (select private.client_ids_of(v_deal.owner_user_id)) then v_deal.owner_user_id else (select auth.uid()) end,
           now() + d.n * interval '1 day', 'person', (select auth.uid()), v_approved, v_link_id, v_keys
    from unnest(case when v_reminders then array[0, 1, 3, 7] else array[0] end) d (n)
    returning id
  )
  select array_agg(made.id order by made.id) into v_ids from made;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_deal.client_id), v_deal.client_id, 'funding.message_approve', 'opportunity',
                        v_deal.id::text, null,
                        jsonb_build_object('template', p_template, 'item_keys', to_jsonb(v_keys), 'reminders', v_reminders, 'messages', to_jsonb(v_ids)),
                        (select auth.uid()));
  return v_ids[1];
end;
$$;
revoke execute on function public.client_message_approve(bigint, text, jsonb, text[], boolean) from public, anon, authenticated, service_role;
grant execute on function public.client_message_approve(bigint, text, jsonb, text[], boolean) to authenticated;

-- Cancel reminders (§15.2): the approval's messages still queued (the given one, and every one of its deal, template and approval time), except
-- one the engine holds right now (its send decides). Members who reach the client, with MFA; only a person's approval (the system emails
-- are the applicant's own). One audit row. Returns how many were cancelled.
create function public.client_message_cancel(p_id bigint) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  m public.client_messages;
  v_n int;
begin
  select * into m from public.client_messages x where x.id = p_id;
  perform private.require_client_access(m.client_id); -- null (no such message) is refused like a client out of reach
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if m.approval <> 'person' then
    raise exception 'Only a message a person approved is cancelled here.' using errcode = '22023';
  end if;
  with cancelled as (
    update public.client_messages x set status = 'cancelled', locked_until = null
    where x.client_id = m.client_id and x.status = 'queued' and x.approval = 'person' and (x.locked_until is null or x.locked_until < now())
      and (x.id = m.id or (x.opportunity_id = m.opportunity_id and x.template = m.template and x.approved_at = m.approved_at))
    returning x.id
  )
  select count(*) into v_n from cancelled;
  perform private.audit((select c.agency_id from public.clients c where c.id = m.client_id), m.client_id, 'funding.message_cancel', 'client_message',
                        m.id::text, null, jsonb_build_object('template', m.template, 'cancelled', v_n), (select auth.uid()));
  return v_n;
end;
$$;
revoke execute on function public.client_message_cancel(bigint) from public, anon, authenticated, service_role;
grant execute on function public.client_message_cancel(bigint) to authenticated;

-- ---------------------------------------------------------------- 4. what a message asks for, read at send (I15)

-- For the engine's send of one claimed message (src/lib/connectors/client-messages.ts decides): whether its link was turned off, whether its
-- deal is still open, whether a newer approval of the same deal, template and items replaced it (not a cancelled one), and each item it asks
-- for on its link with its status now, in the link's order:
--  * documents_missing: the documents and stips (and the identity numbers, when named) whose key it names; with no keys, every document and
--    stip on the link (as the link's reminder counts them);
--  * stip_requested: the stips whose key it names; application_ready: the application; offer_ready and status_update: none.
-- A stip whose submission ended (declined, withdrawn, or another submission of the file funded) is no item asked: no lender waits for it.
-- Null for another client's message.
create function public.client_message_items(p_client_id bigint, p_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'link_off', l.id is null or l.revoked_at is not null,
    'deal_open', coalesce(o.status = 'open', false),
    'replaced', exists (select 1 from public.client_messages n
                        where n.client_id = m.client_id and n.opportunity_id = m.opportunity_id and n.template = m.template and n.approval = 'person'
                          and n.approved_at > m.approved_at and n.status <> 'cancelled' and n.item_keys @> m.item_keys),
    'items', coalesce((select jsonb_agg(jsonb_build_object('item_key', r.item_key, 'title', r.title, 'status', r.status) order by r.position, r.id)
                       from public.document_requests r
                       left join public.submission_stips st on st.client_id = r.client_id and st.id = r.stip_id
                       left join public.submissions u on u.client_id = st.client_id and u.id = st.submission_id
                       where r.client_id = m.client_id and r.link_id = m.link_id
                         and case m.template
                               when 'application_ready' then r.kind = 'application'
                               when 'stip_requested' then r.kind = 'stip' and r.item_key = any (m.item_keys)
                               when 'documents_missing' then
                                 case when cardinality(m.item_keys) = 0 then r.kind in ('document', 'stip')
                                      else r.kind in ('document', 'stip', 'details') and r.item_key = any (m.item_keys) end
                               else false end
                         and not coalesce(u.status in ('declined', 'withdrawn')
                                          or exists (select 1 from public.submissions f
                                                     where f.client_id = u.client_id and f.opportunity_id = u.opportunity_id and f.status = 'funded'
                                                       and f.id <> u.id), false)),
                      '[]'))
  from public.client_messages m
  left join public.document_links l on l.client_id = m.client_id and l.id = m.link_id
  left join public.opportunities o on o.client_id = m.client_id and o.id = m.opportunity_id
  where m.client_id = p_client_id and m.id = p_id;
$$;
revoke execute on function public.client_message_items(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.client_message_items(bigint, bigint) to service_role;

-- ---------------------------------------------------------------- 5. the stip's and the staff link's item keys (§14.2, §14.3)

-- As 20261013182135_link_tokens_2.sql, plus the stip's item key on its request: the stip's own key, else other (a stip with a title only).
create or replace function public.stip_ask_client(p_stip_id bigint, p_expires_at timestamptz, p_due_at timestamptz) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_stip public.submission_stips;
  v_status text;
  v_deal_id bigint;
  v_contact_id bigint;
  v_link_id bigint;
  v_made boolean := false;
  v_position int;
  v_task_id bigint;
  v_missing bigint;
  v_total bigint;
begin
  select * into v_stip from public.submission_stips s where s.id = p_stip_id for update;
  if not found then
    raise exception 'stip not found' using errcode = '42501';
  end if;
  if v_stip.status <> 'requested' then
    raise exception 'This condition was already asked of the client.' using errcode = '22023';
  end if;
  select u.status, o.id, o.contact_id into v_status, v_deal_id, v_contact_id
  from public.submissions u
  join public.opportunities o on o.client_id = u.client_id and o.id = u.opportunity_id
  where u.client_id = v_stip.client_id and u.id = v_stip.submission_id;
  if v_status in ('declined', 'withdrawn') then
    raise exception 'This submission was declined or withdrawn: nothing more of it goes to the client.' using errcode = '22023';
  end if;

  -- M3: one link per deal, whoever asks or publishes at the same moment
  perform 1 from public.opportunities o where o.client_id = v_stip.client_id and o.id = v_deal_id for update;
  select l.id into v_link_id
  from public.document_links l
  where l.client_id = v_stip.client_id and l.opportunity_id = v_deal_id and l.contact_id = v_contact_id
    and l.revoked_at is null and l.expires_at > now()
    -- EN154: a link the server issued, or one made in the last minute whose issue is on its way (M3: calls at once share it)
    and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link_id is null then
    if v_contact_id is null then
      raise exception 'Add a contact to this deal first: the client answers on a link.' using errcode = '22023';
    end if;
    if not coalesce(p_expires_at > now(), false) then
      raise exception 'a new link needs a future expiry' using errcode = '22023';
    end if;
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_stip.client_id, v_contact_id, v_deal_id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), p_expires_at, (select auth.uid()))
    returning id into v_link_id;
    v_made := true;
  end if;

  select coalesce(max(r.position), 0) + 1 into v_position from public.document_requests r where r.client_id = v_stip.client_id and r.link_id = v_link_id;
  if v_position > 50 then -- LINK_MAX_ITEMS
    raise exception 'This link already asks for 50 items. Turn it off and ask again: a new link is made.' using errcode = '22023';
  end if;
  insert into public.document_requests (client_id, link_id, kind, position, title, class, stip_id, item_key)
  values (v_stip.client_id, v_link_id, 'stip', v_position, v_stip.title, 'business_document', v_stip.id, coalesce(v_stip.item_key, 'other'));

  -- M2: the link's reminder, made as document_link_create makes it (the trifecta.link_reminder marker for the guard)
  select l.reminder_task_id into v_task_id from public.document_links l where l.client_id = v_stip.client_id and l.id = v_link_id;
  if v_task_id is null then
    select count(*) filter (where r.status in ('needed', 'replace')), count(*) into v_missing, v_total
    from public.document_requests r
    where r.client_id = v_stip.client_id and r.link_id = v_link_id and r.kind in ('document', 'stip');
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    values (v_stip.client_id, v_contact_id, v_deal_id, format('Documents still missing: %s of %s', v_missing, v_total), p_due_at, (select auth.uid()))
    returning id into v_task_id;
    perform set_config('trifecta.link_reminder', v_link_id::text, true);
    update public.document_links set reminder_task_id = v_task_id where id = v_link_id;
    perform set_config('trifecta.link_reminder', '', true);
  end if;

  update public.submission_stips set status = 'asked_of_client' where id = v_stip.id;
  return case when v_made then v_link_id end;
end;
$$;
revoke execute on function public.stip_ask_client(bigint, timestamptz, timestamptz) from public, anon;
grant execute on function public.stip_ask_client(bigint, timestamptz, timestamptz) to authenticated;

-- As 20261013175307_link_tokens.sql, plus a document's or stip's item key from the catalogue (the request's trigger checks it).
create or replace function public.document_link_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint,
  p_expires_at timestamptz, p_items jsonb, p_due_at timestamptz) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_item jsonb;
  v_scope jsonb;
  v_link_id bigint;
  v_documents bigint;
  v_task_id bigint;
begin
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
  values (p_client_id, p_contact_id, p_opportunity_id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), p_expires_at, (select auth.uid()))
  returning id into v_link_id;

  if not (p_expires_at > now()) then
    raise exception 'a link expires in the future' using errcode = '22023';
  end if;
  if p_opportunity_id is not null
     and not exists (select 1 from public.opportunities o
                     where o.client_id = p_client_id and o.id = p_opportunity_id and o.contact_id = p_contact_id) then
    raise exception 'the deal is not the contact''s' using errcode = '22023';
  end if;
  if coalesce(case when jsonb_typeof(p_items) = 'array' then jsonb_array_length(p_items) end, 0) not between 1 and 50 then
    raise exception 'a link asks for 1 to 50 items' using errcode = '22023';
  end if;

  for v_item in select e from jsonb_array_elements(p_items) e loop
    if coalesce(v_item ->> 'kind', '') not in ('document', 'stip', 'authorization') then
      raise exception 'a link asks for documents, stips and authorizations' using errcode = '22023';
    end if;
    if v_item ->> 'kind' = 'authorization'
       and not exists (select 1 from public.authorization_texts t where t.client_id = p_client_id and t.kind = v_item ->> 'authorization_kind') then
      raise exception 'no published text for this authorization' using errcode = '22023';
    end if;
    v_scope := coalesce(v_item -> 'scope', '{}');
    if jsonb_typeof(v_scope) <> 'object' then
      raise exception 'a scope is an object' using errcode = '22023';
    end if;
    if v_scope - public.authorization_scope_keys(case when v_item ->> 'kind' = 'authorization' then v_item ->> 'authorization_kind' end)
       <> '{}'::jsonb then
      raise exception 'a scope key that is not on the list for this item' using errcode = '22023';
    end if;
    if v_scope -> 'attested' is not null and p_opportunity_id is null then
      raise exception 'attested figures need the deal they are for' using errcode = '22023';
    end if;
  end loop;

  insert into public.document_requests (client_id, link_id, kind, position, title, class, authorization_kind, text_id, scope, item_key)
  select p_client_id, v_link_id, i.e ->> 'kind',
         row_number() over (order by i.e ->> 'kind' = 'authorization',
                                     array_position(array['e_records', 'data_sharing', 'credit_pull', 'application', 'fee_terms', 'texts',
                                                          'privacy_notice', 'report_import', 'share_summary'], i.e ->> 'authorization_kind'),
                                     i.n),
         case when i.e ->> 'kind' = 'authorization' then t.title else nullif(btrim(i.e ->> 'title'), '') end, -- an authorization: its text's
         i.e ->> 'class', i.e ->> 'authorization_kind', t.id,
         coalesce(i.e -> 'scope', '{}'),
         case when i.e ->> 'kind' in ('document', 'stip') then i.e ->> 'item_key' end
  from jsonb_array_elements(p_items) with ordinality i (e, n)
  left join lateral (select t.id, t.title from public.authorization_texts t
                     where i.e ->> 'kind' = 'authorization' and t.client_id = p_client_id and t.kind = i.e ->> 'authorization_kind'
                     order by t.version desc
                     limit 1) t on true;

  select count(*) into v_documents from public.document_requests r where r.link_id = v_link_id and r.kind in ('document', 'stip');
  if v_documents > 0 then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    values (p_client_id, p_contact_id, p_opportunity_id, format('Documents still missing: %s of %s', v_documents, v_documents), p_due_at,
            (select auth.uid()))
    returning id into v_task_id;
    perform set_config('trifecta.link_reminder', v_link_id::text, true);
    update public.document_links set reminder_task_id = v_task_id where id = v_link_id;
    perform set_config('trifecta.link_reminder', '', true);
  end if;
  return v_link_id;
end;
$$;
revoke execute on function public.document_link_create(bigint, bigint, bigint, timestamptz, jsonb, timestamptz) from public, anon;
grant execute on function public.document_link_create(bigint, bigint, bigint, timestamptz, jsonb, timestamptz) to authenticated;

-- ---------------------------------------------------------------- 6. the offer figures as the lender states them (§17.6 R5)

-- Money bounds as the other cents columns; a factor from 1 to 10; an APR up to 1,000% with its basis (the lender's offer or disclosure says
-- whether it is stated or an estimate), both or neither; a holdback up to 100%; the term as stated beside today's term_months.
alter table public.offers
  add column lender_fees_cents bigint check (lender_fees_cents between 0 and 100000000000),
  add column payoff_cents bigint check (payoff_cents between 0 and 100000000000),
  add column term_text text check (char_length(term_text) <= 60),
  add column factor_rate numeric(6, 4) check (factor_rate between 1 and 10),
  add column apr_bp int check (apr_bp between 0 and 100000),
  add column apr_basis text check (apr_basis in ('stated', 'estimate')),
  add column holdback_bp int check (holdback_bp between 0 and 10000),
  add constraint offers_apr_pair_check check ((apr_bp is null) = (apr_basis is null));
-- free text where an SSN or card number could be typed (Task 2's guard, CR020), as the offer's other text columns
create trigger reject_sensitive_term_text before insert or update of term_text on public.offers
  for each row execute function private.reject_sensitive('term_text');
