-- Task 25, first item (ruling EN155, Task 85b N1): a repeat of one engine signing step that reaches the database (two executors racing
-- one step after a lease takeover) is told apart. signing_send_from_template raises SG013 instead of returning the request it made, so
-- the executor ends the step SIGNING_ALREADY_SENT and emails nothing: the link it just made was never stored and would not work.
-- Same signature, so create or replace; body copied from 20261013214752_signing_fields_fixes.sql (the newest), grants restated.

create or replace function public.signing_send_from_template(p_client_id bigint, p_template_id bigint, p_contact_id bigint, p_opportunity_id bigint,
  p_token_hash bytea, p_expires_at timestamptz, p_workflow_id bigint, p_engine_key text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb;
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  if p_engine_key is null or char_length(p_engine_key) not between 1 and 200 then
    raise exception 'not a step key' using errcode = '22023';
  end if;
  -- one request per step; a repeat of the step is refused with its own code (EN155 N1), never handed the request to email again
  if exists (select 1 from public.signing_requests q where q.client_id = p_client_id and q.engine_key = p_engine_key) then
    raise exception 'This step already sent the document.' using errcode = 'SG013';
  end if;
  t := private.signing_template(p_client_id, p_template_id);
  return private.signing_start(p_client_id, p_contact_id, p_opportunity_id, t ->> 'title', 'upload', (t ->> 'document_id')::bigint,
                               decode(substr(t ->> 'original_sha256', 3), 'hex'), (t ->> 'page_count')::int, p_expires_at,
                               (t ->> 'remind_every_days')::int, t -> 'roles', null, p_template_id, t -> 'fields', p_token_hash,
                               jsonb_build_object('template_id', p_template_id, 'workflow_id', p_workflow_id), p_engine_key);
end;
$$;
revoke execute on function public.signing_send_from_template(bigint, bigint, bigint, bigint, bytea, timestamptz, bigint, text) from public, anon, authenticated;
grant execute on function public.signing_send_from_template(bigint, bigint, bigint, bigint, bytea, timestamptz, bigint, text) to service_role;
