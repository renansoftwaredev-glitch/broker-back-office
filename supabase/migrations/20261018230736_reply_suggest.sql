-- Task R4c-1 ("Suggest reply" in the Conversations composer; docs/superpowers/specs/2026-10-16-conversations-design.md, "R4c"):
--  * messages.ai_assist: how a member's message came from a suggestion: 'suggested' (sent as written) or 'edited'; null for any other
--    message. Written with the rest of the send (the service role, as client_number and the copies are); members read it with the message.
--    The Auto-pilot unlock (R4c-2) counts these. The prompt is never stored. A new nullable column with a check reads no existing row.
--  * private.reply_suggest_hits and public.reply_suggest_take: each member's suggestions a minute (10 [A]), counted in one row per person
--    (a fixed one-minute window). reply_suggest_take is a definer the member's own session calls: it refuses a client the caller does not
--    reach (aal2) with the same 42501 as one that does not exist, then counts the caller (auth.uid()), never a user id passed in.
-- Nothing else is re-created; send_gate, call_record and health_check are untouched.

alter table public.messages add column ai_assist text constraint messages_ai_assist_check check (ai_assist in ('suggested', 'edited'));

create table private.reply_suggest_hits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  window_start timestamptz not null,
  hits int not null check (hits between 1 and 1000000)
);
revoke all on private.reply_suggest_hits from public, anon, authenticated, service_role;

-- true: the caller may ask for one more suggestion now (and it is counted); false: 10 [A] were asked for in this minute already.
create function public.reply_suggest_take(p_client_id bigint) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_hits int;
begin
  perform private.require_client_access(p_client_id);
  insert into private.reply_suggest_hits as h (user_id, window_start, hits)
  values ((select auth.uid()), now(), 1)
  on conflict (user_id) do update
    set window_start = case when h.window_start <= now() - interval '1 minute' then now() else h.window_start end,
        hits = case when h.window_start <= now() - interval '1 minute' then 1 else least(h.hits + 1, 1000000) end
  returning h.hits into v_hits;
  return v_hits <= 10; -- [A] suggestions a minute per member
end;
$$;
revoke execute on function public.reply_suggest_take(bigint) from public, anon, authenticated, service_role;
grant execute on function public.reply_suggest_take(bigint) to authenticated;
