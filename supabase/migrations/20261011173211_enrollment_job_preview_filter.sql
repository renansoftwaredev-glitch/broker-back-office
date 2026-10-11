-- Automation engine Task 77, fix round 2. EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * public.enrollment_job_preview is re-created from its newest body (20261011172141_enrollment_job_preview_reentry.sql) with one more
--    column, `filtered_out`: the selected contacts the "Started from a contact" trigger's own "Only for contacts who…" filter will skip.
--    It reads the filter exactly as engine_match_events does, so the two cannot disagree:
--      * the live version's `manual` triggers whose params fit the event's match ({"workflow_id": w}); a contact starts when any of them has
--        no filter (an object), or its filter passes for the contact through public.engine_contact_matches (contacts_in_segment with
--        p_contact_id, the E1 form);
--      * a filter that cannot be read (22023, e.g. a field deleted since) passes nobody. Whether a filter reads does not depend on the
--        contact, so each is tried once, and one that raises is left out, instead of a subtransaction per contact;
--      * no manual trigger at all: nobody is counted here (enrollment_job_create refuses with WF004).
--  * A contact is counted once. The matcher checks the filter before re-entry, so under "queue" a contact that fails the filter is not
--    queued: it counts as filtered out. Under "never" and "after_end" both skip it, and it counts as already in.
--  * The return type changes, so the function is dropped and created again; its grants are restated.

drop function public.enrollment_job_preview(bigint, jsonb);

create function public.enrollment_job_preview(p_workflow_id bigint, p_selection jsonb)
returns table (total int, already_in int, filtered_out int, no_marketing_sms int, no_marketing_email int, reentry text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_reentry text;
  v_triggers jsonb;
  v_open boolean;            -- a manual trigger without a filter, or none at all: nobody is filtered out
  v_filters jsonb[] := '{}'; -- the manual triggers' filters that read
  v_filter jsonb;
begin
  select w.client_id into v_client from public.workflows w where w.id = p_workflow_id and w.deleted_at is null;
  perform private.require_client_access(v_client);
  -- the live version's rule (the matcher's default) and its manual triggers that fit a manual event of this workflow
  select coalesce(v.definition #>> '{settings,reentry}', 'after_end'),
         coalesce((select jsonb_agg(t.value) from jsonb_array_elements(v.definition -> 'triggers') t
                   where t.value ->> 'kind' = 'manual'
                     and coalesce(t.value -> 'params', '{}'::jsonb) <@ jsonb_build_object('workflow_id', p_workflow_id)), '[]'::jsonb)
    into v_reentry, v_triggers
  from public.workflows w left join public.workflow_versions v on v.id = w.current_version_id
  where w.id = p_workflow_id;
  v_open := jsonb_array_length(v_triggers) = 0
            or exists (select 1 from jsonb_array_elements(v_triggers) t where jsonb_typeof(t.value -> 'filter') is distinct from 'object');
  if not v_open then
    for v_filter in select t.value -> 'filter' from jsonb_array_elements(v_triggers) t loop
      begin
        perform public.engine_contact_matches(v_client, 0, v_filter);  -- reads the filter; contact 0 matches nobody
        v_filters := v_filters || v_filter;
      exception when invalid_parameter_value then
        null;  -- as in the matcher: a filter that no longer reads passes nobody
      end;
    end loop;
  end if;

  return query
  with s as (
    select x.id,
           exists (select 1 from public.enrollments r
                   where r.workflow_id = p_workflow_id and r.subject_type = 'contact' and r.subject_id = x.id and not r.test
                     and (v_reentry = 'never' or r.status in ('active', 'paused', 'failed'))) as is_in,
           not v_open and not exists (select 1 from unnest(v_filters) f where public.engine_contact_matches(v_client, x.id, f)) as is_out
    from private.enrollment_job_contacts(v_client, p_selection) x (id)
  )
  select count(*)::int,
         count(*) filter (where s.is_in and not (v_reentry = 'queue' and s.is_out))::int,
         count(*) filter (where s.is_out and not (s.is_in and v_reentry <> 'queue'))::int,
         count(*) filter (where (select c.status from public.consents c
                                 where c.client_id = v_client and c.contact_id = s.id and c.channel = 'sms' and c.purpose = 'marketing'
                                 order by c.captured_at desc, c.id desc limit 1) is distinct from 'granted')::int,
         count(*) filter (where (select c.status from public.consents c
                                 where c.client_id = v_client and c.contact_id = s.id and c.channel = 'email' and c.purpose = 'marketing'
                                 order by c.captured_at desc, c.id desc limit 1) is distinct from 'granted')::int,
         v_reentry
  from s;
end;
$$;
revoke execute on function public.enrollment_job_preview(bigint, jsonb) from public, anon;
grant execute on function public.enrollment_job_preview(bigint, jsonb) to authenticated;
