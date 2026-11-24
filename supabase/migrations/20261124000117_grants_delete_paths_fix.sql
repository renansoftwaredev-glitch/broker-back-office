-- Grant intelligence Phase 3 Task 28c: the last delete path of Task 23b's kind, and the index a section's last run is read by.

-- ---------------------------------------------------------------- a company delete with a disposed grant document (T23b M-8)

-- A company's delete reaches its disposed grant document twice: the vault's company key (vault_documents_client_id_company_id_fkey, on
-- delete set null) clears the document's company, and the workspace's cascade removes the document's link. Which runs first follows the
-- internal trigger names, as in Task 23b. When the set null runs first, this key's check of the changed company runs while the link is still
-- there, and the delete fails (23503; grants_p3_delete_paths.test.sql forces that order). The key becomes deferrable initially deferred,
-- re-created with its own name, columns and on delete cascade: it still refuses the same rows (R1: a link names its document's own company),
-- at commit, after every cascade is done. Its cascade on a document's delete is not deferred, so the nightly sweep is unchanged. The link
-- writers check the company first (grant_document_link refuses another company's document, GR001; grant_document_begin writes the document
-- with the workspace's own company), so no member write learns of a refusal only at commit.
alter table public.grant_documents
  drop constraint grant_documents_client_id_company_id_vault_document_id_fkey,
  add constraint grant_documents_client_id_company_id_vault_document_id_fkey foreign key (client_id, company_id, vault_document_id)
    references public.vault_documents (client_id, company_id, id) on delete cascade deferrable initially deferred;

-- ---------------------------------------------------------------- a section's last run (T23 N-2)

-- lastFailed (src/lib/grants/jobs/extract-section.ts), and the Funder research page through it: a section's newest run of one step under one
-- prompt, any client's (source_hash, step and prompt_version equal, newest id first, limit 1). Without it each read scanned every client's runs.
create index grant_research_runs_last_run_idx on public.grant_research_runs (source_hash, step, prompt_version, id);
