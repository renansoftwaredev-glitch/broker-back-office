-- Automation engine Task 28, fix round 1 (review I1). EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * public.sms_opt_in, re-created from its only body (20261013035149_sms_opt_out.sql). START gave back every kind of text the contact had
--    EVER agreed to, so a kind withdrawn before the STOP (GHL DND's ghl_import revoke, a member's revoke) came back. Now a kind comes back
--    only when the contact's latest consent for it, leaving out the rows the opt-out functions write (sms_stop, carrier_opt_out,
--    ghl_dnd), is granted: what was still agreed to when the opt-out came. Same signature; the grants are restated.

create or replace function public.sms_opt_in(p_client_id bigint, p_phone text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update private.sms_suppressions s set lifted_at = now()
  where s.client_id = p_client_id and s.phone_sha256 = private.phone_hash(p_phone) and s.lifted_at is null;
  if not found then
    return false;
  end if;
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select p_client_id, k.id, 'sms', p.purpose, 'granted', 'sms_start', 'Inbound opt-in'
  from public.contacts k
  cross join (values ('marketing'), ('transactional')) as p (purpose)
  where k.client_id = p_client_id and k.phone = p_phone
    and (select c.status from public.consents c
         where c.client_id = p_client_id and c.contact_id = k.id and c.channel = 'sms' and c.purpose = p.purpose
           and c.source is distinct from 'sms_stop' and c.source is distinct from 'carrier_opt_out' and c.source is distinct from 'ghl_dnd'
         order by c.captured_at desc, c.id desc limit 1) = 'granted';
  return true;
end;
$$;

revoke execute on function public.sms_opt_in(bigint, text) from public, anon, authenticated;
grant execute on function public.sms_opt_in(bigint, text) to service_role;
