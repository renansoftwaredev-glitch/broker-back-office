-- Grant platform Phase 5 bridge B1 (docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b1-b2.md, decisions B1-a to B1-g): checklist
-- items from the funder's approved research. The database builds each item from the Phase 3 rule (the caller only picks rule ids, B1-e):
--  * grant_package_items.profile_item_id: the rule an item came from, once per application (B1-d); only funder_research items carry it.
--  * private.grant_research_checklist: the candidates of the application's current profile approved by its agency (B1-a, B1-b).
--  * grant_package_research_items (the read) and grant_package_items_from_research (the writer) both use it, so they cannot drift.
-- Additive only (C-6): one column, its check and index, and three functions.

-- ---------------------------------------------------------------- the rule an item came from (B1-d)

alter table public.grant_package_items
  add column profile_item_id bigint references public.grant_profile_items (id) on delete set null,
  add constraint grant_package_items_profile_item_check check (profile_item_id is null or source = 'funder_research');
-- each rule once per application; profile_item_id first, so the index also covers the foreign key
create unique index grant_package_items_profile_item_key on public.grant_package_items (profile_item_id, application_id)
  where profile_item_id is not null;

-- ---------------------------------------------------------------- the candidates (B1-a, B1-b)

-- The application's checklist candidates: the attachment and registration rules (official requirements) of its grant's current profile, as the
-- application's agency sees it, only when that agency approved the profile, and only rules with a quote and an https source page (the citation
-- check of grant_package_items). Kind: registration, a project budget as budget, a support letter as letter, any other attachment as
-- attachment. Title: the rule's name, else its text, cut to 200 characters. added: an item of this application already came from the rule.
-- No access check of its own: its callers check.
create function private.grant_research_checklist(p_application_id bigint)
returns table (profile_item_id bigint, title text, kind text, citation_url text, citation_quote text, added boolean)
language sql stable security definer set search_path = ''
as $$
  select i.id,
         left(coalesce(nullif(btrim(i.value ->> 'name'), ''), btrim(i.text)), 200),
         case when i.value ->> 'kind' = 'registration' then 'registration'
              when i.value ->> 'doc_kind' = 'project_budget' then 'budget'
              when i.value ->> 'doc_kind' = 'support_letter' then 'letter'
              else 'attachment' end,
         k.source_url,
         btrim(i.quote),
         exists (select 1 from public.grant_package_items p
                 where p.profile_item_id = i.id and p.application_id = a.id)
  from public.grant_applications a
  join public.clients c on c.id = a.client_id
  cross join lateral (select public.grant_profile_current(a.opportunity_id) as id) f
  cross join lateral public.grant_profile_visible_items(f.id, c.agency_id) i
  join public.grant_knowledge_sections s on s.id = i.section_id
  join public.grant_knowledge_items k on k.id = s.item_id
  where a.id = p_application_id
    and private.grant_profile_approved(f.id, c.agency_id)
    and i.part = 'submission_rule' and i.claim_type = 'official_requirement'
    and jsonb_typeof(i.value) = 'object' and i.value ->> 'kind' in ('attachment', 'registration')
    and char_length(btrim(i.quote)) between 1 and 2000
    and k.source_url ~ '^https://[^[:space:]]+$' and char_length(k.source_url) <= 2000
  order by i.position, i.id;
$$;
revoke execute on function private.grant_research_checklist(bigint) from public, anon, authenticated, service_role;

-- The application for both functions below: 42501 for one the caller does not reach (or none); GR520 when its grant has no current profile
-- its agency approved; GR521 when that research is test data and the application is not (B1-c, as GR051 for briefs).
create function private.grant_research_application(p_application_id bigint) returns public.grant_applications
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_profile bigint;
begin
  select a.* into v_app from public.grant_applications a
  where a.id = p_application_id and a.workspace_id in (select private.grant_workspace_ids());
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  v_profile := public.grant_profile_current(v_app.opportunity_id);
  if v_profile is null
     or not private.grant_profile_approved(v_profile, (select c.agency_id from public.clients c where c.id = v_app.client_id)) then
    raise exception 'Approve this grant''s funder research before adding its rules to the checklist.' using errcode = 'GR520';
  end if;
  if (select o.data_origin from public.grant_opportunities o where o.id = v_app.opportunity_id) = 'live'
     and (select f.data_origin from public.grant_funder_profiles f where f.id = v_profile) <> 'live' then
    raise exception 'This grant''s funder research is test data. Add the funder''s rules to a live application by hand.' using errcode = 'GR521';
  end if;
  return v_app;
end;
$$;
revoke execute on function private.grant_research_application(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the read and the writer (B1-e, B1-g)

-- The candidates of an application the caller reaches. 42501, GR520, GR521 as private.grant_research_application.
create function public.grant_package_research_items(p_application_id bigint)
returns table (profile_item_id bigint, title text, kind text, citation_url text, citation_quote text, added boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.grant_research_application(p_application_id);
  return query select * from private.grant_research_checklist(p_application_id);
end;
$$;
revoke execute on function public.grant_package_research_items(bigint) from public, anon;
grant execute on function public.grant_package_research_items(bigint) to authenticated;

-- Adds the chosen candidates not yet on the checklist as required funder_research items, built from the rule (never from the caller's words),
-- and returns how many it added. An id that is not a candidate, or one already added, is skipped. 42501, GR520, GR521 as
-- private.grant_research_application; GR014 for an archived workspace; CR020 for a sensitive number. test_data comes from the grant (C-8).
-- Audited once per call, with the count (ids and codes only, C-9).
create function public.grant_package_items_from_research(p_application_id bigint, p_profile_item_ids bigint[]) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications := private.grant_research_application(p_application_id);
  v_n integer;
begin
  if (select w.status from public.grant_workspaces w where w.id = v_app.workspace_id) <> 'active' then
    raise exception 'This grant workspace is archived.' using errcode = 'GR014';
  end if;
  with added as (
    insert into public.grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, citation_url, citation_quote,
                                            profile_item_id, test_data, created_by)
    select v_app.client_id, v_app.workspace_id, v_app.id, r.title, r.kind, true, 'funder_research', r.citation_url, r.citation_quote,
           r.profile_item_id, o.data_origin <> 'live', (select auth.uid())
    from private.grant_research_checklist(v_app.id) r
    cross join public.grant_opportunities o
    where o.id = v_app.opportunity_id and not r.added and r.profile_item_id = any (coalesce(p_profile_item_ids, '{}'))
    on conflict (profile_item_id, application_id) where profile_item_id is not null do nothing -- a second press at the same time
    returning 1)
  select count(*) into v_n from added;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_app.client_id), v_app.client_id, 'grant_package_item.import',
    'grant_application', v_app.id::text, null, jsonb_build_object('added', v_n), (select auth.uid()));
  return v_n;
end;
$$;
revoke execute on function public.grant_package_items_from_research(bigint, bigint[]) from public, anon;
grant execute on function public.grant_package_items_from_research(bigint, bigint[]) to authenticated;
