-- FR-5 (merge review M-1): a document read or a strategy brief stopped because AI, or the Grants AI job, is off for the client says so, and
-- who can turn it back on, instead of "try again" (which fails again while the switch is off). The words are CODE_MESSAGES.AI001 and
-- JOB_OFF_WORDS.AI_JOB_OFF_GRANTS (src/lib/ai/activity-words.ts); tests/unit/grants/ai-limit-words.test.ts holds this file to them.
--  * public.grant_extraction_status: from 20261124100006_grants_ai_runs.sql (its newest body; no later migration re-creates it). New: a
--    failed reading with the code AI_OFF or AI_JOB_OFF_GRANTS (the extraction job's AiError) names the switch. Everything else is unchanged.
--  * grant_strategy_briefs.fail_code takes ai_off and ai_job_off (the build_brief job's choice for those codes).
--  * public.grant_brief_fail: from 20261124100207_grants_security_fixes.sql (its newest body). New: the two codes and their words.
-- Each function keeps its security setting, search_path '' and privileges.

-- ---------------------------------------------------------------- a document's reading

create or replace function public.grant_extraction_status(p_client_id bigint, p_grant_document_id bigint, p_scan_status text, p_text_status text,
                                                          p_pages int, p_facts int, p_code text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.grant_documents;
  v_label text;
  v_text text;
begin
  if p_text_status is null or p_text_status not in ('awaiting_ack', 'blocked', 'read', 'no_text', 'too_large', 'failed') then
    raise exception 'A reading ends awaiting a choice, blocked, read, no_text, too_large or failed.' using errcode = '22023';
  end if;
  select * into v_doc from public.grant_documents g where g.id = p_grant_document_id and g.client_id = p_client_id for update;
  if not found then
    return null;
  end if;
  if v_doc.text_status not in ('pending', 'awaiting_ack') then
    return v_doc.text_status;
  end if;
  if p_text_status = 'awaiting_ack' and v_doc.unscanned_ack_at is not null then
    update public.grant_documents g set scan_status = coalesce(p_scan_status, g.scan_status), text_status = 'pending'
    where g.id = p_grant_document_id;
    return 'pending'; -- someone chose already: the job reads on
  end if;

  update public.grant_documents g
  set scan_status = coalesce(p_scan_status, g.scan_status), text_status = p_text_status, pages = coalesce(p_pages, g.pages)
  where g.id = p_grant_document_id;
  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'grant_document.extract',
    'grant_document', p_grant_document_id::text, jsonb_build_object('text_status', v_doc.text_status, 'scan_status', v_doc.scan_status),
    jsonb_strip_nulls(jsonb_build_object('text_status', p_text_status, 'scan_status', coalesce(p_scan_status, v_doc.scan_status), 'pages', p_pages,
                                         'facts', p_facts, 'code', p_code)),
    null);

  v_label := private.grant_document_label(p_grant_document_id);
  v_text := case p_text_status
    when 'read' then case coalesce(p_facts, 0)
      when 0 then 'No facts were found in ' || v_label || '. Enter them by hand.'
      when 1 then '1 fact from ' || v_label || ' is ready to review'
      else p_facts || ' facts from ' || v_label || ' are ready to review' end
    when 'awaiting_ack' then v_label || ' is not scanned for malware: choose Read it anyway to read its facts'
    when 'blocked' then case when p_code = 'GR010'
      then v_label || ' was not read: your agency does not read files that have not been scanned for malware.'
      else v_label || ' was not read: it did not pass the malware check.' end
    when 'no_text' then 'No readable text in ' || v_label || '. Enter the facts by hand.'
    when 'too_large' then v_label || ' is too long to read. Enter the facts by hand.'
    else case
      when p_code = 'cap_reached'
        then 'The monthly AI limit for this client is reached: ' || v_label || ' was not read. Raise it in Sending settings, or enter the facts by hand.'
      -- FR-5 (M-1): CODE_MESSAGES.AI001 and JOB_OFF_WORDS.AI_JOB_OFF_GRANTS
      when p_code = 'AI_OFF'
        then v_label || ' was not read. AI is off for this client. An owner or admin can turn it back on in Settings, AI.'
      when p_code = 'AI_JOB_OFF_GRANTS'
        then v_label || ' was not read. The AI job "Grants" is off for this client. An owner or admin can turn it back on in Settings, AI.'
      else 'Could not read the facts of ' || v_label || ': try again or enter them by hand.' end
  end;
  perform private.grant_notify(p_client_id,
    case when p_code = 'cap_reached' then private.grant_admins(p_client_id)
         else coalesce(nullif(private.grant_workspace_audience(v_doc.workspace_id), '{}'), private.grant_admins(p_client_id)) end,
    v_text, '/clients/' || p_client_id || '/grants/customers/' || v_doc.workspace_id, 'grant_document:' || p_grant_document_id || ':extract');
  return p_text_status;
end;
$$;
revoke execute on function public.grant_extraction_status(bigint, bigint, text, text, int, int, text) from public, anon, authenticated;
grant execute on function public.grant_extraction_status(bigint, bigint, text, text, int, int, text) to service_role;

-- ---------------------------------------------------------------- a brief's failure

alter table public.grant_strategy_briefs
  drop constraint grant_strategy_briefs_fail_code_check,
  add constraint grant_strategy_briefs_fail_code_check
    check (fail_code in ('inputs_changed', 'cap_reached', 'save_refused', 'job_failed', 'ai_off', 'ai_job_off'));

create or replace function public.grant_brief_fail(p_brief_id bigint, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
begin
  if coalesce(p_code, '') not in ('inputs_changed', 'cap_reached', 'save_refused', 'job_failed', 'ai_off', 'ai_job_off') then
    raise exception 'A brief fails with inputs_changed, cap_reached, save_refused, job_failed, ai_off or ai_job_off.' using errcode = '22023';
  end if;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built can fail.' using errcode = '22023';
  end if;
  update public.grant_strategy_briefs b set status = 'failed', fail_code = p_code where b.id = v_brief.id;
  delete from public.grant_brief_build_inputs i where i.brief_id = v_brief.id; -- FR-2 L-6: the copy never outlives the build
  perform private.grant_notify(v_brief.client_id,
    array[v_brief.requested_by] || private.grant_admins(v_brief.client_id),
    'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_brief.opportunity_id)
      || ' could not be built' || case p_code
        when 'cap_reached' then '. This client account has reached its monthly AI limit. An owner or admin can raise it in Settings.'
        when 'inputs_changed' then ': the funder research or the grant''s official record changed before it started. Ask for it again.'
        -- FR-5 (M-1): CODE_MESSAGES.AI001 and JOB_OFF_WORDS.AI_JOB_OFF_GRANTS
        when 'ai_off' then '. AI is off for this client. An owner or admin can turn it back on in Settings, AI.'
        when 'ai_job_off' then '. The AI job "Grants" is off for this client. An owner or admin can turn it back on in Settings, AI.'
        else '. Ask for it again.' end,
    '/clients/' || v_brief.client_id || '/grants/applications/' || v_brief.application_id || '/strategy', 'grant_brief_failed:' || v_brief.id);
end;
$$;
revoke execute on function public.grant_brief_fail(bigint, text) from public, anon, authenticated;
grant execute on function public.grant_brief_fail(bigint, text) to service_role;
