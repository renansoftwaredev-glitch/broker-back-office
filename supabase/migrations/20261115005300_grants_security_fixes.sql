-- Grant intelligence Phase 3, final fix wave part 2 (FR-2: security-review.md Low L-1 to L-5, and L-6 from ruling FR-f; task-fr2-brief.md).
-- 20261115005200 and 20261115005210 are unchanged. Every function below that existed is re-created whole from its newest body (named above
-- it), with its security, empty search path, revokes and grants.
--  * L-1: public.grant_host_turn books a host's turns for every worker (private.grant_host_turns): it returns the milliseconds to wait and
--    books the turn in one statement, so fetchOfficial's per-hop gap and the watch job's gap (10 s, or the site's Crawl-delay) hold across
--    instances (spec §5.5, §5.7 rule 3). Service role only.
--  * L-4: private.grant_note_names_check, GR055's customer-name guard with its own words (GR059), on the notes every owner, admin and staff
--    member of an agency reads: grant_profile_item_remove's removal note (removed_notes), grant_ai_rule_supersede's superseded_note and
--    grant_knowledge_item_add's summary_note.
--  * L-6 (ruling FR-f): the inputs call 0 read move from grant_strategy_briefs.build_inputs, which members read through the briefs' select
--    policy, to public.grant_brief_build_inputs (service role only: row-level security on, no policy). grant_brief_reuse writes it;
--    grant_brief_save and grant_brief_fail delete it, so a build_brief job that dies (private.grant_job_failed, which calls grant_brief_fail)
--    takes it too. Disposing of a customer's document takes the document's quote out of every copy of its workspace's inputs, as out of the
--    fact itself (private.grant_brief_inputs_disposed).

-- ---------------------------------------------------------------- L-1: a host's turns, for every worker

-- shortcut: one row per host ever asked, never pruned; prune rows older than a day if the hosts ever run into the thousands
create table private.grant_host_turns (
  host text primary key check (host ~ '^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$'),
  last_at timestamptz not null -- the turn booked last: when its request may go
);
alter table private.grant_host_turns enable row level security; -- no policy: grant_host_turn alone reads and writes it
revoke all on private.grant_host_turns from public, anon, authenticated, service_role;

-- New (L-1): the milliseconds a request to p_host waits, p_gap_ms after the turn booked last (0 for a host never asked, or asked long ago), and
-- that turn booked, in one statement: a second call waits on the first's row and reads its turn, so calls from any worker queue a gap apart.
-- p_gap_ms is the gap this request keeps from the one before (10 s, or a longer Crawl-delay). 22023 for a host not in lower case (as the URL
-- parser writes it) or a gap outside 0 to 24 hours.
create function public.grant_host_turn(p_host text, p_gap_ms integer) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_at timestamptz;
begin
  if coalesce(p_host, '') !~ '^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$' or coalesce(p_gap_ms, -1) not between 0 and 86400000 then
    raise exception 'A host''s turn takes the host in lower case and a gap of 0 to 86400000 milliseconds.' using errcode = '22023';
  end if;
  insert into private.grant_host_turns as t (host, last_at) values (p_host, v_now)
  on conflict (host) do update set last_at = greatest(v_now, t.last_at + make_interval(secs => p_gap_ms / 1000.0))
  returning t.last_at into v_at;
  return ceil(extract(epoch from v_at - v_now) * 1000)::integer;
end;
$$;
revoke execute on function public.grant_host_turn(text, integer) from public, anon, authenticated;
grant execute on function public.grant_host_turn(text, integer) to service_role;

-- ---------------------------------------------------------------- L-4: no customer names in agency-wide notes

-- New (L-4): GR055's rule (private.grant_program_words_check's note guard: private.grant_names_customer over the agency's customers' names,
-- private.grant_agency_customer_names) for a note that every owner, admin and staff member of p_agency_id reads, whichever customers they
-- serve, in words that fit any such note (GR059). A null or blank note names no one.
create function private.grant_note_names_check(p_agency_id bigint, p_note text) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if nullif(btrim(p_note), '') is not null
     and private.grant_names_customer(p_note, p_note, false, private.grant_agency_customer_names(p_agency_id)) then
    raise exception 'This note is read by everyone in your agency. Leave out the customer''s name.' using errcode = 'GR059';
  end if;
end;
$$;
revoke execute on function private.grant_note_names_check(bigint, text) from public, anon, authenticated, service_role;

-- As 20261115002810, and (L-4) a note naming one of the agency's customers is refused (GR059), after the research is reached. Its comment there
-- holds the rest.
create or replace function public.grant_profile_item_remove(p_item_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_item public.grant_profile_items;
  v_prof public.grant_funder_profiles;
  v_kind text;
  v_rule jsonb;
begin
  if coalesce(char_length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'A statement is removed with a note saying why.' using errcode = '22023';
  end if;
  select i.* into v_item from public.grant_profile_items i where i.id = p_item_id;
  if not found or (v_item.owner_agency_id is not null and v_item.owner_agency_id <> v_agency) then
    raise exception 'No such funder research.' using errcode = 'P0002';
  end if;
  v_prof := private.grant_profile_reach(v_item.profile_id, v_agency);
  perform private.grant_note_names_check(v_agency, p_note); -- FR-2 L-4: every owner, admin and staff member of the agency reads it
  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for update; -- one change at a time, and none during an approval
  -- the rule the statement drafts, read before it is hidden (none for a statement that drafts no rule, or one removed already)
  select d.kind, d.rule into v_kind, v_rule from private.grant_profile_drafts(v_prof.id, v_agency) d where d.item_id = v_item.id;

  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes, changed_at)
  values (v_agency, v_prof.id, v_prof.inputs_hash, array[v_item.id], jsonb_build_object(v_item.id::text, btrim(p_note)), clock_timestamp())
  on conflict (owner_agency_id, profile_id) do update
    set removed_item_ids = array(select distinct x from unnest(r.removed_item_ids || excluded.removed_item_ids) x order by x),
        removed_notes = r.removed_notes || excluded.removed_notes, approved_by = null, approved_at = null, changed_at = excluded.changed_at;
  perform private.audit(v_agency, null, 'grant_profile_item.remove', 'grant_profile_item', v_item.id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', v_item.part, 'origin', v_item.origin, 'note', btrim(p_note)), (select auth.uid()));
  if v_kind is not null then
    perform private.grant_drafted_rules_reset(v_prof.id, v_agency, v_kind, v_rule, v_item.quote);
  end if;
end;
$$;
revoke execute on function public.grant_profile_item_remove(bigint, text) from public, anon, service_role;
grant execute on function public.grant_profile_item_remove(bigint, text) to authenticated;

-- As 20261115001810, and (L-4) a note naming one of the agency's customers (a funder-level rule's: the platform agency's) is refused (GR059),
-- after the rule is reached. Its comment there holds the rest.
create or replace function public.grant_ai_rule_supersede(p_id bigint, p_new jsonb, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.grant_ai_use_rules;
  v_cite record;
  v public.grant_ai_use_rules;
  v_agency bigint;
  v_name text;
begin
  if jsonb_typeof(p_new) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p_new) k where k not in (
       'rule', 'section_id', 'item_id', 'quote', 'disclosure_text'))
     or num_nonnulls(p_new ->> 'section_id', p_new ->> 'item_id') <> 1
     or coalesce(p_new ->> 'rule', '') not in ('prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed')
     or char_length(p_new ->> 'quote') > 2000 or char_length(p_new ->> 'disclosure_text') > 2000
     or coalesce(char_length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'A rule is replaced by a newer cited rule and a note saying why.' using errcode = '22023';
  end if;
  v_old := private.grant_ai_rule_reach(p_id);
  if v_old.superseded_at is not null then
    raise exception 'This AI rule was already replaced.' using errcode = '22023';
  end if;
  -- FR-2 L-4: the agency's owners, admins and staff read the note (a funder-level rule's, the platform's)
  perform private.grant_note_names_check(coalesce(v_old.owner_agency_id, private.platform_agency_id()), p_note);

  select c.* into v_cite from private.grant_ai_rule_cite(v_old.funder_id, v_old.opportunity_id, v_old.owner_agency_id, p_new ->> 'rule',
    (p_new ->> 'item_id')::bigint, (p_new ->> 'section_id')::bigint, p_new ->> 'quote', nullif(btrim(p_new ->> 'disclosure_text'), '')) c;
  insert into public.grant_ai_use_rules (funder_id, opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, disclosure_text,
                                         attested, recorded_by, approved_by, approved_at)
  values (v_old.funder_id, v_old.opportunity_id, v_old.owner_agency_id, p_new ->> 'rule', v_cite.item_id, v_cite.section_id,
          case when private.grant_fold(p_new ->> 'quote') <> '' then btrim(p_new ->> 'quote') end, v_cite.source_url,
          nullif(btrim(p_new ->> 'disclosure_text'), ''), v_cite.attested, auth.uid(), auth.uid(), now())
  returning * into v;
  update public.grant_ai_use_rules set superseded_by = v.id, superseded_at = now(), superseded_note = btrim(p_note) where id = v_old.id;

  perform private.audit(coalesce(v_old.owner_agency_id, private.platform_agency_id()), null, 'grant_ai_rule.supersede', 'grant_ai_use_rule',
    v_old.id::text, jsonb_build_object('rule', v_old.rule, 'item_id', v_old.item_id, 'section_id', v_old.section_id),
    jsonb_build_object('superseded_by', v.id, 'rule', v.rule, 'item_id', v.item_id, 'section_id', v.section_id, 'source_url', v.source_url,
                       'attested', v.attested, 'approved', true, 'note', btrim(p_note)),
    auth.uid());
  v_agency := coalesce(v.owner_agency_id, private.platform_agency_id());
  v_name := coalesce((select o.title from public.grant_opportunities o where o.id = v.opportunity_id),
                     (select f.name from public.grant_funders f where f.id = v.funder_id));
  perform private.grant_review_notify(v_agency, private.grant_agency_admins(v_agency),
    'An AI rule was replaced: ' || left(v_name, 200) || '.',
    case when v.opportunity_id is null then '/sources' else '/' || v.opportunity_id || '/research' end, 'grant_ai_rule_replaced:' || v.id);
  return v.id;
end;
$$;
revoke execute on function public.grant_ai_rule_supersede(bigint, jsonb, text) from public, anon, service_role;
grant execute on function public.grant_ai_rule_supersede(bigint, jsonb, text) to authenticated;

-- As 20261115000520, and (L-4) a summary note naming one of the agency's customers (a shared item's: the platform agency's) is refused (GR059),
-- after the role and the grant are checked. Its comment there holds the rest.
create or replace function public.grant_knowledge_item_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v public.grant_knowledge_items;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'agency_id', 'scope', 'funder_id', 'opportunity_id', 'assistance_listings', 'doc_type', 'title', 'publisher', 'version_label', 'effective_date',
       'author_type', 'source_url', 'mirror_url', 'summary_note', 'evidence_label', 'freshness_days'))
     or (p ? 'assistance_listings' and jsonb_typeof(p -> 'assistance_listings') not in ('array', 'null'))
     or p ->> 'doc_type' = 'playbook' or not coalesce(private.grant_knowledge_url_ok(btrim(p ->> 'source_url')), false)
     or (nullif(btrim(p ->> 'mirror_url'), '') is not null and not private.grant_knowledge_url_ok(btrim(p ->> 'mirror_url')))
     or (p ->> 'evidence_label' = 'verified_mirror' and nullif(btrim(p ->> 'mirror_url'), '') is null) then
    raise exception 'A knowledge item takes its description and official address; its licence is recorded by the review.' using errcode = '22023';
  end if;
  v_agency := (p ->> 'agency_id')::bigint;
  perform private.grant_knowledge_require_admin(v_agency);
  perform private.grant_knowledge_require_grant((p ->> 'opportunity_id')::bigint, v_agency);
  -- FR-2 L-4: every member of the agency reads the note (a shared item's: the platform's, whose owner adds it)
  perform private.grant_note_names_check(coalesce(v_agency, private.platform_agency_id()), p ->> 'summary_note');

  insert into public.grant_knowledge_items (owner_agency_id, scope, funder_id, opportunity_id, assistance_listings, doc_type, title, publisher,
                                            version_label, effective_date, author_type, source_url, mirror_url, summary_note, licence_status,
                                            max_quote_words, evidence_label, freshness_days, data_origin, retrieved_from, created_by)
  values (v_agency, p ->> 'scope', (p ->> 'funder_id')::bigint, (p ->> 'opportunity_id')::bigint,
          array(select jsonb_array_elements_text(case when jsonb_typeof(p -> 'assistance_listings') = 'array' then p -> 'assistance_listings' end)),
          p ->> 'doc_type', btrim(p ->> 'title'), nullif(btrim(p ->> 'publisher'), ''), nullif(btrim(p ->> 'version_label'), ''),
          (p ->> 'effective_date')::date, coalesce(p ->> 'author_type', 'unknown'), btrim(p ->> 'source_url'), nullif(btrim(p ->> 'mirror_url'), ''),
          nullif(btrim(p ->> 'summary_note'), ''), 'link_only', 0, p ->> 'evidence_label', (p ->> 'freshness_days')::int, 'live',
          'https://' || private.grant_knowledge_host(btrim(p ->> 'source_url')), auth.uid())
  returning * into v;

  perform private.audit(coalesce(v_agency, private.platform_agency_id()), null, 'grant_knowledge.add', 'grant_knowledge_item', v.id::text, null,
    jsonb_build_object('title', v.title, 'doc_type', v.doc_type, 'scope', v.scope, 'source_url', v.source_url, 'evidence_label', v.evidence_label),
    auth.uid());
  perform private.grant_review_notify(coalesce(v_agency, private.platform_agency_id()),
    private.grant_agency_admins(coalesce(v_agency, private.platform_agency_id())),
    'A knowledge item is waiting for licence review: ' || left(v.title, 200) || '.', '/knowledge', 'grant_knowledge_review:' || v.id);
  return v.id;
end;
$$;
revoke execute on function public.grant_knowledge_item_add(jsonb) from public, anon, service_role;
grant execute on function public.grant_knowledge_item_add(jsonb) to authenticated;

-- ---------------------------------------------------------------- L-6: the build's copy of its inputs, out of members' reach

-- As grant_jobs (20261114000500): the service role's only, so the house tests (rls.test.sql, schema.test.sql) list it beside grant_jobs.

create table public.grant_brief_build_inputs (
  brief_id bigint primary key references public.grant_strategy_briefs (id) on delete cascade,
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on public.grant_brief_build_inputs for each row execute function private.set_updated_at();
comment on table public.grant_brief_build_inputs is
  'While a brief is built: the inputs call 0 read (BriefInputs), which every later call and the save build from (ruling T42c-d). Service role only (FR-2 L-6): no member reads it. Deleted at the save and on failure; a disposed document''s quote is taken out of it.';
alter table public.grant_brief_build_inputs enable row level security; -- no policy: the service role only
revoke all on public.grant_brief_build_inputs from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.grant_brief_build_inputs to service_role;
insert into public.grant_brief_build_inputs (brief_id, inputs)
  select b.id, b.build_inputs from public.grant_strategy_briefs b where b.build_inputs is not null and b.status = 'building';

-- As 20261115005210, and (L-6) the inputs are kept in grant_brief_build_inputs, not on the brief. Otherwise as 5210 (its comment holds).
create or replace function public.grant_brief_reuse(p_brief_id bigint, p_inputs_hash text, p_inputs jsonb default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_found public.grant_strategy_briefs;
begin
  if coalesce(p_inputs_hash, '') !~ '^[0-9a-f]{64}$' or jsonb_typeof(coalesce(p_inputs, '{}')) <> 'object' then
    raise exception 'A brief''s inputs hash is sha-256 hex, and its inputs an object.' using errcode = '22023';
  end if;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built asks for an earlier one.' using errcode = '22023';
  end if;
  select b.* into v_found from public.grant_strategy_briefs b
  where b.application_id = v_brief.application_id and b.id <> v_brief.id and b.status = 'ready' and b.inputs_hash = p_inputs_hash
  order by b.version desc limit 1;
  if v_found.id is null then
    update public.grant_strategy_briefs b set inputs_hash = p_inputs_hash where b.id = v_brief.id;
    delete from public.grant_brief_build_inputs i where i.brief_id = v_brief.id; -- FR-2 L-6: kept beside the brief, out of members' reach
    insert into public.grant_brief_build_inputs (brief_id, inputs) select v_brief.id, p_inputs where p_inputs is not null;
    return null;
  end if;
  delete from public.grant_strategy_briefs b where b.id = v_brief.id;
  perform private.grant_brief_ready_notify(v_found, v_brief.requested_by);
  return v_found.id;
end;
$$;
revoke execute on function public.grant_brief_reuse(bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.grant_brief_reuse(bigint, text, jsonb) to service_role;

-- As 20261115005200, and (L-6) the kept inputs are deleted from grant_brief_build_inputs. Otherwise as 5200 (its comment holds); a build_brief
-- job that dies fails its brief through here (private.grant_job_failed, 20261115005210), so its copy goes too.
create or replace function public.grant_brief_fail(p_brief_id bigint, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
begin
  if coalesce(p_code, '') not in ('inputs_changed', 'cap_reached', 'save_refused', 'job_failed') then
    raise exception 'A brief fails with inputs_changed, cap_reached, save_refused or job_failed.' using errcode = '22023';
  end if;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built can fail.' using errcode = '22023';
  end if;
  update public.grant_strategy_briefs b set status = 'failed', fail_code = p_code where b.id = v_brief.id;
  delete from public.grant_brief_build_inputs i where i.brief_id = v_brief.id; -- FR-2 L-6: the copy never outlives the build
  perform private.grant_notify(v_brief.client_id,
    array[v_brief.requested_by] || private.grant_admins(v_brief.client_id),
    'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_brief.opportunity_id)
      || ' could not be built' || case p_code
        when 'cap_reached' then '. This client account has reached its monthly AI limit. An owner or admin can raise it in Settings.'
        when 'inputs_changed' then ': the funder research or the grant''s official record changed before it started. Ask for it again.'
        else '. Ask for it again.' end,
    '/clients/' || v_brief.client_id || '/grants/applications/' || v_brief.application_id || '/strategy', 'grant_brief_failed:' || v_brief.id);
end;
$$;
revoke execute on function public.grant_brief_fail(bigint, text) from public, anon, authenticated;
grant execute on function public.grant_brief_fail(bigint, text) to service_role;

-- As 20261115005210, and (L-6) the kept inputs are deleted from grant_brief_build_inputs once the brief is saved. Otherwise as 5210 (its
-- comment holds).
create or replace function public.grant_brief_save(p_brief_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
  v_claims jsonb := coalesce(p -> 'claims', '[]');
  v_notes jsonb := coalesce(p -> 'section_notes', '{}');
  v_ids jsonb;
  v_bad text;
  v_numbers jsonb := nullif(p -> 'award_numbers', 'null'::jsonb);
  v_live jsonb;
  v_awards boolean;
  v_facts boolean;
  v_funds boolean;
  v_funder boolean;
  v_services boolean;
  v_rule boolean;
  v_changed text[];
  v_read jsonb; -- the facts the build read as usable (p.facts_used)
  v_lost text[]; -- FR-1 fix round 1: what a claim cites that the build read and that lost its approval or quote since
  v_said text;
  v_head text;
  v_tail text := ' changed while it was built. Build it again on the Strategy page before it is approved.';
  v_parts text[];
  v_reason text;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in (
       'claims', 'section_notes', 'dropped', 'recommendation_proposed', 'recommendation_cap', 'facts_used', 'awards_used', 'missing_keys',
       'professional_points', 'prompt_version', 'schema_version', 'research_run_id', 'award_numbers', 'funder_id', 'services', 'ai_rule', 'changed',
       'refs_read'))
     or jsonb_typeof(coalesce(v_numbers, '{}')) <> 'object'
     or jsonb_typeof(coalesce(p -> 'funder_id', 'null')) not in ('number', 'null')
     or jsonb_typeof(coalesce(p -> 'services', 'null')) not in ('object', 'null')
     or jsonb_typeof(coalesce(p -> 'ai_rule', 'null')) not in ('object', 'null')
     or jsonb_typeof(coalesce(p -> 'changed', '[]')) <> 'array'
     or jsonb_typeof(coalesce(p -> 'refs_read', '{}')) <> 'object'
     or exists (select 1 from jsonb_each(case when jsonb_typeof(p -> 'refs_read') = 'object' then p -> 'refs_read' else '{}' end) k
                where k.key not in ('requirement', 'profile_item', 'section') or jsonb_typeof(k.value) <> 'array'
                   or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(k.value) = 'array' then k.value else '[]' end) x
                              where jsonb_typeof(x) <> 'number'))
     or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p -> 'changed') = 'array' then p -> 'changed' else '[]' end) x
                where jsonb_typeof(x) <> 'string'
                   or x #>> '{}' not in ('check', 'research', 'grant', 'facts', 'documents', 'awards', 'funder', 'services', 'ai_rule'))
     or jsonb_typeof(v_claims) <> 'array' or jsonb_typeof(v_notes) <> 'object'
     or jsonb_typeof(p -> 'dropped') is distinct from 'number' or p ->> 'recommendation_cap' is null
     or jsonb_typeof(coalesce(p -> 'facts_used', '[]')) <> 'array' or jsonb_typeof(coalesce(p -> 'awards_used', '[]')) <> 'array'
     or exists (select 1 from unnest(array['missing_keys', 'professional_points']) k
                where jsonb_typeof(coalesce(p -> k, '[]')) <> 'array'
                   or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p -> k) = 'array' then p -> k else '[]' end) x
                              where jsonb_typeof(x) <> 'string'))
     or exists (select 1 from jsonb_array_elements(v_claims) e
                where jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'key') is distinct from 'string'
                   or coalesce(e ->> 'origin', '') not in ('code', 'model') or jsonb_typeof(coalesce(e -> 'refs', '[]')) <> 'array'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(e) = 'object' then e else '{}' end) k where k not in (
                        'key', 'section', 'claim_type', 'text', 'origin', 'confidence', 'computed', 'needed_fact_key', 'needed_doc_kind', 'needed_other',
                        'needs', 'refs')))
     or (select count(*) <> count(distinct e ->> 'key') from jsonb_array_elements(v_claims) e)
     or exists (select 1 from jsonb_array_elements(v_claims) e
                cross join jsonb_array_elements(case when jsonb_typeof(e -> 'refs') = 'array' then e -> 'refs' else '[]' end) r
                where jsonb_typeof(r) <> 'object'
                   or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(r) = 'object' then r else '{}' end) k
                              where k not in ('kind', 'id', 'quote', 'char_start', 'char_end'))
                   or jsonb_typeof(r -> 'id') is distinct from case when r ->> 'kind' = 'claim' then 'string' else 'number' end
                   or (r ->> 'kind' = 'claim' and (r ->> 'id' = e ->> 'key'
                                                   or not exists (select 1 from jsonb_array_elements(v_claims) o where o ->> 'key' = r ->> 'id'))))
     -- each of the twelve sections has claims or a note saying why it has none, never both
     or exists (select 1 from jsonb_each(v_notes) n
                -- BRIEF_SECTIONS (claims.ts)
                where n.key not in ('eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation')
                   or coalesce(n.value #>> '{}', '') not in ('no_supported_claims', 'all_claims_dropped', 'inputs_missing') or jsonb_typeof(n.value) <> 'string'
                   or exists (select 1 from jsonb_array_elements(v_claims) e where e ->> 'section' = n.key))
     or (select count(distinct e ->> 'section') from jsonb_array_elements(v_claims) e) + (select count(*) from jsonb_object_keys(v_notes)) <> 12 then
    raise exception 'A brief saves its claims with their sources, a reason for each section with none, and its dropped count and cap.'
      using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_claims) e where private.grant_banned_words(e ->> 'text') or private.grant_banned_words(e ->> 'needed_other'))
     or private.grant_banned_words(v_notes::text) then
    raise exception 'Remove the promise or the odds. We never promise an award or state a chance of winning.' using errcode = 'GR044';
  end if;
  v_changed := array(select jsonb_array_elements_text(coalesce(p -> 'changed', '[]')));
  v_read := coalesce((select jsonb_agg(e -> 'id') from jsonb_array_elements(coalesce(p -> 'facts_used', '[]')) e
                      where jsonb_typeof(e) = 'object' and jsonb_typeof(e -> 'id') = 'number' and e ->> 'state' = 'confirmed'
                        and (e ->> 'evidence_gone') is distinct from 'true'), '[]');

  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built is saved, once.' using errcode = '22023';
  end if;

  -- each claim takes its id first, so a claim reference is written with the id of the key it names
  v_ids := (select coalesce(jsonb_object_agg(s.k, nextval(pg_get_serial_sequence('public.grant_brief_claims', 'id'))), '{}')
            from (select e ->> 'key' as k from jsonb_array_elements(v_claims) with ordinality x (e, o) order by o) s);
  insert into public.grant_brief_claims (id, client_id, workspace_id, brief_id, section, position, claim_type, text, origin, confidence, computed,
                                         needed_fact_key, needed_doc_kind, needed_other, needs)
  overriding system value
  select (v_ids ->> (x.e ->> 'key'))::bigint, v_brief.client_id, v_brief.workspace_id, v_brief.id, x.e ->> 'section',
         (row_number() over (partition by x.e ->> 'section' order by x.o) - 1)::int, x.e ->> 'claim_type', x.e ->> 'text', x.e ->> 'origin',
         x.e ->> 'confidence', nullif(x.e -> 'computed', 'null'::jsonb), x.e ->> 'needed_fact_key', x.e ->> 'needed_doc_kind', x.e ->> 'needed_other',
         coalesce(x.e ->> 'needs', 'none')
  from jsonb_array_elements(v_claims) with ordinality x (e, o);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id, finding_id, requirement_id, profile_item_id,
                                             award_id, section_id, ref_claim_id, program_id, quote, char_start, char_end)
  select v_brief.client_id, v_brief.workspace_id, v_brief.id, (v_ids ->> (x.e ->> 'key'))::bigint, r ->> 'kind',
         case when r ->> 'kind' = 'fact' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'finding' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'requirement' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'profile_item' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'award' then (r ->> 'id')::bigint end, case when r ->> 'kind' = 'section' then (r ->> 'id')::bigint end,
         case when r ->> 'kind' = 'claim' then (v_ids ->> (r ->> 'id'))::bigint end, case when r ->> 'kind' = 'program' then (r ->> 'id')::bigint end,
         r ->> 'quote', (r ->> 'char_start')::int, (r ->> 'char_end')::int
  from jsonb_array_elements(v_claims) with ordinality x (e, o)
  cross join jsonb_array_elements(coalesce(x.e -> 'refs', '[]')) r;

  -- the first stored claim that does not fit its label, as the brief's agency reads the research; Task 42d: with the numbers the build read;
  -- final review I-1 (c): and the facts it read as usable (confirmed, their evidence in hand), by p.facts_used; FR-1 fix round 1 (FR-d, FR-m):
  -- and the rules, statements and sections it read, by p.refs_read
  select x.reason into v_bad
  from (select c.id, private.grant_claim_valid(to_jsonb(c) || jsonb_build_object('award_numbers', v_numbers, 'facts_read', v_read,
                                                                                 'refs_read', coalesce(p -> 'refs_read', '{}')),
                 coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from public.grant_brief_claim_refs r where r.claim_id = c.id), '[]'),
                 (select k.agency_id from public.clients k where k.id = v_brief.client_id)) as reason
        from public.grant_brief_claims c where c.brief_id = v_brief.id) x
  where x.reason is not null
  order by x.id
  limit 1;
  if v_bad is not null then
    raise exception 'A statement''s sources do not fit its label (%).', v_bad using errcode = '23514';
  end if;
  -- FR-1 fix round 1 (FR-d, FR-m): what the claims cite that the build read and that lost its approval or its quote during the build: the same
  -- check without refs_read, which can then give only those reasons
  v_lost := array(select distinct x.reason
                  from (select private.grant_claim_valid(to_jsonb(c) || jsonb_build_object('award_numbers', v_numbers, 'facts_read', v_read),
                                 coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from public.grant_brief_claim_refs r where r.claim_id = c.id), '[]'),
                                 (select k.agency_id from public.clients k where k.id = v_brief.client_id)) as reason
                        from public.grant_brief_claims c where c.brief_id = v_brief.id) x
                  where x.reason in ('requirement_not_approved', 'profile_item_not_approved', 'section_not_in_research', 'section_quote_licence',
                                     'section_quote_not_found'));

  update public.grant_strategy_briefs b
  set status = 'ready', built_at = now(), section_notes = v_notes, dropped = (p ->> 'dropped')::int,
      recommendation_proposed = p ->> 'recommendation_proposed', recommendation_cap = p ->> 'recommendation_cap',
      facts_used = coalesce(p -> 'facts_used', '[]'), awards_used = coalesce(p -> 'awards_used', '[]'),
      missing_keys = array(select jsonb_array_elements_text(coalesce(p -> 'missing_keys', '[]'))),
      professional_points = coalesce(p -> 'professional_points', '[]'), prompt_version = p ->> 'prompt_version',
      schema_version = p ->> 'schema_version', research_run_id = (p ->> 'research_run_id')::bigint, draft_claims = '{}',
      ai_rule = nullif(p -> 'ai_rule', 'null'::jsonb)
  where b.id = v_brief.id
  returning b.* into v_brief;
  delete from public.grant_brief_build_inputs i where i.brief_id = v_brief.id; -- FR-2 L-6: the copy never outlives the build
  update public.grant_strategy_briefs b set status = 'superseded'
  where b.application_id = v_brief.application_id and b.id <> v_brief.id and b.status in ('ready', 'stale');
  -- Task 42d (Minor 5): the paid work is kept, and the brief says it is out of date when the linked records changed while it was built. Fix
  -- round 1 (M-1): or when a newer value of a fact a code or model claim cites was confirmed while it ran (grant_claim_valid leaves that to here)
  v_live := case when v_numbers is not null then public.grant_award_pattern_numbers(v_brief.opportunity_id) end;
  v_awards := exists (select 1 from unnest(array['award_ids', 'm', 'capped', 'listings', 'fiscal_years', 'kinds']) k
                      where v_numbers is not null and v_numbers -> k is distinct from v_live -> k);
  -- final review I-1 (c): or when such a fact is no longer usable (rejected, expired, replaced by an edit, its document disposed of)
  v_facts := exists (select 1 from public.grant_brief_claims c join public.grant_brief_claim_refs r on r.claim_id = c.id
                     join public.grant_facts f on f.id = r.fact_id
                     where c.brief_id = v_brief.id and c.claim_type = 'verified_fact' and c.origin in ('code', 'model')
                       and (not (f.state = 'confirmed' and (f.valid_until is null or f.valid_until >= current_date) and not private.grant_fact_evidence_gone(f)
                                 and not exists (select 1 from public.grant_facts n where n.workspace_id = f.workspace_id and n.supersedes_id = f.id))
                            or (f.field_key is not null and not (f.id = any (private.grant_known_fact_ids(
                                  (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.grant_facts x where x.workspace_id = v_brief.workspace_id), current_date))))));
  -- Task 43a fix round 1 (M-2, ruling T42c-d): or when the program's details and the brief disagree on funds (code writes the funds risk exactly
  -- when the details it read said funds are limited), so they changed while it was built
  v_funds := exists (select 1 from public.grant_program_details d where d.opportunity_id = v_brief.opportunity_id and d.funds_limited)
             is distinct from exists (select 1 from public.grant_brief_claim_refs r where r.brief_id = v_brief.id and r.kind = 'program');
  -- Task 43b (ruling T43a-e): or when the grant's funder (its AI-use rule and research are read through it) is not the one the build read
  v_funder := p ? 'funder_id' and (p ->> 'funder_id')::bigint is distinct from public.grant_funder_of(v_brief.opportunity_id);
  -- Task 48a (M-1, ruling T42c-d): or when the services risk the build read (p.services: the program's quote and vendor rules while the grant may
  -- cover what the agency sells, else null) is not what private.grant_may_cover_services and the program's details give now. Its federal part
  -- comes from the funder and the research, which the checks above compare.
  v_services := p ? 'services' and nullif(p -> 'services', 'null'::jsonb) - 'federal' is distinct from (
    select jsonb_build_object('quotesRequired', d.quotes_required, 'approvedProvider', d.approved_provider_required)
    from public.grant_program_details d
    where d.opportunity_id = v_brief.opportunity_id
      and private.grant_may_cover_services(v_brief.opportunity_id, (select c.agency_id from public.clients c where c.id = v_brief.client_id)));
  -- final review I-2: or when the effective AI-use rule (the brief's risk claim and professional points are written from it) is not the one read
  v_rule := p ? 'ai_rule' and nullif(p -> 'ai_rule', 'null'::jsonb) is distinct from (
    select jsonb_build_object('id', s.rule_id, 'rule', s.rule) from public.grant_ai_drafting_scope(v_brief.application_id) s);
  v_parts := array_remove(array[
    case when 'check' = any (v_changed) then 'the eligibility check' end,
    case when 'research' = any (v_changed) or v_lost && array['profile_item_not_approved', 'section_not_in_research'] then 'the funder research' end,
    case when 'grant' = any (v_changed) then 'the grant''s official record' end,
    case when 'requirement_not_approved' = any (v_lost) then 'the approval of a rule it cites' end,
    case when v_lost && array['section_quote_licence', 'section_quote_not_found'] then 'a source it quotes' end,
    case when v_awards or 'awards' = any (v_changed) then 'the award records linked to this grant' end,
    case when v_facts then 'a fact it cites' when 'facts' = any (v_changed) then 'the facts it read' end,
    case when 'documents' = any (v_changed) then 'the customer''s documents' end,
    case when v_funds then 'what the program says about its funds' end,
    case when v_funder or 'funder' = any (v_changed) then 'the grant''s funder' end,
    case when v_services or 'services' = any (v_changed) then 'what we sell or the program''s buying rules' end,
    case when v_rule or 'ai_rule' = any (v_changed) then 'the funder''s rule on AI-written text' end], null);
  -- FR-1 fix round 1 (re-review Minor 2): at most two changes are named, then "and other inputs"; the notice keeps its next step within
  -- grant_notify's 300 characters, so with the title cut to 60 a pair too long for it gives way to the first change alone
  v_said := case cardinality(v_parts) when 0 then null when 1 then v_parts[1] when 2 then v_parts[1] || ' and ' || v_parts[2]
                 else v_parts[1] || ', ' || v_parts[2] || ' and other inputs' end;
  v_head := 'The strategy brief for ' || (select left(btrim(o.title), 60) from public.grant_opportunities o where o.id = v_brief.opportunity_id)
            || ' was built, but it is already out of date: ';
  if cardinality(v_parts) > 2 and char_length(v_head || v_said || v_tail) > 300 then
    v_said := v_parts[1] || ' and other inputs';
  end if;
  v_reason := upper(left(v_said, 1)) || substr(v_said, 2) || ' changed while it was built.';
  if v_reason is null then
    perform private.grant_brief_ready_notify(v_brief, v_brief.requested_by);
  else
    -- fix round 1 (I-3): one notice to each person, with one story and who acts; no "ready". Final review I-3: the brief's audience
    perform public.grant_briefs_mark_stale(array[v_brief.id], v_reason);
    perform private.grant_notify(v_brief.client_id, private.grant_brief_audience(v_brief), v_head || v_said || v_tail,
      '/clients/' || v_brief.client_id || '/grants/applications/' || v_brief.application_id || '/strategy', 'grant_brief_stale_at_save:' || v_brief.id);
  end if;
end;
$$;
revoke execute on function public.grant_brief_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_brief_save(bigint, jsonb) to service_role;

alter table public.grant_strategy_briefs drop column build_inputs;

-- New (L-6): disposing of a customer's document (grant_dispose_confirm writes each of its facts' quotes as '[document disposed]') takes the
-- quote out of every copy of its workspace's inputs too, as out of the fact: each whole JSON string that was the quote, wherever the copy holds
-- it, becomes the marker (a longer string that holds the quote has the quote's own quotation marks escaped or none, so it never matches).
-- The build still knows the fact it read, so the save marks the brief stale (a fact it cites), never refuses it after the paid calls.
create function private.grant_brief_inputs_disposed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.grant_brief_build_inputs i
  set inputs = replace(i.inputs::text, to_jsonb(old.quote)::text, to_jsonb(new.quote)::text)::jsonb
  from public.grant_strategy_briefs b
  where b.id = i.brief_id and b.workspace_id = new.workspace_id and strpos(i.inputs::text, to_jsonb(old.quote)::text) > 0;
  return null;
end;
$$;
revoke execute on function private.grant_brief_inputs_disposed() from public, anon, authenticated, service_role;
create trigger grant_facts_disposed_build_inputs after update of quote on public.grant_facts
  for each row when (new.quote = '[document disposed]' and old.quote is distinct from new.quote and old.quote is not null)
  execute function private.grant_brief_inputs_disposed();
