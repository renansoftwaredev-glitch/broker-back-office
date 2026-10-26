-- Task R6b-1 (lead engine spec rev 8 "Structured writing", "Data"; Rulings EN418, EN421, EN424; EN428 C4, C6, C8): the checks a prospecting
-- draft or an answer passed or failed, and the one SQL copy of the words outreach never uses.
--  * public.outreach_checks: one row per revision of a draft's checks. A first email (before its lead has an enrollment) is keyed by
--    (lead, step), an engine step by (enrollment, node, visit), an answer by the message it replies to; each with a revision, and every
--    revision but the newest names the one that superseded it (EN428 C6: an edited draft is checked again as a new revision). It keeps the
--    content hash the send gate compares, the structure, the company name the draft used (EN428 C8: the gate refuses one with a listed word,
--    OB020), the Rules check's result and problems, and the Fact check's result and reasons (null until it ran).
--    `passed` is computed here: the Rules check passed AND the Fact check said supported AND no newer revision superseded it. A missing Fact
--    check is never passed (EN428 C4), so nothing is sendable before R6b-3 runs the Fact check; a version a person edited away never is
--    either (fix round 1, review M5). The row also keeps who it was checked for (the sender) and the sent message a follow-up stands on
--    (fix round 1, review C1), so the send gate (R6c-1) can compare them.
--  * public.outreach_check_save (service role only, through scopedDb for Trifecta's own account): stores the next revision and supersedes
--    the one before it. A key of another contact (an engine run's, a replied message's) is refused (22023; review M6), and so are an
--    earlier message that is not an email this lead was sent and a sender who does not reach the account (22023; review N-6).
--  * private.ob_words(): OB_WORDS_FL (src/lib/outreach/words.ts), in order; parity-tested (tests/unit/outreach/parity.test.ts and pgTAP). An
--    entry ending in "*" is a stem (Ruling EN444).
-- Members read the rows of the clients they reach; nobody but the service role writes them.

create table public.outreach_checks (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  lead_id bigint not null,
  kind text not null check (kind in ('draft', 'answer')),
  step smallint check (step between 1 and 10),
  enrollment_id bigint,
  node_id text check (char_length(node_id) between 1 and 100),
  visit_no int check (visit_no >= 1),
  reply_message_id bigint,
  revision int not null check (revision >= 1),
  superseded_by bigint,
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  structure jsonb not null check (jsonb_typeof(structure) = 'object' and octet_length(structure::text) <= 20000),
  company_name text not null check (char_length(company_name) between 1 and 100),
  sender_id uuid references auth.users (id) on delete set null, -- the person the draft was checked as sent by
  previous_message_id bigint, -- the lead's sent message a follow-up phrase stands on
  rules_result text not null check (rules_result in ('passed', 'refused')),
  rules_problems jsonb not null default '[]' check (jsonb_typeof(rules_problems) = 'array' and octet_length(rules_problems::text) <= 20000),
  fact_result text check (fact_result in ('supported', 'unsupported', 'unavailable')), -- null: the Fact check has not run
  fact_reasons jsonb not null default '[]' check (jsonb_typeof(fact_reasons) = 'array' and octet_length(fact_reasons::text) <= 10000),
  passed boolean generated always as (coalesce(rules_result = 'passed' and fact_result = 'supported' and superseded_by is null, false)) stored,
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  sent_by uuid references auth.users (id) on delete set null, -- "by hand" sending
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outreach_checks_client_id_id_key unique (client_id, id),
  -- exactly one key: an answer's message, an engine step's (enrollment, node, visit), or a first email's step
  constraint outreach_checks_key_check check (
    (kind = 'answer' and reply_message_id is not null and enrollment_id is null and node_id is null and visit_no is null and step is null)
    or (kind = 'draft' and reply_message_id is null and (
      (enrollment_id is not null and node_id is not null and visit_no is not null and step is null)
      or (enrollment_id is null and node_id is null and visit_no is null and step is not null)))),
  -- a Rules check passes only with no problem, and is refused only with one
  constraint outreach_checks_rules_check check ((rules_result = 'passed') = (rules_problems = '[]'::jsonb)),
  constraint outreach_checks_not_self check (superseded_by <> id),
  foreign key (client_id, lead_id) references public.outbound_leads (client_id, id) on delete cascade,
  foreign key (client_id, enrollment_id) references public.enrollments (client_id, id) on delete cascade,
  foreign key (client_id, reply_message_id) references public.messages (client_id, id) on delete cascade,
  foreign key (client_id, superseded_by) references public.outreach_checks (client_id, id) on delete set null (superseded_by),
  foreign key (client_id, previous_message_id) references public.messages (client_id, id) on delete set null (previous_message_id)
);
-- one row per revision of each key (EN428 C6); each also serves its foreign key
create unique index outreach_checks_step_key on public.outreach_checks (client_id, enrollment_id, node_id, visit_no, revision) where enrollment_id is not null;
create unique index outreach_checks_first_key on public.outreach_checks (client_id, lead_id, step, revision) where step is not null;
create unique index outreach_checks_answer_key on public.outreach_checks (client_id, reply_message_id, revision) where reply_message_id is not null;
create index outreach_checks_lead_idx on public.outreach_checks (client_id, lead_id);
create index outreach_checks_superseded_idx on public.outreach_checks (client_id, superseded_by);
create index outreach_checks_approved_by_idx on public.outreach_checks (approved_by);
create index outreach_checks_sent_by_idx on public.outreach_checks (sent_by);
create index outreach_checks_sender_idx on public.outreach_checks (sender_id);
create index outreach_checks_previous_message_idx on public.outreach_checks (client_id, previous_message_id);

create trigger set_updated_at before update on public.outreach_checks for each row execute function private.set_updated_at();

alter table public.outreach_checks enable row level security;
create policy outreach_checks_select on public.outreach_checks for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

revoke all on public.outreach_checks from public, anon, authenticated, service_role;
grant select on public.outreach_checks to authenticated;
grant select, insert, update, delete on public.outreach_checks to service_role;

-- ---------------------------------------------------------------- the words outreach never uses (EN428 C8)

-- OB_WORDS_FL, in its order. The send gate (R6c-1) matches company_name against it (OB020) as words.ts does: on canon text (NFKD, marks off,
-- look-alike letters mapped, lower case), whole word, any case; an entry ending in "*" is a stem matching every word it begins (EN444); and,
-- as words.ts reads it, with separators inside a word taken out and digits standing for letters read as letters (EN446).
create function private.ob_words() returns text[]
language sql immutable set search_path = ''
as $$
  select array['fund*', 'loan*', 'lend', 'lends', 'lender', 'lenders', 'lending', 'credit*', 'financ*', 'income*', 'profit*', 'invest*', 'ROI',
               'return on investment', 'earn', 'earns', 'earned', 'earning', 'earnings', 'revenue*', 'make money', 'more money', 'business opportunit*',
               'passive income', 'wealth']::text[];
$$;
revoke execute on function private.ob_words() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- saving a check (the service role, through scopedDb)

create function public.outreach_check_save(
  p_client_id bigint, p_lead_id bigint, p_kind text, p_step int, p_enrollment_id bigint, p_node_id text, p_visit_no int, p_reply_message_id bigint,
  p_content_sha256 text, p_structure jsonb, p_company_name text, p_sender_id uuid, p_previous_message_id bigint, p_rules_result text,
  p_rules_problems jsonb, p_fact_result text, p_fact_reasons jsonb
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_prev public.outreach_checks;
  v_contact bigint;
  v_id bigint;
begin
  perform private.require_own_account(p_client_id); -- OB001: prospecting is Trifecta's own account's only
  if exists (select 1 from public.clients where id = p_client_id and deleted_at is not null) then
    raise exception 'This account is in Deleted.' using errcode = '42501';
  end if;
  select contact_id into v_contact from public.outbound_leads where client_id = p_client_id and id = p_lead_id;
  if not found then
    raise exception 'No such lead in this account.' using errcode = '42501';
  end if;
  -- review M6: an engine run or a replied message is this lead's contact's, never another's
  if p_enrollment_id is not null and not exists (select 1 from public.enrollments
                                                 where client_id = p_client_id and id = p_enrollment_id and contact_id = v_contact) then
    raise exception 'This run is not this lead''s.' using errcode = '22023';
  end if;
  if p_reply_message_id is not null and not exists (select 1 from public.messages
                                                    where client_id = p_client_id and id = p_reply_message_id and contact_id = v_contact) then
    raise exception 'This message is not this lead''s.' using errcode = '22023';
  end if;
  -- fix round 2 (EN446, review N-6): the earlier message a follow-up stands on is an email this lead's contact was really sent, and the
  -- sender is a person who reaches this account
  if p_previous_message_id is not null and not exists (select 1 from public.messages
                                                       where client_id = p_client_id and id = p_previous_message_id and contact_id = v_contact
                                                         and direction = 'out' and status in ('sent', 'delivered')) then
    raise exception 'The earlier message is not one this lead was sent.' using errcode = '22023';
  end if;
  if p_sender_id is not null and not exists (select 1 from private.client_ids_of(p_sender_id) c where c = p_client_id) then
    raise exception 'The sender does not work on this account.' using errcode = '22023';
  end if;
  -- the key's newest revision, locked, so two saves of one key queue; the unique keys refuse a race for a key's first revision (23505)
  select * into v_prev from public.outreach_checks c
  where c.client_id = p_client_id
    and case
          when p_kind = 'answer' then c.reply_message_id = p_reply_message_id
          when p_enrollment_id is not null then c.enrollment_id = p_enrollment_id and c.node_id = p_node_id and c.visit_no = p_visit_no
          else c.lead_id = p_lead_id and c.step = p_step
        end
  order by c.revision desc
  limit 1
  for update;
  if v_prev.id is not null and v_prev.lead_id <> p_lead_id then
    raise exception 'This draft belongs to another lead.' using errcode = '22023';
  end if;

  insert into public.outreach_checks (client_id, lead_id, kind, step, enrollment_id, node_id, visit_no, reply_message_id, revision, content_sha256,
                                      structure, company_name, sender_id, previous_message_id, rules_result, rules_problems, fact_result, fact_reasons)
  values (p_client_id, p_lead_id, p_kind, p_step, p_enrollment_id, p_node_id, p_visit_no, p_reply_message_id, coalesce(v_prev.revision, 0) + 1,
          p_content_sha256, p_structure, p_company_name, p_sender_id, p_previous_message_id, p_rules_result, coalesce(p_rules_problems, '[]'),
          p_fact_result, coalesce(p_fact_reasons, '[]'))
  returning id into v_id;
  if v_prev.id is not null then
    update public.outreach_checks set superseded_by = v_id where id = v_prev.id;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.outreach_check_save(bigint, bigint, text, int, bigint, text, int, bigint, text, jsonb, text, uuid, bigint, text, jsonb, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.outreach_check_save(bigint, bigint, text, int, bigint, text, int, bigint, text, jsonb, text, uuid, bigint, text, jsonb, text, jsonb)
  to service_role;
