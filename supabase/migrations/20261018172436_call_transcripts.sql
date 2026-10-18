-- Task R4b-3: a call's transcript and its three-line AI summary. Only calls with a recording or a voicemail get one (the number's recording
-- setting decides; this task records nothing new). The client's own Twilio account writes the recording out (Conversation Intelligence,
-- a Transcript of the Recording resource); its signed callback brings the text, which is stored with card numbers and SSNs removed
-- (stripSensitive), never the raw words. The summary comes from runAiStep under the AI guards; a client without one gets a code saying why.
--  * public.call_transcripts: one row per call (call_id), the client's; members read it as they read the call (no money grant: calls are not
--    money); only the service role writes it (the voice route and the transcript route, through scopedDb). It goes with its call: the
--    13-month trim (private.calls_trim) and a deleted client's purge delete the call, and the row with it (on delete cascade).
--  * status: requested (Twilio was asked; "Transcribing" until the callback), done (body holds the text, '' when nobody spoke) or failed
--    (failure holds the code). summary: three lines (wanted, agreed, next step) or null; summary_skip: the code for no summary (AI_PACK_EXCLUDED,
--    AI_CAP_REACHED, …), never both. No function is created or re-created.

create table public.call_transcripts (
  call_id bigint primary key,
  client_id bigint not null,
  -- the recording or voicemail written out, in the client's own account (Twilio's RE…); the audio is never stored here
  source_ref text not null check (source_ref ~ '^RE[0-9a-f]{32}$'),
  -- Twilio's Transcript (GT…), set once Twilio accepted the request; the callback finds the row by it
  transcript_sid text unique check (transcript_sid is null or transcript_sid ~ '^GT[0-9a-f]{32}$'),
  status text not null default 'requested' check (status in ('requested', 'done', 'failed')),
  failure text check (failure is null or failure ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  body text check (body is null or char_length(body) <= 60000),
  summary text check (summary is null or (char_length(summary) <= 900 and array_length(regexp_split_to_array(summary, E'\n'), 1) = 3)),
  summary_skip text check (summary_skip is null or summary_skip ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, call_id) references public.calls (client_id, id) on delete cascade,
  check ((status = 'done') = (body is not null)),
  check (status = 'done' or (summary is null and summary_skip is null)),
  check ((status = 'failed') = (failure is not null)),
  check (summary is null or summary_skip is null)
);
create index call_transcripts_client_id_call_id_idx on public.call_transcripts (client_id, call_id); -- the foreign key, and a client's rows
create trigger set_updated_at before update on public.call_transcripts for each row execute function private.set_updated_at();

alter table public.call_transcripts enable row level security;
revoke all on public.call_transcripts from anon, authenticated, service_role;
grant select on public.call_transcripts to authenticated;
grant select, insert, update, delete on public.call_transcripts to service_role;
create policy call_transcripts_select on public.call_transcripts for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
