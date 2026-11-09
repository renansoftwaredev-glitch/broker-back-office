-- Task F1-2f fix round 1 (ruling EN725, review M3; funding spec §12, §18.5): the text kept at sign is the application in words (the
-- business's facts, each owner's name, email, phone and share, the stated figures, "on file, ending 1234"), so it keeps the signed PDFs'
-- clock: identity's date, 2 years after the deal closes (or after receipt if later; private.vault_application_document's copies). When the
-- vault's disposal disposes of a funding application's original or its signed copy (vault_documents.status becomes disposed, as
-- public.vault_mark_disposed does), the request's kept text is deleted with it, as F1-3b's statement_reads_disposed does for a statement's
-- reads. A legal hold on the documents holds the text too, since the disposal never reaches a held document.
--  * private.funding_application_text_disposed: new trigger function (security definer, search_path ''), no API role.
--  * trigger funding_application_text_disposed after update of status on public.vault_documents, only when it becomes disposed.

create function private.funding_application_text_disposed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from private.funding_application_texts t using public.signing_requests r
  where r.client_id = new.client_id and r.purpose = 'funding_application' and new.id in (r.original_document_id, r.signed_document_id)
    and t.client_id = r.client_id and t.request_id = r.id;
  return null;
end;
$$;
revoke execute on function private.funding_application_text_disposed() from public, anon, authenticated, service_role;

create trigger funding_application_text_disposed after update of status on public.vault_documents
  for each row when (new.status = 'disposed' and old.status is distinct from 'disposed') execute function private.funding_application_text_disposed();
