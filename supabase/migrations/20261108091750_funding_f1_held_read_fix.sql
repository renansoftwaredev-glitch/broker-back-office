-- Task F1-2e fix round 1 (ruling EN684; task-f1-2e-review.md I1). 20261108083845_funding_f1_held_read.sql is untouched. One function is
-- re-created from its only body (20261107135809_funding_f1_intake.sql; no later migration re-created it) with every guard kept, the same
-- signature and grants, and one change:
--  * I1: step 1's one box, "Send me other funding options by email or phone", holds two rows, email and voice marketing, and step 2 confirms
--    each held row on its own. The preferences save covered only email marketing, so a "no" left the voice-marketing box held and step 2
--    confirmed it with a stranger's step-1 evidence. A "no" to email marketing now also writes a revoked voice-marketing row, but only while
--    a voice-marketing box is held for this link and its contact (the key step 2 and link_held_boxes use), so the portal's email question
--    never stops calls a person agreed to some other way. The newer revoked row takes the box off the held list and step 2 leaves it.
-- search_path ''; revoked from public, anon and authenticated, granted to the service role only.

-- As 20261107135809_funding_f1_intake.sql, plus I1 (the voice-marketing row, only with a "no" and a calls box held here).
create or replace function public.link_preferences_set(p_client_id bigint, p_token_hash bytea, p_email_marketing boolean, p_texts boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  x record;
begin
  if p_email_marketing is null or p_texts is null then
    raise exception 'say on or off for each' using errcode = '22023';
  end if;
  for x in select * from (values ('email', 'marketing', p_email_marketing), ('sms', 'transactional', p_texts), ('voice', 'marketing', false)) v (channel, purpose, wanted)
           where v.channel <> 'voice'
              or (not p_email_marketing
                  and exists (select 1 from private.funding_intake_held_consents h
                              where h.client_id = p_client_id and h.link_id = v_link.id and h.contact_id = v_link.contact_id
                                and h.channel = 'voice' and h.purpose = 'marketing')) loop
    if (select k.status from public.consents k
        where k.client_id = p_client_id and k.contact_id = v_link.contact_id and k.channel = x.channel and k.purpose = x.purpose
        order by k.captured_at desc, k.id desc limit 1) is distinct from (case when x.wanted then 'granted' else 'revoked' end) then
      insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
      values (p_client_id, v_link.contact_id, x.channel, x.purpose, case when x.wanted then 'granted' else 'revoked' end, 'portal', 'portal preferences, link #' || v_link.id);
    end if;
  end loop;
end;
$$;
revoke execute on function public.link_preferences_set(bigint, bytea, boolean, boolean) from public, anon, authenticated;
grant execute on function public.link_preferences_set(bigint, bytea, boolean, boolean) to service_role;
