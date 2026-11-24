-- Grant intelligence Phase 3 Task 32 fix round 1 (task-32-review.md I-1, I-2; ruling T32-a). 20261124000123 is unchanged; each function
-- re-created here carries its full body from 3200 with only the changes named, its security settings, revokes and grants.
--  * I-1: public.grant_ai_drafting_scope keeps every approved, unsuperseded rule in the ranking, stale ones included, so a stale funder-level
--    disclosure rule still outranks a grant-level allowed one (spec §4.4.1: a grant-level allowed never loosens a funder-level rule). A
--    fresh rule wins a tie with a stale one of the same kind. When the winner is a stale rule that opens drafting, the answer is strategy
--    only with not_stated (and no rule id), so private.grant_ai_drafting_require raises GR046.
--  * I-2: a rule that opens drafting is fresh only while its cited item's licence is in term (licence_expires_on null or today or later),
--    read as the caller reads the item: one the caller cannot read fails closed. The item trigger (grant_knowledge_items_ai_rules) also
--    watches licence_expires_on, so an edit to the term alone re-judges the rule at once.
--  * private.grant_ai_drafting_require: unchanged, re-created beside the scope it reads.

-- As 20261124000123; new (I-1, I-2): stale rules stay ranked, a fresh rule wins a tie of the same kind, a stale winner that opens drafting
-- gives strategy only and not_stated, and a rule that opens drafting is fresh only while its source holds it (source_changed_at null) and its
-- cited item's licence is in term. Otherwise as 3200: the effective rule of an application and what AI may do for it. It reads every
-- approved, unsuperseded funder-level rule of the grant's funder and each ancestor, and the grant's program-level rules recorded by the
-- application's own agency (the client's): that filter is here, not left to row-level security, so a security definer caller or the service
-- role gets the same answer, and one agency's rule never counts for another. The strictest wins; no rule is not_stated ("check required").
-- Security invoker: an application the caller cannot read has no grant, so it gives not_stated and nothing else. SQL-standard body: names
-- are bound when it is made.
create or replace function public.grant_ai_drafting_scope(p_application_id bigint)
returns table (scope text, rule text, rule_id bigint)
language sql stable security invoker set search_path = ''
begin atomic
  with app as (
    select a.opportunity_id, c.agency_id, public.grant_funder_chain(public.grant_funder_of(a.opportunity_id)) as funders
    from public.grant_applications a join public.clients c on c.id = a.client_id
    where a.id = p_application_id
  ),
  top as (
    select r.id, r.rule, f.fresh
    from app join public.grant_ai_use_rules r
      on r.funder_id = any (app.funders) or (r.opportunity_id = app.opportunity_id and r.owner_agency_id = app.agency_id)
    -- a strict rule only limits, so it is always fresh; one that opens drafting is fresh while its source holds it and its cited item's
    -- licence is in term, as the caller reads the item (an item the caller cannot read is not in term)
    cross join lateral (select r.rule in ('prohibited', 'no_substantial_ai')
                               or (r.source_changed_at is null
                                   and exists (select 1 from public.grant_knowledge_items i
                                               where i.id = r.item_id and (i.licence_expires_on is null or i.licence_expires_on >= current_date))) as fresh) f
    where r.approved_at is not null and r.superseded_at is null
    order by array_position(
      -- AI_RULES, strictest first (tests/unit/grants/ai-rule.test.ts compares it with src/lib/grants/research/ai-rule.ts)
      array['prohibited', 'no_substantial_ai', 'disclosure_required', 'disclosure_encouraged', 'allowed'], r.rule), not f.fresh, r.id
    limit 1
  )
  select case when t.fresh and t.rule in ('disclosure_required', 'disclosure_encouraged', 'allowed') then 'full_drafting' else 'strategy_outline_review_only' end,
         case when t.fresh then t.rule else 'not_stated' end, case when t.fresh then t.id end
  from (select 1) one left join top t on true;
end;
revoke execute on function public.grant_ai_drafting_scope(bigint) from public, anon;
grant execute on function public.grant_ai_drafting_scope(bigint) to authenticated, service_role;

-- As 20261124000123, unchanged (re-created beside the scope it reads). Passes only when the scope is full_drafting: GR043 for prohibited and
-- no_substantial_ai, GR046 for anything else (not_stated). Every Phase 4 function that saves drafted section text calls it. SQL only.
create or replace function private.grant_ai_drafting_require(p_application_id bigint) returns void
language plpgsql stable set search_path = ''
as $$
declare
  v_scope text;
  v_rule text;
begin
  select s.scope, s.rule into v_scope, v_rule from public.grant_ai_drafting_scope(p_application_id) s;
  if v_scope is distinct from 'full_drafting' then
    if v_rule in ('prohibited', 'no_substantial_ai') then
      raise exception 'This funder does not accept applications written by AI. Strategy, outlines and review are available; drafting sections is not.'
        using errcode = 'GR043';
    end if;
    raise exception 'This funder''s rule on AI-written text has not been recorded. Find it in the funder''s documents and record it before drafting sections.'
      using errcode = 'GR046';
  end if;
end;
$$;
revoke execute on function private.grant_ai_drafting_require(bigint) from public, anon, authenticated, service_role;

-- As 20261124000123; new (I-2): licence_expires_on is watched too. private.grant_ai_rules_source_check is unchanged.
create or replace trigger grant_knowledge_items_ai_rules
  after update of revoked_at, licence_status, licence_scope, licence_expires_on, superseded_by, current_version_id on public.grant_knowledge_items
  for each row when (old.revoked_at is distinct from new.revoked_at or old.licence_status is distinct from new.licence_status
                     or old.licence_scope is distinct from new.licence_scope or old.licence_expires_on is distinct from new.licence_expires_on
                     or old.superseded_by is distinct from new.superseded_by or old.current_version_id is distinct from new.current_version_id)
  execute function private.grant_ai_rules_source_check();
