-- Task F1-2f (carry C452, from F1-4's re-review N2; ruling EN710): the portal's email and text preferences save takes null as "leave it as it
-- is". Step 2 posts the preferences for the held boxes it shows, and today must also answer a question it never asked (one with no held
-- box) with the page's own record, so an opt-out made elsewhere while the page is open (the unsubscribe link, another tab, staff on the
-- consent card) can be granted again by that save. With null, nothing is written for that question; lane 2's step 2 sends null for a
-- question the applicant did not touch (its one line goes with F1-10).
--  * public.link_preferences_set re-created from its body in 20261108091750_funding_f1_held_read_fix.sql, every guard kept (the one link
--    check through private.document_link_take, a row only where the newest row in force says otherwise, source "portal", the held calls box
--    revoked with a no to other funding options), except the refusal of a null answer: a null answer writes nothing for its question, and
--    the calls box follows the email answer, so it is left as it is too. Same signature and grants.

create or replace function public.link_preferences_set(p_client_id bigint, p_token_hash bytea, p_email_marketing boolean, p_texts boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  x record;
begin
  for x in select * from (values ('email', 'marketing', p_email_marketing), ('sms', 'transactional', p_texts), ('voice', 'marketing', false)) v (channel, purpose, wanted)
           where (v.channel <> 'voice' and v.wanted is not null) -- C452: null leaves the question as it is
              or (v.channel = 'voice' and not p_email_marketing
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
