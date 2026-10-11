-- Task 68 fix round 2 (EN68c). Re-creates public.engine_pick_owner from its newest body (20261011114634_assignment_rotation_fixes.sql),
-- grants restated. On every pick, in the levelling statement, whole rounds are also taken off every active row (on the step's list and
-- still reaching the client): assigned := assigned - k * weight, with k = the smallest floor(assigned / weight) among them. That moves every
-- pick key (assigned + 1) / weight and every levelling target by the same k, so who is picked does not change; it only keeps the numbers
-- small. Inactive rows are left as they are, so a person who comes back may lead the split for about one round.
-- Correction to 20261011114634's header: two versions with different share lists on one split (runs still on the old version after a share
-- edit) did not take turns calmly. Each switch levelled everyone up by about the shares' ratio, so the counters grew until they overflowed
-- (22003) within 5 to 61 picks and every later lead failed. With whole rounds taken off, the counters stay below a few rounds' worth, and
-- the people take turns by whichever list each pick runs with.
-- Since then, assignment_rotations.assigned is the position in the current round, not a lifetime total.
-- EN13: re-stamped before the merge like the other engine migrations; nothing depends on the stamp.

-- As in 20261011114634_assignment_rotation_fixes.sql, with the levelling statement also taking off whole rounds (EN68c).
create or replace function public.engine_pick_owner(p_client_id bigint, p_rotation_key text, p_users uuid[], p_weights int[]) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid;
begin
  if p_client_id is null or coalesce(p_rotation_key, '') = '' or char_length(p_rotation_key) > 200
     or coalesce(cardinality(p_users), 0) not between 1 and 20 or cardinality(p_weights) is distinct from cardinality(p_users)
     or array_position(p_users, null) is not null
     or exists (select 1 from unnest(p_weights) as w where w is null or w not between 1 and 100)
     or (select count(distinct u) from unnest(p_users) as u) <> cardinality(p_users) then
    raise exception 'Pick from 1 to 20 different people, each with a share from 1 to 100' using errcode = '22023';
  end if;

  -- one pick at a time per split; every statement below then reads the counts the pick before it committed
  perform pg_advisory_xact_lock(hashtextextended('rotation:' || p_client_id || ':' || p_rotation_key, 0));

  insert into private.assignment_rotations (client_id, rotation_key, user_id)
  select p_client_id, p_rotation_key, x.user_id
  from unnest(p_users) as x (user_id)
  where p_client_id in (select private.client_ids_of(x.user_id))
  on conflict do nothing;

  -- EN68b: everyone active is brought level with the leader j (highest assigned / weight): at least ceil(a_j * w_i / w_j) - 1, in integers
  with active as (
    select a.user_id, a.assigned, x.weight
    from unnest(p_users, p_weights) as x (user_id, weight)
    join private.assignment_rotations a on a.client_id = p_client_id and a.rotation_key = p_rotation_key and a.user_id = x.user_id
    where p_client_id in (select private.client_ids_of(x.user_id))
  ),
  leader as (
    select t.assigned::bigint as assigned, t.weight::bigint as weight from active t order by t.assigned::numeric / t.weight desc limit 1
  ),
  levelled as (
    select t.user_id, t.weight::bigint as weight, greatest(t.assigned::bigint, (l.assigned * t.weight + l.weight - 1) / l.weight - 1) as assigned
    from active t, leader l
  ),
  -- EN68c: then the whole rounds everyone active has had are taken off (the same k rounds from each), so the numbers stay small
  rounds as (
    select min(v.assigned / v.weight) as k from levelled v
  )
  update private.assignment_rotations a
  set assigned = (v.assigned - r.k * v.weight)::int
  from levelled v, rounds r
  where a.client_id = p_client_id and a.rotation_key = p_rotation_key and a.user_id = v.user_id
    and a.assigned <> v.assigned - r.k * v.weight;

  select a.user_id into v_user
  from unnest(p_users, p_weights) with ordinality as x (user_id, weight, ord)
  join private.assignment_rotations a on a.client_id = p_client_id and a.rotation_key = p_rotation_key and a.user_id = x.user_id
  where p_client_id in (select private.client_ids_of(x.user_id))
  order by (a.assigned + 1)::numeric / x.weight, x.ord
  limit 1
  for update of a;

  if v_user is not null then
    update private.assignment_rotations a set assigned = a.assigned + 1
    where a.client_id = p_client_id and a.rotation_key = p_rotation_key and a.user_id = v_user;
  end if;
  return v_user;
end;
$$;

revoke execute on function public.engine_pick_owner(bigint, text, uuid[], int[]) from public, anon, authenticated;
grant execute on function public.engine_pick_owner(bigint, text, uuid[], int[]) to service_role;
