-- Task 102 (C138, hotfix): a customer's text shows on the contact page. handleInboundSms (Twilio's route and GoHighLevel's poll)
-- stores an inbound text in messages but wrote no activity, and the timeline reads activities, so staff never saw a reply.
--  * private.inbound_message_activity, after insert on messages for an inbound message with a contact: the contact's timeline line,
--    as message_finish writes an outbound one ({"message_id": n}, type the channel), at the time the message was stored. Every inbound
--    text is stored before it is read, so STOP, START and HELP show as they came; the timeline shows the stored body, masked by
--    redact_message (Task 5). A duplicate (provider, provider id) is refused by the insert, so it writes nothing. A text from a number no
--    contact has (contact_id null) has no timeline to show on. Outbound lines stay message_finish's and engine_finish's alone.
--    A definer, so the line is written wherever the message is (the service role today); RLS is unchanged.
--  * private.inbound_message_activities_backfill: the line of every inbound text stored before this, once (a text that has its line
--    gets no second); run below, and again changes nothing. Returns how many lines it added.

create function private.inbound_message_activity() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.activities (client_id, contact_id, type, body, created_at)
  values (new.client_id, new.contact_id, new.channel, jsonb_build_object('message_id', new.id), new.created_at);
  return null;
end;
$$;
revoke execute on function private.inbound_message_activity() from public, anon, authenticated, service_role;

create trigger inbound_message_activity after insert on public.messages
  for each row when (new.direction = 'in' and new.contact_id is not null) execute function private.inbound_message_activity();

create function private.inbound_message_activities_backfill() returns integer
language sql set search_path = ''
as $$
  with added as (
    insert into public.activities (client_id, contact_id, type, body, created_at)
    select m.client_id, m.contact_id, m.channel, jsonb_build_object('message_id', m.id), m.created_at
    from public.messages m
    where m.direction = 'in' and m.contact_id is not null
      and not exists (select 1 from public.activities a
                      where a.client_id = m.client_id and a.contact_id = m.contact_id and a.type = m.channel
                        and a.body -> 'message_id' = to_jsonb(m.id))
    order by m.id
    returning 1
  )
  select count(*)::integer from added;
$$;
revoke execute on function private.inbound_message_activities_backfill() from public, anon, authenticated, service_role;

select private.inbound_message_activities_backfill();
