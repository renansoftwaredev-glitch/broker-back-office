-- Task ES-2a (item 10): number, dropdown and radio group fields; copy-only recipients (CC) who get the sealed copy; deadlines changed while a
-- request is out. Rulings EN989-EN991. The redefined functions are copied from the live database (pg_get_functiondef) with only the lines
-- marked "ES-2a (item 10)" changed; create or replace keeps their grants.

-- ---------------------------------------------------------------- fields: number, dropdown, radio

-- A dropdown's or a radio group's options: 1 to 20 strings, each 1 to 80 characters with no space at either end and no control character,
-- no two the same (ignoring case). Immutable, so signing_fields checks it.
create function private.signing_options_ok(p_options jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_options) is distinct from 'array' or jsonb_array_length(p_options) not between 1 and 20 then
    return false;
  end if;
  if exists (select 1 from jsonb_array_elements(p_options) o
             where jsonb_typeof(o) <> 'string' or char_length(o #>> '{}') not between 1 and 80 or o #>> '{}' <> btrim(o #>> '{}')
                or (o #>> '{}') ~ '[[:cntrl:]]') then
    return false;
  end if;
  return (select count(distinct lower(o #>> '{}')) from jsonb_array_elements(p_options) o) = jsonb_array_length(p_options);
end;
$$;
-- pure, and read by signing_fields checks under the caller (a template save runs as the member)
revoke execute on function private.signing_options_ok(jsonb) from public, anon;
grant execute on function private.signing_options_ok(jsonb) to authenticated, service_role;

-- A number as a signer types it: an optional minus, digits, an optional decimal point with digits after it, at most 15 digits in all; no
-- thousands separators, no plus sign, no exponent ("1250", "-12.5", "0.75").
create function private.signing_number_ok(p_value text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_value ~ '^-?[0-9]+(\.[0-9]+)?$' and char_length(translate(p_value, '-.', '')) <= 15;
$$;
revoke execute on function private.signing_number_ok(text) from public, anon;
grant execute on function private.signing_number_ok(text) to authenticated, service_role;

alter table public.signing_fields add column options jsonb;
alter table public.signing_fields drop constraint signing_fields_kind_check;
alter table public.signing_fields add constraint signing_fields_kind_check
  check (kind in ('signature', 'initials', 'name', 'date_signed', 'text', 'checkbox', 'number', 'dropdown', 'radio'));
alter table public.signing_fields add constraint signing_fields_options_check
  check ((kind in ('dropdown', 'radio')) = (options is not null) and (options is null or private.signing_options_ok(options)));
-- a filled number is a number, a filled dropdown or radio group one of its options
alter table public.signing_fields add constraint signing_fields_choice_check
  check (value is null or kind not in ('number', 'dropdown', 'radio') or (kind = 'number' and private.signing_number_ok(value))
         or (kind in ('dropdown', 'radio') and options ? value));

-- ---------------------------------------------------------------- copy-only recipients

-- People who never sign and get the sealed signed copy by email once the last signer signs, with a link to it for 90 days [A]. Their link
-- is their own token (only its SHA-256 is stored, as a signer's), set when their email may go, and resolved only by the copy page
-- (/s/copy/<token>), never by a signer route. At most 5 per request [A].
create table public.signing_copies (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  request_id bigint not null,
  position smallint not null check (position between 1 and 5),
  email text not null check (char_length(email) <= 320 and email = lower(email) and email ~ '^[!-~]+$'
                             and email ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$'),
  name text check (char_length(btrim(name)) between 1 and 200 and name !~ '[[:cntrl:]]'),
  token_hash bytea unique check (octet_length(token_hash) = 32),
  expires_at timestamptz,
  message_id bigint,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, request_id) references public.signing_requests (client_id, id) on delete cascade,
  foreign key (client_id, message_id) references public.messages (client_id, id) on delete set null (message_id),
  unique (client_id, request_id, position),
  unique (request_id, email),
  check ((token_hash is null) = (expires_at is null))
);
create index signing_copies_message_idx on public.signing_copies (client_id, message_id);
alter table public.signing_copies enable row level security;
revoke all on public.signing_copies from anon, authenticated, service_role;
-- members read who gets a copy and whether it went, never the link's hash
grant select (id, client_id, request_id, position, email, name, expires_at, sent_at, created_at, updated_at) on public.signing_copies to authenticated;
grant select, insert, update, delete on public.signing_copies to service_role;
create policy signing_copies_select on public.signing_copies for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create trigger set_updated_at before update on public.signing_copies for each row execute function private.set_updated_at();

alter table public.signing_events drop constraint signing_events_kind_check;
alter table public.signing_events add constraint signing_events_kind_check
  check (kind in ('sent', 'link_sent', 'email_sent', 'email_blocked', 'email_unknown', 'viewed', 'opened', 'consented', 'signed', 'reminded',
                  'paper_requested', 'declined', 'voided', 'in_person_started', 'fields_filled', 'expired', 'downloaded', 'tamper_detected',
                  'handed_off', 'portal',
                  -- ES-2a (item 10): a copy recipient added, their email sent or not, and a deadline changed (kinds of their own, so no
                  -- signer email check, signing_held_due or signing_email_states reads them as a signer's)
                  'copy_added', 'copy_sent', 'copy_not_sent', 'deadline_changed'));

/**
 * The copy-only recipients of a request just sent (the send action calls it right after signing_create or signing_create_from_template):
 * the sender only, while the request is open and has none yet; 1 to 5 entries {email, name?}, each a plain address, no two the same and
 * none a signer's. Each is recorded as an event on the first signer (the event's email is the recipient's) and the whole in the audit log.
 */
create function public.signing_copies_add(p_client_id bigint, p_request_id bigint, p_copies jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.signing_requests;
  v_first bigint;
  v_n int;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id for update;
  if r.id is null or r.sent_by is distinct from (select auth.uid()) or r.status not in ('sent', 'viewed', 'partly_signed')
     or exists (select 1 from public.signing_copies c where c.request_id = r.id) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  if jsonb_typeof(p_copies) is distinct from 'array' or jsonb_array_length(p_copies) not between 1 and 5
     or exists (select 1 from jsonb_array_elements(p_copies) e
                where jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'email') is distinct from 'string'
                   or (e ? 'name' and jsonb_typeof(e -> 'name') not in ('string', 'null'))
                   or exists (select 1 from jsonb_object_keys(e) k where k not in ('email', 'name'))) then
    raise exception 'one to five copy recipients' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_copies) e join public.signing_signers s on s.request_id = r.id
             and lower(s.email) = lower(btrim(e ->> 'email'))) then
    raise exception 'a signer gets the signed copy already' using errcode = '22023';
  end if;
  insert into public.signing_copies (client_id, request_id, position, email, name)
  select p_client_id, r.id, x.n, lower(btrim(e ->> 'email')), nullif(btrim(e ->> 'name'), '')
  from jsonb_array_elements(p_copies) with ordinality as x (e, n)
  order by x.n;
  get diagnostics v_n = row_count;
  select s.id into v_first from public.signing_signers s where s.request_id = r.id order by s.position limit 1;
  insert into public.signing_events (client_id, signer_id, kind, email, detail)
  select p_client_id, v_first, 'copy_added', c.email, jsonb_build_object('copy', c.position) || coalesce(jsonb_build_object('name', c.name), '{}')
  from public.signing_copies c where c.request_id = r.id order by c.position;
  perform private.audit(c.agency_id, p_client_id, 'signing.copies_added', 'signing_request', r.id::text, null,
                        jsonb_build_object('copies', v_n), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return v_n;
end;
$$;
revoke execute on function public.signing_copies_add(bigint, bigint, jsonb) from public, anon;
grant execute on function public.signing_copies_add(bigint, bigint, jsonb) to authenticated;

/**
 * A copy recipient's email, begun by the server once the request is signed (the service role): their address through the send gate's
 * checks that need no contact (a demo client, the counsel holds, an address that bounced for good, a closed day), as a signer who is no
 * contact gets them (signing_message_begin). When it may go, `p_token_hash` becomes their link for 90 days [A] and the message is
 * recorded; else it is recorded as not sent, with the gate's reason. Each copy is sent at most once.
 */
create function public.signing_copy_message_begin(p_client_id bigint, p_copy_id bigint, p_token_hash bytea, p_subject text, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.signing_copies;
  v_first bigint;
  v_gate jsonb;
  v_message bigint;
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  select x.* into c from public.signing_copies x join public.signing_requests q on q.id = x.request_id join public.clients k on k.id = x.client_id
  where x.id = p_copy_id and x.client_id = p_client_id and q.status = 'signed' and k.deleted_at is null and x.sent_at is null and x.message_id is null
  for update of x;
  if c.id is null then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  select s.id into v_first from public.signing_signers s where s.request_id = c.request_id order by s.position limit 1;
  if exists (select 1 from public.demo_prospects d where d.client_id = p_client_id) then
    v_gate := '{"decision": "block", "reason": "DEMO_CLIENT"}';
  elsif exists (select 1 from public.messaging_settings m where m.client_id = p_client_id and coalesce((m.holds ->> 'all')::boolean, false)) then
    v_gate := '{"decision": "block", "reason": "COUNSEL_HOLD"}';
  elsif exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(c.email)) then
    v_gate := '{"decision": "block", "reason": "EMAIL_BOUNCED"}';
  elsif private.closed_until(p_client_id, now()) is not null then
    v_gate := '{"decision": "hold", "reason": "CLOSED_DAY"}';
  else
    v_gate := '{"decision": "send"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    perform private.signing_event(p_client_id, v_first, 'copy_not_sent', null, null, c.email,
                                  jsonb_build_object('copy', c.position, 'code', v_gate ->> 'reason', 'decision', v_gate ->> 'decision'));
    return jsonb_build_object('go', false, 'decision', v_gate ->> 'decision', 'reason', v_gate ->> 'reason');
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body)
  values (p_client_id, null, 'email', 'out', 'transactional', 'signing_copy', 'sending',
          (select m.email_provider from public.messaging_settings m where m.client_id = p_client_id), p_subject, p_body)
  returning id into v_message;
  update public.signing_copies x set token_hash = p_token_hash, expires_at = now() + interval '90 days', message_id = v_message where x.id = c.id;
  return jsonb_build_object('go', true, 'message_id', v_message, 'to', c.email);
end;
$$;
revoke execute on function public.signing_copy_message_begin(bigint, bigint, bytea, text, text) from public, anon, authenticated;
grant execute on function public.signing_copy_message_begin(bigint, bigint, bytea, text, text) to service_role;

/**
 * The outcome of a copy recipient's email (the service role): sent (the copy is marked sent), refused (their link is taken back: nothing
 * went) or not known (OUTCOME_UNKNOWN: it may have gone, so the link stays and it is never sent again). Each is an event on the first signer.
 */
create function public.signing_copy_message_finish(p_client_id bigint, p_copy_id bigint, p_provider_id text, p_error_code text, p_permanent boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.signing_copies;
  v_first bigint;
begin
  select x.* into c from public.signing_copies x join public.messages m on m.id = x.message_id and m.client_id = x.client_id
  where x.id = p_copy_id and x.client_id = p_client_id and m.status = 'sending'
  for update of x;
  if c.id is null then
    raise exception 'not a copy email being sent' using errcode = '22023';
  end if;
  select s.id into v_first from public.signing_signers s where s.request_id = c.request_id order by s.position limit 1;
  if p_error_code = 'OUTCOME_UNKNOWN' then
    update public.messages x set status = 'unknown', error_code = 'OUTCOME_UNKNOWN' where x.id = c.message_id;
    perform private.signing_event(p_client_id, v_first, 'copy_not_sent', null, null, c.email,
                                  jsonb_build_object('copy', c.position, 'code', 'OUTCOME_UNKNOWN', 'decision', 'unknown'));
    return;
  end if;
  if p_error_code is not null then
    update public.messages x set status = 'failed', error_code = left(p_error_code, 64) where x.id = c.message_id;
    update public.signing_copies x set token_hash = null, expires_at = null where x.id = c.id;
    perform private.signing_event(p_client_id, v_first, 'copy_not_sent', null, null, c.email,
                                  jsonb_build_object('copy', c.position, 'code', left(p_error_code, 64), 'decision', case when p_permanent then 'block' else 'hold' end));
    return;
  end if;
  update public.messages x set status = 'sent', provider_id = p_provider_id, sent_at = now() where x.id = c.message_id;
  update public.signing_copies x set sent_at = now() where x.id = c.id;
  perform private.signing_event(p_client_id, v_first, 'copy_sent', null, null, c.email, jsonb_build_object('copy', c.position));
end;
$$;
revoke execute on function public.signing_copy_message_finish(bigint, bigint, text, text, boolean) from public, anon, authenticated;
grant execute on function public.signing_copy_message_finish(bigint, bigint, text, text, boolean) to service_role;

-- ---------------------------------------------------------------- deadlines

/**
 * A new deadline for the link of the signer whose turn it is (or whose link expired), set by any member who may send it (as Send again):
 * 1 to 60 days from now (every link is: signing_issue_token, which each reminder uses, refuses more). The link the signer already has keeps
 * working until then; a link that expired works again, and an expired request is open again. No email goes (Send again emails a new link).
 * Recorded as an event and in the audit log. Returns the signer's id.
 */
create function public.signing_deadline(p_client_id bigint, p_request_id bigint, p_expires_at timestamptz)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.signing_requests;
  s public.signing_signers;
  v_revived boolean;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id for update;
  select * into s from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id and x.status <> 'signed'
  order by x.position limit 1 for update;
  if r.id is null or r.status not in ('sent', 'viewed', 'partly_signed', 'expired') or s.id is null or s.status not in ('sent', 'viewed', 'consented', 'expired')
     or s.token_hash is null or exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;
  v_revived := s.status = 'expired' or s.expires_at <= now();
  update public.signing_signers x set expires_at = p_expires_at, status = case when v_revived then 'sent' else x.status end where x.id = s.id;
  update public.signing_requests x
  set status = case when exists (select 1 from public.signing_signers y where y.request_id = r.id and y.status = 'signed') then 'partly_signed' else 'sent' end
  where x.id = r.id and x.status = 'expired';
  perform private.signing_event(p_client_id, s.id, 'deadline_changed', null, null, s.email,
                                jsonb_build_object('from', s.expires_at, 'to', p_expires_at, 'revived', v_revived));
  perform private.audit(c.agency_id, p_client_id, 'signing.deadline_changed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'expires_at', p_expires_at, 'revived', v_revived), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return s.id;
end;
$$;
revoke execute on function public.signing_deadline(bigint, bigint, timestamptz) from public, anon;
grant execute on function public.signing_deadline(bigint, bigint, timestamptz) to authenticated;

-- ---------------------------------------------------------------- redefined: the fields' options are saved and copied, and filled

CREATE OR REPLACE FUNCTION private.signing_put_fields(p_client_id bigint, p_request_id bigint, p_fields jsonb, p_signers integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if p_fields is null or p_fields = '[]'::jsonb then
    return;
  end if;
  if jsonb_typeof(p_fields) is distinct from 'array' or jsonb_array_length(p_fields) > 100 then
    raise exception 'at most 100 fields' using errcode = '22023';
  end if;
  insert into public.signing_fields (client_id, request_id, signer_position, kind, page, x, y, w, h, required, label, prefill, options, value, filled_at)
  select p_client_id, p_request_id, (e ->> 'signer_position')::smallint, e ->> 'kind', (e ->> 'page')::int, (e ->> 'x')::numeric(6, 5), (e ->> 'y')::numeric(6, 5),
         (e ->> 'w')::numeric(6, 5), (e ->> 'h')::numeric(6, 5), coalesce((e ->> 'required')::boolean, true), nullif(btrim(e ->> 'label'), ''), e ->> 'prefill',
         case when e ->> 'kind' in ('dropdown', 'radio') then e -> 'options' end, -- ES-2a (item 10)
         v.value, case when v.value is not null then now() end
  from jsonb_array_elements(p_fields) with ordinality as x (e, n)
  cross join lateral (select left(nullif(btrim(private.redact_text(private.signing_prefill_value(p_client_id, q.contact_id, q.opportunity_id, e ->> 'prefill'))), ''), 500)
                      as value
                      from public.signing_requests q where q.id = p_request_id) v
  order by x.n;
  if exists (select 1 from public.signing_fields f where f.request_id = p_request_id and f.prefill is not null and f.required and f.value is null) then
    raise exception 'a prefilled field has no value' using errcode = '22023';
  end if;
  if exists (select 1 from generate_series(1, p_signers) g
             where not exists (select 1 from public.signing_fields f where f.request_id = p_request_id and f.signer_position = g and f.kind = 'signature')) then
    raise exception 'Each signer needs at least one signature field.' using errcode = 'SG010';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION private.signing_template(p_client_id bigint, p_template_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  t public.signing_templates;
begin
  select * into t from public.signing_templates x where x.id = p_template_id and x.client_id = p_client_id and x.archived_at is null;
  if t.id is null then
    raise exception 'template not found' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vault_documents d
                 where d.id = t.document_id and d.client_id = p_client_id and d.class = 'contract' and d.status = 'stored' and d.mime = 'application/pdf') then
    raise exception 'Choose a PDF saved as a contract for this client.' using errcode = 'SG002';
  end if;
  return to_jsonb(t) || jsonb_build_object('fields', coalesce((
    select jsonb_agg(jsonb_build_object('signer_position', f.signer_position, 'kind', f.kind, 'page', f.page, 'x', f.x, 'y', f.y, 'w', f.w, 'h', f.h,
                                        'required', f.required, 'label', f.label, 'prefill', f.prefill, 'options', f.options) order by f.id)
    from public.signing_fields f where f.template_id = t.id), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.signing_template_save(p_client_id bigint, p_template_id bigint, p_name text, p_title text, p_document_id bigint, p_original_sha256 bytea, p_page_count integer, p_roles jsonb, p_expires_in_days integer, p_remind_every_days integer, p_fields jsonb, p_not_excluded boolean, p_content jsonb DEFAULT NULL::jsonb, p_logo bytea DEFAULT NULL::bytea)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  insert into public.signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h, required, label, prefill, options) -- ES-2a (item 10): the options
  select p_client_id, v_id, (e ->> 'signer_position')::smallint, e ->> 'kind', (e ->> 'page')::int, (e ->> 'x')::numeric(6, 5), (e ->> 'y')::numeric(6, 5),
         (e ->> 'w')::numeric(6, 5), (e ->> 'h')::numeric(6, 5), coalesce((e ->> 'required')::boolean, true), nullif(btrim(e ->> 'label'), ''), e ->> 'prefill',
         case when e ->> 'kind' in ('dropdown', 'radio') then e -> 'options' end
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
$function$;

CREATE OR REPLACE FUNCTION public.signing_field_fill(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_values jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  v_given int;
begin
  perform private.signing_held(s, p_token_hash);
  if jsonb_typeof(p_values) is distinct from 'object' then
    raise exception 'not field values' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(p_values) k
             where k !~ '^[1-9][0-9]{0,17}$'
                or not exists (select 1 from public.signing_fields f
                               where f.id = k::bigint and f.client_id = p_client_id and f.request_id = s.request_id and f.signer_position = s.position
                                 and f.kind in ('text', 'checkbox', 'number', 'dropdown', 'radio') and f.prefill is null)) then
    raise exception 'not this signer''s field' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(p_values) v where jsonb_typeof(v.value) not in ('string', 'boolean', 'null')) then
    raise exception 'not field values' using errcode = '22023';
  end if;
  -- ES-2a (item 10): a number field takes a number (signing_number_ok; one the masking would change, a card's, is none), a dropdown or a
  -- radio group one of its options; an empty one is left empty
  if exists (select 1 from jsonb_each(p_values) v join public.signing_fields f on f.id = v.key::bigint and f.request_id = s.request_id
             where nullif(btrim(v.value #>> '{}'), '') is not null
               and ((f.kind = 'number' and (not private.signing_number_ok(btrim(v.value #>> '{}'))
                                            or private.redact_text(btrim(v.value #>> '{}')) <> btrim(v.value #>> '{}')))
                    or (f.kind in ('dropdown', 'radio') and not f.options ? btrim(v.value #>> '{}')))) then
    raise exception 'not a number, or not one of the options' using errcode = '22023';
  end if;
  update public.signing_fields f
  set value = case when f.kind = 'checkbox' then case when lower(v.value #>> '{}') in ('true', 'yes', 'on') then 'yes' end
                   when f.kind in ('number', 'dropdown', 'radio') then nullif(btrim(v.value #>> '{}'), '')
                   else left(nullif(btrim(private.redact_text(v.value #>> '{}')), ''), 500) end,
      filled_at = now()
  from jsonb_each(p_values) v
  where f.id = v.key::bigint and f.request_id = s.request_id;
  get diagnostics v_given = row_count;
  if exists (select 1 from public.signing_fields f
             where f.request_id = s.request_id and f.signer_position = s.position and f.kind in ('text', 'checkbox', 'number', 'dropdown', 'radio') and f.prefill is null
               and f.required and f.value is null) then
    raise exception 'Fill every required field first.' using errcode = 'SG008';
  end if;
  perform private.signing_event(p_client_id, s.id, 'fields_filled', null, null, s.email, jsonb_build_object('fields', v_given));
end;
$function$;

-- ES-2a (item 10): the new kinds' required fields too (SG008)
CREATE OR REPLACE FUNCTION public.signing_complete(p_client_id bigint, p_signer_id bigint, p_token_hash bytea, p_method text, p_signed_name text, p_signed_document_id bigint, p_signed_sha256 bytea, p_ip text, p_user_agent text, p_signed_at timestamp with time zone, p_signature_document_id bigint DEFAULT NULL::bigint, p_next_token_hash bytea DEFAULT NULL::bytea, p_initials text DEFAULT NULL::text, p_date_signed text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.signing_signers := private.signing_open(p_client_id, p_signer_id);
  r public.signing_requests;
  n public.signing_signers;
  v_detail jsonb;
begin
  perform private.signing_held(s, p_token_hash);
  if p_signed_at is null or p_signed_at < now() - interval '10 minutes' or p_signed_at > now() + interval '1 minute' then
    raise exception 'not a signing time' using errcode = '22023';
  end if;
  if s.status <> 'consented' then
    raise exception 'Tick the box to agree to sign electronically first.' using errcode = 'SG003';
  end if;
  if p_method is null or p_method not in ('typed', 'drawn') then
    raise exception 'not a signing method' using errcode = '22023';
  end if;
  -- fix round 1 (M1): the initials and the date the signed copy shows, made once by the signer route; checked here
  if (p_initials is not null and (char_length(btrim(p_initials)) not between 1 and 20 or p_initials ~ '[[:cntrl:]]'))
     or (p_date_signed is not null and (char_length(btrim(p_date_signed)) not between 1 and 40 or p_date_signed ~ '[[:cntrl:]]')) then
    raise exception 'not initials or a date' using errcode = '22023';
  end if;
  select * into r from public.signing_requests x where x.id = s.request_id for update;
  if r.status not in ('sent', 'viewed', 'partly_signed') then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  -- Task 85b: the signer's required fields first (M15), then the fields the signing itself fills
  if exists (select 1 from public.signing_fields f
             where f.request_id = r.id and f.signer_position = s.position and f.kind in ('text', 'checkbox', 'number', 'dropdown', 'radio') and f.prefill is null
               and f.required and f.value is null) then
    raise exception 'Fill every required field first.' using errcode = 'SG008';
  end if;
  update public.signing_fields f
  set value = case f.kind
                when 'initials' then coalesce(btrim(p_initials), (select left(string_agg(upper(left(w.part, 1)), '' order by w.n), 5)
                                      from regexp_split_to_table(btrim(p_signed_name), '\s+') with ordinality as w (part, n) where w.part <> ''))
                when 'date_signed' then coalesce(btrim(p_date_signed),
                                                 (select to_char((p_signed_at at time zone c.timezone)::date, 'FMMonth FMDD, YYYY') from public.clients c where c.id = p_client_id))
                else left(btrim(p_signed_name), 500) end,
      filled_at = p_signed_at
  where f.request_id = r.id and f.signer_position = s.position and f.kind in ('signature', 'initials', 'name', 'date_signed');
  -- the drawing, kept (C3); fix round 1 (M2): one begun for this request's contact and deal, used by no other signer
  if p_method = 'drawn' then
    update public.vault_documents d set status = 'stored', received_on = current_date
    where d.id = p_signature_document_id and d.client_id = p_client_id and d.status = 'pending' and d.class = 'contract' and d.source = 'signing'
      and d.mime = 'image/png' and d.contact_id is not distinct from r.contact_id and d.opportunity_id is not distinct from r.opportunity_id
      and not exists (select 1 from public.signing_signers y where y.signature_document_id = d.id);
    if not found then
      raise exception 'not a drawn signature begun for this link' using errcode = '22023';
    end if;
  elsif p_signature_document_id is not null then
    raise exception 'a typed signature has no drawing' using errcode = '22023';
  end if;
  v_detail := jsonb_build_object('method', p_method)
              || case when s.in_person_token_hash is not null and s.in_person_expires_at > now() and s.in_person_host is not null
                      then jsonb_build_object('in_person', true, 'host', s.in_person_host) else '{}'::jsonb end;
  select * into n from public.signing_signers x where x.request_id = s.request_id and x.position > s.position order by x.position limit 1 for update;

  if n.id is not null then
    if p_signed_document_id is not null or p_signed_sha256 is not null then
      raise exception 'the signed copy comes after the last signer' using errcode = '22023';
    end if;
    if octet_length(p_next_token_hash) is distinct from 32 then
      raise exception 'the next signer needs a link' using errcode = '22023';
    end if;
    update public.signing_signers x
    set status = 'signed', signed_name = btrim(p_signed_name), method = p_method, signed_at = p_signed_at, signature_document_id = p_signature_document_id,
        expires_at = now() + interval '90 days', in_person_token_hash = null, in_person_expires_at = null
    where x.id = s.id;
    insert into public.signing_events (client_id, signer_id, kind, at, ip, user_agent, email, detail)
    values (p_client_id, s.id, 'signed', p_signed_at, left(p_ip, 100), left(p_user_agent, 400), s.email, v_detail);
    update public.signing_signers x
    set token_hash = p_next_token_hash, expires_at = now() + make_interval(days => r.expires_in_days), status = 'sent'
    where x.id = n.id;
    perform private.signing_event(p_client_id, n.id, 'link_sent', null, null, n.email);
    update public.signing_requests x set status = 'partly_signed' where x.id = r.id;
    perform private.audit(c.agency_id, p_client_id, 'signing.signed', 'signing_request', r.id::text, null, jsonb_build_object('signer_id', s.id), null)
    from public.clients c where c.id = p_client_id;
    return;
  end if;

  if p_next_token_hash is not null then
    raise exception 'the last signer has no next signer' using errcode = '22023';
  end if;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where d.id = p_signed_document_id and d.client_id = p_client_id and d.status = 'pending' and d.class = 'contract' and d.source = 'signing'
    and d.mime = 'application/pdf';
  if not found or octet_length(p_signed_sha256) is distinct from 32 then
    raise exception 'not a signed copy begun for this link' using errcode = '22023';
  end if;
  update public.signing_signers x
  set status = 'signed', signed_name = btrim(p_signed_name), method = p_method, signed_at = p_signed_at, signature_document_id = p_signature_document_id,
      in_person_token_hash = null, in_person_expires_at = null
  where x.id = s.id;
  update public.signing_signers x set expires_at = now() + interval '90 days' where x.request_id = r.id and x.status = 'signed';
  update public.signing_requests x
  set status = 'signed', signed_document_id = p_signed_document_id, signed_sha256 = p_signed_sha256, signed_at = p_signed_at
  where x.id = r.id
  returning * into r;
  insert into public.signing_events (client_id, signer_id, kind, at, ip, user_agent, email, detail)
  values (p_client_id, s.id, 'signed', p_signed_at, left(p_ip, 100), left(p_user_agent, 400), s.email,
          v_detail || jsonb_build_object('signed_sha256', encode(p_signed_sha256, 'hex')));
  perform private.signing_timeline(r, 'signed', null);
  perform private.signing_emit(r, 'document.signed');
  perform private.signing_alert(r, left(case when s.position > 1 then 'Everyone signed "' || r.title || '".'
                                             else coalesce(s.name, s.email, 'The signer') || ' signed "' || r.title || '".' end, 300), 'signed');
  perform private.audit(c.agency_id, p_client_id, 'signing.signed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'document_id', p_signed_document_id), null)
  from public.clients c where c.id = p_client_id;
end;
$function$;
