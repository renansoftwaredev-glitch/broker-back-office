-- Task F1-2g fix round 2 (ruling EN735; task-f1-2g-rereview.md R1). The committed migrations stay as they are.
-- The link task's recount on vault_documents (20261109174008_funding_f1_vault_held_fix.sql) gets a name that sorts after
-- statement_reads_disposed. The name matters: Postgres fires the triggers of one event in name order, and the recount locks the deal's link
-- tasks while statement_reads_disposed locks the deal, then its reads. Under its old name a disposal took the task before the deal, the
-- reverse of every other path (the worker's save, Read statements, asking a condition: the deal first, the task last), so two rare
-- collisions could deadlock. Same function, timing and condition.

drop trigger document_link_reminder_vault on public.vault_documents;
create trigger vault_documents_reminder_recount after insert or update of status, opportunity_id on public.vault_documents
  for each row when (new.class in ('bank_statement', 'identity', 'tax_return'))
  execute function private.document_link_reminder_vault();
