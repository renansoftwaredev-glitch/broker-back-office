-- Automation engine Task 77, fix round 1 (review I1). EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * public.enrollment_job_preview is re-created from its body in 20261011162312_enrollment_jobs.sql (the only one) so that "already in"
--    follows the live version's re-entry rule, as the matcher (engine_match_events) applies it:
--      never     : any earlier run of this workflow holds the contact back, ended ones too (REENTRY_NEVER);
--      after_end : a live run (active, paused or failed) holds it back (the default, as in the matcher);
--      queue     : a live run, but the contact is not skipped: it starts again when that run ends (reentry_pending).
--    It also returns `reentry`, so the words the builder shows come from the same read as the count. The return type changes, so the
--    function is dropped and created again; its grants are restated.

drop function public.enrollment_job_preview(bigint, jsonb);

create function public.enrollment_job_preview(p_workflow_id bigint, p_selection jsonb)
returns table (total int, already_in int, no_marketing_sms int, no_marketing_email int, reentry text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_reentry text;
begin
  select w.client_id into v_client from public.workflows w where w.id = p_workflow_id and w.deleted_at is null;
  perform private.require_client_access(v_client);
  -- the live version's rule, with the matcher's default
  select coalesce(v.definition #>> '{settings,reentry}', 'after_end') into v_reentry
  from public.workflows w left join public.workflow_versions v on v.id = w.current_version_id
  where w.id = p_workflow_id;
  return query
  select count(*)::int,
         count(*) filter (where exists (select 1 from public.enrollments r
                                        where r.workflow_id = p_workflow_id and r.subject_type = 'contact' and r.subject_id = s.id and not r.test
                                          and (v_reentry = 'never' or r.status in ('active', 'paused', 'failed'))))::int,
         count(*) filter (where (select c.status from public.consents c
                                 where c.client_id = v_client and c.contact_id = s.id and c.channel = 'sms' and c.purpose = 'marketing'
                                 order by c.captured_at desc, c.id desc limit 1) is distinct from 'granted')::int,
         count(*) filter (where (select c.status from public.consents c
                                 where c.client_id = v_client and c.contact_id = s.id and c.channel = 'email' and c.purpose = 'marketing'
                                 order by c.captured_at desc, c.id desc limit 1) is distinct from 'granted')::int,
         v_reentry
  from private.enrollment_job_contacts(v_client, p_selection) s (id);
end;
$$;
revoke execute on function public.enrollment_job_preview(bigint, jsonb) from public, anon;
grant execute on function public.enrollment_job_preview(bigint, jsonb) to authenticated;
