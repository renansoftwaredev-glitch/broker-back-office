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
      'approvals', (select count(*) from public.outreach_checks c where c.client_id = p_client_id and c.kind = 'draft' and c.approved_by is not null
                    and c.approved_at >= v_month and c.lead_id in (select l.id from leads l)), -- fix round (EN488 M6): an answer is counted once, below
      'checks', (select count(*) from leads l where l.decided_by is not null and l.decided_at >= v_month),
      -- fix round (EN488 M6): an answer that went this month, by its sent message (never a held Send, never an older one touched again)
      'answers', (select count(*) from public.messages m join public.outreach_checks c on c.client_id = m.client_id and c.id = m.check_id
                  where m.client_id = p_client_id and c.kind = 'answer' and m.purpose = 'outreach' and m.direction = 'out'
                    and m.status in ('sent', 'delivered', 'undelivered', 'unknown') and m.created_at >= v_month and c.lead_id in (select l.id from leads l)),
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

-- ---------------------------------------------------------------- weekly grading (spec "Weekly grading"; the plan's job table: grading, weekly)

-- The library phrases a run's writer is not offered on a step ({"1": ["offer_booking"], "2": ["followup"]}): a person's Use on a weekly
-- suggestion, or gate 2's owner choice to change the offer. The writer and the structured editor offer only the others, and the Rules check
-- refuses one (src/lib/outreach/rules-check.ts). Written only by public.outreach_suggestion_decide and public.outreach_gate2_choose.
alter table public.outbound_runs add column avoid_phrases jsonb not null default '{}'
  check (jsonb_typeof(avoid_phrases) = 'object' and octet_length(avoid_phrases::text) <= 2000);
comment on column public.outbound_runs.avoid_phrases is
  'Task R6e-1: per step ("1" to "3"), the library phrases the run''s emails leave out (a person''s Use on a suggestion, or gate 2''s new-offer choice).';

-- One proposed change a week at most per (run, step, phrase), ever: leave out a phrase the step's emails replied to less than the same
-- step's emails without it, each side with at least 100 sends (the grading job's rule, src/lib/outreach/jobs/grading.ts). An owner or admin
-- uses it (the phrase is left out from then on) or ignores it; either way it is never proposed again.
create table public.outreach_suggestions (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  run_id bigint not null,
  step smallint not null check (step between 1 and 3),
  phrase text not null check (phrase ~ '^[a-z_]{1,40}$'),
  counts jsonb not null check (jsonb_typeof(counts) = 'object' and octet_length(counts::text) <= 1000),
  sample_now text not null check (char_length(sample_now) between 1 and 4000),
  sample_suggested text not null check (char_length(sample_suggested) between 1 and 4000),
  week date not null,
  status text not null default 'open' check (status in ('open', 'used', 'ignored')),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outreach_suggestions_client_id_id_key unique (client_id, id),
  constraint outreach_suggestions_key unique (client_id, run_id, step, phrase),
  constraint outreach_suggestions_decided_check check ((status = 'open') = (decided_at is null)),
  foreign key (client_id, run_id) references public.outbound_runs (client_id, id) on delete cascade
);
create index outreach_suggestions_decided_by_idx on public.outreach_suggestions (decided_by);
create trigger set_updated_at before update on public.outreach_suggestions for each row execute function private.set_updated_at();
alter table public.outreach_suggestions enable row level security;
create policy outreach_suggestions_select on public.outreach_suggestions for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
revoke all on public.outreach_suggestions from public, anon, authenticated, service_role;
grant select on public.outreach_suggestions to authenticated;
grant select, insert, update, delete on public.outreach_suggestions to service_role;

-- The grading job's read (service role): per running or paused prospecting run of Trifecta's own account (never one in Deleted), each step's
-- prospecting sends (a lead's email by its place among the contact's sent emails: 1, 2 or 3; answers to replies are not steps) and how many
-- got a reply before the contact's next email (an out-of-office or auto-reply is no reply), and per library phrase in those emails the same
-- two counts with it, and the newest send's email with it (its body and structure, for the side by side).
create function public.outreach_grading_read()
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
                   and coalesce(x.reply_label, '') not in ('out_of_office', 'auto_reply')) as replied
    from went w where w.step <= 3),
  -- fix round (Ruling EN488 M4): each side within one hook, the leads whose email leads with the same finding (who could take the same phrases)
  steps as (
    select g.client_id, g.run_id, g.step, g.hook, count(*)::int as sends, count(*) filter (where g.replied)::int as replies
    from graded g group by 1, 2, 3, 4),
  phrases as (
    select g.client_id, g.run_id, g.step, g.hook, p.phrase, count(*)::int as with_sends, count(*) filter (where g.replied)::int as with_replies,
           (array_agg(g.id order by g.created_at desc, g.id desc))[1] as newest
    from graded g
    cross join lateral (select distinct s ->> 'phrase' as phrase from jsonb_array_elements(coalesce(g.structure -> 'sentences', '[]'::jsonb)) s
                        where jsonb_typeof(s) = 'object' and s ? 'phrase') p
    group by 1, 2, 3, 4, 5)
  select s.client_id, s.run_id, s.step::int, s.hook, s.sends, s.replies, p.phrase, p.with_sends, p.with_replies, g.body, g.structure
  from steps s join phrases p on p.client_id = s.client_id and p.run_id = s.run_id and p.step = s.step and p.hook = s.hook
  join graded g on g.id = p.newest
  order by s.client_id, s.run_id, s.step, s.hook, p.phrase;
$$;

-- Fix round (EN488 M10): the weeks grading read; the job reads once a week (outreach_grading_week_take: true the first time only).
create table private.outreach_grading_weeks (
  week date primary key,
  graded_at timestamptz not null default now()
);
revoke all on private.outreach_grading_weeks from public, anon, authenticated, service_role;
create function public.outreach_grading_week_take(p_week date) returns boolean
language sql security definer set search_path = ''
as $$
  with taken as (insert into private.outreach_grading_weeks (week) values (p_week) on conflict (week) do nothing returning week)
  select exists (select 1 from taken);
$$;

-- Fix round 2 (EN489 M10): a read that failed lets go of its week, so the next due minute reads again.
create function public.outreach_grading_week_release(p_week date) returns void
language sql security definer set search_path = ''
as $$
  delete from private.outreach_grading_weeks w where w.week = p_week;
$$;

-- The grading job's write (service role, through scopedDb): one open suggestion, never again for the same (run, step, phrase); false when it
-- was proposed before or the run left out that phrase already.
create function public.outreach_suggestion_add(p_client_id bigint, p_run_id bigint, p_step int, p_phrase text, p_counts jsonb, p_now text,
                                               p_suggested text, p_week date) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if exists (select 1 from public.outbound_runs r where r.client_id = p_client_id and r.id = p_run_id
             and coalesce(r.avoid_phrases -> p_step::text, '[]'::jsonb) ? p_phrase) then
    return false;
  end if;
  insert into public.outreach_suggestions (client_id, run_id, step, phrase, counts, sample_now, sample_suggested, week)
  values (p_client_id, p_run_id, p_step, p_phrase, p_counts, p_now, p_suggested, p_week)
  on conflict on constraint outreach_suggestions_key do nothing
  returning id into v_id;
  return v_id is not null;
exception when foreign_key_violation then
  raise exception 'run not found' using errcode = '42501';
end;
$$;

-- A person's Use or Ignore (owners and admins of Trifecta's own account): Use leaves the phrase out of the run's emails on that step from
-- now on; OB058 for one decided already. Audited.
create function public.outreach_suggestion_decide(p_client_id bigint, p_suggestion_id bigint, p_use boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_suggestions;
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  if p_use is null then
    raise exception 'choose Use or Ignore' using errcode = '22023';
  end if;
  select * into v from public.outreach_suggestions s where s.client_id = p_client_id and s.id = p_suggestion_id for update;
  if not found then
    raise exception 'suggestion not found' using errcode = '42501';
  end if;
  if v.status <> 'open' then
    raise exception 'This suggestion was already used or ignored.' using errcode = 'OB058';
  end if;
  update public.outreach_suggestions s set status = case when p_use then 'used' else 'ignored' end, decided_by = (select auth.uid()), decided_at = now()
  where s.id = v.id;
  if p_use then
    update public.outbound_runs r
    set avoid_phrases = jsonb_set(r.avoid_phrases, array[v.step::text],
                                  (select coalesce(jsonb_agg(distinct e), '[]'::jsonb)
                                   from jsonb_array_elements_text(coalesce(r.avoid_phrases -> v.step::text, '[]'::jsonb) || to_jsonb(v.phrase)) e))
    where r.client_id = p_client_id and r.id = v.run_id;
  end if;
  perform private.audit(k.agency_id, k.id, case when p_use then 'outreach.suggestion_used' else 'outreach.suggestion_ignored' end, 'outbound_run', v.run_id::text,
                        null, jsonb_build_object('step', v.step, 'phrase', v.phrase), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- ---------------------------------------------------------------- gate 2's owner choice and its rounds (carry C233; spec "Pilot gates")

-- An owner's choice on a failed gate 2 round (spec: "The run holds at its cap and the owner chooses"): new_offer (the domain's runs' first
-- emails leave out the offer phrase most of the round's first emails used, and gate 2 is judged again on the next 1,000 sends), strength_4
-- (the domain's next 200 sends: first emails only to strength 4 leads, then gate 2 is judged on them) or stop_email (prospecting email from
-- the domain is off for good: it is retired). choice_phrase: the offer phrase new_offer left out.
alter table public.outreach_gates
  add column choice text check (choice in ('new_offer', 'strength_4', 'stop_email')),
  add column choice_phrase text check (choice_phrase ~ '^[a-z_]{1,40}$'),
  add column chosen_by uuid references auth.users (id) on delete set null,
  add column chosen_at timestamptz,
  add constraint outreach_gates_chosen_check check ((choice is null) = (chosen_at is null) and (choice is null or (gate = 2 and result = 'fail'))
                                                    and (choice_phrase is null or choice = 'new_offer'));
create index outreach_gates_chosen_by_idx on public.outreach_gates (chosen_by);

-- Fix round (Ruling EN488 M3): an offer an owner left out at gate 2 is left out of every prospecting run of the account, a run made later too
-- (judged for the business, not one domain): a new run's first emails start without it.
create function private.outbound_run_offers_left_out() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.kind = 'prospecting' and exists (select 1 from public.outreach_gates g where g.client_id = new.client_id and g.choice = 'new_offer') then
    new.avoid_phrases := jsonb_set(coalesce(new.avoid_phrases, '{}'::jsonb), '{1}', (
      select coalesce(jsonb_agg(distinct x.e), '[]'::jsonb)
      from (select e from jsonb_array_elements_text(coalesce(new.avoid_phrases -> '1', '[]'::jsonb)) e
            union select g.choice_phrase from public.outreach_gates g
            where g.client_id = new.client_id and g.choice = 'new_offer' and g.choice_phrase is not null) x));
  end if;
  return new;
end;
$$;
create trigger outbound_run_offers_left_out before insert on public.outbound_runs for each row execute function private.outbound_run_offers_left_out();

-- Whether a domain's current gate 2 round is the strength 4 round (an owner chose strength_4 and that round is not decided yet).
create function private.outreach_strength4_round(p_client bigint, p_domain bigint) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce((
    select g.choice = 'strength_4'
           and not exists (select 1 from public.outreach_gates n where n.client_id = g.client_id and n.domain_id = g.domain_id and n.gate = 2
                           and n.round = g.round + 1 and n.decided_at is not null)
    from public.outreach_gates g
    where g.client_id = p_client and g.domain_id = p_domain and g.gate = 2 and g.choice in ('new_offer', 'strength_4')
    order by g.round desc limit 1), false);
$$;

-- Owners of Trifecta's own account, on the domain's newest gate 2 round once it failed and before any choice (OB056); new_offer needs an
-- offer phrase in the round's first emails (OB057). Fix round 2 (Ruling EN489): stop_email is also taken while a later round (one an
-- owner's choice opened) is pending, so a round no lead can fill is never a dead end. Audited, with the first emails a new offer held.
create function public.outreach_gate2_choose(p_client_id bigint, p_domain_id bigint, p_choice text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_gates;
  v_from timestamptz;
  v_phrase text;
  v_held bigint[] := '{}';
  v_reset bigint[] := '{}';
  v_later boolean;
  v_e record;
begin
  perform private.require_client_owner(p_client_id);
  perform private.require_own_account(p_client_id);
  if p_choice is null or p_choice not in ('new_offer', 'strength_4', 'stop_email') then
    raise exception 'choose new_offer, strength_4 or stop_email' using errcode = '22023';
  end if;
  select * into v from public.outreach_gates g where g.client_id = p_client_id and g.domain_id = p_domain_id and g.gate = 2
  order by g.round desc limit 1 for update;
  if exists (select 1 from public.sender_domains d where d.client_id = p_client_id and d.id = p_domain_id and d.retired_at is not null) then
    raise exception 'Only a failed gate 2 waiting for an owner''s choice takes one.' using errcode = 'OB056';
  end if;
  -- EN489: a later round pending (its round not written yet after the choice that opened it, or written and still pending) takes stop_email
  v_later := found and (v.choice in ('new_offer', 'strength_4') or (v.result = 'pending' and v.round > 1));
  if p_choice = 'stop_email' and v_later then
    update public.sender_domains d set retired_at = now() where d.client_id = p_client_id and d.id = p_domain_id;
    update public.sender_mailboxes b set paused_kind = 'gate_stop' where b.client_id = p_client_id and b.domain_id = p_domain_id;
    perform private.audit(k.agency_id, k.id, 'outreach.gate2_chosen', 'sender_domain', p_domain_id::text, null,
                          jsonb_build_object('round', case when v.choice is null then v.round else v.round + 1 end, 'choice', 'stop_email', 'pending', true), (select auth.uid()))
    from public.clients k where k.id = p_client_id;
    return;
  end if;
  if not found or v.result <> 'fail' or v.choice is not null then
    raise exception 'Only a failed gate 2 waiting for an owner''s choice takes one.' using errcode = 'OB056';
  end if;
  if p_choice = 'new_offer' then
    -- the round's sends began after the choice that opened it (none for round 1)
    select max(g.chosen_at) into v_from from public.outreach_gates g where g.client_id = p_client_id and g.domain_id = p_domain_id and g.gate = 2
      and g.choice in ('new_offer', 'strength_4');
    select x.phrase into v_phrase
    from (select s ->> 'phrase' as phrase, count(*) as n
          from public.messages m
          join public.sender_mailboxes b on b.client_id = m.client_id and b.id = m.mailbox_id and b.domain_id = p_domain_id
          join public.outreach_checks c on c.client_id = m.client_id and c.id = m.check_id and c.kind = 'draft' and c.step = 1
          cross join lateral jsonb_array_elements(coalesce(c.structure -> 'sentences', '[]'::jsonb)) s
          where m.client_id = p_client_id and m.purpose = 'outreach' and m.direction = 'out' and m.status in ('sent', 'delivered', 'undelivered', 'unknown')
            and m.created_at > coalesce(v_from, '-infinity') and jsonb_typeof(s) = 'object' and s ->> 'phrase' like 'offer\_%'
          group by 1) x
    order by x.n desc, x.phrase limit 1;
    if v_phrase is null then
      raise exception 'No offer phrase went in this round''s first emails, so there is no offer to change.' using errcode = 'OB057';
    end if;
    -- fix round 3 (EN490 M-c): the runs are locked in their id order, as the release locks them, so the two never wait on each other
    perform 1 from public.outbound_runs r where r.client_id = p_client_id and r.kind = 'prospecting' and r.status <> 'done' order by r.id for update;
    update public.outbound_runs r
    set avoid_phrases = jsonb_set(r.avoid_phrases, '{1}', (select coalesce(jsonb_agg(distinct e), '[]'::jsonb)
                                                          from jsonb_array_elements_text(coalesce(r.avoid_phrases -> '1', '[]'::jsonb) || to_jsonb(v_phrase)) e))
    where r.client_id = p_client_id and r.kind = 'prospecting' and r.status <> 'done';
    -- fix round (EN488 I1; fix round 2, EN489): a first email written before the choice with that offer, and not gone (its lead Ready, Kept
    -- or approved: a lead whose first email went is contacted), is held for a new draft: a new revision supersedes it with the same text,
    -- refused by the Rules check with the reason and not approved (the original row is kept as it was); an approved lead is Ready again, a
    -- released one with its release undone and its sequence ended where no message of it began, so a person writes the new draft
    select coalesce(array_agg(c.id order by c.id), '{}') into v_held
    from public.outreach_checks c
    join public.outbound_leads l on l.client_id = c.client_id and l.id = c.lead_id
    join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id and r.kind = 'prospecting'
    where c.client_id = p_client_id and c.kind = 'draft' and c.step = 1 and c.superseded_by is null and l.state in ('ready', 'kept', 'approved')
      and exists (select 1 from jsonb_array_elements(coalesce(c.structure -> 'sentences', '[]'::jsonb)) s where jsonb_typeof(s) = 'object' and s ->> 'phrase' = v_phrase);
    insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, previous_message_id, rules_result,
                                        rules_problems, fact_result, fact_reasons, subject, body, fact_input_sha256)
    select c.client_id, c.lead_id, 'draft', 1, c.revision + 1, c.content_sha256, c.structure, c.company_name, c.sender_id, c.previous_message_id, 'refused',
           jsonb_build_array(jsonb_build_object('code', 'PHRASE_UNAVAILABLE', 'at', 'draft',
             'message', 'An owner changed the offer at gate 2: first emails leave this offer out. Edit the email to write it again.')),
           c.fact_result, c.fact_reasons, c.subject, c.body, c.fact_input_sha256
    from public.outreach_checks c where c.id = any (v_held);
    update public.outreach_checks o set superseded_by = n.id
    from public.outreach_checks n
    where o.id = any (v_held) and n.client_id = o.client_id and n.lead_id = o.lead_id and n.kind = 'draft' and n.step = 1 and n.revision = o.revision + 1;
    -- the approved leads Ready again: every one not released, and a released one whose sequence began no message (one that did keeps going;
    -- fix round 3, EN490 M-a: begun is sending, sent, delivered or unknown, never a send that failed)
    select coalesce(array_agg(l.id), '{}') into v_reset
    from public.outbound_leads l join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id
    where l.client_id = p_client_id and l.id in (select c.lead_id from public.outreach_checks c where c.id = any (v_held)) and l.state = 'approved'
      and not exists (select 1 from public.enrollments e
                      where e.client_id = l.client_id and e.workflow_id = r.workflow_id and e.contact_id = l.contact_id and e.status in ('active', 'paused') and not e.test
                        and exists (select 1 from public.messages m where m.client_id = e.client_id and m.enrollment_id = e.id
                                    and m.status in ('sending', 'sent', 'delivered', 'unknown')));
    -- Ready first, so removing the sequence below does not end the lead (private.outreach_lead_ended reads a released, approved lead)
    update public.outbound_leads l set state = 'ready', released_at = null, mailbox_id = case when l.released_at is not null then null else l.mailbox_id end
    where l.id = any (v_reset);
    -- fix round 3 (Ruling EN490 R3, option a): its sequence, which began nothing, is removed with its steps and history, so its next release
    -- starts it again (the prospecting sequence never lets a contact in twice: engine_match_events, untouched)
    for v_e in
      select e.id from public.enrollments e
      join public.outbound_leads l on l.client_id = e.client_id and l.contact_id = e.contact_id
      join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id and r.workflow_id = e.workflow_id
      where l.id = any (v_reset) and e.status in ('active', 'paused') and not e.test
      order by e.id
      for update of e
    loop
      delete from public.enrollment_events h where h.client_id = p_client_id and h.enrollment_id = v_e.id;
      delete from public.enrollments x where x.id = v_e.id; -- its step runs go with it (on delete cascade)
    end loop;
    -- and its release's event (outbound_release keys it release:<lead>), so its next release starts its sequence again
    delete from private.automation_events ev
    where ev.client_id = p_client_id and ev.source = 'outreach' and ev.external_id in (select 'release:' || x from unnest(v_reset) x);
  end if;
  update public.outreach_gates g set choice = p_choice, choice_phrase = v_phrase, chosen_by = (select auth.uid()), chosen_at = now() where g.id = v.id;
  if p_choice = 'stop_email' then
    update public.sender_domains d set retired_at = now() where d.client_id = p_client_id and d.id = p_domain_id;
    update public.sender_mailboxes b set paused_kind = 'gate_stop' -- the pause trigger writes the retired words
    where b.client_id = p_client_id and b.domain_id = p_domain_id;
  end if;
  perform private.audit(k.agency_id, k.id, 'outreach.gate2_chosen', 'sender_domain', p_domain_id::text, null,
                        jsonb_build_object('round', v.round, 'choice', p_choice, 'phrase', v_phrase, 'held_checks', to_jsonb(v_held),
                                           'reset_leads', to_jsonb(v_reset)), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- ---------------------------------------------------------------- the gates job's read (newest body: 20261027124254_outreach_deliverability.sql)

-- As in 20261027124254, with gate 2's rounds (Task R6e-1, C233): its round, size and sends, its cohort, and decided only once the current round
-- is decided. Fix round (EN488 I1): answers are never counted; a later round counts only the leads whose first email went after the choice
-- (strength 4 leads in the strength 4 round), their sends from that email on, and their positive replies after it.
drop function public.outreach_gates_read(timestamptz);
create function public.outreach_gates_read(p_at timestamptz)
returns table (client_id bigint, domain_id bigint, zone text, sends int, gate1_round int, gate1 jsonb, cohort jsonb, decided int[], checked_at timestamptz,
               gate2_round int, gate2_size int, gate2_sends int)
language sql stable security definer set search_path = ''
as $$
  with d as (
    select d.client_id, d.id, c.timezone, d.gate_stopped_at is not null or d.retired_at is not null as stopped, d.retired_at is not null as retired,
           (select count(*)::int from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 1 and g.result = 'fail') as fails,
           exists (select 1 from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 1 and g.result = 'pass') as passed,
           (select max(g.decided_at) from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 1 and g.result = 'fail') as failed_at,
           -- Task R6e-1 (C233): gate 2's newest round, and the owner's choice that opened the current one (its sends come after it)
           n2.round as g2_round, n2.result as g2_result, n2.choice as g2_choice, n2.decided_at as g2_decided,
           (select max(g.chosen_at) from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 2
              and g.choice in ('new_offer', 'strength_4')) as g2_from,
           (select g.choice from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 2
              and g.choice in ('new_offer', 'strength_4') order by g.round desc limit 1) as g2_opened_by
    from public.sender_domains d
    left join lateral (select g.round, g.result, g.choice, g.decided_at from public.outreach_gates g
                       where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 2 order by g.round desc limit 1) n2 on true join public.clients c on c.id = d.client_id
    where c.deleted_at is null and private.is_trifecta_account(d.client_id)),
  went as (
    select b.domain_id, m.client_id, m.contact_id, m.created_at, m.id,
           -- fix round (EN488 I1): an answer is never a gate 2 send; a lead's first email (a step 1 draft) opens its place in a later round
           c.kind is not distinct from 'answer' as answer, (c.kind is not distinct from 'draft' and c.step is not distinct from 1) as first_email, l.strength
    from public.messages m join public.sender_mailboxes b on b.client_id = m.client_id and b.id = m.mailbox_id
    left join public.outreach_checks c on c.client_id = m.client_id and c.id = m.check_id
    left join public.outbound_leads l on l.client_id = c.client_id and l.id = c.lead_id
    where m.client_id in (select d.client_id from d) and m.purpose = 'outreach' and m.direction = 'out' and m.created_at <= p_at
      and m.status in ('sent', 'delivered', 'undelivered', 'unknown')),
  -- a later round's leads (after an owner's choice): those whose first email went after it (strength 4 leads only in the strength 4 round),
  -- each from that first email on
  began as (
    select w.domain_id, w.contact_id, min(w.created_at) as began
    from went w join d on d.id = w.domain_id
    where d.g2_from is not null and w.first_email and w.created_at > d.g2_from
      and (d.g2_opened_by is distinct from 'strength_4' or coalesce(w.strength, 0) >= 4)
    group by w.domain_id, w.contact_id),
  -- the current round's sends, in order: never an answer; in a later round only its leads' sends from their first email on
  rs as (
    select w.domain_id, w.contact_id, w.created_at, row_number() over (partition by w.domain_id order by w.created_at, w.id) as k
    from went w join d on d.id = w.domain_id
    left join began g on g.domain_id = w.domain_id and g.contact_id = w.contact_id
    where not w.answer and (d.g2_from is null or (g.began is not null and w.created_at >= g.began)))
  select d.client_id, d.id, d.timezone,
    (select count(*)::int from went w where w.domain_id = d.id),
    -- gate 1's round to judge: 1, then one more after each failure (EN463 D3), counted after the newest failure; none once a round passed,
    -- or while gate 1 stopped the domain or an owner retired it (EN465 N3: an owner's Keep starts the next round)
    case when d.passed or d.stopped then null else d.fails + 1 end,
    private.gate1_counts(d.client_id, d.id, case when not d.passed then d.failed_at end, p_at),
    (select coalesce(jsonb_agg(jsonb_build_object('contact_id', k.contact_id, 'last_at', k.last_at, 'positive', k.positive, 'booked', k.booked)
                               order by k.contact_id), '[]'::jsonb)
     from (select w.contact_id,
                  case when exists (select 1 from public.enrollments e join public.outbound_runs o on o.client_id = e.client_id and o.workflow_id = e.workflow_id
                                    where e.client_id = d.client_id and e.contact_id = w.contact_id and o.kind = 'prospecting' and e.status in ('active', 'paused') and not e.test)
                       then null
                       else greatest((select max(m.created_at) from public.messages m where m.client_id = d.client_id and m.contact_id = w.contact_id
                                      and m.purpose = 'outreach' and m.direction = 'out' and m.created_at <= p_at
                                      and m.status in ('sent', 'delivered', 'undelivered', 'unknown')),
                                     (select max(e.ended_at) from public.enrollments e join public.outbound_runs o on o.client_id = e.client_id and o.workflow_id = e.workflow_id
                                      where e.client_id = d.client_id and e.contact_id = w.contact_id and o.kind = 'prospecting' and not e.test
                                        and e.status in ('completed', 'exited', 'failed')))
                  end as last_at,
                  exists (select 1 from public.messages r where r.client_id = d.client_id and r.contact_id = w.contact_id and r.direction = 'in'
                          and r.reply_label in ('interested', 'wants_time', 'question') and r.created_at <= p_at
                          and r.created_at > w.first_at) as positive, -- fix round (EN488 I1): after the lead's first send in the round
                  exists (select 1 from public.appointments a where a.client_id = d.client_id and a.contact_id = w.contact_id and a.status <> 'cancelled'
                          and a.created_at <= p_at and a.created_at >= w.first_at) as booked
           -- Task R6e-1 (C233): the leads behind the current round's first 1,000 sends (200 in the strength 4 round)
           from (select q.contact_id, min(q.created_at) as first_at from rs q
                 where q.domain_id = d.id and q.k <= case when d.g2_opened_by = 'strength_4' then 200 else 1000 end and q.contact_id is not null
                 group by q.contact_id) w) k),
    array_remove(array[case when d.passed or d.stopped then 1 end,
                       -- the current round is decided: passed, or failed with no choice that opens another (a stop_email choice retires the domain)
                       case when d.retired or (d.g2_decided is not null and d.g2_choice is distinct from 'new_offer' and d.g2_choice is distinct from 'strength_4')
                            then 2 end], null),
    (select min(g.checked_at) from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.decided_at is null),
    case when d.g2_round is null then 1 when d.g2_choice in ('new_offer', 'strength_4') then d.g2_round + 1 else d.g2_round end,
    case when d.g2_opened_by = 'strength_4' then 200 else 1000 end,
    (select count(*)::int from rs q where q.domain_id = d.id)
  from d
  order by d.client_id, d.id;
$$;

-- ---------------------------------------------------------------- the health job's read (newest body: 20261027124254_outreach_deliverability.sql)

-- As in 20261027124254, except a failed gate 2 holds the ramp until a later round passes (C233; fix round, Ruling EN488 M8).
create or replace function public.outreach_health_read(p_at timestamptz, p_client_id bigint default null)
returns table (client_id bigint, mailbox_id bigint, domain_id bigint, domain text, zone text, connected_at timestamptz, readable boolean, paused boolean,
               paused_kind text, ramp_cap smallint, ramp_at timestamptz, slowed_until timestamptz, slowed_reason text, health_checked_at timestamptz,
               gate_failed boolean, seed_required boolean, signals jsonb, read_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select b.client_id, b.id, b.domain_id, d.domain, c.timezone, b.connected_at, b.readable, b.paused_reason is not null, b.paused_kind, b.ramp_cap, b.ramp_at,
         b.slowed_until, b.slowed_reason, b.health_checked_at,
         -- a gate of its domain failed and was not passed since: gate 2's, or gate 1's before a round of it passed (fix round 1, EN463 D3)
         -- Task R6e-1 fix round (Ruling EN488 M8): a failed gate 2 holds the ramp at its cap through the round an owner's choice opens, until a
         -- later round passes
         (exists (select 1 from public.outreach_gates g where g.client_id = b.client_id and g.domain_id = b.domain_id and g.result = 'fail' and g.gate = 2)
          and not exists (select 1 from public.outreach_gates p where p.client_id = b.client_id and p.domain_id = b.domain_id and p.gate = 2 and p.result = 'pass'
                          and p.round > (select max(f.round) from public.outreach_gates f where f.client_id = b.client_id and f.domain_id = b.domain_id
                                         and f.gate = 2 and f.result = 'fail')))
         or (exists (select 1 from public.outreach_gates g where g.client_id = b.client_id and g.domain_id = b.domain_id and g.result = 'fail' and g.gate = 1)
             and not exists (select 1 from public.outreach_gates g where g.client_id = b.client_id and g.domain_id = b.domain_id and g.result = 'pass' and g.gate = 1)),
         -- gate 1 failed on a spam signal and no seed test of this mailbox passed since (EN463 D3: a new seed test is required)
         private.outreach_seed_required(b.client_id, b.domain_id, b.id),
         private.mailbox_signals(b, p_at), now()
  from public.sender_mailboxes b
  join public.sender_domains d on d.client_id = b.client_id and d.id = b.domain_id
  join public.clients c on c.id = b.client_id
  where b.status = 'connected' and c.deleted_at is null and private.is_trifecta_account(b.client_id) and (p_client_id is null or b.client_id = p_client_id)
  order by b.client_id, b.id;
$$;

-- ---------------------------------------------------------------- the release (newest body: 20261027124254_outreach_deliverability.sql)

-- As in 20261027124254, except a domain in its strength 4 round (C233) takes only strength 4 leads.
create or replace function public.outbound_release(p_at timestamptz) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  c_modes constant text[] := array['off', 'by_hand', 'automatic'];
  r record;
  l record;
  v_day timestamptz;
  v_room int;
  v_box bigint;
  v_count int := 0;
begin
  for r in
    select o.*, private.outreach_day(o.client_id, p_at) as day
    from public.outbound_runs o
    join public.clients k on k.id = o.client_id and k.deleted_at is null
    join public.workflows w on w.client_id = o.client_id and w.id = o.workflow_id and w.enabled and w.deleted_at is null and 'manual' = any (w.trigger_kinds)
    left join public.messaging_settings s on s.client_id = o.client_id
    where o.kind = 'prospecting' and o.status = 'running' and not coalesce(s.outreach_stopped, false)
      and least(array_position(c_modes, coalesce(s.outreach_email_mode, 'by_hand')), array_position(c_modes, o.email_mode)) > 1
      and private.is_trifecta_account(o.client_id)
    order by o.id
    for update of o
  loop
    v_day := r.day;
    perform private.outreach_caps_lock(r.client_id, p_at); -- the caps' lock (EN457 M7)
    v_room := coalesce(r.daily_cap, 100)
              - (select count(*) from public.outbound_leads x where x.client_id = r.client_id and x.run_id = r.id
                 and (x.released_at >= v_day
                      or (x.released_at is not null and x.state = 'approved' and private.outbound_lead_live(x.client_id, x.run_id, x.contact_id))));
    for l in
      select x.id, x.contact_id, x.mailbox_id, x.strength, c.sender_id,
             (select s ->> 'value' from jsonb_path_query(c.structure, '$.**.slots[*] ? (@.name == "sender_first_name")') s limit 1) as first_name
      from public.outbound_leads x
      join lateral (select c.sender_id, c.approved_at, c.structure from public.outreach_checks c
                    where c.client_id = x.client_id and c.lead_id = x.id and c.kind = 'draft' and c.step = 1 and c.passed and c.approved_at is not null
                    order by c.revision desc limit 1) c on true
      where x.client_id = r.client_id and x.run_id = r.id and x.state = 'approved' and x.released_at is null and x.contact_id is not null
        -- Task R6c-4 (EN463 D3, EN465 N1): a stopped address source's lead waits until an owner or admin lifts the stop
        and not exists (select 1 from public.outreach_source_stops s where s.client_id = x.client_id and s.address_source = coalesce(x.address_source, 'unknown')
                        and s.lifted_at is null)
      order by c.approved_at, x.id
    loop
      exit when v_room <= 0;
      -- the lead's mailbox, else one of the email's sender's: connected, readable, not paused, with room today (its own, its domain's,
      -- the account's)
      select b.id into v_box
      from public.sender_mailboxes b
      cross join lateral (
        select count(*) filter (where y.mailbox_id = b.id) as mine,
               count(*) filter (where z.domain_id = b.domain_id) as domain,
               count(*) as account
        from (select m.mailbox_id from public.messages m
              where m.client_id = r.client_id and m.purpose = 'outreach' and m.direction = 'out' and m.status = any (c_counted) and m.created_at >= v_day
              union all
              select x2.mailbox_id from public.outbound_leads x2
              where x2.client_id = r.client_id and x2.released_at is not null and x2.state = 'approved'
                and (x2.released_at >= v_day or private.outbound_lead_live(x2.client_id, x2.run_id, x2.contact_id))) y
        join public.sender_mailboxes z on z.client_id = r.client_id and z.id = y.mailbox_id
      ) used
      where b.client_id = r.client_id and b.status = 'connected' and b.readable and b.paused_reason is null
        and (l.mailbox_id is null or b.id = l.mailbox_id) and b.person_id = l.sender_id and (l.first_name is null or b.first_name = l.first_name)
        and used.mine < least(b.cap_today, 25) and used.domain < 50 and used.account < 100
        -- Task R6e-1 (C233): a domain in its strength 4 round takes only strength 4 leads' first emails
        and (coalesce(l.strength, 0) >= 4 or not private.outreach_strength4_round(r.client_id, b.domain_id))
      order by least(b.cap_today, 25) - used.mine desc, b.id
      limit 1;
      continue when v_box is null;
      update public.outbound_leads x set mailbox_id = v_box, released_at = p_at where x.id = l.id;
      insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
      values (r.client_id, 'manual', 'outreach', 'release:' || l.id, 'contact', l.contact_id, l.contact_id,
              jsonb_build_object('match', jsonb_build_object('workflow_id', r.workflow_id)))
      on conflict (client_id, source, external_id) do nothing;
      v_room := v_room - 1;
      v_count := v_count + 1;
    end loop;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------- Health (newest body: 20261028031742_outreach_replies.sql)

-- As in 20261028031742, with Task R6e-1's problems: an outreach mailbox we cannot read, a domain's records failing, replies not checked
-- for over an hour, an import part that failed, light checks stuck, and gate 2 waiting for an owner's choice.
create or replace function private.health_check() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_found record;
  v_id bigint;
  v_alerted timestamptz;
  v_keys text[] := '{}';
  v_to record;
  v_bulk text;
begin
  perform pg_advisory_xact_lock(hashtextextended('health_check', 0));
  -- C165: the first check that sees a job notes when; a job that is gone loses its row
  insert into private.cron_jobs_seen (jobid) select j.jobid from cron.job j on conflict (jobid) do nothing;
  delete from private.cron_jobs_seen s where not exists (select 1 from cron.job j where j.jobid = s.jobid);
  -- review N3: a client's streak outlives nothing: once the client is gone or its Twilio, Resend or Authorize.net connection was removed,
  -- the row goes (and with it any problem it held, resolved below)
  delete from private.webhook_health w
  where w.provider in ('twilio', 'resend', 'authorize_net') and w.account <> 'app'
    and not exists (select 1 from public.connections c where c.client_id::text = w.account and c.provider = w.provider);
  -- Task R5b-2: the booking page's counters live 8 days (the Booking spike's window)
  delete from private.booking_hits h where h.at < now() - interval '8 days';
  -- fix round 1 (m7): a partial lead that never booked loses its mark and its task after 30 days [A]; fix round 2 (RI1): silent
  -- (engine.bulk), so no tag_removed or task.completed starts a workflow for a person who never booked
  v_bulk := current_setting('engine.bulk', true);
  perform set_config('engine.bulk', 'on', true);
  update public.tasks t set done_at = now()
  from private.booking_leads l where l.at < now() - interval '30 days' and t.id = l.task_id and t.done_at is null;
  update public.contacts k set tags = array_remove(k.tags, 'Started a booking')
  from private.booking_leads l
  where l.at < now() - interval '30 days' and l.made_contact and k.id = l.contact_id and 'Started a booking' = any (k.tags)
    and not exists (select 1 from private.booking_leads n where n.contact_id = l.contact_id and n.at >= now() - interval '30 days');
  delete from private.booking_leads l where l.at < now() - interval '30 days';
  perform set_config('engine.bulk', coalesce(v_bulk, ''), true);
  for v_found in
    with jobs as (
      select j.jobname, j.schedule, private.cron_interval(j.schedule) as every,
             (select d.status from cron.job_run_details d where d.jobid = j.jobid and d.status in ('succeeded', 'failed')
              order by d.start_time desc limit 1) as last_status,
             (select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid) as last_start,
             (select s.first_seen from private.cron_jobs_seen s where s.jobid = j.jobid) as first_seen
      from cron.job j
      where j.active and j.jobname <> 'health-check'
    ),
    -- a job with no run in pg_cron's history (kept 7 days) is late only once the health check itself has been running that long, and
    -- (C165) the job itself was first seen that long ago, so a job scheduled minutes ago is not late before its first run
    watching as (
      select min(d.start_time) as since from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = 'health-check'
    ),
    -- Task R5b-2: each calendar's booking page, bookings and partial leads, in the last day and the 7 days before
    page as (
      select x.calendar_id, count(*) filter (where x.at > now() - interval '1 day') as today,
             count(*) filter (where x.at <= now() - interval '1 day') as week
      from (select a.calendar_id, a.created_at as at from public.appointments a
            where a.booked_via = 'booking_page' and a.calendar_id is not null and a.created_at > now() - interval '8 days'
            union all
            select h.calendar_id, h.at from private.booking_hits h where h.kind = 'lead' and h.at > now() - interval '8 days') x
      group by x.calendar_id
    )
    select 'cron_failed:' || jobs.jobname as key,
           format('The scheduled job %s failed the last time it ran.', jobs.jobname) as words,
           'Read its error in Supabase (SQL editor, the query in docs/go-live.md section 11, step (b)) and fix what it names. ' ||
           'This clears by itself after the job next succeeds.' as todo
    from jobs where jobs.last_status = 'failed'
    union all
    select 'cron_late:' || jobs.jobname,
           format('The scheduled job %s has not run for more than twice its schedule (%s).', jobs.jobname, jobs.schedule),
           'In Supabase, SQL editor, check the job is listed and active (docs/go-live.md section 11, step (b)). If every job is late, ' ||
           'pg_cron has stopped: restart the project (Settings, General, Restart project) and ask for help if it stays late.'
    from jobs, watching
    where jobs.every is not null and coalesce(jobs.last_start, watching.since) < now() - 2 * jobs.every
      and coalesce(jobs.last_start, jobs.first_seen) < now() - 2 * jobs.every
    union all
    select 'webhook_failing:' || w.provider || '.' || w.account,
           case
             when w.account = 'app' then format('%s webhooks failed inside the app %s times in a row.',
                                                case w.provider when 'authorize_net' then 'Authorize.net' else initcap(w.provider) end, w.failures_in_row)
             when w.provider = 'stripe' then format('Stripe webhooks for %s failed their signature check %s times in a row.',
                                                    case w.account when 'connect' then 'connected accounts' else 'Trifecta''s own account' end, w.failures_in_row)
             else format('%s webhooks for %s failed their signature check %s times in a row.',
                         case w.provider when 'authorize_net' then 'Authorize.net' else initcap(w.provider) end,
                         coalesce((select left(c.name, 80) from public.clients c where c.id::text = w.account), 'a client'), w.failures_in_row)
           end,
           case
             when w.account = 'app' then 'Read Errors below for this provider''s webhook address and fix what fails. This clears after one delivery goes through.'
             when w.provider = 'stripe' then
               'In Stripe, Developers, Webhooks, open this destination. If its recent deliveries failed, its signing secret does not match ' ||
               'STRIPE_WEBHOOK_SECRET (Trifecta''s account) or STRIPE_CONNECT_WEBHOOK_SECRET (connected accounts) in Vercel: copy it again ' ||
               '(docs/go-live.md section 11, step (d)) and redeploy. If Stripe shows them delivered, these posts did not come from Stripe: nothing to do.'
             when w.provider = 'twilio' then
               'The Auth Token the app holds for this client no longer matches its Twilio account (it was probably changed in Twilio). ' ||
               'Open the client, Settings, Connections, the Twilio card, and connect again with the current Auth Token. This clears after one delivery goes through.'
             when w.provider = 'authorize_net' then
               'In the client''s Authorize.net account, Account, Webhooks, look at the recent deliveries. If they failed, the Signature Key the app ' ||
               'holds no longer matches (a new one was probably made in Authorize.net): open the client, Settings, Connections, the Authorize.net card, ' ||
               'and connect again with the current keys. If Authorize.net shows them delivered, these posts did not come from Authorize.net: nothing to do. ' ||
               'This clears after one delivery goes through.'
             else
               'Open the client, Settings, Connections, the Resend card, and connect again: the app sets up the webhook and its secret itself. ' ||
               'This clears after one delivery goes through.'
           end
    from private.webhook_health w where w.failures_in_row >= 5
    union all
    select 'engine_behind',
           'The automation engine is behind: workflow steps due more than 10 minutes ago have not run.',
           'Check the engine-tick job and that POST /api/engine answers 200 in Vercel''s logs (docs/go-live.md section 9, step 10). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ.'
    where exists (select 1 from vault.secrets s where s.name = 'engine_url')
      and exists (
        select 1 from public.enrollments e join public.workflows w on w.id = e.workflow_id
        where e.status = 'active' and e.next_run_at < now() - interval '10 minutes'
          and (e.locked_until is null or e.locked_until < now()) and e.pause_pending is null and (w.enabled or e.test)
          and not exists (select 1 from public.clients c where c.id = e.client_id and c.deleted_at is not null)
          and not exists (select 1 from public.messaging_settings s where s.client_id = e.client_id and s.paused_reason is not null))
    union all
    -- Task C164 (C151): a file due for removal (no vault document has its path) that has waited more than 3 days [A]
    select 'vault_removals_behind',
           'Vault files waiting to leave Storage have waited more than 3 days.',
           'Check that the vault-dispose job succeeds and POST /api/vault/dispose answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'If it does and says "Removal failed", Storage refuses the removals: ask for help. This clears by itself once they are removed.'
    where exists (
      select 1 from private.vault_removals r
      where r.created_at < now() - interval '3 days'
        and not exists (select 1 from public.vault_documents d where d.storage_path = r.storage_path))
    union all
    -- Audit Task 7: audit checks queued and untouched for more than 10 minutes [A], once the audit worker's address is in Vault. A demo
    -- agency's checks and a client's in Deleted are never claimed, so they never count.
    select 'audit_behind',
           'The audit worker is behind: audit checks queued more than 10 minutes ago have not run.',
           'Check the audit-worker job and that POST /api/audit-worker answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ.'
    where exists (select 1 from vault.secrets s where s.name = 'audit_worker_url')
      and exists (
        select 1 from public.business_audit_checks k join public.clients c on c.id = k.client_id join public.agencies g on g.id = c.agency_id
        where k.status = 'queued' and k.updated_at < now() - interval '10 minutes' and c.deleted_at is null and not g.is_demo)
    union all
    -- Task R5b-1: a client's Google connection that blocked busy times stopped (a revoked or failing token) while the client takes
    -- bookings: its booking times now leave out nothing Google holds
    select 'google_busy:' || c.id,
           format('Google busy times for %s stopped: its Google connection needs to be connected again.', left(c.name, 80)),
           'Open the client, Settings, Connections, the Google card, and select Connect Google again (an owner or admin of the client, or ' ||
           'send them the invite link). Until then, booking times come from each person''s hours in the app only. This clears by itself ' ||
           'once Google is connected again.'
    from private.google_busy_broken() k join public.clients c on c.id = k.client_id
    union all
    -- Task R5b-2 (EN368 amendment 2): a calendar's booking page took more than 5 times its 7-day daily average [A] of bookings and partial
    -- leads in the last day, and at least 10 [A]; a client in Deleted never counts
    select 'booking_spike:' || k.id,
           format('Booking spike on %s for %s: %s bookings and started bookings from its booking page in the last day, more than 5 times its daily average.',
                  left(k.name, 60), left(c.name, 60), page.today),
           'Open the client''s Calendar and Contacts and check that the new bookings and "Started a booking" leads are real people. If they are not, ' ||
           'turn the calendar off in Settings, Calendars, or turn on "Confirm new bookers" in its booking rules. This clears by itself once the ' ||
           'last day''s count falls back.'
    from page join public.calendars k on k.id = page.calendar_id join public.clients c on c.id = k.client_id
    where c.deleted_at is null and page.today >= 10 and page.today > 5 * page.week / 7.0
    union all
    -- Task R6c-3 (spec "Deliverability plan"): an outreach domain with a connected mailbox whose unsubscribe links are not on u.<domain> yet
    -- (they use the app's own address, which filters can read as a mismatch); Trifecta's own account only, never one in Deleted
    select 'links_not_aligned:' || d.id,
           format('Links not aligned yet: unsubscribe links in prospecting email from %s use the app''s own address.', left(d.domain, 100)),
           format('Add the link address u.%s: a CNAME record where the domain is registered, pointing at the app''s hosting, and the same name ', left(d.domain, 100)) ||
           'added to the app''s domains there. Then open Settings, Sending in Trifecta''s own account and select Check again on the domain. ' ||
           'This clears by itself once the link address answers.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.links_aligned_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
      and exists (select 1 from public.sender_mailboxes b where b.client_id = d.client_id and b.domain_id = d.id and b.status = 'connected')
    union all
    -- Task R6c-4 (spec "Deliverability plan": a pause names its reason and needs a person to resume): a paused outreach mailbox of Trifecta's
    -- own account (never one in Deleted); its leads' held emails end after 5 business days
    select 'outreach_paused:' || b.id,
           format('Prospecting email from %s is paused: %s', left(b.address, 100), left(b.paused_reason, 110)),
           'Open Settings, Sending, then Sending today, in Trifecta''s own account. Move the mailbox''s waiting leads to another mailbox on its ' ||
           'domain, or fix the cause and select Resume. Its leads'' held emails end 5 business days after they were held. This clears by itself ' ||
           'once the mailbox is resumed.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    where b.paused_reason is not null and b.paused_kind is distinct from 'gate_stop' and b.status = 'connected' and c.deleted_at is null
      and private.is_trifecta_account(c.id)
    union all
    -- Task R6c-4 (EN463 D3, EN465 N2): gate 1 stopped the domain (keyed on the domain, whatever its mailboxes' state); an owner keeps or
    -- retires it within 14 days
    select 'outreach_gate_stop:' || d.id,
           format('Gate 1 stopped prospecting email from %s. An owner decides by %s whether to keep or retire the domain.', left(d.domain, 100),
                  to_char((d.gate_stopped_at + interval '14 days') at time zone c.timezone, 'Mon FMDD')),
           'Open Settings, Sending, then Sending today, in Trifecta''s own account to see what failed. An owner selects Keep this domain (gate 1 ' ||
           'is judged again on the next 200 sends) or Retire this domain (prospecting email from it stays off for good). This clears by itself ' ||
           'once an owner decides.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.gate_stopped_at is not null and d.retired_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
    union all
    -- Task R6d-1 fix round 1 (EN468 Y1): a message in an outreach mailbox the poll could not read 3 times in a row was passed over (its Gmail
    -- id and the failure's code are kept, never its content); open for 7 days [A] after the newest one
    -- (fix round 2, EN470 Z9: the date is when the message was passed over; the message itself came before then)
    select 'outreach_skipped:' || b.id,
           format('A message in %s could not be read 3 times in a row and was passed over on %s, so it was not checked for a stop request or a bounce.',
                  left(b.address, 100), to_char(f.at at time zone c.timezone, 'Mon FMDD')),
           'Open the mailbox in Gmail and read by hand the replies that came before then and are not on the Replies board. A request to stop ' ||
           'there needs Do not contact on its lead in Prospecting; a bounce needs nothing. This clears by itself 7 days after the message was ' ||
           'passed over.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    cross join lateral (select max(x.skipped_at) as at from private.outreach_poll_failures x where x.client_id = b.client_id and x.mailbox_id = b.id) f
    where f.at > now() - interval '7 days' and c.deleted_at is null and private.is_trifecta_account(c.id)
    union all
    -- EN472 W3: an outreach mailbox the send gate has held more than 2 hours [A]: its polls failing (the hold begins 30 minutes in: OB015), or
    -- the mail it missed still being read (OB052); it clears by itself once the mailbox is read
    select 'outreach_held:' || b.id,
           format('%s has been held from sending for more than 2 hours: %s.', left(b.address, 100),
                  case when x.failing then 'its mail could not be read since ' || to_char(b.poll_failing_since at time zone c.timezone, 'Mon FMDD, FMHH12:MI AM')
                       else 'it is still reading the mail it missed' end),
           case when x.failing
             then 'Open Settings, Sending, in Trifecta''s own account. The poll tries again every minute, and the mailbox sends again by itself once a read ' ||
                  'works; if it says Broken: reconnect, reconnect it. This clears by itself once the mailbox is read.'
             else 'Nothing to do yet: the poll reads the missed mail (up to 30 days back) a page at a time, and the mailbox sends again by itself once it ' ||
                  'is read. If this lasts a day, check the mailbox on Settings, Sending. This clears by itself once the missed mail is read.' end
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    cross join lateral (select coalesce(b.poll_failing_since <= now() - interval '150 minutes', false) as failing) x
    where b.status = 'connected' and b.readable and c.deleted_at is null and private.is_trifecta_account(c.id)
      and (x.failing or b.backlog_since <= now() - interval '2 hours')
    union all
    -- Task R6e-1 (spec "HQ tile and Health"): an outreach mailbox we cannot read (its polls failed for 30 minutes), so it sends nothing
    select 'outreach_broken:' || b.id,
           format('We can''t read %s, so prospecting email from it is held: bounces and stop replies arrive there.', left(b.address, 100)),
           'Open Settings, Sending in Trifecta''s own account and reconnect the mailbox (usually it needs signing in again). Move its waiting ' ||
           'leads on Sending today meanwhile. This clears by itself once the mailbox is read again.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    where b.status = 'connected' and not b.readable and c.deleted_at is null and private.is_trifecta_account(c.id)
    union all
    -- Task R6e-1: an outreach domain whose records passed before and fail now (its mailboxes pause for it), not retired
    select 'outreach_dns:' || d.id,
           format('The records of %s stopped passing, so prospecting email from it is paused.', left(d.domain, 100)),
           'Open Settings, Sending in Trifecta''s own account and select Check again on the domain: it names the record that fails. Fix it ' ||
           'where the domain is registered. This clears by itself once its records pass.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.status = 'failing' and d.passed_at is not null and d.retired_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
      and exists (select 1 from public.sender_mailboxes b where b.client_id = d.client_id and b.domain_id = d.id and b.status = 'connected')
    union all
    -- Task R6e-1: replies to a readable outreach mailbox not checked for more than an hour [A] (the poll runs every 5 minutes), once the
    -- outreach worker's address is in Vault; a failing poll is outreach_held's
    select 'outreach_poll_silent:' || b.id,
           format('Replies to %s have not been checked for more than an hour.', left(b.address, 100)),
           'Check the outreach-worker job and that POST /api/outreach-worker answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ. This clears by itself after the next check.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    where exists (select 1 from vault.secrets s where s.name = 'outreach_worker_url')
      and b.status = 'connected' and b.readable and b.poll_failing_since is null and c.deleted_at is null and private.is_trifecta_account(c.id)
      and coalesce(b.last_poll_at, b.connected_at) < now() - interval '1 hour'
    union all
    -- Task R6e-1: an import of open map data or licence records with a part that failed (it is tried again a day later)
    select 'outreach_import_failed:' || f.source,
           format('The %s import has %s part%s that failed to load, the last on %s.',
                  case f.source when 'overture' then 'open map data' when 'dbpr_construction' then 'Florida construction licence records'
                                when 'dbpr_electrical' then 'Florida electrical licence records' else 'Texas licence records' end,
                  f.n, case when f.n = 1 then '' else 's' end, to_char(f.at at time zone 'UTC', 'Mon FMDD')),
           'Nothing to do at first: a failed part is tried again a day later. If this stays for two days, read the import job''s failure codes ' ||
           'in Vercel''s logs (outreach-worker, "import chunk failed") and ask for help. This clears by itself once every part loads.'
    from (select x.source, count(*) as n, max(x.updated_at) as at from private.import_chunks x where x.status = 'failed' group by x.source) f
    union all
    -- Task R6e-1: light site checks of prospecting leads still running more than 2 hours [A] after they started (never a demo agency's)
    select 'outreach_light_stuck:' || c.id,
           format('%s light site check%s of prospecting leads %s been running for more than 2 hours.', s.n, case when s.n = 1 then '' else 's' end,
                  case when s.n = 1 then 'has' else 'have' end),
           'Check that the audit-worker and outreach-worker jobs run and that POST /api/audit-worker and /api/outreach-worker answer 200 in ' ||
           'Vercel''s logs (docs/go-live.md section 3). The leads wait meanwhile. This clears by itself once the checks finish.'
    from public.clients c join public.agencies g on g.id = c.agency_id
    cross join lateral (select count(*) as n from public.outbound_leads l join public.business_audits a on a.client_id = l.client_id and a.id = l.audit_id
                        where l.client_id = c.id and l.state = 'finding' and a.mode = 'light' and a.status = 'running'
                          and a.started_at < now() - interval '2 hours') s
    where s.n > 0 and c.deleted_at is null and not g.is_demo and private.is_trifecta_account(c.id)
    union all
    -- Task R6e-1 (C233): gate 2 failed on an outreach domain and waits for an owner's choice
    select 'outreach_gate_choice:' || d.id,
           format('Gate 2 failed for %s: its runs hold at their cap until an owner chooses what happens next.', left(d.domain, 100)),
           'Open Sending today in Trifecta''s own account. An owner chooses: change the offer and send another 1,000, strength 4 for the next ' ||
           '200 sends, or stop email on the domain. This clears by itself once an owner chooses.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.retired_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
      and exists (select 1 from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 2 and g.result = 'fail'
                  and g.choice is null)
  loop
    v_keys := v_keys || v_found.key;
    insert into public.health_problems as h (key, words, todo) values (v_found.key, left(v_found.words, 220), v_found.todo)
    on conflict (key) where resolved_at is null do update set seen_at = now(), words = excluded.words, todo = excluded.todo
    returning h.id, h.alerted_at into v_id, v_alerted;
    -- re-review 2 R2-2: a problem alerts once: when it opens, or, held back by the cooldown below, on a later check once the cooldown
    -- has passed while it is still open
    continue when v_alerted is not null;
    -- review N2: the same problem alerted less than 6 hours ago [A]: open again on Agency HQ, but no new alert (a flapping problem alerts at
    -- most every 6 hours, and a problem that alerted long ago alerts again however recently it cleared)
    continue when exists (select 1 from public.health_problems p where p.key = v_found.key and p.id <> v_id and p.alerted_at > now() - interval '6 hours');
    update public.health_problems h set alerted_at = now() where h.id = v_id;
    -- one alert per newly opened problem, for each owner of every agency that chose its alert client (Task 82's channel)
    for v_to in
      select a.alert_client_id, m.user_id from public.agencies a join public.agency_members m on m.agency_id = a.id and m.role = 'owner'
      where a.alert_client_id is not null
    loop
      perform public.notification_add(v_to.alert_client_id, v_to.user_id, 'Health problem: ' || left(v_found.words, 220) || ' Open Agency HQ for what to do.',
                                      null, 'health:' || v_id || ':' || v_to.user_id); -- per owner (review I1): the step key is per client
    end loop;
  end loop;
  update public.health_problems h set resolved_at = now() where h.resolved_at is null and h.key <> all (v_keys);
  return cardinality(v_keys);
end;
$$;

-- ---------------------------------------------------------------- the HQ tile "Outreach needs you" (spec "HQ tile and Health")

-- Members of Trifecta's own account: Stop all, the leads waiting to be approved, the mailboxes paused or that we cannot read, seed tests due
-- (none yet, the newest over 14 days old or not passed, or a gate's spam signal asked one), the domains whose gate waits for an owner, and
-- the open outreach Health problems' words (import failed, light checks stuck, links not aligned, records failing, replies not checked).
create function public.outreach_attention(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id); -- membership, then aal2
  perform private.require_own_account(p_client_id);
  return jsonb_build_object(
    'stopped', coalesce((select s.outreach_stopped from public.messaging_settings s where s.client_id = p_client_id), false),
    'ready', (select count(*) from public.outbound_leads l join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id
              where l.client_id = p_client_id and r.kind = 'prospecting' and l.state = 'ready'),
    'paused', (select count(*) from public.sender_mailboxes b where b.client_id = p_client_id and b.status = 'connected' and b.paused_reason is not null),
    'broken', (select count(*) from public.sender_mailboxes b where b.client_id = p_client_id and b.status = 'connected' and not b.readable),
    'seed_due', (select count(*) from public.sender_mailboxes b
                 where b.client_id = p_client_id and b.status = 'connected'
                   and (private.outreach_seed_required(b.client_id, b.domain_id, b.id)
                        or not coalesce((select t.passed and t.sent_at > now() - interval '14 days' from public.seed_tests t
                                         where t.client_id = b.client_id and t.mailbox_id = b.id order by t.sent_at desc, t.id desc limit 1), false))),
    'gates', (select coalesce(jsonb_agg(d.domain order by d.domain), '[]'::jsonb) from public.sender_domains d
              where d.client_id = p_client_id and d.retired_at is null
                and (d.gate_stopped_at is not null
                     or exists (select 1 from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 2
                                and g.result = 'fail' and g.choice is null))),
    -- fix round 2 (EN489): each domain's later gate 2 round still pending, what opened it and how many leads wait to fill it (strength 4 leads,
    -- or any, Ready or approved and not yet released)
    'rounds', (select coalesce(jsonb_agg(jsonb_build_object('domain', x.domain, 'opened_by', x.opened_by,
                 'ready', (select count(*) from public.outbound_leads l join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id
                           where l.client_id = p_client_id and r.kind = 'prospecting' and l.state in ('ready', 'approved') and l.released_at is null
                             and (x.opened_by <> 'strength_4' or coalesce(l.strength, 0) >= 4))) order by x.domain), '[]'::jsonb)
               from (select d.domain, (select g.choice from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 2
                                        and g.choice in ('new_offer', 'strength_4') order by g.round desc limit 1) as opened_by,
                            (select g.round + 1 from public.outreach_gates g where g.client_id = d.client_id and g.domain_id = d.id and g.gate = 2
                             and g.choice in ('new_offer', 'strength_4') order by g.round desc limit 1) as opened
                     from public.sender_domains d where d.client_id = p_client_id and d.retired_at is null) x
               where x.opened is not null
                 and not exists (select 1 from public.outreach_gates g join public.sender_domains d on d.client_id = g.client_id and d.id = g.domain_id
                                 where g.client_id = p_client_id and d.domain = x.domain and g.gate = 2 and g.round >= x.opened and g.decided_at is not null)),
    'problems', (select coalesce(jsonb_agg(h.words order by h.opened_at), '[]'::jsonb) from public.health_problems h
                 where h.resolved_at is null
                   -- fix round (EN488 M7): each problem of this account's own domains, mailboxes or leads; an import is the platform's (one for
                   -- Trifecta's own account)
                   and (h.key like 'outreach\_import\_failed:%' or h.key = 'outreach_light_stuck:' || p_client_id
                        or exists (select 1 from public.sender_domains d where d.client_id = p_client_id
                                   and h.key in ('outreach_dns:' || d.id, 'links_not_aligned:' || d.id))
                        or exists (select 1 from public.sender_mailboxes b where b.client_id = p_client_id and h.key = 'outreach_poll_silent:' || b.id))));
end;
$$;

-- ---------------------------------------------------------------- grants

revoke execute on function private.outreach_lead_source(public.outbound_leads) from public, anon, authenticated, service_role;
revoke execute on function public.outreach_costs_set(bigint, int, int, int), public.outreach_results(bigint, bigint) from public, anon, service_role;
grant execute on function public.outreach_costs_set(bigint, int, int, int), public.outreach_results(bigint, bigint) to authenticated;
revoke execute on function private.outreach_strength4_round(bigint, bigint) from public, anon, authenticated, service_role;
revoke execute on function public.outreach_suggestion_decide(bigint, bigint, boolean), public.outreach_gate2_choose(bigint, bigint, text),
  public.outreach_attention(bigint) from public, anon, service_role;
grant execute on function public.outreach_suggestion_decide(bigint, bigint, boolean), public.outreach_gate2_choose(bigint, bigint, text),
  public.outreach_attention(bigint) to authenticated;
revoke execute on function public.outreach_grading_read(), public.outreach_suggestion_add(bigint, bigint, int, text, jsonb, text, text, date)
  from public, anon, authenticated;
grant execute on function public.outreach_grading_read(), public.outreach_suggestion_add(bigint, bigint, int, text, jsonb, text, text, date) to service_role;
revoke execute on function public.outreach_grading_week_take(date), public.outreach_grading_week_release(date) from public, anon, authenticated;
grant execute on function public.outreach_grading_week_take(date), public.outreach_grading_week_release(date) to service_role;
revoke execute on function private.outbound_run_offers_left_out() from public, anon, authenticated, service_role;
-- re-created: restated as before (20261027124254, 20261028031742)
revoke execute on function public.outreach_gates_read(timestamptz), public.outreach_health_read(timestamptz, bigint) from public, anon, authenticated;
grant execute on function public.outreach_gates_read(timestamptz), public.outreach_health_read(timestamptz, bigint) to service_role;
revoke execute on function public.outbound_release(timestamptz) from public, anon, authenticated;
grant execute on function public.outbound_release(timestamptz) to service_role;
revoke execute on function private.health_check() from public, anon, authenticated, service_role;
