-- Task R6e-1 (lead engine spec rev 8 "R6e — Results and costs", Screen decision 15, Rulings EN417, EN420; EN428 C13, C21; carry C233):
-- Results, costs, budgets, grading, HQ, Health and gate 2's owner choice. Lane 1 codes from OB056.
--  * messaging_settings.cost_seats_cents, cost_domains_cents, cost_seeds_cents: the month's costs an owner or admin enters (spec "Costs":
--    seats, domains and seed accounts are typed in, "entered"); null is "not entered". Written only by public.outreach_costs_set.
--  * public.outreach_results (people's: members of Trifecta's own account): the Results page's counts, measured from the rows: the finding
--    counts the daily pipeline keeps (find_counts), each lead's outreach (its sends, replies, positive replies, booked, held and missed calls,
--    proposals, won deals), the breakdowns by evidence strength, source and hook, and this calendar month's (UTC, as ai_usage and the caps
--    count it) costs and the counts behind person time.

-- ---------------------------------------------------------------- entered costs

alter table public.messaging_settings
  add column cost_seats_cents int check (cost_seats_cents between 0 and 1000000),
  add column cost_domains_cents int check (cost_domains_cents between 0 and 1000000),
  add column cost_seeds_cents int check (cost_seeds_cents between 0 and 1000000);
comment on column public.messaging_settings.cost_seats_cents is
  'Task R6e-1: the outreach workspace seats a month, entered by an owner or admin (null: not entered); Results labels it Entered.';
comment on column public.messaging_settings.cost_domains_cents is
  'Task R6e-1: the outreach domains a month, entered by an owner or admin (null: not entered); Results labels it Entered.';
comment on column public.messaging_settings.cost_seeds_cents is
  'Task R6e-1: the seed inboxes a month, entered by an owner or admin (null: not entered); Results labels it Entered.';

-- Owners and admins of Trifecta's own account; null clears an amount. Audited.
create function public.outreach_costs_set(p_client_id bigint, p_seats_cents int, p_domains_cents int, p_seeds_cents int) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  if coalesce(p_seats_cents, 0) not between 0 and 1000000 or coalesce(p_domains_cents, 0) not between 0 and 1000000
     or coalesce(p_seeds_cents, 0) not between 0 and 1000000 then
    raise exception 'cents from 0 to 1000000' using errcode = '22023';
  end if;
  insert into public.messaging_settings as m (client_id, cost_seats_cents, cost_domains_cents, cost_seeds_cents)
  values (p_client_id, p_seats_cents, p_domains_cents, p_seeds_cents)
  on conflict (client_id) do update
    set cost_seats_cents = excluded.cost_seats_cents, cost_domains_cents = excluded.cost_domains_cents, cost_seeds_cents = excluded.cost_seeds_cents;
  perform private.audit(k.agency_id, k.id, 'outreach.costs_set', 'client', k.id::text, null,
                        jsonb_build_object('seats_cents', p_seats_cents, 'domains_cents', p_domains_cents, 'seeds_cents', p_seeds_cents), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- ---------------------------------------------------------------- the Results page's counts

-- A lead's source on Results (Screen decision 15, revision 4's sources): paid contact data (its address bought), uploads (an uploaded
-- address or record), a website a person found, else open map data (every finder's lead starts from it).
create function private.outreach_lead_source(p_lead public.outbound_leads) returns text
language sql stable set search_path = ''
as $$
  select case
    when p_lead.address_source = 'paid' then 'paid'
    when p_lead.address_source = 'upload' or exists (select 1 from jsonb_array_elements(p_lead.source_refs) r where r ->> 'source' = 'upload') then 'upload'
    when exists (select 1 from public.lead_facts f where f.client_id = p_lead.client_id and f.lead_id = p_lead.id and f.kind = 'website' and f.source_kind = 'person')
      then 'person_site'
    else 'open_map' end;
$$;

-- Members of Trifecta's own account; p_run_id narrows to one run. Contacted: a lead whose contact got a prospecting send (sent, delivered,
-- undelivered or unknown, as the gates count sends); replied: a reply after the first send other than an out-of-office or auto-reply;
-- positive: interested, wants a time or a question; booked: an appointment made after the first send, not cancelled (as gate 2 counts it),
-- held when completed, "booked, did not join" when marked no-show; proposal sent: a proposal of the contact's deal with its link made; won:
-- the contact's won deals and their value.
create function public.outreach_results(p_client_id bigint, p_run_id bigint default null) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_month timestamptz := date_trunc('month', now(), 'UTC');
  v_out jsonb;
begin
  perform private.require_client_access(p_client_id); -- membership, then aal2
  perform private.require_own_account(p_client_id);
  select k.agency_id into v_agency from public.clients k where k.id = p_client_id;
  with runs as (
    select r.* from public.outbound_runs r
    where r.client_id = p_client_id and r.kind = 'prospecting' and (p_run_id is null or r.id = p_run_id)),
  leads as (
    select l.*, private.outreach_lead_source(l) as source,
           exists (select 1 from public.lead_facts f where f.client_id = l.client_id and f.lead_id = l.id and f.kind = 'licence') as licensed,
           exists (select 1 from public.outreach_checks c where c.client_id = l.client_id and c.lead_id = l.id and c.kind = 'draft' and c.step = 1
                   and c.approved_at is not null) as approved
    from public.outbound_leads l where l.client_id = p_client_id and l.run_id in (select runs.id from runs)),
  sent as (
    select l.id as lead_id, l.contact_id, min(m.created_at) as first_at, count(*) as sends
    from leads l join public.messages m on m.client_id = l.client_id and m.contact_id = l.contact_id
    where m.purpose = 'outreach' and m.direction = 'out' and m.status in ('sent', 'delivered', 'undelivered', 'unknown')
    group by l.id, l.contact_id),
  each as (
    select l.id, l.strength, l.tier, l.source, l.licensed, s.sends,
           exists (select 1 from public.messages r where r.client_id = p_client_id and r.contact_id = s.contact_id and r.direction = 'in'
                   and r.created_at > s.first_at and coalesce(r.reply_label, '') not in ('out_of_office', 'auto_reply')) as replied,
           exists (select 1 from public.messages r where r.client_id = p_client_id and r.contact_id = s.contact_id and r.direction = 'in'
                   and r.created_at > s.first_at and r.reply_label in ('interested', 'wants_time', 'question')) as positive,
           exists (select 1 from public.appointments a where a.client_id = p_client_id and a.contact_id = s.contact_id and a.status <> 'cancelled'
                   and a.created_at >= s.first_at) as booked,
           exists (select 1 from public.appointments a where a.client_id = p_client_id and a.contact_id = s.contact_id and a.status = 'completed'
                   and a.created_at >= s.first_at) as held,
           exists (select 1 from public.appointments a where a.client_id = p_client_id and a.contact_id = s.contact_id and a.status = 'no_show'
                   and a.created_at >= s.first_at) as no_show,
           exists (select 1 from public.proposals p join public.opportunities o on o.client_id = p.client_id and o.id = p.opportunity_id
                   where p.client_id = p_client_id and o.contact_id = s.contact_id and p.link_token_hash is not null) as proposal,
           (select coalesce(sum(o.value_cents), 0) from public.opportunities o where o.client_id = p_client_id and o.contact_id = s.contact_id and o.status = 'won') as won_cents,
           exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = s.contact_id and o.status = 'won') as won
    from leads l join sent s on s.lead_id = l.id),
  totals as (
    select jsonb_build_object(
      'pulled', coalesce(sum((r.find_counts #>> '{total,candidates}')::int), 0),
      'qualified', coalesce(sum((r.find_counts #>> '{total,qualified}')::int), 0),
      'addressed', coalesce(sum((r.find_counts #>> '{total,addressed}')::int), 0),
      'finished', coalesce(sum((r.find_counts #>> '{total,finished}')::int), 0),
      'by_person', coalesce(sum((r.find_counts ->> 'by_person')::int), 0),
      'didnt', (select coalesce(jsonb_object_agg(d.key, d.n), '{}'::jsonb)
                from (select e.key, sum(e.value::int) as n from runs x, jsonb_each_text(coalesce(x.find_counts #> '{total,didnt}', '{}'::jsonb)) e
                      where e.value ~ '^\d{1,9}$' group by e.key) d)) as finding
    from runs r),
  breakdown as (
    select g.by, g.key, jsonb_build_object('key', g.key, 'contacted', count(*), 'replied', count(*) filter (where e.replied),
             'positive', count(*) filter (where e.positive), 'booked', count(*) filter (where e.booked), 'licensed', count(*) filter (where e.licensed)) as row
    from each e
    cross join lateral (values ('strength', coalesce(e.strength::text, 'none')), ('source', e.source), ('hook', coalesce(e.tier, 'fits'))) g (by, key)
    group by g.by, g.key)
  select jsonb_build_object(
    'finding', (select t.finding from totals t),
    'tiers', (select coalesce(jsonb_object_agg(x.tier, x.n), '{}'::jsonb)
              from (select coalesce(l.tier, 'fits') as tier, count(*) as n from leads l
                    where l.state in ('ready', 'approved', 'contacted', 'done', 'ended') group by 1) x),
    'outreach', jsonb_build_object(
      'approved', (select count(*) from leads l where l.approved),
      'contacted', (select count(*) from each),
      'sends', (select coalesce(sum(e.sends), 0) from each e),
      'replied', (select count(*) from each e where e.replied),
      'positive', (select count(*) from each e where e.positive),
      'booked', (select count(*) from each e where e.booked),
      'held', (select count(*) from each e where e.held),
      'no_show', (select count(*) from each e where e.no_show),
      'proposals', (select count(*) from each e where e.proposal),
      'won', (select count(*) from each e where e.won),
      'won_cents', (select coalesce(sum(e.won_cents), 0) from each e),
      'first_send_at', (select min(s.first_at) from sent s)),
    'by_strength', (select coalesce(jsonb_agg(b.row order by b.key), '[]'::jsonb) from breakdown b where b.by = 'strength'),
    'by_source', (select coalesce(jsonb_agg(b.row order by b.key), '[]'::jsonb) from breakdown b where b.by = 'source'),
    'by_hook', (select coalesce(jsonb_agg(b.row order by b.key), '[]'::jsonb) from breakdown b where b.by = 'hook'),
    -- this calendar month (UTC): the money measured or entered, the caps, and the counts person time is figured from
    'month', jsonb_build_object(
      'start', v_month,
      'ai_microcents', (select coalesce(sum(u.cost_microcents), 0) from public.ai_usage u where u.client_id = p_client_id and u.month = (v_month at time zone 'UTC')::date),
      'ai_cap_cents', (select s.ai_monthly_cap_cents from public.messaging_settings s where s.client_id = p_client_id),
      'google', (select coalesce(jsonb_object_agg(u.sku, u.calls), '{}'::jsonb) from public.business_audit_usage u
                 where u.agency_id = v_agency and u.month = (v_month at time zone 'UTC')::date),
      'light_checks', (select count(*) from public.business_audits a join public.clients c on c.id = a.client_id
                       where c.agency_id = v_agency and a.mode = 'light' and a.started_at >= v_month),
      'approvals', (select count(*) from public.outreach_checks c where c.client_id = p_client_id and c.approved_by is not null and c.approved_at >= v_month
                    and c.lead_id in (select l.id from leads l)),
      'checks', (select count(*) from leads l where l.decided_by is not null and l.decided_at >= v_month),
      'answers', (select count(*) from public.outreach_checks c where c.client_id = p_client_id and c.kind = 'answer' and c.sent_by is not null
                  and c.updated_at >= v_month and c.lead_id in (select l.id from leads l)),
      'test_calls', (select count(*) from public.lead_facts f where f.client_id = p_client_id and f.kind = 'test_call' and f.fetched_at >= v_month
                     and f.lead_id in (select l.id from leads l)),
      'booked', (select count(*) from each e join sent s on s.lead_id = e.id
                 where exists (select 1 from public.appointments a where a.client_id = p_client_id and a.contact_id = s.contact_id and a.status <> 'cancelled'
                               and a.created_at >= greatest(s.first_at, v_month))),
      'rate_cents_per_hour', coalesce((select s.rate_cents_per_hour from public.messaging_settings s where s.client_id = p_client_id), 2500),
      'seats_cents', (select s.cost_seats_cents from public.messaging_settings s where s.client_id = p_client_id),
      'domains_cents', (select s.cost_domains_cents from public.messaging_settings s where s.client_id = p_client_id),
      'seeds_cents', (select s.cost_seeds_cents from public.messaging_settings s where s.client_id = p_client_id)))
  into v_out;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------- grants

revoke execute on function private.outreach_lead_source(public.outbound_leads) from public, anon, authenticated, service_role;
revoke execute on function public.outreach_costs_set(bigint, int, int, int), public.outreach_results(bigint, bigint) from public, anon, service_role;
grant execute on function public.outreach_costs_set(bigint, int, int, int), public.outreach_results(bigint, bigint) to authenticated;
