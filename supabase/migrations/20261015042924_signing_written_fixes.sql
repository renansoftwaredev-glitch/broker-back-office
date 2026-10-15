-- Engine Task 88 fix round 1 (review I3, Minor 5).
--  * public.signing_written_files: every file rendered from a written document (each version), so the saved contracts list (the send form,
--    the template's Document choice) leaves them out. Written only by signing_template_save (owners and admins); read by anyone on the
--    client, since staff send from the same lists. A file deleted from the vault takes its row with it.
--  * private.reject_sensitive_lines(): the content's runs of one line are joined before the sensitive-number check (CR020), so a number
--    split between bold and plain text is refused too (private.reject_sensitive checks each string on its own). Security definer: it calls
--    private.sensitive_kind.
--  * public.signing_template_save re-created from its newest body (20261015034558_signing_written.sql): a written save lists its file.
--    Same signature, so no drop; grants restated.

create table public.signing_written_files (
  document_id bigint primary key,
  client_id bigint not null,
  created_at timestamptz not null default now(),
  foreign key (client_id, document_id) references public.vault_documents (client_id, id) on delete cascade
);
create index signing_written_files_client_idx on public.signing_written_files (client_id, document_id);
alter table public.signing_written_files enable row level security;
revoke all on public.signing_written_files from anon, authenticated, service_role;
grant select, insert on public.signing_written_files to authenticated;
grant select, insert, delete on public.signing_written_files to service_role;
create policy signing_written_files_select on public.signing_written_files for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy signing_written_files_insert on public.signing_written_files for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));

create function private.reject_sensitive_lines() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(new.content -> 'blocks') = 'array' then new.content -> 'blocks' else '[]'::jsonb end) b,
         jsonb_array_elements(case when jsonb_typeof(b -> 'lines') = 'array' then b -> 'lines' else '[]'::jsonb end) l
    where private.sensitive_kind((select string_agg(r ->> 'text', '' order by n)
                                  from jsonb_array_elements(case when jsonb_typeof(l) = 'array' then l else '[]'::jsonb end) with ordinality as x (r, n))) is not null
  ) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  return new;
end;
$$;
revoke execute on function private.reject_sensitive_lines() from public, anon, authenticated, service_role;
create trigger reject_sensitive_lines before insert or update of content on public.signing_template_contents
  for each row execute function private.reject_sensitive_lines();

-- As in 20261015034558_signing_written.sql (the newest): a written save also lists its file in signing_written_files.
create or replace function public.signing_template_save(p_client_id bigint, p_template_id bigint, p_name text, p_title text, p_document_id bigint,
  p_original_sha256 bytea, p_page_count int, p_roles jsonb, p_expires_in_days int, p_remind_every_days int, p_fields jsonb,
  p_not_excluded boolean, p_content jsonb default null, p_logo bytea default null) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_id bigint := p_template_id;
begin
  if p_not_excluded is not true then
    raise exception 'the exclusions are not confirmed' using errcode = 'SG006';
  end if;
  if jsonb_typeof(p_fields) is distinct from 'array' or jsonb_array_length(p_fields) not between 1 and 100 then
    raise exception 'one to 100 fields' using errcode = '22023';
  end if;
  if exists (select 1 from generate_series(1, case when jsonb_typeof(p_roles) = 'array' then jsonb_array_length(p_roles) else 0 end) g
             where not exists (select 1 from jsonb_array_elements(p_fields) e where (e ->> 'signer_position')::int = g and e ->> 'kind' = 'signature')) then
    raise exception 'Each signer needs at least one signature field.' using errcode = 'SG010';
  end if;
  if v_id is null then
    insert into public.signing_templates (client_id, name, title, document_id, original_sha256, page_count, roles, expires_in_days, remind_every_days)
    values (p_client_id, btrim(p_name), btrim(p_title), p_document_id, p_original_sha256, p_page_count, p_roles, p_expires_in_days, p_remind_every_days)
    returning id into v_id;
  else
    update public.signing_templates t
    set name = btrim(p_name), title = btrim(p_title), document_id = p_document_id, original_sha256 = p_original_sha256, page_count = p_page_count,
        roles = p_roles, expires_in_days = p_expires_in_days, remind_every_days = p_remind_every_days,
        version = t.version + case when (t.document_id, t.original_sha256) is distinct from (p_document_id, p_original_sha256) then 1 else 0 end
    where t.id = v_id and t.client_id = p_client_id and t.archived_at is null;
    if not found then
      raise exception 'template not found' using errcode = '42501';
    end if;
    delete from public.signing_fields f where f.template_id = v_id and f.client_id = p_client_id;
  end if;
  insert into public.signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h, required, label, prefill)
  select p_client_id, v_id, (e ->> 'signer_position')::smallint, e ->> 'kind', (e ->> 'page')::int, (e ->> 'x')::numeric(6, 5), (e ->> 'y')::numeric(6, 5),
         (e ->> 'w')::numeric(6, 5), (e ->> 'h')::numeric(6, 5), coalesce((e ->> 'required')::boolean, true), nullif(btrim(e ->> 'label'), ''), e ->> 'prefill'
  from jsonb_array_elements(p_fields) with ordinality as x (e, n)
  order by x.n;
  -- Task 88: the written content, or none (an uploaded PDF)
  if p_content is null then
    delete from public.signing_template_contents c where c.template_id = v_id and c.client_id = p_client_id;
  else
    insert into public.signing_template_contents (client_id, template_id, content, logo)
    values (p_client_id, v_id, p_content, p_logo)
    on conflict (template_id) do update set content = excluded.content, logo = excluded.logo;
    -- fix round 1 (I3): the file is a written one, kept out of the saved contracts
    insert into public.signing_written_files (client_id, document_id) values (p_client_id, p_document_id) on conflict (document_id) do nothing;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.signing_template_save(bigint, bigint, text, text, bigint, bytea, int, jsonb, int, int, jsonb, boolean, jsonb, bytea) from public, anon;
grant execute on function public.signing_template_save(bigint, bigint, text, text, bigint, bytea, int, jsonb, int, int, jsonb, boolean, jsonb, bytea) to authenticated;
