-- Automation engine Task 92-8, C118 (Task 85a review M9; Task 84a's done email): a signed-copy email or a cancelled email the send gate
-- held (a closed day, a gate error) or the provider refused for now is tried again by the engine tick's reminders, as a held request email
-- already is. Without it, a signer whose copy email was held was never told.
--  * public.signing_held_due (service role; one of the tick's cross-client claims, ruling 53): the signers whose latest email since their
--    request ended is a hold (email_blocked, decision hold), claimed once per slot (last_reminded_at, which reminders no longer use for a
--    signer who signed or was stopped): hourly in the first day after the request ended, then daily, for 7 days [A]. A block, a sent or an
--    unknown email (never sent twice), an email still sending and a client in Deleted are never claimed. "Ended" is the request's signed_at
--    for the signed copy, the signer's voided event for the cancelled email (private.signing_stop writes one on every signer it stops; the
--    one who declined or asked for paper gets no cancelled email). Each row names the email to send again.

create function public.signing_held_due(p_limit int) returns table (client_id bigint, signer_id bigint, kind text)
language sql security definer set search_path = ''
as $$
  with due as (
    select s.id, k.kind
    from public.signing_signers s
    join public.signing_requests r on r.id = s.request_id
    join public.clients c on c.id = s.client_id
    cross join lateral (
      select case when r.status = 'signed' and s.status = 'signed' then 'signing_done'
                  when r.status in ('declined', 'voided', 'paper_requested') then 'signing_cancelled' end as kind,
             case when r.status = 'signed' then r.signed_at
                  else (select max(e.at) from public.signing_events e where e.signer_id = s.id and e.kind = 'voided') end as since) k
    cross join lateral (select e.kind, e.detail ->> 'decision' as decision from public.signing_events e
                        where e.signer_id = s.id and e.kind in ('email_sent', 'email_blocked', 'email_unknown') and e.at >= k.since
                        order by e.at desc, e.id desc limit 1) last
    where k.kind is not null and k.since > now() - interval '7 days' and c.deleted_at is null
      and last.kind = 'email_blocked' and last.decision = 'hold'
      and not exists (select 1 from private.signing_messages g join public.messages m on m.id = g.message_id
                      where g.signer_id = s.id and m.status in ('sending', 'unknown') and m.created_at >= k.since)
      and (s.last_reminded_at is null or s.last_reminded_at < k.since
           or s.last_reminded_at <= now() - case when k.since > now() - interval '1 day' then interval '1 hour' else interval '1 day' end)
    order by s.id
    limit greatest(coalesce(p_limit, 0), 0)
    for update of s skip locked
  )
  update public.signing_signers s
  set last_reminded_at = now()
  from due
  where s.id = due.id
  returning s.client_id, s.id, due.kind;
$$;
revoke execute on function public.signing_held_due(int) from public, anon, authenticated;
grant execute on function public.signing_held_due(int) to service_role;
