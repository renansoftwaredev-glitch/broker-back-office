-- Task QF-2 (QA-1 F4): a lender agreement file belongs to one lender. Every lender's page listed all of the client's agreement files, so
-- Kapitus showed Example Capital's signed agreements.
--  * vault_documents.lender_id: the lender an agreement file is for. Only on a lender_agreement file of the client itself (no contact, no
--    deal), and only one of the client's own lenders (a composite foreign key; a lender that goes takes the tie with it, the file stays).
--  * public.vault_document_begin: re-created from its only body (20261009144235_vault.sql) with p_lender_id last and null by default, so
--    every caller stays as it is; the lender page's upload ties its file as it begins. The access check, the type check, the numbering, the
--    secret row and the upload log are as they were; grants as they were.
--  * private.lender_agreement_retain: re-created from its only body (20261010020151_lenders.sql). An agreement's signed file is its
--    lender's: an untied file is tied to the agreement's lender, another lender's file is refused (CR040). The class check and the
--    keep-until date are as they were.
--  * private.lender_files_tie(): the files already stored are tied where an agreement says which lender (agreements of one lender only).
--    It counts first (a notice), then writes. The rest stay untied: the lender pages list them under "Not tied to a lender" and never as a
--    lender's, for the owner to fix by choosing one as an agreement's signed file. Run once below.

alter table public.vault_documents
  add column lender_id bigint,
  add constraint vault_documents_lender_check check (lender_id is null or (class = 'lender_agreement' and contact_id is null and opportunity_id is null)),
  add foreign key (client_id, lender_id) references public.lenders (client_id, id) on delete set null (lender_id);
create index vault_documents_lender_idx on public.vault_documents (client_id, lender_id) where lender_id is not null;

drop function public.vault_document_begin(bigint, bigint, bigint, text, text, int, bytea, text);

-- Starts an upload: the metadata row (pending), its secret row and an upload log row. The file name is the class and its number on
-- the deal (else the contact, else the client), and the extension comes from the type, never from the client (vaultFileName). 22023 for
-- a type not on the list; 23514 for an unknown class, a size over 25 MiB, plain text other than a dispute letter, or a lender on a file that
-- is not the client's own lender agreement; 23503 for a contact, deal or lender of another client.
create function public.vault_document_begin(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_class text, p_mime text,
  p_size int, p_wrapped_key bytea, p_kek_version text, p_lender_id bigint default null)
returns table (id bigint, storage_path text, file_name text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_ext text := case p_mime when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
                            when 'image/heic' then 'heic' when 'text/plain' then 'txt' end;
  v_n bigint;
  v_doc public.vault_documents;
begin
  perform private.require_client_access(p_client_id);
  if v_ext is null then
    raise exception 'unknown file type' using errcode = '22023';
  end if;

  -- ponytail: two uploads begun at the same moment can get the same number; a name labels a file, it is not a key.
  select count(*) + 1 into v_n
  from public.vault_documents d
  where d.client_id = p_client_id and d.class = p_class
    and case when p_opportunity_id is not null then d.opportunity_id = p_opportunity_id
             when p_contact_id is not null then d.contact_id = p_contact_id
             else d.contact_id is null and d.opportunity_id is null end;

  insert into public.vault_documents as d (client_id, contact_id, opportunity_id, lender_id, class, file_name, mime, size_bytes, status, source,
                                           uploaded_by, storage_path)
  values (p_client_id, p_contact_id, p_opportunity_id, p_lender_id, p_class, replace(p_class, '_', '-') || '-' || v_n || '.' || v_ext, p_mime,
          p_size, 'pending', 'staff', (select auth.uid()), p_client_id || '/' || gen_random_uuid())
  returning * into v_doc;

  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  values (p_client_id, v_doc.id, p_wrapped_key, p_kek_version);
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action)
  values (p_client_id, (select auth.uid()), 'document', v_doc.id, 'upload');

  return query select v_doc.id, v_doc.storage_path, v_doc.file_name;
end;
$$;
revoke execute on function public.vault_document_begin(bigint, bigint, bigint, text, text, int, bytea, text, bigint) from public, anon;
grant execute on function public.vault_document_begin(bigint, bigint, bigint, text, text, int, bytea, text, bigint) to authenticated;

create or replace function private.lender_agreement_retain() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.vault_document_id is null then
    return null;
  end if;
  if exists (select 1 from public.vault_documents d
             where d.client_id = new.client_id and d.id = new.vault_document_id and d.class <> 'lender_agreement') then
    raise exception 'An agreement''s document is a lender agreement.' using errcode = '22023';
  end if;
  -- QF-2 (F4): the signed file is this agreement's lender's
  update public.vault_documents d
  set lender_id = new.lender_id
  where d.client_id = new.client_id and d.id = new.vault_document_id and d.lender_id is null and d.contact_id is null and d.opportunity_id is null;
  if exists (select 1 from public.vault_documents d
             where d.client_id = new.client_id and d.id = new.vault_document_id and d.lender_id <> new.lender_id) then
    raise exception 'This file is another lender''s agreement.' using errcode = 'CR040';
  end if;
  if new.ends_on is not null then
    -- LENDER_AGREEMENT_RETAIN_YEARS = 5
    update public.vault_documents d
    set retain_until = greatest(d.retain_until, (new.ends_on + interval '5 years')::date)
    where d.client_id = new.client_id and d.id = new.vault_document_id;
  end if;
  return null;
end;
$$;

create function private.lender_files_tie() returns int
language plpgsql set search_path = ''
as $$
declare
  v_untied int;
  v_tied int;
begin
  create temporary table qf2_lender_files on commit drop as
  select a.client_id, a.vault_document_id as document_id, min(a.lender_id) as lender_id
  from public.lender_agreements a
  join public.vault_documents d on d.client_id = a.client_id and d.id = a.vault_document_id
  where d.class = 'lender_agreement' and d.lender_id is null and d.contact_id is null and d.opportunity_id is null
  group by 1, 2
  having count(distinct a.lender_id) = 1;
  select count(*) into v_untied from public.vault_documents d
  where d.class = 'lender_agreement' and d.lender_id is null and d.contact_id is null and d.opportunity_id is null;
  raise notice 'lender agreement files: % untied, % to tie to the lender their agreement names', v_untied, (select count(*) from qf2_lender_files);

  update public.vault_documents d
  set lender_id = f.lender_id
  from qf2_lender_files f
  where d.client_id = f.client_id and d.id = f.document_id;
  get diagnostics v_tied = row_count;
  drop table qf2_lender_files;
  return v_tied;
end;
$$;
revoke execute on function private.lender_files_tie() from public, anon, authenticated, service_role;

select private.lender_files_tie();
