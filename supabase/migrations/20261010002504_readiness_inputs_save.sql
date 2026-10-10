-- Funding & Credit pack Task 15, fix round 1 (ruling FR38): a readiness save merges in SQL, lane by lane, in one statement, so two saves at
-- the same moment both keep their inputs. An input sent as null is cleared (jsonb_strip_nulls drops it). Security invoker: row-level
-- security decides, and the insert and update policies hold updated_by to the caller. Returns the row's id.
create function public.save_readiness_inputs(p_client_id bigint, p_contact_id bigint, p_inputs jsonb) returns bigint
language sql security invoker set search_path = ''
as $$
  insert into public.readiness_inputs as r (client_id, contact_id, inputs, updated_by)
  values (
    p_client_id,
    p_contact_id,
    jsonb_strip_nulls(jsonb_build_object('personal', coalesce(p_inputs -> 'personal', '{}'), 'business', coalesce(p_inputs -> 'business', '{}'))),
    (select auth.uid())
  )
  on conflict (client_id, contact_id) do update
    set inputs = jsonb_strip_nulls(jsonb_build_object(
          'personal', coalesce(r.inputs -> 'personal', '{}') || coalesce(p_inputs -> 'personal', '{}'),
          'business', coalesce(r.inputs -> 'business', '{}') || coalesce(p_inputs -> 'business', '{}'))),
        updated_by = excluded.updated_by
  returning r.id;
$$;

revoke execute on function public.save_readiness_inputs(bigint, bigint, jsonb) from public, anon;
grant execute on function public.save_readiness_inputs(bigint, bigint, jsonb) to authenticated;
