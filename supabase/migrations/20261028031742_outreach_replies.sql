-- Task R6d-1 (lead engine spec rev 8 R6d "Reading", "Stops and blocks"; Rulings EN426, EN463 (the R6c-4 contract) as EN468 amends it; EN428
-- C13, C29; carry C227): what the poll of the outreach mailboxes writes, and a person's label on a reply.
--  * A Gmail bounce (src/lib/outreach/replies/bounce.ts reads the DSN and its class) is recorded on the outreach send it answers (EN463 D2):
--    bounced_at = when it was read, and the send keeps its status, so it stays a send for the caps and the signals. Fix round 1 (EN468 Y2, Y3,
--    Q1): the status class decides: hard (5.1.x, 5.2.1: the address is gone or disabled) is GMAIL_BOUNCED, which suppresses the address the
--    send went to (private.email_suppressions, the gate's EMAIL_BOUNCED, for every purpose) and writes its client block through the block writer
--    (EN428 C29; source 'bounce'); rejected (5.7.x: policy, reputation, authentication: about our mail) is GMAIL_REJECTED, which writes nothing
--    else, and R6c-4's mailbox signals count it like a hard bounce (private.mailbox_signals re-created below); every other class is
--    GMAIL_BOUNCED_SOFT and blocks nothing, but 3 soft bounces of the same address within 30 days [A] make the third hard.
--  * A reply is stored as an inbound email of the lead's contact (messages: mailbox_id, reply_label, label_by; the new text only, above the
--    quoted thread) once, by Gmail's message id. It, and a bounce, are matched to the outreach send they answer, which went before them: by
--    the address, then by the Gmail thread the send went in (stored when it went: outreach_links.thread_id), else the send's own id (a first
--    email starts its thread [A]). Mail that answers no send of the mailbox is not stored.
--  * Its label (the spec's closed list, already messages.reply_label's check) acts once: stop writes the client address block
--    ('stop_reply'); spam or abuse writes it for the client and for the platform ('complaint') and pauses the mailbox (paused_kind
--    'spam_reply', in the health job's words; a standing pause keeps its reason, so a gate_stop pause is never replaced); not interested writes
--    the client address block ('not_interested': never emailed again by any run). A person's reply fires message.replied (its run ends: the
--    prospecting workflow stops on a reply); an out-of-office or automatic answer does not (EN468 Q3).
--  * A person may label a reply (outreach_reply_relabel; any member of Trifecta's own account; OB050 for anything but one of its replies),
--    audited without any address. Fix round 1 (EN468 Y4): taking spam off a reply lifts the platform block it wrote (unless another spam reply
--    asked for it), audited; its gate counts follow the label. (EN468 Y6 + Q2): an owner or admin lifts the client block a stop the stop words
--    read wrote, giving the reply its real label (outreach_stop_lift; OB051 for any other block), audited. Blocks leave only through
--    private.outreach_block_lift: the blocks' guard refuses every other update and delete. Fix round 2 (Ruling EN470 Z1, Z7): each request
--    to block keeps its own row (one per source), a lift never removes another request (the stop lift is refused, and the spam relabel keeps
--    the platform block, while another reason stands), and the board reads which replies' stop-word blocks stand (outreach_stop_blocks).
--  * Auto-pilot hands an outreach contact over before any AI call (ai_pause 'outreach'; spec "Auto-pilot never answers outreach contacts").
--  * A reconnected mailbox keeps its history cursor (sender_mailbox_connected), so replies that arrived while it could not be read are read
--    after it reconnects. Fix round 1 (review Y11): it is due at once, and sends nothing until that backlog is read (backlog_pending, which the
--    send gate holds, private.send_gate re-created below); only a new mailbox starts from Gmail's profile. Fix round 2 (EN470 Z5): the hold
--    has its own words (OB052: the mailbox is reading the mail it missed first), and an out-of-date cursor's re-read is saved page by page
--    (resync_after, resync_page) so it resumes across runs.
--  * Fix round 1 (EN468 Y1, Y5): the poll claims each mailbox it reads with a lease (overlapping worker runs never read the same mailbox); a
--    message that fails 3 polls in a row is passed over and recorded (its Gmail id and the failure's code, never its content: the cursor moves
--    past it), and a Health problem names the mailbox (private.health_check re-created below). Fix round 2 (EN470 Z6): a mailbox whose poll
--    has failed for 30 minutes [A] in a row is held from sending (OB015) until a poll succeeds; it stays readable, so it needs no reconnect.
--  * Before the merge gate (Ruling EN472): blocks carry the order they were written in (id), so outreach_blocked names a stable source (W2); a
--    hold of more than 2 hours (failed polls, or the backlog: backlog_since) is a Health problem, and the board reads why a stop-word block is
--    kept (W3).
-- Re-created from their newest bodies, grants restated: public.ai_reply_handover (20261020000632_ai_replies.sql), public.sender_mailbox_connected
-- (20261027003258_sender_mailboxes.sql), private.outreach_blocks_kept and (EN472 W2) private.outreach_blocked (20261025192817_outbound_core.sql),
-- private.mailbox_signals,
-- private.send_gate (10 arguments) and private.health_check (20261027124254_outreach_deliverability.sql). Called, not re-created:
-- private.outreach_block_write (20261025192817), private.outreach_block_write_hashed (20261027064349), private.email_canonical,
-- private.email_hash (20261013100629), public.engine_event_add (20261011050739), private.require_client_access, require_client_admin
-- (20261009064258), private.require_own_account (20261025192817), private.audit (20261009070917).

-- ---------------------------------------------------------------- columns, block sources, the handover reason

alter table private.outreach_blocks drop constraint outreach_blocks_source_check,
  add constraint outreach_blocks_source_check check (source in ('unsubscribe', 'stop_reply', 'complaint', 'manual', 'erasure', 'do_not_call', 'bounce', 'not_interested'));
-- Fix round 2 (Ruling EN470 Z1): one block per address (domain, number), scope and source, so every request to block keeps its own row (it
-- was one per address and scope, the first source's: a later request wrote nothing, and lifting the first removed it too). The writers'
-- "on conflict on constraint outreach_blocks_key do nothing" now keeps the first block of each source.
alter table private.outreach_blocks drop constraint outreach_blocks_key,
  add constraint outreach_blocks_key unique nulls not distinct (kind, value_sha256, client_id, source),
  -- EN472 W2: the order blocks were written in, so ties on created_at break the same way every time
  add column id bigint generated always as identity;

alter table public.conversations drop constraint conversations_ai_pause_check,
  add constraint conversations_ai_pause_check check (ai_pause in ('paused', 'person', 'unsure', 'checks', 'limit', 'topic', 'used_up', 'late', 'claim', 'blocked',
                                                                  'failed', 'crossed', 'cap', 'unknown', 'unsent', 'outreach'));

-- the poll's lease and failure clock; the backlog a reconnect left (fix round 1)
alter table public.sender_mailboxes
  add column poll_leased_until timestamptz,
  add column poll_failing_since timestamptz,
  add column backlog_pending boolean not null default false,
  -- fix round 2 (EN470 Z5): a re-read of the inbox and Spam after an out-of-date cursor, saved page by page so it resumes across runs: the
  -- window's start (null: none pending) and Gmail's token for its next page (null: the first)
  add column resync_after timestamptz,
  add column resync_page text check (char_length(resync_page) <= 500),
  -- EN472 W3: when the backlog hold began (null while there is none), for the Health problem of one that lasts
  add column backlog_since timestamptz;

-- EN472 W3: backlog_since follows backlog_pending, whoever writes it (the reconnect, the poll): set when the hold begins, kept while it is set
-- again, cleared when it ends
create function private.sender_mailbox_backlog_since() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.backlog_since := case when not new.backlog_pending then null
                            when tg_op = 'UPDATE' and old.backlog_pending then coalesce(old.backlog_since, now())
                            else now() end;
  return new;
end;
$$;
revoke execute on function private.sender_mailbox_backlog_since() from public, anon, authenticated, service_role;
create trigger sender_mailbox_backlog_since before insert or update of backlog_pending on public.sender_mailboxes
  for each row execute function private.sender_mailbox_backlog_since();
-- the Gmail thread the send went in, stored when it went (fix round 1, review Y13)
alter table private.outreach_links add column thread_id text check (thread_id ~ '^[A-Za-z0-9_-]{1,100}$');
create index outreach_links_thread_idx on private.outreach_links (client_id, thread_id) where thread_id is not null;

-- A message the poll could not read: its failed polls in a row, the last failure's code, and when it was passed over (no content). Private.
create table private.outreach_poll_failures (
  client_id bigint not null references public.clients (id) on delete cascade,
  mailbox_id bigint not null,
  gmail_id text not null check (gmail_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  failures smallint not null default 1 check (failures >= 1),
  reason text not null check (reason ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  first_failed_at timestamptz not null default now(),
  last_failed_at timestamptz not null default now(),
  skipped_at timestamptz,
  primary key (client_id, mailbox_id, gmail_id),
  foreign key (client_id, mailbox_id) references public.sender_mailboxes (client_id, id) on delete cascade
);
revoke all on private.outreach_poll_failures from public, anon, authenticated, service_role;

-- the replies board reads an account's replies newest first
create index messages_outreach_replies_idx on public.messages (client_id, created_at desc) where direction = 'in' and mailbox_id is not null;

-- ---------------------------------------------------------------- blocks leave only through one function (fix round 1, EN468 Y4, Y6)

-- As in 20261025192817_outbound_core.sql, except a delete that private.outreach_block_lift makes (its transaction-local mark).
create or replace function private.outreach_blocks_kept() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and current_setting('private.outreach_block_lift', true) = 'on' then
    return old;
  end if;
  raise exception 'Blocks are never changed or deleted.' using errcode = '42501';
end;
$$;
revoke execute on function private.outreach_blocks_kept() from public, anon, authenticated, service_role;

-- The one way a block leaves: an email block of this scope, client and source, by its block hash. True when one went.
create function private.outreach_block_lift(p_scope text, p_client_id bigint, p_email_sha256 bytea, p_source text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_found boolean;
begin
  perform set_config('private.outreach_block_lift', 'on', true);
  delete from private.outreach_blocks b
  where b.scope = p_scope and b.client_id is not distinct from p_client_id and b.kind = 'email' and b.value_sha256 = p_email_sha256 and b.source = p_source;
  v_found := found;
  perform set_config('private.outreach_block_lift', 'off', true);
  return v_found;
end;
$$;

-- EN472 W2: as in 20261025192817_outbound_core.sql, with a tie on created_at (one transaction writes several blocks of an address now: one
-- per source) going to the first written (the lower id), so the source it names is stable.
-- The source of a block that stops outreach to this address, domain (given, or the address's own) or number for p_client (its own blocks
-- and the platform's), or null. A number must be E.164 (22023), as the writer stores it: a number in another form is a caller's mistake,
-- never "not blocked".
create or replace function private.outreach_blocked(p_client bigint, p_email text, p_domain text, p_phone text) returns text
language plpgsql stable set search_path = ''
as $$
declare
  v_email text := private.email_canonical(p_email);
  v_domain text := regexp_replace(private.email_canonical(p_domain), '^www\.', '');
  v_phone text := btrim(p_phone);
begin
  if v_phone !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'Check a number in E.164, like +12125550100.' using errcode = '22023';
  end if;
  return (select b.source
          from private.outreach_blocks b
          where (b.client_id is null or b.client_id = p_client)
            and ((b.kind = 'email' and b.value_sha256 = private.email_hash(v_email))
              or (b.kind = 'domain' and (b.value_sha256 = private.email_hash(v_domain)
                                         or b.value_sha256 = private.email_hash(regexp_replace(substring(v_email from '@(.*)$'), '^www\.', ''))))
              or (b.kind = 'phone' and b.value_sha256 = private.phone_hash(v_phone)))
          order by b.created_at, b.id
          limit 1);
end;
$$;
revoke execute on function private.outreach_blocked(bigint, text, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the send a reply or a bounce answers

-- The newest outreach send from the mailbox that went (or may have) at or before p_at: to the contact whose address is p_address, else the one
-- in Gmail thread p_thread (the thread it went in, else its own id); null when none.
create function private.outreach_answered_send(p_client bigint, p_mailbox bigint, p_address text, p_thread text, p_at timestamptz) returns public.messages
language sql stable set search_path = ''
as $$
  select m.* from public.messages m
  left join public.contacts k on k.client_id = m.client_id and k.id = m.contact_id
  left join private.outreach_links l on l.client_id = m.client_id and l.message_id = m.id
  where m.client_id = p_client and m.mailbox_id = p_mailbox and m.purpose = 'outreach' and m.direction = 'out' and m.contact_id is not null
    and m.status in ('sent', 'delivered', 'undelivered', 'unknown') and m.created_at <= coalesce(p_at, now())
    and ((p_address is not null and private.email_canonical(k.email) = private.email_canonical(p_address))
         or (p_thread is not null and (l.thread_id = p_thread or m.provider_id = p_thread)))
  order by (p_address is not null and private.email_canonical(k.email) = private.email_canonical(p_address)) desc, m.created_at desc, m.id desc
  limit 1;
$$;

-- The address a send went to, by its block hash: its link's (written when it began), else the contact's.
create function private.outreach_send_address(p_send public.messages) returns bytea
language sql stable set search_path = ''
as $$
  select coalesce((select l.email_sha256 from private.outreach_links l where l.client_id = p_send.client_id and l.message_id = p_send.id limit 1),
                  (select private.email_hash(private.email_canonical(k.email)) from public.contacts k where k.client_id = p_send.client_id and k.id = p_send.contact_id));
$$;

-- ---------------------------------------------------------------- bounces (EN463 D2 as EN468 amends it)

-- A bounce the poll read (service role, through scopedDb): p_bounce {recipient, thread_id, class (hard, rejected or soft), received_at}.
-- Recorded on the send it answers, once; a later, stronger reading replaces a weaker one (soft < rejected < hard); true when this call
-- recorded it.
create function public.outreach_bounce_record(p_client_id bigint, p_mailbox_id bigint, p_bounce jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_send public.messages;
  v_class text := p_bounce ->> 'class';
  v_code text;
  v_hash bytea;
  c_rank constant text[] := array['GMAIL_BOUNCED_SOFT', 'GMAIL_REJECTED', 'GMAIL_BOUNCED'];
begin
  if jsonb_typeof(p_bounce) is distinct from 'object' or v_class is null or v_class not in ('hard', 'rejected', 'soft') then
    raise exception 'not a bounce' using errcode = '22023';
  end if;
  v_send := private.outreach_answered_send(p_client_id, p_mailbox_id, p_bounce ->> 'recipient', p_bounce ->> 'thread_id',
                                           (p_bounce ->> 'received_at')::timestamptz);
  if v_send.id is null then
    return false;
  end if;
  v_hash := private.outreach_send_address(v_send);
  v_code := case v_class when 'hard' then 'GMAIL_BOUNCED' when 'rejected' then 'GMAIL_REJECTED' else 'GMAIL_BOUNCED_SOFT' end;
  -- 3 soft bounces of the same address within 30 days [A]: the third is hard (EN468 Q1)
  if v_code = 'GMAIL_BOUNCED_SOFT' and v_hash is not null
     and (select count(*) from public.messages m join private.outreach_links l on l.client_id = m.client_id and l.message_id = m.id
          where m.client_id = p_client_id and m.id <> v_send.id and m.purpose = 'outreach' and l.email_sha256 = v_hash
            and m.bounce_code = 'GMAIL_BOUNCED_SOFT' and m.bounced_at > now() - interval '30 days') >= 2 then
    v_code := 'GMAIL_BOUNCED';
  end if;
  if coalesce(array_position(c_rank, v_send.bounce_code), 0) >= array_position(c_rank, v_code) then
    return false;
  end if;
  update public.messages m set bounced_at = now(), bounce_code = v_code where m.id = v_send.id;
  if v_code = 'GMAIL_BOUNCED' and v_hash is not null then
    insert into private.email_suppressions (client_id, email_sha256, source) values (p_client_id, v_hash, 'bounce') on conflict do nothing;
    perform private.outreach_block_write_hashed('client', p_client_id, v_hash, 'bounce');
  end if;
  return true;
end;
$$;

-- ---------------------------------------------------------------- replies

-- A reply the poll read (service role, through scopedDb): p_reply {provider_id, thread_id, from, subject, body, received_at}. Stored once as
-- an inbound email of the contact of the send it answers (the body is the new text only); null when it answers no send of the mailbox.
-- Answers {message_id, contact_id, label}: the stored one's, so a reply read again keeps its label.
create function public.outreach_reply_record(p_client_id bigint, p_mailbox_id bigint, p_reply jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_send public.messages;
  v_id bigint;
  v_label text;
  v_at timestamptz;
begin
  if jsonb_typeof(p_reply) is distinct from 'object' or coalesce(p_reply ->> 'provider_id', '') !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'not a reply' using errcode = '22023';
  end if;
  v_at := least(coalesce((p_reply ->> 'received_at')::timestamptz, now()), now());
  v_send := private.outreach_answered_send(p_client_id, p_mailbox_id, p_reply ->> 'from', p_reply ->> 'thread_id', v_at);
  if v_send.id is null then
    return null;
  end if;
  insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, mailbox_id, subject, body, created_at)
  values (p_client_id, v_send.contact_id, 'email', 'in', 'received', 'gmail', p_reply ->> 'provider_id', p_mailbox_id,
          left(p_reply ->> 'subject', 300), left(coalesce(p_reply ->> 'body', ''), 4000), v_at)
  on conflict (client_id, provider, provider_id) do nothing
  returning id into v_id;
  if v_id is null then
    select m.id, m.reply_label into v_id, v_label from public.messages m
    where m.client_id = p_client_id and m.provider = 'gmail' and m.provider_id = p_reply ->> 'provider_id' and m.direction = 'in' and m.mailbox_id = p_mailbox_id;
    if v_id is null then
      return null; -- that id is another row's (not this mailbox's reply): nothing is stored
    end if;
  end if;
  return jsonb_build_object('message_id', v_id, 'contact_id', v_send.contact_id, 'label', v_label);
end;
$$;

-- What a reply's label does, once (a block written stays until lifted, a standing pause keeps its reason): stop blocks the contact's address
-- for the client; spam or abuse blocks it for the client and the platform and pauses the reply's mailbox; not interested blocks it for the
-- client.
create function private.outreach_reply_effects(p_client bigint, p_message bigint, p_label text) returns void
language plpgsql set search_path = ''
as $$
declare
  v public.messages;
  v_email text;
begin
  select * into v from public.messages m where m.client_id = p_client and m.id = p_message;
  select private.email_canonical(k.email) into v_email from public.contacts k where k.client_id = p_client and k.id = v.contact_id;
  if v_email is not null and p_label in ('stop', 'spam', 'not_interested') then
    perform private.outreach_block_write('client', p_client, 'email', v_email,
                                         case p_label when 'stop' then 'stop_reply' when 'spam' then 'complaint' else 'not_interested' end);
    if p_label = 'spam' then
      perform private.outreach_block_write('platform', null, 'email', v_email, 'complaint');
    end if;
  end if;
  if p_label = 'spam' then
    -- the health job's own words for this pause (src/lib/outreach/deliverability/health.ts pauseWords)
    update public.sender_mailboxes b set paused_reason = 'A reply called our email spam.', paused_kind = 'spam_reply'
    where b.client_id = p_client and b.id = v.mailbox_id and b.paused_reason is null;
  end if;
end;
$$;

-- The poll's label for a stored reply (service role, through scopedDb): p_label from the stop words ('rule') or the model ('model'), or null
-- when neither gave one (a person labels it on the board). A reply keeps the label it has; the label's effects run (again: they hold once);
-- message.replied is queued once (by Gmail's id) unless the reply is an out-of-office or automatic answer.
create function public.outreach_reply_settle(p_client_id bigint, p_message_id bigint, p_label text, p_label_by text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v public.messages;
begin
  if (p_label is null) <> (p_label_by is null) or p_label_by not in ('rule', 'model') then
    raise exception 'a label comes with who gave it' using errcode = '22023';
  end if;
  select * into v from public.messages m where m.client_id = p_client_id and m.id = p_message_id and m.direction = 'in' and m.mailbox_id is not null for update;
  if not found then
    raise exception 'reply not found' using errcode = '42501';
  end if;
  if v.reply_label is null and p_label is not null then
    update public.messages m set reply_label = p_label, label_by = p_label_by where m.id = v.id;
    v.reply_label := p_label;
  end if;
  perform private.outreach_reply_effects(p_client_id, v.id, v.reply_label);
  if v.reply_label is null or v.reply_label not in ('out_of_office', 'auto_reply') then
    perform public.engine_event_add(p_client_id, 'message.replied', 'gmail', v.provider_id, 'contact', v.contact_id, v.contact_id, '{"match": {"channel": "email"}}'::jsonb);
  end if;
  return v.reply_label;
end;
$$;

-- A person's label for one of the account's prospecting replies (any member who reaches Trifecta's own account). Its effects run as the poll's
-- do. Taking spam off lifts the platform block it wrote, unless another reply anywhere still says spam about that address (fix round 1,
-- EN468 Y4); the client block stays. Audited with the labels and who gave the old one only.
create function public.outreach_reply_relabel(p_client_id bigint, p_message_id bigint, p_label text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.messages;
  v_hash bytea;
begin
  perform private.require_client_access(p_client_id);
  perform private.require_own_account(p_client_id);
  if p_label is null or p_label not in ('interested', 'wants_time', 'question', 'not_now', 'not_interested', 'wrong_person', 'out_of_office', 'auto_reply', 'spam', 'stop') then
    raise exception 'Choose a label.' using errcode = '22023';
  end if;
  select * into v from public.messages m where m.client_id = p_client_id and m.id = p_message_id and m.direction = 'in' and m.mailbox_id is not null for update;
  if not found then
    raise exception 'This is not one of this account''s prospecting replies.' using errcode = 'OB050';
  end if;
  update public.messages m set reply_label = p_label, label_by = 'person' where m.id = v.id;
  perform private.outreach_reply_effects(p_client_id, v.id, p_label);
  if v.reply_label = 'spam' and p_label <> 'spam' then
    select private.email_hash(private.email_canonical(k.email)) into v_hash from public.contacts k where k.client_id = p_client_id and k.id = v.contact_id;
    -- fix round 2 (EN470 Z1): and unless another platform block of the address stands (an erasure)
    if v_hash is not null
       and not exists (select 1 from public.messages r join public.contacts k on k.client_id = r.client_id and k.id = r.contact_id
                       where r.direction = 'in' and r.reply_label = 'spam' and r.id <> v.id and private.email_hash(private.email_canonical(k.email)) = v_hash)
       and not exists (select 1 from private.outreach_blocks b where b.scope = 'platform' and b.kind = 'email' and b.value_sha256 = v_hash and b.source <> 'complaint')
       and private.outreach_block_lift('platform', null, v_hash, 'complaint') then
      perform private.audit(k.agency_id, k.id, 'outreach.block_lifted', 'message', v.id::text, jsonb_build_object('scope', 'platform', 'source', 'complaint'),
                            jsonb_build_object('label', p_label), (select auth.uid()))
      from public.clients k where k.id = p_client_id;
    end if;
  end if;
  -- an automatic answer read as one queued no message.replied: a person's other label ends the sequence now (queued once by Gmail's id)
  if p_label not in ('out_of_office', 'auto_reply') then
    perform public.engine_event_add(p_client_id, 'message.replied', 'gmail', v.provider_id, 'contact', v.contact_id, v.contact_id, '{"match": {"channel": "email"}}'::jsonb);
  end if;
  perform private.audit(k.agency_id, k.id, 'outreach.reply_labelled', 'message', v.id::text, jsonb_build_object('label', v.reply_label, 'by', v.label_by),
                        jsonb_build_object('label', p_label), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- Fix round 2 (EN470 Z1, Z7): the stop words' client block for reply p_message: null when there is none to lift (the reply is not a stop the
-- stop words read, now or before a person's relabel; a person labelled it stop again; or the block is gone); while anything else asks to block
-- the address in the client, what (EN472 W3: so the board says why there is no lift): another block of it, by its source (its unsubscribe
-- link, Do not contact, a bounce, another label's, an erasure), 'link' (a used unsubscribe link), or 'reply' (another reply of it labelled
-- stop, spam or not interested); else 'open' (an owner or admin may lift it).
create function private.outreach_stop_block(p_client bigint, p_message bigint) returns text
language sql stable set search_path = ''
as $$
  select case
    when not ((m.reply_label = 'stop' and m.label_by = 'rule')
              or (m.reply_label is distinct from 'stop'
                  and exists (select 1 from public.audit_log a where a.client_id = p_client and a.action = 'outreach.reply_labelled' and a.object_type = 'message'
                              and a.object_id = m.id::text and a.before ->> 'label' = 'stop' and a.before ->> 'by' = 'rule')))
         or not exists (select 1 from private.outreach_blocks b where b.scope = 'client' and b.client_id = p_client and b.kind = 'email' and b.value_sha256 = x.hash
                        and b.source = 'stop_reply') then null
    else coalesce(
      (select b.source from private.outreach_blocks b where (b.client_id is null or b.client_id = p_client) and b.kind = 'email' and b.value_sha256 = x.hash
         and not (b.scope = 'client' and b.source = 'stop_reply') order by b.created_at, b.id limit 1),
      (select 'link' where exists (select 1 from private.outreach_links l where l.client_id = p_client and l.email_sha256 = x.hash and l.unsubscribed_at is not null)),
      (select 'reply' where exists (select 1 from public.messages r join public.contacts c on c.client_id = r.client_id and c.id = r.contact_id
                                    where r.client_id = p_client and r.direction = 'in' and r.mailbox_id is not null and r.id <> m.id
                                      and r.reply_label in ('stop', 'spam', 'not_interested') and private.email_hash(private.email_canonical(c.email)) = x.hash)),
      'open') end
  from public.messages m
  left join public.contacts k on k.client_id = m.client_id and k.id = m.contact_id
  cross join lateral (select private.email_hash(private.email_canonical(k.email)) as hash) x
  where m.client_id = p_client and m.id = p_message and m.direction = 'in' and m.mailbox_id is not null;
$$;

-- Fix round 2 (EN470 Z7): the account's replies whose stop-word block stands, relabelled or not, and whether an owner or admin may lift it now
-- (Replies shows "Blocked by the stop words" and the lift), else what keeps it (kept_by: EN472 W3, the board says why there is no lift). Any
-- member who reaches Trifecta's own account. ponytail: one check per reply of the account; a stop-block table if replies outgrow a page.
create function public.outreach_stop_blocks(p_client_id bigint) returns table (message_id bigint, liftable boolean, kept_by text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.require_own_account(p_client_id);
  return query
  select s.id, s.state = 'open', nullif(s.state, 'open')
  from (select m.id, private.outreach_stop_block(p_client_id, m.id) as state from public.messages m
        where m.client_id = p_client_id and m.direction = 'in' and m.mailbox_id is not null) s
  where s.state is not null;
end;
$$;

-- Fix round 1 (EN468 Y6 + Q2): an owner or admin lifts the client block of a stop the stop words read (the rule's label, now or before a
-- person's relabel), giving the reply its real label (not stop or spam): "Lift only if the reply was not a request to stop". Fix round 2
-- (EN470 Z1): only while nothing else asks to block the address (private.outreach_stop_block 'open'), so a lift never removes another
-- request to stop. OB051 for any other reply or block; audited.
create function public.outreach_stop_lift(p_client_id bigint, p_message_id bigint, p_label text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.messages;
  v_hash bytea;
begin
  perform private.require_client_admin(p_client_id);
  perform private.require_own_account(p_client_id);
  if p_label is null or p_label not in ('interested', 'wants_time', 'question', 'not_now', 'not_interested', 'wrong_person', 'out_of_office', 'auto_reply') then
    raise exception 'Choose what the reply really says.' using errcode = '22023';
  end if;
  select * into v from public.messages m where m.client_id = p_client_id and m.id = p_message_id and m.direction = 'in' and m.mailbox_id is not null for update;
  if not found or private.outreach_stop_block(p_client_id, v.id) is distinct from 'open' then
    raise exception 'Only a block the stop words wrote, with nothing else asking to block the address, is lifted here.' using errcode = 'OB051';
  end if;
  select private.email_hash(private.email_canonical(k.email)) into v_hash from public.contacts k where k.client_id = p_client_id and k.id = v.contact_id;
  perform private.outreach_block_lift('client', p_client_id, v_hash, 'stop_reply');
  update public.messages m set reply_label = p_label, label_by = 'person' where m.id = v.id;
  perform private.outreach_reply_effects(p_client_id, v.id, p_label);
  perform private.audit(k.agency_id, k.id, 'outreach.stop_lifted', 'message', v.id::text, jsonb_build_object('label', v.reply_label, 'by', v.label_by),
                        jsonb_build_object('label', p_label), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- ---------------------------------------------------------------- the poll's claims and failures (fix round 1, EN468 Y1, Y5)

-- The poll's list (service role): every connected, readable outreach mailbox of Trifecta's own account (never one in Deleted) not read in the
-- last 4.5 minutes and not claimed, the longest unread first, each claimed for 5 minutes [A] (the worker's run is 4), so an overlapping run
-- never reads it too. The poll's save, or its failure, lets the claim go.
create function public.outreach_poll_due(p_at timestamptz) returns table (client_id bigint, mailbox_id bigint)
language sql security definer set search_path = ''
as $$
  with due as (
    select b.id from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    where b.status = 'connected' and b.readable and c.deleted_at is null and private.is_trifecta_account(b.client_id)
      and (b.last_poll_at is null or b.last_poll_at <= p_at - interval '270 seconds')
      and (b.poll_leased_until is null or b.poll_leased_until <= p_at)
    order by b.last_poll_at nulls first, b.id
    for update of b skip locked)
  update public.sender_mailboxes b set poll_leased_until = p_at + interval '5 minutes'
  from due where b.id = due.id
  returning b.client_id, b.id;
$$;

-- One message the poll could not read (service role): one more failed poll for it; on the third in a row it is passed over (true: the cursor
-- moves past it). Its Gmail id and the failure's code only.
create function public.outreach_poll_message_failed(p_client_id bigint, p_mailbox_id bigint, p_gmail_id text, p_reason text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v private.outreach_poll_failures;
begin
  insert into private.outreach_poll_failures as f (client_id, mailbox_id, gmail_id, reason)
  values (p_client_id, p_mailbox_id, p_gmail_id, coalesce(substring(p_reason from '^[A-Z][A-Z0-9_]{1,63}$'), 'UNEXPECTED'))
  on conflict (client_id, mailbox_id, gmail_id) do update
    set failures = f.failures + case when f.skipped_at is null then 1 else 0 end,
        reason = case when f.skipped_at is null then excluded.reason else f.reason end,
        last_failed_at = case when f.skipped_at is null then now() else f.last_failed_at end
  returning * into v;
  if v.skipped_at is null and v.failures >= 3 then
    update private.outreach_poll_failures f set skipped_at = now()
    where f.client_id = p_client_id and f.mailbox_id = p_mailbox_id and f.gmail_id = p_gmail_id;
    return true;
  end if;
  return v.skipped_at is not null;
end;
$$;

-- A poll of the mailbox failed (service role): its claim is let go (the next minute tries again), and once its polls have failed for 30
-- minutes in a row [A] the mailbox is held from sending (true; the send gate's OB015) until a poll succeeds. Fix round 2 (EN470 Z6): it stays
-- readable, so the poll keeps trying and needs no reconnect after a passing fault; only Google refusing its token makes it unreadable.
create function public.outreach_poll_failed(p_client_id bigint, p_mailbox_id bigint, p_reason text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_since timestamptz;
begin
  update public.sender_mailboxes b set poll_failing_since = coalesce(b.poll_failing_since, now()), poll_leased_until = null
  where b.client_id = p_client_id and b.id = p_mailbox_id
  returning b.poll_failing_since into v_since;
  return coalesce(v_since <= now() - interval '30 minutes', false);
end;
$$;

-- The Gmail thread an outreach send went in (service role, through scopedDb), by its unsubscribe token: replies and bounces in it are its.
create function public.outreach_link_thread(p_client_id bigint, p_token text, p_thread text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p_thread, '') !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'not a thread id' using errcode = '22023';
  end if;
  update private.outreach_links l set thread_id = p_thread
  where l.client_id = p_client_id and l.token_sha256 = sha256(convert_to(coalesce(p_token, ''), 'UTF8'));
  return found;
end;
$$;

revoke execute on function private.outreach_answered_send(bigint, bigint, text, text, timestamptz), private.outreach_reply_effects(bigint, bigint, text),
  private.outreach_block_lift(text, bigint, bytea, text), private.outreach_send_address(public.messages), private.outreach_stop_block(bigint, bigint)
  from public, anon, authenticated, service_role;
revoke execute on function public.outreach_bounce_record(bigint, bigint, jsonb), public.outreach_reply_record(bigint, bigint, jsonb),
  public.outreach_reply_settle(bigint, bigint, text, text), public.outreach_reply_relabel(bigint, bigint, text), public.outreach_poll_due(timestamptz),
  public.outreach_stop_lift(bigint, bigint, text), public.outreach_poll_message_failed(bigint, bigint, text, text), public.outreach_poll_failed(bigint, bigint, text),
  public.outreach_link_thread(bigint, text, text), public.outreach_stop_blocks(bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.outreach_bounce_record(bigint, bigint, jsonb), public.outreach_reply_record(bigint, bigint, jsonb),
  public.outreach_reply_settle(bigint, bigint, text, text), public.outreach_poll_due(timestamptz), public.outreach_poll_message_failed(bigint, bigint, text, text),
  public.outreach_poll_failed(bigint, bigint, text), public.outreach_link_thread(bigint, text, text) to service_role;
grant execute on function public.outreach_reply_relabel(bigint, bigint, text), public.outreach_stop_lift(bigint, bigint, text), public.outreach_stop_blocks(bigint)
  to authenticated;

-- ---------------------------------------------------------------- the handover (re-created from 20261020000632_ai_replies.sql)

-- `p_key`: the newest text's id, so a retried handover makes no second task. The tag is added once (a contact keeps at most 50 tags, as
-- tag_add) and offered in the inbox's tag filter. Task R6d-1: reason 'outreach', a prospect from outreach (a person answers every one).
create or replace function public.ai_reply_handover(p_client_id bigint, p_conversation_id bigint, p_reason text, p_title text, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_contact bigint;
  v_owner uuid;
begin
  if p_reason is null or p_reason not in ('person', 'unsure', 'checks', 'limit', 'topic', 'used_up', 'late', 'claim', 'blocked', 'failed', 'crossed',
                                         'cap', 'unknown', 'unsent', 'outreach') then
    raise exception 'unknown handover reason' using errcode = '22023';
  end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 200 or p_key is null or p_key !~ '^[A-Za-z0-9_-]{1,40}$' then
    raise exception 'a handover needs a title and a key' using errcode = '22023';
  end if;
  select v.contact_id into v_contact from public.conversations v where v.id = p_conversation_id and v.client_id = p_client_id for update;
  if v_contact is null then
    raise exception 'conversation not found' using errcode = 'CV001';
  end if;
  update public.conversations v set ai_pause = p_reason, ai_paused_at = now() where v.id = p_conversation_id;
  update public.contacts k set tags = k.tags || 'needs_a_person'::text
  where k.id = v_contact and k.client_id = p_client_id and not 'needs_a_person' = any (k.tags) and cardinality(k.tags) < 50;
  select k.owner_user_id into v_owner from public.contacts k where k.id = v_contact;
  update public.clients c set tag_options = c.tag_options || 'needs_a_person'::text where c.id = p_client_id and not 'needs_a_person' = any (c.tag_options);
  insert into public.tasks (client_id, contact_id, title, due_at, assignee_user_id, engine_key)
  select p_client_id, v_contact, btrim(p_title), now(), x.u, 'ai-handover:' || p_conversation_id || ':' || p_key || ':' || x.u
  from (select v_owner as u where v_owner is not null
        union all
        select m.user_id from public.agency_members m join public.clients c on c.agency_id = m.agency_id
        where c.id = p_client_id and m.role = 'owner' and v_owner is null) x
  on conflict (client_id, engine_key) do nothing;
end;
$$;
revoke execute on function public.ai_reply_handover(bigint, bigint, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.ai_reply_handover(bigint, bigint, text, text, text) to service_role;

-- ---------------------------------------------------------------- a reconnect keeps the cursor (re-created from 20261027003258_sender_mailboxes.sql)

-- The callback read the mailbox once: connected and readable, as the signed-in address (on the mailbox's own domain; a connected mailbox
-- reconnects as its own address only), with the history cursor and who connected it; then its refresh token into Vault as
-- mbx_<client>_<id> (created, or replaced on a reconnect; one writer per name). One transaction: a refused connect (another domain, another
-- address, an address already a mailbox: 23505) leaves no token behind (fix round 1, EN456 M1). Task R6d-1: a mailbox that had a cursor keeps
-- it, so the poll reads what arrived while it could not be read; a first connect starts at Gmail's profile cursor. Fix round 1 (review Y11): a
-- reconnect that keeps a cursor is due at once (last_poll_at null) and sends nothing until that backlog is read (backlog_pending); its
-- failure clock and claim start again.
create or replace function public.sender_mailbox_connected(p_client_id bigint, p_mailbox_id bigint, p_address text, p_history_id text, p_user uuid, p_secret text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_address text := lower(btrim(p_address));
  v_box public.sender_mailboxes;
  v_domain text;
  v_name text := 'mbx_' || p_client_id || '_' || p_mailbox_id;
  v_id uuid;
begin
  select * into v_box from public.sender_mailboxes m where m.client_id = p_client_id and m.id = p_mailbox_id for update;
  if not found then
    raise exception 'mailbox not found' using errcode = '42501';
  end if;
  if p_secret is null or btrim(p_secret) = '' then
    raise exception 'secret is empty' using errcode = '22023';
  end if;
  select d.domain into v_domain from public.sender_domains d where d.client_id = p_client_id and d.id = v_box.domain_id;
  if v_address is null or split_part(v_address, '@', 2) is distinct from v_domain or v_address !~ '^[^@\s]+@[^@\s]+$' then
    raise exception 'The mailbox is on another domain.' using errcode = '22023';
  end if;
  if v_box.address is not null and v_box.address <> v_address then
    raise exception 'The mailbox reconnects as its own address only.' using errcode = '22023';
  end if;
  update public.sender_mailboxes m
  set address = v_address, status = 'connected', readable = true, history_id = coalesce(m.history_id, p_history_id),
      last_poll_at = case when m.history_id is null then now() end, backlog_pending = m.history_id is not null,
      poll_failing_since = null, poll_leased_until = null,
      connected_by = coalesce(p_user, m.connected_by), connected_at = coalesce(m.connected_at, now())
  where m.client_id = p_client_id and m.id = p_mailbox_id;
  perform pg_advisory_xact_lock(hashtextextended('sender_mailbox_secret:' || v_name, 0));
  select s.id into v_id from vault.secrets s where s.name = v_name;
  if v_id is null then
    perform vault.create_secret(p_secret, v_name, 'Outreach mailbox token');
  else
    perform vault.update_secret(v_id, p_secret);
  end if;
end;
$$;
revoke execute on function public.sender_mailbox_connected(bigint, bigint, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.sender_mailbox_connected(bigint, bigint, text, text, uuid, text) to service_role;

-- ---------------------------------------------------------------- re-created from 20261027124254_outreach_deliverability.sql (fix round 1)

-- As in 20261027124254, with a rejection (bounce_code *_REJECTED: a 5.7.x policy or reputation block of our mail) counted like a hard bounce
-- (EN468 Y3).
create or replace function private.mailbox_signals(p_box public.sender_mailboxes, p_at timestamptz) returns jsonb
language sql stable set search_path = ''
as $$
  with went as (
    select m.id, m.contact_id, m.created_at, coalesce(m.bounce_code ~ '(_BOUNCED|_REJECTED)$', false) as bounced, row_number() over (order by m.created_at desc, m.id desc) as n
    from public.messages m
    where m.client_id = p_box.client_id and m.mailbox_id = p_box.id and m.purpose = 'outreach' and m.direction = 'out'
      and m.created_at <= p_at and m.created_at > coalesce(p_box.resumed_at, '-infinity')
      and m.status in ('sent', 'delivered', 'undelivered', 'unknown')
  ),
  win as (select min(w.created_at) filter (where w.n <= 100) as since100, min(w.created_at) filter (where w.n <= 150) as since150 from went w),
  inbound as (
    select r.contact_id, r.reply_label, r.created_at from public.messages r
    where r.client_id = p_box.client_id and r.mailbox_id = p_box.id and r.direction = 'in'
      and r.created_at <= p_at and r.created_at > coalesce(p_box.resumed_at, '-infinity')
  )
  select jsonb_build_object(
    'sends', (select count(*) from went),
    'bounces', (select count(*) from went w where w.n <= 50 and w.bounced),
    'stops', (select count(distinct s.contact_id) from (
                select w.contact_id from went w join private.outreach_links k on k.client_id = p_box.client_id and k.message_id = w.id
                where w.n <= 100 and k.unsubscribed_at <= p_at
                union all
                select i.contact_id from inbound i, win where i.reply_label = 'stop' and i.created_at >= win.since100
                  and i.contact_id in (select w.contact_id from went w where w.n <= 100)) s),
    'spam_replies', (select count(*) from inbound i where i.reply_label = 'spam'),
    'sends150', (select count(*) from went w where w.n <= 150),
    'replies150', (select count(*) from inbound i, win where i.created_at >= win.since150),
    'seed', (select jsonb_build_object('sent_at', s.sent_at, 'spam', s.spam, 'major_spam', s.major_spam, 'passed', s.passed) from public.seed_tests s
             where s.client_id = p_box.client_id and s.mailbox_id = p_box.id and s.sent_at <= p_at and s.sent_at > coalesce(p_box.resumed_at, '-infinity')
             order by s.sent_at desc, s.id desc limit 1),
    'spam_rate', (select e.rate from public.postmaster_entries e
                  where e.client_id = p_box.client_id and e.domain_id = p_box.domain_id and e.week_start >= (p_at at time zone 'UTC')::date - 14
                    and e.updated_at <= p_at and e.updated_at > coalesce(p_box.resumed_at, '-infinity')
                  order by e.week_start desc limit 1),
    'google_warning', exists (select 1 from public.sender_mailboxes g where g.client_id = p_box.client_id and g.google_warning_at <= p_at
                              and g.google_warning_at > coalesce(p_box.resumed_at, '-infinity')),
    'dns_failing', exists (select 1 from public.sender_domains d where d.client_id = p_box.client_id and d.id = p_box.domain_id and d.status = 'failing'));
$$;
revoke execute on function private.mailbox_signals(public.sender_mailboxes, timestamptz) from public, anon, authenticated, service_role;

-- As in 20261027124254 (fix round 3), with step 6 holding a mailbox whose poll has failed for 30 minutes (OB015) or whose missed mail the
-- poll has not read yet (OB052).
create or replace function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                  p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz, p_outreach jsonb) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  c_modes constant text[] := array['off', 'by_hand', 'automatic'];
  v_sms boolean := p_channel = 'sms';
  v_s public.messaging_settings;
  v_phone text;
  v_email text;
  v_zone text;
  v_first boolean;
  v_consent text;
  v_until timestamptz;
  v_marketing int;
  v_marketing_oldest timestamptz;
  v_texts int;
  v_texts_oldest timestamptz;
  v_chase_oldest timestamptz;
  v_check public.outreach_checks;
  v_lead public.outbound_leads;
  v_run public.outbound_runs;
  v_box public.sender_mailboxes;
  v_domain public.sender_domains;
  v_site text;
  v_mode text;
  v_day timestamptz;
  v_prefix text;
  v_suffix text;
  v_rest text;
  v_at int;
  v_link text;
  v_read text;
begin
  if p_client_id is null or p_contact_id is null or p_at is null or p_channel is null or p_channel not in ('sms', 'email', 'voice')
     or p_purpose is null or p_purpose not in ('marketing', 'transactional', 'outreach') then
    raise exception 'not a customer message' using errcode = '22023';
  end if;
  select k.phone, k.timezone, k.email into strict v_phone, v_zone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id;
  select * into v_s from public.messaging_settings m where m.client_id = p_client_id;

  -- ---------------------------------------------------------------- Task R6c-3: the outreach branch, in the spec's order
  if p_purpose = 'outreach' then
    if p_channel <> 'email' or jsonb_typeof(p_outreach) is distinct from 'object' then
      raise exception 'outreach is an email with its check and mailbox' using errcode = '22023'; -- a gate error: held, then blocked
    end if;
    select * into v_check from public.outreach_checks c where c.client_id = p_client_id and c.id = (p_outreach ->> 'check_id')::bigint;
    select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v_check.lead_id;
    select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = v_lead.run_id;
    select * into v_box from public.sender_mailboxes b where b.client_id = p_client_id and b.id = (p_outreach ->> 'mailbox_id')::bigint;
    select * into v_domain from public.sender_domains d where d.client_id = p_client_id and d.id = v_box.domain_id;
    select k.domain into v_site from public.companies k where k.client_id = p_client_id and k.id = v_lead.company_id;
    -- 1 holds: Stop all (EN428 C7), then the counsel holds
    if coalesce(v_s.outreach_stopped, false) then
      return private.gate_result('hold', 'OUTREACH_STOPPED', p_at + interval '1 hour', null, false);
    end if;
    if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(v_run.workflow_id), false) then
      return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', false);
    end if;
    -- 2 Do not disturb for email
    if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = 'email') then
      return private.gate_result('block', 'DND', null, 'none', false);
    end if;
    -- 3 a revoked email consent, of either purpose (its newest row); no consent row at all does not block outreach
    if exists (select 1 from (select distinct on (c.purpose) c.status from public.consents c
                              where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = 'email'
                              order by c.purpose, c.captured_at desc, c.id desc) n
               where n.status = 'revoked') then
      return private.gate_result('block', 'OPTED_OUT', null, 'none', false);
    end if;
    -- 4 an address to send to, its bounces, and the outreach blocks (address, its domain; the client's and the platform's)
    if v_email is null then
      return private.gate_result('block', 'NO_EMAIL', null, 'task', false);
    end if;
    if exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
      return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', false);
    end if;
    -- (fix round 1, EN457 M2: and the business's own website domain, "Do not contact this business")
    if private.outreach_blocked(p_client_id, v_email, v_site, null) is not null then
      return private.gate_result('block', 'OUTREACH_BLOCKED', null, 'none', false);
    end if;
    -- Task R6c-4 fix round 3 (EN466 P1): a lead's first email waits while its address source is stopped (released before the stop or
    -- not): a hold that retries, so C226 ends it after 5 business days unless an owner or admin lifts the stop first
    if exists (select 1 from public.outreach_source_stops s where s.client_id = p_client_id
               and s.address_source = coalesce(v_lead.address_source, 'unknown') and s.lifted_at is null)
       and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = p_contact_id and m.purpose = 'outreach'
                       and m.direction = 'out' and m.status = any (c_counted)) then
      return private.gate_result('hold', 'OB049', p_at + interval '1 hour', null, false);
    end if;
    -- 5 the mode: the account's is a ceiling over the run's (Screen decision 6); by hand, the person who pressed Send for this email
    v_mode := c_modes[least(coalesce(array_position(c_modes, v_s.outreach_email_mode), 2), coalesce(array_position(c_modes, v_run.email_mode), 1))];
    if v_mode = 'off' then
      return private.gate_result('hold', 'OB015', p_at + interval '1 day', null, false);
    end if;
    if v_mode = 'by_hand' and (v_check.sent_by is null or (p_outreach ->> 'user_id') is distinct from v_check.sent_by::text) then
      return private.gate_result('hold', 'WAITING_FOR_SEND', p_at + interval '1 day', null, false);
    end if;
    -- 6 a mailbox the app can read (OB015), not paused (OB011, EN428 C32); R6d-1 fix round 2 (EN470 Z6): and whose poll has not failed for
    -- the last 30 minutes (OB015); (Z5, fix round 1's review Y11) once the poll read the mail it missed (a reconnect's or an out-of-date
    -- cursor's: OB052)
    if v_box.id is null or v_box.status <> 'connected' or not v_box.readable or v_box.poll_failing_since <= p_at - interval '30 minutes' then
      return private.gate_result('hold', 'OB015', p_at + interval '1 hour', null, false);
    end if;
    if v_box.backlog_pending then
      return private.gate_result('hold', 'OB052', p_at + interval '1 hour', null, false);
    end if;
    if v_box.paused_reason is not null then -- fix round 1 (EN457 M3): with the pause's reason
      return private.gate_result('hold', 'OB011', p_at + interval '1 hour', null, false) || jsonb_build_object('detail', jsonb_build_object('reason', v_box.paused_reason));
    end if;
    -- 7 closed days, then the window in the lead's zone (the account's when the contact has none)
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, false);
    end if;
    v_until := private.outreach_window_opens(p_at, coalesce(v_zone, (select c.timezone from public.clients c where c.id = p_client_id)));
    if v_until is not null then
      return private.gate_result('hold', 'OUTREACH_WINDOW', v_until, null, false);
    end if;
    -- 8 the three caps, under the lock
    v_day := private.outreach_day(p_client_id, p_at);
    if not public.sender_mailbox_take(v_box.id, p_at) then
      return private.gate_result('hold', 'OUTREACH_CAP', v_day + interval '1 day', null, false);
    end if;
    -- 9 the content: one recipient; no same-day duplicate from this mailbox; the sender the draft was written for (C225); the exact footer
    -- with this message's token (C217); no "Re:" on a first message
    if coalesce((p_outreach ->> 'extra')::boolean, true) or v_email ~ '[,;<>[:space:]]' then
      return private.gate_result('block', 'OUTREACH_RECIPIENTS', null, 'task', false);
    end if;
    if exists (select 1 from public.messages m
               where m.client_id = p_client_id and m.mailbox_id = v_box.id and m.purpose = 'outreach' and m.direction = 'out'
                 and m.status = any (c_counted) and m.content_sha256 = v_check.content_sha256 and m.created_at >= v_day) then
      return private.gate_result('hold', 'OUTREACH_DUPLICATE', v_day + interval '1 day', null, false);
    end if;
    if v_box.person_id is distinct from v_check.sender_id
       or exists (select 1 from jsonb_path_query(v_check.structure, '$.**.slots[*] ? (@.name == "sender_first_name")') s
                  where s ->> 'value' is distinct from v_box.first_name) then
      return private.gate_result('block', 'OB029', null, 'task', false);
    end if;
    -- the footer, exactly (spec "Footer"; EN424): the mailbox's person, the check's company_name, the account's postal address, the lead's
    -- site, the day we read it (fix round 1, EN457 M1: the newest site-read finding of the lead's company, its day in New York as the fact
    -- sheet dates it, written as the renderer writes it), and this message's own link: on u.<domain> once that alias answered, else on the
    -- app's own origin (EN457 M1)
    -- ponytail: the site checks are src/lib/business-audit/checks.ts LIGHT_CHECKS, copied (the integration send test fails if they part)
    select to_char((max(f.measured_at) at time zone 'America/New_York')::date, 'Mon FMDD, YYYY') into v_read
    from private.business_audit_findings_v2(p_client_id, v_lead.company_id) f
    where not f.stale and f.check_key = any (array['speed', 'search', 'booking', 'tools', 'offers', 'basics', 'industry']);
    v_prefix := v_box.first_name || ' ' || v_box.last_name || ', ' || v_check.company_name || ', ' || v_s.postal_address
                || '. This is a sales email from ' || v_check.company_name || '. Why you got it: we looked at ' || v_site || ' on ';
    v_suffix := '. Not interested? Reply "stop" or use this link and we will not email you again: ';
    v_rest := substr(p_outreach ->> 'footer', char_length(v_prefix) + 1);
    v_at := coalesce(strpos(v_rest, v_suffix), 0);
    v_link := case when v_at > 0 then substr(v_rest, v_at + char_length(v_suffix)) end;
    if v_prefix is null or left(p_outreach ->> 'footer', char_length(v_prefix)) is distinct from v_prefix or v_at = 0
       or left(v_rest, v_at - 1) is distinct from v_read
       or coalesce(p_outreach ->> 'token', '') !~ '^[A-Za-z0-9_-]{43}$'
       or v_link is distinct from ((case when v_domain.links_aligned_at is not null then 'https://u.' || v_domain.domain
                                         else (select ps.app_origin from private.platform_settings ps) end) || '/u/' || (p_outreach ->> 'token') || '.') then
      return private.gate_result('block', 'OUTREACH_FOOTER', null, 'task', false);
    end if;
    if (p_outreach ->> 'subject') ~* '^\s*(re|fwd?)\s*:'
       and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = p_contact_id and m.purpose = 'outreach'
                                                         and m.direction = 'out' and m.status = any (c_counted)) then
      return private.gate_result('block', 'OUTREACH_RE_FIRST', null, 'task', false);
    end if;
    -- 10 the sending name (EN424)
    if private.outreach_name_restricted(v_check.company_name) then
      return private.gate_result('block', 'OB020', null, 'task', false);
    end if;
    return private.gate_result('send', null, null, null, false);
  end if;

  -- EN189: only a text that went counts as the first one (sent, delivered, demo); one stuck in sending or unknown does not cost the next
  -- text its business name and STOP line. The caps below still count c_counted.
  v_first := not exists (select 1 from public.messages m
                         where m.client_id = p_client_id and m.contact_id = p_contact_id and m.channel = 'sms' and m.direction = 'out'
                           and m.status in ('sent', 'delivered', 'demo'));

  -- 1 (Task 93, EN179: a transactional text in a workflow that only a missed call starts is the missed-call reply and passes; every gate
  -- below still applies to it. Task R4b-1: After a call (call.outcome) is no call trigger here: its texts meet the gates below as any other)
  if v_sms and not (p_purpose = 'transactional' and exists (select 1 from public.workflows w
                                                             where w.id = p_workflow_id and w.client_id = p_client_id
                                                               and cardinality(w.trigger_kinds) > 0 and w.trigger_kinds <@ array['call.missed']))
     and (exists (select 1 from public.workflows w, unnest(w.trigger_kinds) t (kind)
                        where w.id = p_workflow_id and w.client_id = p_client_id and t.kind like 'call.%' and t.kind <> 'call.outcome')
                or exists (select 1 from public.enrollments r
                           where r.client_id = p_client_id and r.workflow_id = p_workflow_id and r.contact_id = p_contact_id and r.from_call
                             and r.status in ('active', 'paused', 'failed'))) then
    return private.gate_result('block', 'TEXT_BACK_BLOCKED', null, 'task', v_first);
  end if;
  -- 2
  if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(p_workflow_id), false) then
    return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', v_first);
  end if;
  -- 2b Do not disturb (Task 28b): the contact's switch for this channel blocks every customer message on it; consents stay as they are
  if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = p_channel) then
    return private.gate_result('block', 'DND', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  -- 2a
  if v_sms and private.status_only_sms(p_client_id) then
    if v_s.sms_provider is distinct from 'ghl' then
      return private.gate_result('block', 'SMS_PROVIDER_NOT_ALLOWED', null, 'email', v_first);
    end if;
    if p_purpose <> 'transactional' or p_content_class is null or p_content_class not in ('status', 'document', 'stip', 'appointment') then
      return private.gate_result('block', 'SMS_CONTENT_CLASS', null, 'email', v_first);
    end if;
    if not exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id) then
      return private.gate_result('block', 'SMS_NOT_A_CLIENT', null, 'email', v_first);
    end if;
  end if;
  -- 3 (Ruling EN311: the missed-call reply's consent never counts for a workflow After a call; the exception is one reply)
  select c.status into v_consent
  from public.consents c
  where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = p_channel and c.purpose = p_purpose
    and not (coalesce(c.source, '') = 'missed_call' and exists (select 1 from public.workflows w
                                                   where w.id = p_workflow_id and w.client_id = p_client_id and 'call.outcome' = any (w.trigger_kinds)))
  order by c.captured_at desc, c.id desc
  limit 1;
  if v_consent = 'revoked' then
    return private.gate_result('block', 'OPTED_OUT', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  if v_consent is null and (v_sms or p_purpose = 'marketing') then
    return private.gate_result('block', 'NO_CONSENT', null, case when v_sms then 'email' else 'task' end, v_first);
  end if;
  -- 4 (a text needs a number to check)
  if v_sms and v_phone is null then
    return private.gate_result('block', 'NO_PHONE', null, 'email', v_first);
  end if;
  if v_sms and exists (select 1 from private.sms_suppressions x
                       where x.client_id = p_client_id and x.phone_sha256 = private.phone_hash(v_phone) and x.lifted_at is null) then
    return private.gate_result('block', 'OPTED_OUT', null, 'email', v_first);
  end if;
  -- 4b (Task 58, EN139) an address that bounced for good: no email to it from this client until the contact's address changes
  if p_channel = 'email' and v_email is not null and exists (select 1 from private.email_suppressions x
                                                   where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
    return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', v_first);
  end if;
  -- 5
  if v_sms and not coalesce(v_s.a2p_status = 'approved' and v_s.a2p_provider = v_s.sms_provider, false) then
    return private.gate_result('block', 'A2P_NOT_APPROVED', null, 'email', v_first);
  end if;
  -- 6
  if not coalesce(p_send_anyway, false) then
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, v_first);
    end if;
  end if;
  if v_sms then
    v_until := private.quiet_until(v_zone, v_phone, p_at, v_s);
    if v_until is not null then
      return private.gate_result('hold', 'QUIET_HOURS', v_until, null, v_first);
    end if;
  end if;
  -- 7
  if v_sms or p_kind = 'chase' then
    select count(*) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           min(m.created_at) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           count(*) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.kind = 'chase')
    into v_marketing, v_marketing_oldest, v_texts, v_texts_oldest, v_chase_oldest
    from public.messages m
    where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.status = any (c_counted)
      and m.created_at > p_at - interval '24 hours';
    -- a cap of 0 with nothing counted holds a day at a time
    if v_sms and p_purpose = 'marketing' and v_marketing >= v_s.marketing_sms_per_day then
      return private.gate_result('hold', 'CAP_MARKETING', coalesce(v_marketing_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if v_sms and v_texts >= v_s.sms_per_day then
      return private.gate_result('hold', 'CAP_SMS', coalesce(v_texts_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if p_kind = 'chase' and v_chase_oldest is not null then
      return private.gate_result('hold', 'CAP_CHASE', v_chase_oldest + interval '24 hours', null, v_first);
    end if;
  end if;
  return private.gate_result('send', null, null, null, v_first);
exception
  when sqlstate 'ZN001' then
    return private.gate_result('hold', 'ZONE_NEEDED', p_at + interval '24 hours', 'task', v_first);
  when others then
    return private.gate_result('hold', 'GATE_ERROR', coalesce(p_at, now()) + interval '15 minutes', null, v_first);
end;
$$;
revoke execute on function private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz, jsonb) from public, anon, authenticated, service_role;

-- As in 20261027124254, with the outreach_skipped problem and (EN472 W3) the outreach_held problem.
create or replace function private.health_check() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_found record;
  v_id bigint;
  v_alerted timestamptz;
  v_keys text[] := '{}';
  v_to record;
  v_bulk text;
begin
  perform pg_advisory_xact_lock(hashtextextended('health_check', 0));
  -- C165: the first check that sees a job notes when; a job that is gone loses its row
  insert into private.cron_jobs_seen (jobid) select j.jobid from cron.job j on conflict (jobid) do nothing;
  delete from private.cron_jobs_seen s where not exists (select 1 from cron.job j where j.jobid = s.jobid);
  -- review N3: a client's streak outlives nothing: once the client is gone or its Twilio, Resend or Authorize.net connection was removed,
  -- the row goes (and with it any problem it held, resolved below)
  delete from private.webhook_health w
  where w.provider in ('twilio', 'resend', 'authorize_net') and w.account <> 'app'
    and not exists (select 1 from public.connections c where c.client_id::text = w.account and c.provider = w.provider);
  -- Task R5b-2: the booking page's counters live 8 days (the Booking spike's window)
  delete from private.booking_hits h where h.at < now() - interval '8 days';
  -- fix round 1 (m7): a partial lead that never booked loses its mark and its task after 30 days [A]; fix round 2 (RI1): silent
  -- (engine.bulk), so no tag_removed or task.completed starts a workflow for a person who never booked
  v_bulk := current_setting('engine.bulk', true);
  perform set_config('engine.bulk', 'on', true);
  update public.tasks t set done_at = now()
  from private.booking_leads l where l.at < now() - interval '30 days' and t.id = l.task_id and t.done_at is null;
  update public.contacts k set tags = array_remove(k.tags, 'Started a booking')
  from private.booking_leads l
  where l.at < now() - interval '30 days' and l.made_contact and k.id = l.contact_id and 'Started a booking' = any (k.tags)
    and not exists (select 1 from private.booking_leads n where n.contact_id = l.contact_id and n.at >= now() - interval '30 days');
  delete from private.booking_leads l where l.at < now() - interval '30 days';
  perform set_config('engine.bulk', coalesce(v_bulk, ''), true);
  for v_found in
    with jobs as (
      select j.jobname, j.schedule, private.cron_interval(j.schedule) as every,
             (select d.status from cron.job_run_details d where d.jobid = j.jobid and d.status in ('succeeded', 'failed')
              order by d.start_time desc limit 1) as last_status,
             (select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid) as last_start,
             (select s.first_seen from private.cron_jobs_seen s where s.jobid = j.jobid) as first_seen
      from cron.job j
      where j.active and j.jobname <> 'health-check'
    ),
    -- a job with no run in pg_cron's history (kept 7 days) is late only once the health check itself has been running that long, and
    -- (C165) the job itself was first seen that long ago, so a job scheduled minutes ago is not late before its first run
    watching as (
      select min(d.start_time) as since from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = 'health-check'
    ),
    -- Task R5b-2: each calendar's booking page, bookings and partial leads, in the last day and the 7 days before
    page as (
      select x.calendar_id, count(*) filter (where x.at > now() - interval '1 day') as today,
             count(*) filter (where x.at <= now() - interval '1 day') as week
      from (select a.calendar_id, a.created_at as at from public.appointments a
            where a.booked_via = 'booking_page' and a.calendar_id is not null and a.created_at > now() - interval '8 days'
            union all
            select h.calendar_id, h.at from private.booking_hits h where h.kind = 'lead' and h.at > now() - interval '8 days') x
      group by x.calendar_id
    )
    select 'cron_failed:' || jobs.jobname as key,
           format('The scheduled job %s failed the last time it ran.', jobs.jobname) as words,
           'Read its error in Supabase (SQL editor, the query in docs/go-live.md section 11, step (b)) and fix what it names. ' ||
           'This clears by itself after the job next succeeds.' as todo
    from jobs where jobs.last_status = 'failed'
    union all
    select 'cron_late:' || jobs.jobname,
           format('The scheduled job %s has not run for more than twice its schedule (%s).', jobs.jobname, jobs.schedule),
           'In Supabase, SQL editor, check the job is listed and active (docs/go-live.md section 11, step (b)). If every job is late, ' ||
           'pg_cron has stopped: restart the project (Settings, General, Restart project) and ask for help if it stays late.'
    from jobs, watching
    where jobs.every is not null and coalesce(jobs.last_start, watching.since) < now() - 2 * jobs.every
      and coalesce(jobs.last_start, jobs.first_seen) < now() - 2 * jobs.every
    union all
    select 'webhook_failing:' || w.provider || '.' || w.account,
           case
             when w.account = 'app' then format('%s webhooks failed inside the app %s times in a row.',
                                                case w.provider when 'authorize_net' then 'Authorize.net' else initcap(w.provider) end, w.failures_in_row)
             when w.provider = 'stripe' then format('Stripe webhooks for %s failed their signature check %s times in a row.',
                                                    case w.account when 'connect' then 'connected accounts' else 'Trifecta''s own account' end, w.failures_in_row)
             else format('%s webhooks for %s failed their signature check %s times in a row.',
                         case w.provider when 'authorize_net' then 'Authorize.net' else initcap(w.provider) end,
                         coalesce((select left(c.name, 80) from public.clients c where c.id::text = w.account), 'a client'), w.failures_in_row)
           end,
           case
             when w.account = 'app' then 'Read Errors below for this provider''s webhook address and fix what fails. This clears after one delivery goes through.'
             when w.provider = 'stripe' then
               'In Stripe, Developers, Webhooks, open this destination. If its recent deliveries failed, its signing secret does not match ' ||
               'STRIPE_WEBHOOK_SECRET (Trifecta''s account) or STRIPE_CONNECT_WEBHOOK_SECRET (connected accounts) in Vercel: copy it again ' ||
               '(docs/go-live.md section 11, step (d)) and redeploy. If Stripe shows them delivered, these posts did not come from Stripe: nothing to do.'
             when w.provider = 'twilio' then
               'The Auth Token the app holds for this client no longer matches its Twilio account (it was probably changed in Twilio). ' ||
               'Open the client, Settings, Connections, the Twilio card, and connect again with the current Auth Token. This clears after one delivery goes through.'
             when w.provider = 'authorize_net' then
               'In the client''s Authorize.net account, Account, Webhooks, look at the recent deliveries. If they failed, the Signature Key the app ' ||
               'holds no longer matches (a new one was probably made in Authorize.net): open the client, Settings, Connections, the Authorize.net card, ' ||
               'and connect again with the current keys. If Authorize.net shows them delivered, these posts did not come from Authorize.net: nothing to do. ' ||
               'This clears after one delivery goes through.'
             else
               'Open the client, Settings, Connections, the Resend card, and connect again: the app sets up the webhook and its secret itself. ' ||
               'This clears after one delivery goes through.'
           end
    from private.webhook_health w where w.failures_in_row >= 5
    union all
    select 'engine_behind',
           'The automation engine is behind: workflow steps due more than 10 minutes ago have not run.',
           'Check the engine-tick job and that POST /api/engine answers 200 in Vercel''s logs (docs/go-live.md section 9, step 10). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ.'
    where exists (select 1 from vault.secrets s where s.name = 'engine_url')
      and exists (
        select 1 from public.enrollments e join public.workflows w on w.id = e.workflow_id
        where e.status = 'active' and e.next_run_at < now() - interval '10 minutes'
          and (e.locked_until is null or e.locked_until < now()) and e.pause_pending is null and (w.enabled or e.test)
          and not exists (select 1 from public.clients c where c.id = e.client_id and c.deleted_at is not null)
          and not exists (select 1 from public.messaging_settings s where s.client_id = e.client_id and s.paused_reason is not null))
    union all
    -- Task C164 (C151): a file due for removal (no vault document has its path) that has waited more than 3 days [A]
    select 'vault_removals_behind',
           'Vault files waiting to leave Storage have waited more than 3 days.',
           'Check that the vault-dispose job succeeds and POST /api/vault/dispose answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'If it does and says "Removal failed", Storage refuses the removals: ask for help. This clears by itself once they are removed.'
    where exists (
      select 1 from private.vault_removals r
      where r.created_at < now() - interval '3 days'
        and not exists (select 1 from public.vault_documents d where d.storage_path = r.storage_path))
    union all
    -- Audit Task 7: audit checks queued and untouched for more than 10 minutes [A], once the audit worker's address is in Vault. A demo
    -- agency's checks and a client's in Deleted are never claimed, so they never count.
    select 'audit_behind',
           'The audit worker is behind: audit checks queued more than 10 minutes ago have not run.',
           'Check the audit-worker job and that POST /api/audit-worker answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ.'
    where exists (select 1 from vault.secrets s where s.name = 'audit_worker_url')
      and exists (
        select 1 from public.business_audit_checks k join public.clients c on c.id = k.client_id join public.agencies g on g.id = c.agency_id
        where k.status = 'queued' and k.updated_at < now() - interval '10 minutes' and c.deleted_at is null and not g.is_demo)
    union all
    -- Task R5b-1: a client's Google connection that blocked busy times stopped (a revoked or failing token) while the client takes
    -- bookings: its booking times now leave out nothing Google holds
    select 'google_busy:' || c.id,
           format('Google busy times for %s stopped: its Google connection needs to be connected again.', left(c.name, 80)),
           'Open the client, Settings, Connections, the Google card, and select Connect Google again (an owner or admin of the client, or ' ||
           'send them the invite link). Until then, booking times come from each person''s hours in the app only. This clears by itself ' ||
           'once Google is connected again.'
    from private.google_busy_broken() k join public.clients c on c.id = k.client_id
    union all
    -- Task R5b-2 (EN368 amendment 2): a calendar's booking page took more than 5 times its 7-day daily average [A] of bookings and partial
    -- leads in the last day, and at least 10 [A]; a client in Deleted never counts
    select 'booking_spike:' || k.id,
           format('Booking spike on %s for %s: %s bookings and started bookings from its booking page in the last day, more than 5 times its daily average.',
                  left(k.name, 60), left(c.name, 60), page.today),
           'Open the client''s Calendar and Contacts and check that the new bookings and "Started a booking" leads are real people. If they are not, ' ||
           'turn the calendar off in Settings, Calendars, or turn on "Confirm new bookers" in its booking rules. This clears by itself once the ' ||
           'last day''s count falls back.'
    from page join public.calendars k on k.id = page.calendar_id join public.clients c on c.id = k.client_id
    where c.deleted_at is null and page.today >= 10 and page.today > 5 * page.week / 7.0
    union all
    -- Task R6c-3 (spec "Deliverability plan"): an outreach domain with a connected mailbox whose unsubscribe links are not on u.<domain> yet
    -- (they use the app's own address, which filters can read as a mismatch); Trifecta's own account only, never one in Deleted
    select 'links_not_aligned:' || d.id,
           format('Links not aligned yet: unsubscribe links in prospecting email from %s use the app''s own address.', left(d.domain, 100)),
           format('Add the link address u.%s: a CNAME record where the domain is registered, pointing at the app''s hosting, and the same name ', left(d.domain, 100)) ||
           'added to the app''s domains there. Then open Settings, Sending in Trifecta''s own account and select Check again on the domain. ' ||
           'This clears by itself once the link address answers.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.links_aligned_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
      and exists (select 1 from public.sender_mailboxes b where b.client_id = d.client_id and b.domain_id = d.id and b.status = 'connected')
    union all
    -- Task R6c-4 (spec "Deliverability plan": a pause names its reason and needs a person to resume): a paused outreach mailbox of Trifecta's
    -- own account (never one in Deleted); its leads' held emails end after 5 business days
    select 'outreach_paused:' || b.id,
           format('Prospecting email from %s is paused: %s', left(b.address, 100), left(b.paused_reason, 110)),
           'Open Settings, Sending, then Sending today, in Trifecta''s own account. Move the mailbox''s waiting leads to another mailbox on its ' ||
           'domain, or fix the cause and select Resume. Its leads'' held emails end 5 business days after they were held. This clears by itself ' ||
           'once the mailbox is resumed.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    where b.paused_reason is not null and b.paused_kind is distinct from 'gate_stop' and b.status = 'connected' and c.deleted_at is null
      and private.is_trifecta_account(c.id)
    union all
    -- Task R6c-4 (EN463 D3, EN465 N2): gate 1 stopped the domain (keyed on the domain, whatever its mailboxes' state); an owner keeps or
    -- retires it within 14 days
    select 'outreach_gate_stop:' || d.id,
           format('Gate 1 stopped prospecting email from %s. An owner decides by %s whether to keep or retire the domain.', left(d.domain, 100),
                  to_char((d.gate_stopped_at + interval '14 days') at time zone c.timezone, 'Mon FMDD')),
           'Open Settings, Sending, then Sending today, in Trifecta''s own account to see what failed. An owner selects Keep this domain (gate 1 ' ||
           'is judged again on the next 200 sends) or Retire this domain (prospecting email from it stays off for good). This clears by itself ' ||
           'once an owner decides.'
    from public.sender_domains d join public.clients c on c.id = d.client_id
    where d.gate_stopped_at is not null and d.retired_at is null and c.deleted_at is null and private.is_trifecta_account(c.id)
    union all
    -- Task R6d-1 fix round 1 (EN468 Y1): a message in an outreach mailbox the poll could not read 3 times in a row was passed over (its Gmail
    -- id and the failure's code are kept, never its content); open for 7 days [A] after the newest one
    -- (fix round 2, EN470 Z9: the date is when the message was passed over; the message itself came before then)
    select 'outreach_skipped:' || b.id,
           format('A message in %s could not be read 3 times in a row and was passed over on %s, so it was not checked for a stop request or a bounce.',
                  left(b.address, 100), to_char(f.at at time zone c.timezone, 'Mon FMDD')),
           'Open the mailbox in Gmail and read by hand the replies that came before then and are not on the Replies board. A request to stop ' ||
           'there needs Do not contact on its lead in Prospecting; a bounce needs nothing. This clears by itself 7 days after the message was ' ||
           'passed over.'
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    cross join lateral (select max(x.skipped_at) as at from private.outreach_poll_failures x where x.client_id = b.client_id and x.mailbox_id = b.id) f
    where f.at > now() - interval '7 days' and c.deleted_at is null and private.is_trifecta_account(c.id)
    union all
    -- EN472 W3: an outreach mailbox the send gate has held more than 2 hours [A]: its polls failing (the hold begins 30 minutes in: OB015), or
    -- the mail it missed still being read (OB052); it clears by itself once the mailbox is read
    select 'outreach_held:' || b.id,
           format('%s has been held from sending for more than 2 hours: %s.', left(b.address, 100),
                  case when x.failing then 'its mail could not be read since ' || to_char(b.poll_failing_since at time zone c.timezone, 'Mon FMDD, FMHH12:MI AM')
                       else 'it is still reading the mail it missed' end),
           case when x.failing
             then 'Open Settings, Sending, in Trifecta''s own account. The poll tries again every minute, and the mailbox sends again by itself once a read ' ||
                  'works; if it says Broken: reconnect, reconnect it. This clears by itself once the mailbox is read.'
             else 'Nothing to do yet: the poll reads the missed mail (up to 30 days back) a page at a time, and the mailbox sends again by itself once it ' ||
                  'is read. If this lasts a day, check the mailbox on Settings, Sending. This clears by itself once the missed mail is read.' end
    from public.sender_mailboxes b join public.clients c on c.id = b.client_id
    cross join lateral (select coalesce(b.poll_failing_since <= now() - interval '150 minutes', false) as failing) x
    where b.status = 'connected' and b.readable and c.deleted_at is null and private.is_trifecta_account(c.id)
      and (x.failing or b.backlog_since <= now() - interval '2 hours')
  loop
    v_keys := v_keys || v_found.key;
    insert into public.health_problems as h (key, words, todo) values (v_found.key, left(v_found.words, 220), v_found.todo)
    on conflict (key) where resolved_at is null do update set seen_at = now(), words = excluded.words, todo = excluded.todo
    returning h.id, h.alerted_at into v_id, v_alerted;
    -- re-review 2 R2-2: a problem alerts once: when it opens, or, held back by the cooldown below, on a later check once the cooldown
    -- has passed while it is still open
    continue when v_alerted is not null;
    -- review N2: the same problem alerted less than 6 hours ago [A]: open again on Agency HQ, but no new alert (a flapping problem alerts at
    -- most every 6 hours, and a problem that alerted long ago alerts again however recently it cleared)
    continue when exists (select 1 from public.health_problems p where p.key = v_found.key and p.id <> v_id and p.alerted_at > now() - interval '6 hours');
    update public.health_problems h set alerted_at = now() where h.id = v_id;
    -- one alert per newly opened problem, for each owner of every agency that chose its alert client (Task 82's channel)
    for v_to in
      select a.alert_client_id, m.user_id from public.agencies a join public.agency_members m on m.agency_id = a.id and m.role = 'owner'
      where a.alert_client_id is not null
    loop
      perform public.notification_add(v_to.alert_client_id, v_to.user_id, 'Health problem: ' || left(v_found.words, 220) || ' Open Agency HQ for what to do.',
                                      null, 'health:' || v_id || ':' || v_to.user_id); -- per owner (review I1): the step key is per client
    end loop;
  end loop;
  update public.health_problems h set resolved_at = now() where h.resolved_at is null and h.key <> all (v_keys);
  return cardinality(v_keys);
end;
$$;
revoke execute on function private.health_check() from public, anon, authenticated, service_role;
