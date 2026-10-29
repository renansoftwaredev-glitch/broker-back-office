-- Task R6f-2 (lead engine spec rev 8 R6d "The yes flow", R6e "Results and costs", "HQ tile and Health"; carries C246, C251, C260, C262, C263):
-- the lead engine's results, audit and health carries before go-live. Lane 1; no new OB code (next OB063).
--  * C246: the full audit a positive reply starts is on the reply's deal (business_audit_reply_start takes the deal; one of the company's own),
--    so "Use audit findings" finds it from the deal and its person tasks and "Audit started" are on the deal.
--  * C263: weekly grading compares an offer only within emails that state one of the findings it answers, on both sides
--    (outreach_grading_read takes each offer's findings from the phrase library).

-- ---------------------------------------------------------------- C246: the reply-started audit on its deal (newest body: 20261026035730)

-- As in 20261026035730_business_audit_light.sql, with the deal the reply made (outreach_yes_start's): it must be the company's own deal in
-- this client (23503 otherwise, as business_audit_start_impl's own check), so one prospect's audit never lands on another prospect's deal.
-- The audit is started on the deal, so its person tasks and the deal's "Audit started" line are on it too. A null deal starts it as before.
drop function public.business_audit_reply_start(bigint, bigint, uuid);
create function public.business_audit_reply_start(p_client_id bigint, p_company_id bigint, p_owner_user_id uuid, p_opportunity_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_pack text;
  v_city text;
begin
  if p_owner_user_id is null or p_client_id not in (select private.client_ids_of(p_owner_user_id)) then
    raise exception 'You do not have access to this client.' using errcode = '42501';
  end if;
  if p_opportunity_id is not null and not exists (select 1 from public.opportunities o
                                                  where o.client_id = p_client_id and o.id = p_opportunity_id and o.company_id = p_company_id) then
    raise exception 'Deal not found.' using errcode = '23503';
  end if;
  select a.url, a.pack_key, a.city into v_url, v_pack, v_city from public.business_audits a
  where a.client_id = p_client_id and a.company_id = p_company_id order by a.started_at desc, a.id desc limit 1;
  if v_url is null then
    select 'https://' || c.domain into v_url from public.companies c where c.id = p_company_id and c.client_id = p_client_id;
  end if;
  return private.business_audit_start_impl(p_client_id, v_url, p_company_id, null, p_opportunity_id, v_pack, null, v_city, false, 'full', p_owner_user_id, true);
end;
$$;
revoke execute on function public.business_audit_reply_start(bigint, bigint, uuid, bigint) from public, anon, authenticated;
grant execute on function public.business_audit_reply_start(bigint, bigint, uuid, bigint) to service_role;

-- ---------------------------------------------------------------- C263: grading's eligibility for offers (newest body: 20261029061925)

-- As in 20261029061925_outreach_results.sql, with p_answers: each offer phrase's finding keys ({"offer_booking": ["no_online_booking"]}, the
-- library's `answers`, src/lib/outreach/phrases.ts). An offer is offered only to a lead with a finding it answers, so for an offer both sides
-- of the comparison are the step's emails to the hook that state one of those findings (a sentence's or the subject's fact
-- "finding:<id>", a finding of the email's own client): `sends` and `replies` are those emails', and `with_sends` and `with_replies` the ones
-- among them with the offer. Any other phrase is compared within the step's emails to the hook, as before. Phrases a lead could take or not
-- for a reason other than its findings (the sender's or the area's introduction, the follow-ups) are left out by the job (grading.ts).
drop function public.outreach_grading_read();
create function public.outreach_grading_read(p_answers jsonb)
returns table (client_id bigint, run_id bigint, step int, hook text, sends int, replies int, phrase text, with_sends int, with_replies int, sample_body text,
               sample_structure jsonb)
language sql stable security definer set search_path = ''
as $$
  -- Trifecta's own account(s) once, before any message is read (the gate's integration run: the test once per message timed out, 57014)
  with own as materialized (
    select k.id from public.clients k
    where k.deleted_at is null and k.pack_key = 'ai-agency' and k.agency_id = (select s.own_agency_id from private.platform_settings s)
      and private.is_trifecta_account(k.id)),
  went as (
    select m.client_id, l.run_id, coalesce(l.tier, 'fits') as hook, m.contact_id, m.created_at, m.id, c.body, c.structure,
           row_number() over (partition by m.client_id, m.contact_id order by m.created_at, m.id) as step,
           lead(m.created_at) over (partition by m.client_id, m.contact_id order by m.created_at, m.id) as next_at
    from own
    join public.messages m on m.client_id = own.id
    join public.outreach_checks c on c.client_id = m.client_id and c.id = m.check_id and c.kind = 'draft'
    join public.outbound_leads l on l.client_id = c.client_id and l.id = c.lead_id
    join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id and r.kind = 'prospecting' and r.status in ('running', 'paused')
    where m.purpose = 'outreach' and m.direction = 'out' and m.status in ('sent', 'delivered', 'undelivered', 'unknown')),
  graded as (
    select w.*,
           exists (select 1 from public.messages x where x.client_id = w.client_id and x.contact_id = w.contact_id and x.direction = 'in'
                   and x.created_at > w.created_at and (w.next_at is null or x.created_at < w.next_at)
                   and coalesce(x.reply_label, '') not in ('out_of_office', 'auto_reply')) as replied,
           -- C263: the finding keys the email states (its sentences' and subject's facts, findings of its own client)
           array(select distinct f.key
                 from jsonb_array_elements(case when jsonb_typeof(w.structure -> 'sentences') = 'array' then w.structure -> 'sentences' else '[]'::jsonb end
                                           || jsonb_build_array(coalesce(w.structure -> 'subject', '{}'::jsonb))) s
                 cross join lateral jsonb_array_elements_text(case when jsonb_typeof(s -> 'facts') = 'array' then s -> 'facts' else '[]'::jsonb end) t (fact)
                 join public.business_audit_findings f on f.client_id = w.client_id and f.id = substring(t.fact from '^finding:([0-9]{1,18})$')::bigint) as stated
    from went w where w.step <= 3),
  -- C263: each offer and the finding keys it answers
  offers as (
    select o.key as phrase, array(select jsonb_array_elements_text(o.value)) as answers
    from jsonb_each(case when jsonb_typeof(p_answers) = 'object' then p_answers else '{}'::jsonb end) o where jsonb_typeof(o.value) = 'array'),
  -- fix round (Ruling EN488 M4): each side within one hook, the leads whose email leads with the same finding (who could take the same phrases)
  steps as (
    select g.client_id, g.run_id, g.step, g.hook, count(*)::int as sends, count(*) filter (where g.replied)::int as replies
    from graded g group by 1, 2, 3, 4),
  -- C263: an offer's whole: the step's emails to the hook that state a finding it answers
  offer_steps as (
    select g.client_id, g.run_id, g.step, g.hook, o.phrase, count(*)::int as sends, count(*) filter (where g.replied)::int as replies
    from graded g join offers o on g.stated && o.answers group by 1, 2, 3, 4, 5),
  phrases as (
    select g.client_id, g.run_id, g.step, g.hook, p.phrase, count(*)::int as with_sends, count(*) filter (where g.replied)::int as with_replies,
           (array_agg(g.id order by g.created_at desc, g.id desc))[1] as newest
    from graded g
    cross join lateral (select distinct s ->> 'phrase' as phrase from jsonb_array_elements(coalesce(g.structure -> 'sentences', '[]'::jsonb)) s
                        where jsonb_typeof(s) = 'object' and s ? 'phrase') p
    left join offers o on o.phrase = p.phrase
    where o.phrase is null or g.stated && o.answers -- C263: an offer's emails with it that state a finding it answers
    group by 1, 2, 3, 4, 5)
  select s.client_id, s.run_id, s.step::int, s.hook, coalesce(os.sends, s.sends), coalesce(os.replies, s.replies), p.phrase, p.with_sends, p.with_replies,
         g.body, g.structure
  from steps s join phrases p on p.client_id = s.client_id and p.run_id = s.run_id and p.step = s.step and p.hook = s.hook
  left join offer_steps os on os.client_id = s.client_id and os.run_id = s.run_id and os.step = s.step and os.hook = s.hook and os.phrase = p.phrase
  join graded g on g.id = p.newest
  order by s.client_id, s.run_id, s.step, s.hook, p.phrase;
$$;
revoke execute on function public.outreach_grading_read(jsonb) from public, anon, authenticated;
grant execute on function public.outreach_grading_read(jsonb) to service_role;

-- ---------------------------------------------------------------- C251: a not-now reply's answer from fresh findings

-- The later job's read (service role; src/lib/outreach/jobs/later.ts): Trifecta's own not-now replies (never a client in Deleted) whose day
-- has come in the account's zone (waits_until, from its start), with no answer drafted on or after that day and no answer that went (or is
-- going), and that are still the contact's newest reply a person wrote (an out-of-office or automatic reply after it does not count; a newer
-- one has its own flow). Each with its prospecting lead's company, the site and pack its newest audit read (for the light audit), its day's
-- start, and the newest audit of the company started on or after that start (null before one starts). At most 50 a run [A], oldest day first.
create function public.outreach_later_due(p_at timestamptz)
returns table (client_id bigint, message_id bigint, company_id bigint, url text, pack_key text, day_start timestamptz, audit_status text,
               audit_started_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select m.client_id, m.id, l.company_id, n.url, n.pack_key, x.day_start, a.status, a.started_at
  from public.messages m
  join public.clients k on k.id = m.client_id and k.deleted_at is null
  cross join lateral (select m.waits_until::timestamp at time zone coalesce(nullif(k.timezone, ''), 'UTC') as day_start) x
  join lateral (select o.company_id from public.outbound_leads o join public.outbound_runs r on r.client_id = o.client_id and r.id = o.run_id
                where o.client_id = m.client_id and o.contact_id = m.contact_id and r.kind = 'prospecting' order by o.id desc limit 1) l on true
  left join lateral (select b.url, b.pack_key from public.business_audits b where b.client_id = m.client_id and b.company_id = l.company_id
                     order by b.started_at desc, b.id desc limit 1) n on true
  left join lateral (select b.status, b.started_at from public.business_audits b
                     where b.client_id = m.client_id and b.company_id = l.company_id and b.started_at >= x.day_start
                     order by b.started_at desc, b.id desc limit 1) a on true
  where m.direction = 'in' and m.mailbox_id is not null and m.reply_label = 'not_now' and m.waits_until is not null and x.day_start <= p_at
    and private.is_trifecta_account(m.client_id)
    and not exists (select 1 from public.outreach_checks c where c.client_id = m.client_id and c.kind = 'answer' and c.reply_message_id = m.id
                    and c.created_at >= x.day_start)
    and not exists (select 1 from public.outreach_checks c join public.messages s on s.client_id = c.client_id and s.check_id = c.id
                    where c.client_id = m.client_id and c.kind = 'answer' and c.reply_message_id = m.id)
    and not exists (select 1 from public.messages y where y.client_id = m.client_id and y.contact_id = m.contact_id and y.direction = 'in'
                    and y.mailbox_id is not null and (y.created_at, y.id) > (m.created_at, m.id)
                    and (y.reply_label is null or y.reply_label not in ('out_of_office', 'auto_reply')))
  order by x.day_start, m.id
  limit 50;
$$;
revoke execute on function public.outreach_later_due(timestamptz) from public, anon, authenticated;
grant execute on function public.outreach_later_due(timestamptz) to service_role;
