-- Grant intelligence Phase 3 Task 23b: deleting a client or an agency with grant data works. Such a delete reaches the grant tables on
-- several cascade paths at once (a workspace's facts beside its checks and their findings; a document link beside the facts that quote it;
-- an agency's private grant beside its clients' applications on it; an agency's document sections beside the AI-use rules and profile
-- statements that cite them). A key checked when one path's delete ends refused rows another path had not reached yet. Which path runs
-- first follows the internal trigger names, so it differs between databases: here the findings path runs first, on the Phase 4 database
-- the facts path did, and its client could not be deleted (23503 on grant_eligibility_findings_workspace_id_fact_id_fkey).
--
-- Each key below becomes deferrable initially deferred, re-created with its own name and columns: it is still NO ACTION and still refuses
-- the same rows, but at commit, after every cascade is done. None becomes on delete cascade: each guards a citation or a record that must
-- not vanish on its own (R1; "a link with facts on it stays"; "a cited section is never deleted under a rule"; M-8, a grant with
-- applications is never deleted first). grant_applications_opportunity_id_fkey was ON DELETE RESTRICT, which can never be deferred, so it
-- becomes NO ACTION: an agency's private grant goes in the same delete as its clients' applications, and a grant deleted on its own while
-- applications remain is still refused.
--
-- Unchanged on these paths: the three supersede keys (grant_facts, grant_knowledge_items, grant_ai_use_rules), whose two rows always go in
-- one statement, and grant_research_runs_workspace_application_fkey, whose run loses its application first through the plain key's set null.
-- The funder and source keys are not on a client or agency delete's path.

alter table public.grant_eligibility_findings
  drop constraint grant_eligibility_findings_workspace_id_fact_id_fkey,
  add constraint grant_eligibility_findings_workspace_id_fact_id_fkey foreign key (workspace_id, fact_id)
    references public.grant_facts (workspace_id, id) deferrable initially deferred;

alter table public.grant_facts
  drop constraint grant_facts_workspace_id_document_id_fkey,
  add constraint grant_facts_workspace_id_document_id_fkey foreign key (workspace_id, document_id)
    references public.grant_documents (workspace_id, vault_document_id) deferrable initially deferred,
  drop constraint grant_facts_workspace_ai_run_fkey,
  add constraint grant_facts_workspace_ai_run_fkey foreign key (workspace_id, ai_run_id)
    references public.grant_ai_runs (workspace_id, id) deferrable initially deferred;

alter table public.grant_retention_assignments
  drop constraint grant_retention_assignments_application_fkey,
  add constraint grant_retention_assignments_application_fkey foreign key (workspace_id, application_id)
    references public.grant_applications (workspace_id, id) deferrable initially deferred;

alter table public.grant_applications
  drop constraint grant_applications_opportunity_id_fkey,
  add constraint grant_applications_opportunity_id_fkey foreign key (opportunity_id)
    references public.grant_opportunities (id) deferrable initially deferred;

alter table public.grant_knowledge_items
  drop constraint grant_knowledge_items_current_version_fkey,
  add constraint grant_knowledge_items_current_version_fkey foreign key (current_version_id)
    references public.grant_knowledge_versions (id) deferrable initially deferred;

alter table public.grant_ai_use_rules
  drop constraint grant_ai_use_rules_item_id_fkey,
  add constraint grant_ai_use_rules_item_id_fkey foreign key (item_id)
    references public.grant_knowledge_items (id) deferrable initially deferred,
  drop constraint grant_ai_use_rules_section_id_fkey,
  add constraint grant_ai_use_rules_section_id_fkey foreign key (section_id)
    references public.grant_knowledge_sections (id) deferrable initially deferred;

alter table public.grant_profile_items
  drop constraint grant_profile_items_section_id_fkey,
  add constraint grant_profile_items_section_id_fkey foreign key (section_id)
    references public.grant_knowledge_sections (id) deferrable initially deferred;

-- ---------------------------------------------------------------- the nightly sweep still keeps a file a fact quotes

-- As in 20261114000400_grants_retention.sql; new: the two fact keys a file's delete reaches (its link, and the extraction runs that read it)
-- are checked at once inside the sweep, as before this migration, so a refused file is caught and kept. Deferred, the refusal would come at
-- commit and fail the whole night's sweep. They are set back to deferred at the end. Every other line is unchanged; the revoke is restated.
create or replace function private.signing_written_sweep() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_count int := 0;
begin
  set constraints public.grant_facts_workspace_id_document_id_fkey, public.grant_facts_workspace_ai_run_fkey immediate;
  for v in
    select d.client_id, d.id, d.storage_path
    from public.signing_written_files w
    join public.vault_documents d on d.client_id = w.client_id and d.id = w.document_id
    where not d.legal_hold
      -- what points at a contract file; every foreign key that refuses a delete is checked again by the delete itself
      and not exists (select 1 from public.signing_templates t where t.client_id = d.client_id and t.document_id = d.id)
      and not exists (select 1 from public.signing_requests r where r.client_id = d.client_id and d.id in (r.original_document_id, r.signed_document_id))
      -- these would not refuse it (on delete set null, or no foreign key); a lender agreement's file is never a contract (lender_agreement_retain)
      and not exists (select 1 from public.document_requests x where x.client_id = d.client_id and x.vault_document_id = d.id)
      and not exists (select 1 from public.registrations x where x.client_id = d.client_id and x.vault_document_id = d.id)
      and not exists (select 1 from public.submissions x where x.client_id = d.client_id and d.id = any (x.document_ids))
      and not private.grant_document_protected(d.id)
    order by d.id
    limit 1000
  loop
    begin
      delete from public.vault_documents d where d.id = v.id and d.client_id = v.client_id;
      if found then
        insert into private.vault_removals (storage_path, client_id) values (v.storage_path, v.client_id) on conflict (storage_path) do nothing;
        v_count := v_count + 1;
      end if;
    exception when foreign_key_violation or object_not_in_prerequisite_state or check_violation or sqlstate 'GR003' then
      null; -- something points at it now (23503), a legal hold was set (55000), its path is not a vault path (23514) or it is a protected grant document (GR003): it stays, row, key and object
    end;
  end loop;
  set constraints public.grant_facts_workspace_id_document_id_fkey, public.grant_facts_workspace_ai_run_fkey deferred;
  return v_count;
end;
$$;
revoke execute on function private.signing_written_sweep() from public, anon, authenticated, service_role;
