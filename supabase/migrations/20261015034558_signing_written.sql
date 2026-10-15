-- Engine Task 88 (Ruling EN176): write your own document.
--  * public.signing_template_contents: a template written in the app keeps its structured content (blocks of text runs, values from the
--    record, signing boxes and page breaks; never HTML: src/lib/signing/document.ts) and its logo (a PNG) beside it, so it can be edited
--    again. The PDF rendered from it is the template's document (a stored contract in the vault) as for any upload. Owners and admins
--    read and write it (as the template editor); staff send templates and never need it. It is not audited: a document's contents stay out
--    of the audit log (the template row's own audit records each new document and version). A sensitive number in it is refused (CR020).
--    At most 1 MB of content and 200 KB of logo [A].
--  * signing_templates.version: 1 when made, one more each time its document (file or hash) changes. A request already sent keeps the
--    file and hash it was sent with (signing_requests.original_document_id and original_sha256).
--  * public.signing_template_save re-created from its newest (and only) body (20261013203551_signing_fields.sql) with p_content and p_logo
--    last: content null (an uploaded PDF) removes any written content; the version goes up when the document changes. The old signature is
--    dropped (no overloads); grants restated.

alter table public.signing_templates add column version int not null default 1 check (version >= 1);

create table public.signing_template_contents (
  template_id bigint primary key,
  client_id bigint not null,
  content jsonb not null check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 1048576),
  logo bytea check (logo is null or (octet_length(logo) between 8 and 204800 and substring(logo from 1 for 8) = '\x89504e470d0a1a0a'::bytea)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, template_id) references public.signing_templates (client_id, id) on delete cascade
);
create index signing_template_contents_client_idx on public.signing_template_contents (client_id, template_id);
create trigger set_updated_at before update on public.signing_template_contents for each row execute function private.set_updated_at();
create trigger reject_sensitive_content before insert or update of content on public.signing_template_contents
  for each row execute function private.reject_sensitive('content');

alter table public.signing_template_contents enable row level security;
revoke all on public.signing_template_contents from anon, authenticated, service_role;
grant select, insert, update, delete on public.signing_template_contents to authenticated, service_role;
create policy signing_template_contents_select on public.signing_template_contents for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));
create policy signing_template_contents_insert on public.signing_template_contents for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));
create policy signing_template_contents_update on public.signing_template_contents for update to authenticated
  using (client_id = any (array(select private.admin_client_ids()))) with check (client_id = any (array(select private.admin_client_ids())));
create policy signing_template_contents_delete on public.signing_template_contents for delete to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

drop function public.signing_template_save(bigint, bigint, text, text, bigint, bytea, int, jsonb, int, int, jsonb, boolean);

-- As in 20261013203551_signing_fields.sql (the newest): the version and the written content are new here.
create function public.signing_template_save(p_client_id bigint, p_template_id bigint, p_name text, p_title text, p_document_id bigint,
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
  end if;
  return v_id;
end;
$$;
revoke execute on function public.signing_template_save(bigint, bigint, text, text, bigint, bytea, int, jsonb, int, int, jsonb, boolean, jsonb, bytea) from public, anon;
grant execute on function public.signing_template_save(bigint, bigint, text, text, bigint, bytea, int, jsonb, int, int, jsonb, boolean, jsonb, bytea) to authenticated;
