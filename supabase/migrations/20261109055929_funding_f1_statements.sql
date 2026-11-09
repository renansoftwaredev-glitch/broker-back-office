-- Task F1-3b (funding spec revision 1.7 §16, §18.3, §18.4, §18.5, §19; ruling EN713): the bank-statement reader's data. No transaction line
-- is stored (I6) and the six numbers are worked out when a page reads them, never stored as proposals (I5): src/lib/funding/statements.ts.
--  * statement_reads (one per file read: no content, only who asked, when, the run's model, tokens, cost and codes), statement_periods (one
--    summary per statement period, with balance_pages for the average daily balance's label, F1-3a's StatementPeriod, C404),
--    statement_flags (the "Check this" flags) and statement_figures (the confirmations only). RLS: select for private.vault_client_ids()
--    (G1); no API role writes them, the service role included: the definers below do.
--  * Members: statement_read_request (Read statements: the vault grant, MFA verified in the last 5 minutes and the lender hub, as a vault
--    open; each file a stored bank statement of the deal; each file's machine_read logged first, G2), statement_figure_confirm (the deal's
--    lock, FN008, CR033's funded lock, the deal's field) and statement_read_discard (Read again discards first, M10).
--  * The worker (service role only): statement_read_claim (one read, skip locked, a 6-minute lease; a run that ends with no result goes back
--    once, then fails with the "could not be read" words, C404), statement_read_key (the wrapped key of the read it holds only),
--    statement_read_save (only that read's rows, under the deal's lock) and statement_read_fail (the retry rule: a retry time only for a
--    try of the first 3 after the first one, §16.3).
--  * vault_access_log: machine_read joins the action list (re-created from its newest, 20261015185740_partner_carries_fixes.sql). The reason
--    list (review, submission, client_request, other) needs no new value; a new check holds every machine_read to the reason review and a
--    person. public.vault_open_bursts counts only download and reveal, so machine reads stay out of the 20-an-hour alert (M12) unchanged.
--  * Retention (§18.5): a statement disposed of takes its reads' periods and flags, and its reads become discarded; confirmed numbers stay.
--  * pg_cron statement-worker every minute: POST to the Vault secret statement_worker_url with the worker secret, as the audit worker.
-- Codes: FN004 (not a stored bank statement of this deal), FN005 (the month's AI limit), FN007 (12 reads of a file in 30 days [A]), FN008
-- (a read of the deal saved or discarded after the page loaded); CODE_MESSAGES holds their words.

-- ---------------------------------------------------------------- tables

create table public.statement_reads (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  opportunity_id bigint not null,
  vault_document_id bigint not null,
  reader text not null default 'claude_v1' check (reader in ('claude_v1')), -- the vendor slot (§16.9)
  status text not null default 'queued' check (status in ('queued', 'reading', 'read', 'failed', 'discarded')),
  requested_by uuid, -- no foreign key: the record outlives the account
  requested_at timestamptz not null default now(),
  attempts int not null default 0 check (attempts >= 0), -- claims of this read
  lost int not null default 0 check (lost >= 0), -- claims whose run ended with no result (C404)
  locked_until timestamptz, -- reading: the lease; queued: not before (a retry)
  file_sha256 bytea check (octet_length(file_sha256) = 32),
  page_count int check (page_count between 1 and 60),
  pages_scanned int[] not null default '{}',
  model text check (char_length(model) <= 100),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  cost_microcents bigint not null default 0 check (cost_microcents >= 0),
  cost_estimated boolean not null default false, -- a timed-out call's billed estimate (M8)
  error_code text check (error_code ~ '^[A-Za-z0-9_]{1,40}$'),
  read_at timestamptz,
  discarded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint statement_reads_client_id_id_key unique (client_id, id),
  constraint statement_reads_read_check check (status <> 'read' or read_at is not null),
  constraint statement_reads_discarded_check check ((status = 'discarded') = (discarded_at is not null)),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete cascade,
  -- ponytail: a stored statement's row is deleted only with its client (disposal keeps the row), so cascade loses no run record
  foreign key (client_id, vault_document_id) references public.vault_documents (client_id, id) on delete cascade
);
-- Read again discards first (M10): one live read per file and reader
create unique index statement_reads_live_idx on public.statement_reads (client_id, vault_document_id, reader) where status in ('queued', 'reading', 'read');
create index statement_reads_deal_idx on public.statement_reads (client_id, opportunity_id);
create index statement_reads_document_idx on public.statement_reads (client_id, vault_document_id, requested_at); -- FN007
create index statement_reads_due_idx on public.statement_reads (id) where status in ('queued', 'reading'); -- the claim and the cron
create index statement_reads_sha_idx on public.statement_reads (client_id, file_sha256) where status = 'read'; -- Same file twice

create table public.statement_periods (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  read_id bigint not null,
  opportunity_id bigint not null,
  account_last4 text check (account_last4 ~ '^[0-9]{4}$'),
  period_start date not null,
  period_end date not null,
  beginning_cents bigint, -- the printed totals: null when not printed
  beginning_page int check (beginning_page >= 1),
  ending_cents bigint,
  ending_page int check (ending_page >= 1),
  deposits_cents bigint,
  deposits_page int check (deposits_page >= 1),
  withdrawals_cents bigint,
  withdrawals_page int check (withdrawals_page >= 1),
  non_sales_cents bigint not null default 0,
  non_sales_pages int[] not null default '{}',
  balance_sum_cents bigint not null default 0,
  balance_days int not null default 0 check (balance_days between 0 and 62),
  balance_pages int[] not null default '{}',
  lowest_balance_cents bigint,
  nsf_dates date[] not null default '{}', -- dates only, no amounts or descriptions (I6); each with its page at the same index
  nsf_pages int[] not null default '{}',
  negative_dates date[] not null default '{}',
  negative_pages int[] not null default '{}',
  positions jsonb not null default '[]' check (jsonb_typeof(positions) = 'array' and jsonb_array_length(positions) <= 20),
  unread_pages int[] not null default '{}',
  created_at timestamptz not null default now(),
  constraint statement_periods_dates_check check (period_start <= period_end and period_end - period_start < 62),
  constraint statement_periods_printed_check check (greatest(abs(beginning_cents), abs(ending_cents), deposits_cents, withdrawals_cents) <= 100000000000
                                                   and least(deposits_cents, withdrawals_cents, 0) = 0),
  constraint statement_periods_nsf_check check (cardinality(nsf_dates) = cardinality(nsf_pages)),
  constraint statement_periods_negative_check check (cardinality(negative_dates) = cardinality(negative_pages)),
  foreign key (client_id, read_id) references public.statement_reads (client_id, id) on delete cascade,
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete cascade
);
create index statement_periods_read_idx on public.statement_periods (client_id, read_id);
create index statement_periods_deal_idx on public.statement_periods (client_id, opportunity_id);

-- FlagKind in src/lib/funding/statements.ts (§16.5 and F1-3a's fix rounds)
create table public.statement_flags (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  read_id bigint not null,
  kind text not null check (kind in ('totals_mismatch', 'totals_missing', 'balance_mismatch', 'nsf_not_read', 'lender_not_read', 'tiny_text',
                                     'instruction_text', 'file_changed', 'same_file', 'accounts_differ', 'months_gap', 'pages_not_read',
                                     'not_statement', 'non_sales_exceed', 'account_missing', 'same_day_payments')),
  page int check (page between 1 and 60),
  detail text not null check (char_length(detail) between 1 and 500),
  created_at timestamptz not null default now(),
  foreign key (client_id, read_id) references public.statement_reads (client_id, id) on delete cascade
);
create index statement_flags_read_idx on public.statement_flags (client_id, read_id);

create table public.statement_figures (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  opportunity_id bigint not null,
  key text not null check (key in ('avg_monthly_deposits', 'lowest_monthly_deposits', 'avg_daily_balance', 'nsfs_90d', 'negative_days_90d', 'positions')),
  value bigint not null,
  corrected boolean not null,
  note text check (char_length(note) <= 500),
  read_ids bigint[] not null default '{}', -- the saved reads the number rests on
  confirmed_by uuid, -- no foreign key: the record outlives the account
  confirmed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint statement_figures_deal_key unique (client_id, opportunity_id, key),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete cascade
);

create trigger set_updated_at before update on public.statement_reads for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.statement_figures for each row execute function private.set_updated_at();

alter table public.statement_reads enable row level security;
alter table public.statement_periods enable row level security;
alter table public.statement_flags enable row level security;
alter table public.statement_figures enable row level security;
revoke all on public.statement_reads, public.statement_periods, public.statement_flags, public.statement_figures from public, anon, authenticated, service_role;
grant select on public.statement_reads, public.statement_periods, public.statement_flags, public.statement_figures to authenticated, service_role;
-- G1: figures and flags for vault holders only (the policies run as the caller)
create policy statement_reads_select on public.statement_reads for select to authenticated
  using (client_id = any (array(select private.vault_client_ids())));
create policy statement_periods_select on public.statement_periods for select to authenticated
  using (client_id = any (array(select private.vault_client_ids())));
create policy statement_flags_select on public.statement_flags for select to authenticated
  using (client_id = any (array(select private.vault_client_ids())));
create policy statement_figures_select on public.statement_figures for select to authenticated
  using (client_id = any (array(select private.vault_client_ids())));

-- ---------------------------------------------------------------- the vault log

-- As 20261015185740_partner_carries_fixes.sql, with machine_read (the reader's read of a file a person asked for, §16.1)
alter table public.vault_access_log drop constraint vault_access_log_action_check;
alter table public.vault_access_log add constraint vault_access_log_action_check
  check (action in ('view', 'download', 'reveal', 'upload', 'replace', 'dispose', 'failed_attempt', 'legal_hold', 'confirm', 'machine_read'));
alter table public.vault_access_log add constraint vault_access_log_machine_read_check
  check (action <> 'machine_read' or (reason is not distinct from 'review' and user_id is not null));

-- ---------------------------------------------------------------- Read statements (members)

-- Read statements (§16.1 step 3): every file a stored bank statement of this deal (FN004), on a client with the lender hub (PL001), in
-- reach. Then as a vault open: without the vault grant NO_ACCESS, without MFA verified in the last 5 minutes STEP_UP (the browser asks for a
-- code and presses again), each file's attempt logged and kept. Then the month's AI limit (FN005), no live read of a file (Read again
-- discards it first), at most 12 reads of a file in 30 days (FN007 [A]). Each file's machine_read is logged (the person, the reason review)
-- before its read is queued; one audit row for the press. Answers {ok, code} or {ok, read_ids}.
create function public.statement_read_request(p_opportunity_id bigint, p_document_ids bigint[]) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_ids bigint[] := array(select distinct d from unnest(p_document_ids) d where d is not null order by d);
  v_refusal text;
  v_reads bigint[];
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  perform private.require_module(v_deal.client_id, 'lender_hub');
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 60 or array_position(p_document_ids, null) is not null
     or (select count(*) from public.vault_documents d
         where d.client_id = v_deal.client_id and d.opportunity_id = v_deal.id and d.id = any (v_ids) and d.class = 'bank_statement'
           and d.status = 'stored') <> cardinality(v_ids) then
    raise exception 'Choose bank statements saved on this deal.' using errcode = 'FN004';
  end if;

  v_refusal := case when v_deal.client_id not in (select private.vault_client_ids()) then 'NO_ACCESS'
                    when not private.mfa_fresh() then 'STEP_UP' end;
  if v_refusal is not null then
    insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason, refusal)
    select v_deal.client_id, (select auth.uid()), 'document', d, 'failed_attempt', case when v_refusal = 'STEP_UP' then 'review' end, v_refusal
    from unnest(v_ids) d;
    return jsonb_build_object('ok', false, 'code', v_refusal);
  end if;

  -- the backstop the worker checks again with the file's own most (statementReaderBlocked)
  if coalesce((select u.cost_microcents from public.ai_usage u where u.client_id = v_deal.client_id and u.month = private.usage_month(v_deal.client_id)), 0)
     >= coalesce((select m.ai_monthly_cap_cents from public.messaging_settings m where m.client_id = v_deal.client_id), 2000)::bigint * 1000000 then
    raise exception 'The monthly AI limit for this client is reached.' using errcode = 'FN005';
  end if;
  if exists (select 1 from public.statement_reads r
             where r.client_id = v_deal.client_id and r.vault_document_id = any (v_ids) and r.status in ('queued', 'reading', 'read')) then
    raise exception 'This statement is already read or waiting to be read. Use Read again.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_ids) d
             where (select count(*) from public.statement_reads r
                    where r.client_id = v_deal.client_id and r.vault_document_id = d and r.requested_at > now() - interval '30 days') >= 12) then
    raise exception 'This file was read 12 times in 30 days.' using errcode = 'FN007';
  end if;

  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason)
  select v_deal.client_id, (select auth.uid()), 'document', d, 'machine_read', 'review' from unnest(v_ids) d;
  with made as (
    insert into public.statement_reads (client_id, opportunity_id, vault_document_id, requested_by)
    select v_deal.client_id, v_deal.id, d, (select auth.uid()) from unnest(v_ids) d
    returning id
  )
  select array_agg(m.id order by m.id) into v_reads from made m;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_deal.client_id), v_deal.client_id, 'statement.read_requested',
                        'opportunity', v_deal.id::text, null, jsonb_build_object('document_ids', v_ids, 'read_ids', v_reads), (select auth.uid()));
  return jsonb_build_object('ok', true, 'read_ids', to_jsonb(v_reads));
end;
$$;

-- Read again's first half, and a discard on its own (M10): the read's periods and flags deleted and the read discarded, under the deal's
-- lock (a confirm after it is refused with FN008). The vault grant is enough: nothing is opened. A discarded read stays as it is.
create function public.statement_read_discard(p_read_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_read public.statement_reads;
begin
  select * into v_read from public.statement_reads r where r.id = p_read_id;
  perform private.require_client_access(v_read.client_id);
  if v_read.client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant discard a statement read.' using errcode = 'CR007';
  end if;
  perform 1 from public.opportunities o where o.client_id = v_read.client_id and o.id = v_read.opportunity_id for update;
  select * into v_read from public.statement_reads r where r.id = p_read_id for update;
  if v_read.status = 'discarded' then
    return;
  end if;
  delete from public.statement_periods p where p.client_id = v_read.client_id and p.read_id = v_read.id;
  delete from public.statement_flags f where f.client_id = v_read.client_id and f.read_id = v_read.id;
  update public.statement_reads r set status = 'discarded', discarded_at = clock_timestamp(), locked_until = null where r.id = v_read.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_read.client_id), v_read.client_id, 'statement.read_discarded',
                        'statement_read', v_read.id::text, jsonb_build_object('status', v_read.status), jsonb_build_object('status', 'discarded'),
                        (select auth.uid()));
end;
$$;

-- Confirm or Correct one of the six numbers (§16.4): the vault grant (CR007), the lender hub, a number of the six within its bounds, a note
-- with no identity number (CR020). Under the deal's lock (the worker's save takes it too): refused on a funded deal (CR033, as
-- private.lock_funded_figures decides funded) and when a read of the deal was saved or discarded after p_seen_at (FN008). Then the one
-- statement_figures row of the deal and number, the deal's field, and an audit row with the proposal the server worked out (m6).
create function public.statement_figure_confirm(p_opportunity_id bigint, p_key text, p_value bigint, p_proposed bigint, p_corrected boolean,
                                                p_note text, p_seen_at timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_note text := nullif(btrim(p_note), '');
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id);
  if v_deal.client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant confirm the statement numbers.' using errcode = 'CR007';
  end if;
  perform private.require_module(v_deal.client_id, 'lender_hub');
  if p_key is null or p_key not in ('avg_monthly_deposits', 'lowest_monthly_deposits', 'avg_daily_balance', 'nsfs_90d', 'negative_days_90d', 'positions') then
    raise exception 'not one of the six statement numbers' using errcode = '22023';
  end if;
  if p_value is null or p_corrected is null or p_seen_at is null
     or (p_key in ('avg_monthly_deposits', 'lowest_monthly_deposits', 'avg_daily_balance') and abs(p_value) > 100000000000)
     or (p_key in ('nsfs_90d', 'negative_days_90d', 'positions') and p_value not between 0 and 10000) then
    raise exception 'That number is out of range.' using errcode = '22023';
  end if;
  if v_note is not null and (char_length(v_note) > 500 or private.sensitive_kind(v_note) is not null) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;

  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  if exists (select 1 from public.commissions m where m.client_id = v_deal.client_id and m.opportunity_id = v_deal.id)
     or exists (select 1 from public.deal_fees f where f.client_id = v_deal.client_id and f.opportunity_id = v_deal.id) then
    raise exception 'The funding figures are locked once the deal is marked funded.' using errcode = 'CR033';
  end if;
  if exists (select 1 from public.statement_reads r
             where r.client_id = v_deal.client_id and r.opportunity_id = v_deal.id and (r.read_at > p_seen_at or r.discarded_at > p_seen_at)) then
    raise exception 'This number changed since the page loaded. Check it again.' using errcode = 'FN008';
  end if;

  insert into public.statement_figures as f (client_id, opportunity_id, key, value, corrected, note, read_ids, confirmed_by, confirmed_at)
  values (v_deal.client_id, v_deal.id, p_key, p_value, p_corrected, v_note,
          array(select r.id from public.statement_reads r where r.client_id = v_deal.client_id and r.opportunity_id = v_deal.id and r.status = 'read' order by r.id),
          (select auth.uid()), clock_timestamp())
  on conflict (client_id, opportunity_id, key) do update
    set value = excluded.value, corrected = excluded.corrected, note = excluded.note, read_ids = excluded.read_ids,
        confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at;
  update public.opportunities o set custom = o.custom || jsonb_build_object(p_key, p_value) where o.id = v_deal.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_deal.client_id), v_deal.client_id, 'statement.figure_confirmed',
                        'opportunity', v_deal.id::text, jsonb_build_object(p_key, v_deal.custom -> p_key),
                        jsonb_build_object(p_key, p_value, 'proposed', p_proposed, 'corrected', p_corrected, 'note', v_note), (select auth.uid()));
end;
$$;

revoke execute on function public.statement_read_request(bigint, bigint[]), public.statement_read_discard(bigint),
  public.statement_figure_confirm(bigint, text, bigint, bigint, boolean, text, timestamptz) from public, anon, service_role;
grant execute on function public.statement_read_request(bigint, bigint[]), public.statement_read_discard(bigint),
  public.statement_figure_confirm(bigint, text, bigint, bigint, boolean, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------- the worker (service role)

-- One due read across clients (by design, as business_audit_claim), never a client in Deleted: queued, and past its retry time. Claimed
-- with skip locked, so runs at once take different reads, for a 6-minute lease (longer than the route's 300 s, so a read never runs twice
-- at once) and counted a try. First, a read whose lease ran out while reading (its run ended with no result) goes back to the queue once;
-- the second time it fails with the "could not be read" words (C404: a file that kills the worker is not claimed forever).
create function public.statement_read_claim()
returns table (id bigint, client_id bigint, opportunity_id bigint, vault_document_id bigint, attempts int, lender_hub boolean)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  update public.statement_reads r
  set lost = r.lost + 1, locked_until = null,
      status = case when r.lost >= 1 then 'failed' else 'queued' end,
      error_code = case when r.lost >= 1 then 'unreadable' else r.error_code end
  where r.status = 'reading' and r.locked_until < now();

  return query
  with due as (
    select r.id
    from public.statement_reads r
    join public.clients c on c.id = r.client_id
    where r.status = 'queued' and (r.locked_until is null or r.locked_until <= now()) and c.deleted_at is null
    order by r.id
    limit 1
    for update of r skip locked
  )
  update public.statement_reads r set status = 'reading', locked_until = now() + interval '6 minutes', attempts = r.attempts + 1
  from due d
  where r.id = d.id
  returning r.id, r.client_id, r.opportunity_id, r.vault_document_id, r.attempts, private.client_has_module(r.client_id, 'lender_hub');
end;
$$;

-- The wrapped key of the file of the read the worker holds (reading, lease running), and only while the file is stored: the worker unseals
-- the file in memory with it (§16.6). Nothing for any other read.
create function public.statement_read_key(p_read_id bigint)
returns table (storage_path text, wrapped_key text, kek_version text, class text)
language sql stable security definer set search_path = ''
as $$
  select d.storage_path, encode(s.wrapped_key, 'base64'), s.kek_version, d.class
  from public.statement_reads r
  join public.vault_documents d on d.client_id = r.client_id and d.id = r.vault_document_id
  join private.vault_secrets s on s.document_id = d.id
  where r.id = p_read_id and r.status = 'reading' and r.locked_until > now() and d.status = 'stored';
$$;

-- The run's record on the read (no content): the model, the tokens and cost added (every try's), a billed estimate marked, the file's
-- SHA-256 (hex), page count and the pages its text layer covered.
create function private.statement_read_record(p_read_id bigint, p_usage jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_usage is null then
    return;
  end if;
  if jsonb_typeof(p_usage) <> 'object' then
    raise exception 'the run''s record is an object' using errcode = '22023';
  end if;
  update public.statement_reads r
  set model = coalesce(p_usage ->> 'model', r.model),
      input_tokens = r.input_tokens + coalesce((p_usage ->> 'input_tokens')::bigint, 0),
      output_tokens = r.output_tokens + coalesce((p_usage ->> 'output_tokens')::bigint, 0),
      cost_microcents = r.cost_microcents + coalesce((p_usage ->> 'cost_microcents')::bigint, 0),
      cost_estimated = r.cost_estimated or coalesce((p_usage ->> 'estimated')::boolean, false),
      file_sha256 = coalesce(decode(p_usage ->> 'file_sha256', 'hex'), r.file_sha256),
      page_count = coalesce((p_usage ->> 'page_count')::int, r.page_count),
      pages_scanned = case when jsonb_typeof(p_usage -> 'pages_scanned') = 'array'
                           then array(select e::int from jsonb_array_elements_text(p_usage -> 'pages_scanned') e) else r.pages_scanned end
  where r.id = p_read_id;
end;
$$;

-- The held read's summary (§16.2): its own periods and flags only, under the deal's lock (statement_figure_confirm and
-- statement_read_discard take it too, so a confirm after this save is refused with FN008, I5). False when the read is no longer held
-- (discarded, lease ended): nothing is written.
create function public.statement_read_save(p_read_id bigint, p_periods jsonb, p_flags jsonb, p_usage jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_read public.statement_reads;
begin
  if jsonb_typeof(p_periods) is distinct from 'array' or jsonb_array_length(p_periods) > 24
     or jsonb_typeof(p_flags) is distinct from 'array' or jsonb_array_length(p_flags) > 500 then
    raise exception 'periods and flags are lists' using errcode = '22023';
  end if;
  select * into v_read from public.statement_reads r where r.id = p_read_id;
  if not found then
    return false;
  end if;
  perform 1 from public.opportunities o where o.client_id = v_read.client_id and o.id = v_read.opportunity_id for update;
  select * into v_read from public.statement_reads r where r.id = p_read_id for update;
  if v_read.status <> 'reading' or v_read.locked_until <= now() then
    return false;
  end if;

  insert into public.statement_periods (client_id, read_id, opportunity_id, account_last4, period_start, period_end, beginning_cents, beginning_page,
                                        ending_cents, ending_page, deposits_cents, deposits_page, withdrawals_cents, withdrawals_page, non_sales_cents,
                                        non_sales_pages, balance_sum_cents, balance_days, balance_pages, lowest_balance_cents, nsf_dates, nsf_pages,
                                        negative_dates, negative_pages, positions, unread_pages)
  select v_read.client_id, v_read.id, v_read.opportunity_id, x.account_last4, x.period_start, x.period_end, x.beginning_cents, x.beginning_page,
         x.ending_cents, x.ending_page, x.deposits_cents, x.deposits_page, x.withdrawals_cents, x.withdrawals_page, coalesce(x.non_sales_cents, 0),
         coalesce(x.non_sales_pages, '{}'), coalesce(x.balance_sum_cents, 0), coalesce(x.balance_days, 0), coalesce(x.balance_pages, '{}'),
         x.lowest_balance_cents, coalesce(x.nsf_dates, '{}'), coalesce(x.nsf_pages, '{}'), coalesce(x.negative_dates, '{}'),
         coalesce(x.negative_pages, '{}'), coalesce(x.positions, '[]'), coalesce(x.unread_pages, '{}')
  from jsonb_to_recordset(p_periods) as x (account_last4 text, period_start date, period_end date, beginning_cents bigint, beginning_page int,
                                           ending_cents bigint, ending_page int, deposits_cents bigint, deposits_page int, withdrawals_cents bigint,
                                           withdrawals_page int, non_sales_cents bigint, non_sales_pages int[], balance_sum_cents bigint,
                                           balance_days int, balance_pages int[], lowest_balance_cents bigint, nsf_dates date[], nsf_pages int[],
                                           negative_dates date[], negative_pages int[], positions jsonb, unread_pages int[]);
  insert into public.statement_flags (client_id, read_id, kind, page, detail)
  select v_read.client_id, v_read.id, x.kind, x.page, x.detail from jsonb_to_recordset(p_flags) as x (kind text, page int, detail text);
  perform private.statement_read_record(v_read.id, p_usage);
  update public.statement_reads r set status = 'read', read_at = clock_timestamp(), locked_until = null, error_code = null where r.id = v_read.id;
  return true;
end;
$$;

-- The held read failed with its code (a plain word: an AiError code, a refusal of the checks before the call, FN005, FN006, PL001...) and
-- the run's record. p_retry_at (the worker's retry rule: only a retryable error, at 1, 5 and 15 minutes) queues it again for that time, only
-- for one of the first 3 tries after the first (attempts 1 to 3) and within the hour; otherwise the read fails. False when the read is not
-- held.
create function public.statement_read_fail(p_read_id bigint, p_code text, p_usage jsonb, p_retry_at timestamptz) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_read public.statement_reads;
begin
  if p_code is null or p_code !~ '^[A-Za-z0-9_]{1,40}$' then
    raise exception 'a code is a plain word' using errcode = '22023';
  end if;
  select * into v_read from public.statement_reads r where r.id = p_read_id for update;
  if not found or v_read.status <> 'reading' or v_read.locked_until <= now() then
    return false;
  end if;
  perform private.statement_read_record(v_read.id, p_usage);
  if p_retry_at is not null and v_read.attempts <= 3 and p_retry_at > now() and p_retry_at <= now() + interval '1 hour' then
    update public.statement_reads r set status = 'queued', locked_until = p_retry_at, error_code = p_code where r.id = v_read.id;
  else
    update public.statement_reads r set status = 'failed', locked_until = null, error_code = p_code where r.id = v_read.id;
  end if;
  return true;
end;
$$;

revoke execute on function public.statement_read_claim(), public.statement_read_key(bigint), public.statement_read_save(bigint, jsonb, jsonb, jsonb),
  public.statement_read_fail(bigint, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.statement_read_claim(), public.statement_read_key(bigint), public.statement_read_save(bigint, jsonb, jsonb, jsonb),
  public.statement_read_fail(bigint, text, jsonb, timestamptz) to service_role;
revoke execute on function private.statement_read_record(bigint, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- retention (§18.5)

-- A statement disposed of (vault_documents.status becomes disposed): its reads' periods and flags are deleted and its reads discarded, under
-- their deals' locks; confirmed numbers stay with the deal, as hand-typed review fields do (M10).
create function private.statement_reads_disposed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.opportunities o
  where o.client_id = new.client_id
    and o.id in (select r.opportunity_id from public.statement_reads r where r.client_id = new.client_id and r.vault_document_id = new.id)
  order by o.id
  for update;
  delete from public.statement_periods p using public.statement_reads r
  where r.client_id = new.client_id and r.vault_document_id = new.id and p.client_id = r.client_id and p.read_id = r.id;
  delete from public.statement_flags f using public.statement_reads r
  where r.client_id = new.client_id and r.vault_document_id = new.id and f.client_id = r.client_id and f.read_id = r.id;
  update public.statement_reads r set status = 'discarded', discarded_at = clock_timestamp(), locked_until = null
  where r.client_id = new.client_id and r.vault_document_id = new.id and r.status <> 'discarded';
  return null;
end;
$$;
revoke execute on function private.statement_reads_disposed() from public, anon, authenticated, service_role;

create trigger statement_reads_disposed after update of status on public.vault_documents
  for each row when (new.status = 'disposed' and old.status is distinct from 'disposed') execute function private.statement_reads_disposed();

-- ---------------------------------------------------------------- the cron job

-- The audit worker's pattern (Vault statement_worker_url and worker_secret, trimmed), every minute as statement-worker. Nothing is called
-- while no read is due (a queued read past its retry time, or a run whose lease ran out), so an idle minute wakes no function.
create function private.call_statement_worker() returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if not exists (select 1 from public.statement_reads r
                 where (r.status = 'queued' and (r.locked_until is null or r.locked_until <= now()))
                    or (r.status = 'reading' and r.locked_until < now())) then
    return null;
  end if;
  select btrim(d.decrypted_secret, E' \t\r\n') into v_url from vault.decrypted_secrets d where d.name = 'statement_worker_url';
  select btrim(d.decrypted_secret, E' \t\r\n') into v_secret from vault.decrypted_secrets d where d.name = 'worker_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 300000);
end;
$$;
revoke execute on function private.call_statement_worker() from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('statement-worker', '* * * * *', 'select private.call_statement_worker()');
