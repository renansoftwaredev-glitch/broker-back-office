-- Funding & Credit pack Task 23, fix round 2 (re-review R7; controller ruling refining FR46). 20261010061300_submissions_fixes.sql stays
-- as committed; submission_set_status is a create or replace that keeps its security mode and search_path, with its revoke and grant
-- restated.
--  (a) Forward skips stay allowed: lenders do not always report acknowledged or underwriting.
--  (b) funded is reached only from accepted: the client's choice is on record first. Every other move to funded is 22023.
--  (c) funded is final, so funded -> declined stays refused: "declined from any sent status" means the ones that are not final.

-- As 20261010061300_submissions_fixes.sql, plus (b).
create or replace function public.submission_set_status(p_submission_id bigint, p_status text, p_decline_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_status text;
  v_chain text[] := array['submitted', 'acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'accepted', 'funded'];
begin
  select s.client_id into v_client_id from public.submissions s where s.id = p_submission_id;
  perform private.require_client_access(v_client_id);
  select s.status into v_status from public.submissions s where s.id = p_submission_id for update;
  if coalesce(p_status, '') not in ('acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'declined', 'accepted', 'funded', 'withdrawn')
     or (p_status = 'declined') <> (p_decline_code is not null)
     or coalesce(p_decline_code, 'other') not in ('credit', 'cash_flow', 'time_in_business', 'industry', 'state', 'stacking', 'incomplete', 'other') then
    raise exception 'Choose a status after sending; a decline needs its reason code.' using errcode = '22023';
  end if;
  if not coalesce(case
       when p_status = 'declined' then v_status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'accepted')
       when p_status = 'withdrawn' then v_status in ('packaged', 'submitted', 'acknowledged', 'in_underwriting', 'stips_requested')
       when p_status = 'funded' then v_status = 'accepted'
       when p_status = 'in_underwriting' and v_status = 'stips_requested' then true
       else array_position(v_chain, p_status) > array_position(v_chain, v_status)
     end, false) then
    raise exception 'A submission cannot go from % to %.', replace(v_status, '_', ' '), replace(p_status, '_', ' ') using errcode = '22023';
  end if;
  update public.submissions s
  set status = p_status, decline_code = p_decline_code,
      decided_at = case when p_status in ('offer', 'declined', 'accepted', 'funded') then coalesce(s.decided_at, now()) else s.decided_at end
  where s.id = p_submission_id;
end;
$$;

revoke execute on function public.submission_set_status(bigint, text, text) from public, anon;
grant execute on function public.submission_set_status(bigint, text, text) to authenticated;
