-- Funding & Credit pack Task 14: tradelines for business credit building (spec §4.3, rule 16; research BC §2.3).
--  * tradelines: one record per account on a business credit deal. claimed_bureaus is what the vendor SAYS it reports to, with
--    claim_source saying where that claim came from. A claim is never counted: vendor lists and vendor pages disagree (BC §2.3).
--  * tradeline_reports: the "verified on file" list, kept apart from the claim: one row per bureau the tradeline was seen on, with the
--    date seen and the vault document of that report. Only these rows count (the Tier 2 gate, the readiness checklist of Task 15).
--  * No authorized-user tradeline exists (rule 16; CD §5.4, BC §4.3): the type list has none.
--  * When approved_on is set, a task "Check the business credit files for <vendor>" is due approved_on + TRADELINE_EXPECTED_DAYS = 90
--    days (src/lib/funding/thresholds.ts; Nav: 1 to 3 billing cycles, BC §2.3, third party), at 23:59 on that day in the client's time
--    zone (the stage checklist convention); its id is check_task_id. The first verified report marks it done.
-- Both tables are members-of-the-client tables (spec §13 "Deals"): every verb for whoever reaches the client.

create table public.tradelines (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  opportunity_id bigint not null,
  vendor text not null check (char_length(vendor) <= 120 and btrim(vendor) <> ''),
  -- TRADELINE_TYPES (src/lib/funding/tradelines.ts); no authorized-user type (rule 16)
  type text not null check (type in ('net_terms', 'revolving', 'installment', 'fleet', 'other')),
  applied_on date,
  approved_on date,
  -- MAX_VALUE_CENTS, as opportunities.value_cents
  limit_cents bigint check (limit_cents between 0 and 100000000000),
  terms text check (char_length(terms) <= 200),
  fee_cents bigint check (fee_cents between 0 and 100000000000),
  renewal_on date,
  due_on date,
  paid_on date,
  -- BUREAUS: what the vendor says, never counted
  claimed_bureaus text[] not null default '{}' check (claimed_bureaus <@ '{dnb,experian,equifax}'),
  claim_source text check (char_length(claim_source) <= 200),
  -- written only by tradeline_check_task (and set null when the task is deleted)
  check_task_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tradelines_client_id_id_key unique (client_id, id),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete cascade,
  foreign key (client_id, check_task_id) references public.tasks (client_id, id) on delete set null (check_task_id)
);
create index tradelines_opportunity_idx on public.tradelines (client_id, opportunity_id);
create index tradelines_check_task_idx on public.tradelines (client_id, check_task_id);

create table public.tradeline_reports (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  tradeline_id bigint not null,
  bureau text not null check (bureau in ('dnb', 'experian', 'equifax')),
  seen_on date not null,
  -- the report it was seen on; a disposed-of or deleted document leaves the date standing
  vault_document_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tradeline_reports_tradeline_bureau_key unique (tradeline_id, bureau),
  foreign key (client_id, tradeline_id) references public.tradelines (client_id, id) on delete cascade,
  foreign key (client_id, vault_document_id) references public.vault_documents (client_id, id) on delete set null (vault_document_id)
);
create index tradeline_reports_tradeline_idx on public.tradeline_reports (client_id, tradeline_id);
create index tradeline_reports_vault_document_idx on public.tradeline_reports (client_id, vault_document_id);

create trigger set_updated_at before update on public.tradelines for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.tradeline_reports for each row execute function private.set_updated_at();
-- free text where an account or card number could be typed (Task 2's guard)
create trigger reject_sensitive_terms before insert or update of terms on public.tradelines
  for each row execute function private.reject_sensitive('terms');
create trigger reject_sensitive_claim_source before insert or update of claim_source on public.tradelines
  for each row execute function private.reject_sensitive('claim_source');

alter table public.tradelines enable row level security;
alter table public.tradeline_reports enable row level security;

revoke all on public.tradelines, public.tradeline_reports from anon, authenticated, service_role;
grant select, insert, update, delete on public.tradelines, public.tradeline_reports to authenticated, service_role;

create policy tradelines_select on public.tradelines for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy tradelines_insert on public.tradelines for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy tradelines_update on public.tradelines for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy tradelines_delete on public.tradelines for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy tradeline_reports_select on public.tradeline_reports for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy tradeline_reports_insert on public.tradeline_reports for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy tradeline_reports_update on public.tradeline_reports for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())));
create policy tradeline_reports_delete on public.tradeline_reports for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- Before a tradeline is written: check_task_id is this trigger's alone (42501 for anyone who brings one, points it at another task or
-- clears it while its task exists; a deleted task's set-null passes). Approval set: a new file-check task, due approved_on + 90 days
-- (TRADELINE_EXPECTED_DAYS) at 23:59 client-local, on the deal and its contact, for whoever approved; none when the tradeline was already
-- seen on a file. Approval date or vendor corrected: the open task follows. Security definer, owned by postgres (FC1).
create function private.tradeline_check_task() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_due timestamptz;
  v_task_id bigint;
begin
  if (tg_op = 'INSERT' and new.check_task_id is not null)
     or (tg_op = 'UPDATE' and new.check_task_id is distinct from old.check_task_id
         and not (new.check_task_id is null
                  and not exists (select 1 from public.tasks t where t.client_id = old.client_id and t.id = old.check_task_id))) then
    raise exception 'Only the approval sets a tradeline''s file-check task.' using errcode = '42501';
  end if;
  if new.approved_on is null
     or (tg_op = 'UPDATE' and new.approved_on is not distinct from old.approved_on and new.vendor is not distinct from old.vendor) then
    return new;
  end if;

  -- TRADELINE_EXPECTED_DAYS = 90
  select ((new.approved_on + 90) + time '23:59') at time zone c.timezone into v_due from public.clients c where c.id = new.client_id;
  if new.check_task_id is not null then
    update public.tasks t set title = format('Check the business credit files for %s', new.vendor), due_at = v_due
    where t.client_id = new.client_id and t.id = new.check_task_id and t.done_at is null;
  elsif (tg_op = 'INSERT' or old.approved_on is null)
        and not exists (select 1 from public.tradeline_reports r where r.client_id = new.client_id and r.tradeline_id = new.id) then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    select new.client_id, o.contact_id, new.opportunity_id, format('Check the business credit files for %s', new.vendor), v_due, (select auth.uid())
    from public.opportunities o
    where o.client_id = new.client_id and o.id = new.opportunity_id
    returning id into v_task_id;
    new.check_task_id := v_task_id;
  end if;
  return new;
end;
$$;

revoke execute on function private.tradeline_check_task() from public, anon, authenticated, service_role;

create trigger tradeline_check_task before insert or update on public.tradelines
  for each row execute function private.tradeline_check_task();

-- After a verified report is recorded: its tradeline's open file-check task is done (the first report closes it). Security definer,
-- owned by postgres (FC1).
create function private.tradeline_report_closes_check() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.tasks t set done_at = now()
  from public.tradelines l
  where l.client_id = new.client_id and l.id = new.tradeline_id
    and t.client_id = l.client_id and t.id = l.check_task_id and t.done_at is null;
  return null;
end;
$$;

revoke execute on function private.tradeline_report_closes_check() from public, anon, authenticated, service_role;

create trigger tradeline_report_closes_check after insert on public.tradeline_reports
  for each row execute function private.tradeline_report_closes_check();
