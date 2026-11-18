-- Grant intelligence Phase 3 Task 22, fix round 2 (task-22-rereview.md N-1, N-2). 20261115002200 and 20261115002210 are unchanged; the
-- function re-created here carries its full body with only the change named, its security settings, revokes and grants.
--  * grant_profile_review_save takes a share lock on the profile before it writes the review. It conflicts with the FOR UPDATE that
--    grant_profile_item_add and grant_profile_item_remove take, so they run one after the other from the start: an add can no longer slip in
--    during an agency's first save and leave changed_at unset (N-1), and item_remove can no longer deadlock with the save's foreign-key
--    FOR KEY SHARE (N-2). A share lock is compatible with that FOR KEY SHARE and with approval's own share lock.

-- As 20261115002210; new: the share lock on the profile before the insert or update. The caller's agency's review of one version (§8.3 step
-- 2). p: removed (each { item_id, note }: a statement of this version that the agency reads, and why it is wrong; the whole list) and
-- licence_checked (each source is the funder's own document). Saving again replaces the review and clears its approval; reviewed_at is
-- clock_timestamp(), so an approval can tell a statement added or removed after the save from one before it. Any staff member. P0002 for
-- another agency's private research, GR033 for a version no longer current. Returns its id.
create or replace function public.grant_profile_review_save(p_profile_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_prof public.grant_funder_profiles := private.grant_profile_reach(p_profile_id, v_agency);
  v_removed jsonb := coalesce(p -> 'removed', '[]');
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p) k where k not in ('removed', 'licence_checked'))
     or jsonb_typeof(v_removed) <> 'array' or jsonb_typeof(coalesce(p -> 'licence_checked', 'false')) <> 'boolean'
     or exists (select 1 from jsonb_array_elements(v_removed) e
                where jsonb_typeof(e -> 'item_id') is distinct from 'number' or coalesce(char_length(btrim(e ->> 'note')), 0) not between 1 and 1000
                   or not exists (select 1 from public.grant_profile_items i
                                  where i.id = (e ->> 'item_id')::bigint and i.profile_id = v_prof.id
                                    and (i.owner_agency_id is null or i.owner_agency_id = v_agency)))
     or (select count(*) <> count(distinct e -> 'item_id') from jsonb_array_elements(v_removed) e) then
    raise exception 'A review lists the statements it removes, each with a note, and whether each source is the funder''s own document.'
      using errcode = '22023';
  end if;

  -- for share: item_add and item_remove lock the profile for update, so none of them runs while this save does (N-1, N-2)
  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for share;
  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes, licence_checked,
                                                 reviewed_by, reviewed_at)
  values (v_agency, v_prof.id, v_prof.inputs_hash,
          array(select (e ->> 'item_id')::bigint from jsonb_array_elements(v_removed) e order by 1),
          coalesce((select jsonb_object_agg(e ->> 'item_id', btrim(e ->> 'note')) from jsonb_array_elements(v_removed) e), '{}'),
          coalesce((p ->> 'licence_checked')::boolean, false), (select auth.uid()), clock_timestamp())
  on conflict (owner_agency_id, profile_id) do update
    set inputs_hash = excluded.inputs_hash, removed_item_ids = excluded.removed_item_ids, removed_notes = excluded.removed_notes,
        licence_checked = excluded.licence_checked, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at,
        approved_by = null, approved_at = null
  returning r.id into v_id;
  perform private.audit(v_agency, null, 'grant_profile_review.save', 'grant_profile_review', v_id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'opportunity_id', v_prof.opportunity_id, 'removed', jsonb_array_length(v_removed),
                       'licence_checked', coalesce((p ->> 'licence_checked')::boolean, false)), (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function public.grant_profile_review_save(bigint, jsonb) from public, anon, service_role;
grant execute on function public.grant_profile_review_save(bigint, jsonb) to authenticated;
