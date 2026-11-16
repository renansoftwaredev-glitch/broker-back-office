-- Grant intelligence Phase 3 Task 2: grant_jobs.kind gains the six Phase 3 kinds (every existing value is kept).
alter table public.grant_jobs drop constraint grant_jobs_kind_check;
alter table public.grant_jobs add constraint grant_jobs_kind_check check (kind in ('sync_grants_gov', 'sync_sam', 'fetch_detail', 'extract_document', 'expire_facts', 'recheck',
  'fetch_official_document', 'extract_section', 'infer_profile', 'build_brief', 'sync_awards', 'sync_ca_portal'));
