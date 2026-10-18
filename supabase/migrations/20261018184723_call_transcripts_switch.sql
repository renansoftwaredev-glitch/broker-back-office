-- Task R4b-3 fix round 1, Rulings EN325 and EN326: each number's switch "Write out recorded calls and voicemails". Transcription is billed
-- by Twilio to the client's own account (about $0.024 a minute [A]), so an owner or admin can turn it off per number. It is on by default,
-- except where the client's pack is hipaa (the client needs a Twilio BAA that covers Intelligence first), and it is never empty.
--  * phone_numbers.transcribe_calls boolean not null default true: existing numbers get the default now; a new number of a hipaa client
--    starts off through a definer trigger (private.phone_numbers_transcribe_default, which reads the client's pack through
--    private.pack_hipaa, the same test as ai_step_facts: the pack version's compliance_flags hold 'hipaa'); the owner turns it on through
--    number_calls_set. Members read it with the rest of the number.
--  * public.number_calls_set takes it as a trailing argument p_transcribe_calls (null: unchanged), so it is dropped and re-created from its
--    newest body (20261014131505_call_recording.sql) with no overload left; grants restated. Nothing else is re-created.

create function private.pack_hipaa(p_client_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select coalesce(p.definition -> 'compliance_flags', '[]'::jsonb) ? 'hipaa'
                   from public.clients c
                   join public.packs p on p.key = c.pack_key and p.version = c.pack_version
                   where c.id = p_client_id), false);
$$;
revoke execute on function private.pack_hipaa(bigint) from public, anon, authenticated, service_role;

alter table public.phone_numbers add column transcribe_calls boolean not null default true;
update public.phone_numbers n set transcribe_calls = false where private.pack_hipaa(n.client_id);

create function private.phone_numbers_transcribe_default() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if private.pack_hipaa(new.client_id) then
    new.transcribe_calls := false; -- EN326: a hipaa client's new number starts off
  end if;
  return new;
end;
$$;
revoke execute on function private.phone_numbers_transcribe_default() from public, anon, authenticated, service_role;
create trigger phone_numbers_transcribe_default before insert on public.phone_numbers
  for each row execute function private.phone_numbers_transcribe_default();

drop function public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text);
create function public.number_calls_set(p_client_id bigint, p_phone_number_id bigint, p_voice_on boolean, p_forward_to text[], p_ring_seconds int,
                                        p_greeting text, p_before jsonb, p_actor uuid,
                                        p_record_calls boolean default null, p_record_notice text default null,
                                        p_transcribe_calls boolean default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.phone_numbers n
  set voice_on = p_voice_on, forward_to = coalesce(p_forward_to, '{}'), ring_seconds = p_ring_seconds, voicemail_greeting = p_greeting,
      record_calls = coalesce(p_record_calls, n.record_calls), record_notice = coalesce(p_record_notice, n.record_notice),
      transcribe_calls = coalesce(p_transcribe_calls, n.transcribe_calls)
  where n.id = p_phone_number_id and n.client_id = p_client_id;
  if not found then
    raise exception 'number not found' using errcode = 'P0002';
  end if;
  if p_voice_on and p_before is not null then
    insert into private.number_voice_before (phone_number_id, before) values (p_phone_number_id, p_before) on conflict (phone_number_id) do nothing;
  elsif not p_voice_on then
    delete from private.number_voice_before b where b.phone_number_id = p_phone_number_id;
  end if;
  perform private.audit(c.agency_id, c.id, 'messaging.number_calls_set', 'phone_number', p_phone_number_id::text, null, null, p_actor)
  from public.clients c
  where c.id = p_client_id;
end;
$$;
revoke execute on function public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text, boolean) to service_role;
