-- Task R6d-1 (lead engine spec rev 8 R6d "Reading", "Stops and blocks"; Rulings EN426, EN463 (the R6c-4 contract); EN428 C13, C29; carry C227):
-- what the poll of the outreach mailboxes writes, and a person's label on a reply.
--  * A Gmail bounce (src/lib/outreach/replies/bounce.ts reads the DSN) is recorded on the outreach send it answers (EN463 D2): bounced_at =
--    when it was read, bounce_code GMAIL_BOUNCED (permanent) or GMAIL_BOUNCED_SOFT (temporary); the send keeps its status, so it stays a send
--    for the caps and the signals. A permanent one suppresses the address (private.email_suppressions, the gate's EMAIL_BOUNCED, for every
--    purpose) and writes the client address block through the one block writer (EN428 C29; source 'bounce'). A temporary one blocks nothing.
--  * A reply is stored as an inbound email of the lead's contact (messages: mailbox_id, reply_label, label_by; the new text only, above the
--    quoted thread) once, by Gmail's message id. It is matched to the outreach send it answers: by the sender's address (the contact's), then
--    by Gmail's thread (the send's own id: a first email starts its thread [A]). Mail that answers no send of the mailbox is not stored.
--  * Its label (the spec's closed list, already messages.reply_label's check) acts once: stop writes the client address block
--    ('stop_reply'); spam or abuse writes it for the client and for the platform ('complaint') and pauses the mailbox (paused_kind
--    'spam_reply', in the health job's words; a standing pause keeps its reason, so a gate_stop pause is never replaced); not interested writes
--    the client address block ('not_interested': never emailed again by any run). A reply fires message.replied (its run ends: the prospecting
--    workflow stops on a reply), except an out-of-office or automatic answer, which is not a person's reply. Blocks are never undone: a
--    person's other label later keeps them.
--  * A person may label a reply (outreach_reply_relabel; any member of Trifecta's own account; OB050 for anything but one of its replies),
--    audited without any address.
--  * Auto-pilot hands an outreach contact over before any AI call (ai_pause 'outreach'; spec "Auto-pilot never answers outreach contacts").
--  * A reconnected mailbox keeps its history cursor (sender_mailbox_connected), so replies that arrived while it could not be read are read
--    after it reconnects; only a new mailbox starts from Gmail's profile.
-- Re-created from their newest bodies, grants restated: public.ai_reply_handover (20261020000632_ai_replies.sql), public.sender_mailbox_connected
-- (20261027003258_sender_mailboxes.sql). Called, not re-created: private.outreach_block_write (20261025192817), private.email_canonical,
-- private.email_hash (20261013100629), public.engine_event_add (20261011050739), private.require_client_access (20261009064258),
-- private.require_own_account (20261025192817), private.audit (20261009070917).

-- ---------------------------------------------------------------- block sources, the handover reason

alter table private.outreach_blocks drop constraint outreach_blocks_source_check,
  add constraint outreach_blocks_source_check check (source in ('unsubscribe', 'stop_reply', 'complaint', 'manual', 'erasure', 'do_not_call', 'bounce', 'not_interested'));

alter table public.conversations drop constraint conversations_ai_pause_check,
  add constraint conversations_ai_pause_check check (ai_pause in ('paused', 'person', 'unsure', 'checks', 'limit', 'topic', 'used_up', 'late', 'claim', 'blocked',
                                                                  'failed', 'crossed', 'cap', 'unknown', 'unsent', 'outreach'));

-- the replies board reads an account's replies newest first
create index messages_outreach_replies_idx on public.messages (client_id, created_at desc) where direction = 'in' and mailbox_id is not null;

-- ---------------------------------------------------------------- the send a reply or a bounce answers

-- The newest outreach send from the mailbox that went (or may have) to the contact whose address is p_address, else the send whose Gmail id is
-- p_thread (Gmail's thread of a first email has that email's id [A]); null when none.
create function private.outreach_answered_send(p_client bigint, p_mailbox bigint, p_address text, p_thread text) returns public.messages
language sql stable set search_path = ''
as $$
  select m.* from public.messages m
  left join public.contacts k on k.client_id = m.client_id and k.id = m.contact_id
  where m.client_id = p_client and m.mailbox_id = p_mailbox and m.purpose = 'outreach' and m.direction = 'out' and m.contact_id is not null
    and m.status in ('sent', 'delivered', 'undelivered', 'unknown')
    and ((p_address is not null and private.email_canonical(k.email) = private.email_canonical(p_address)) or (p_thread is not null and m.provider_id = p_thread))
  order by (p_address is not null and private.email_canonical(k.email) = private.email_canonical(p_address)) desc, m.created_at desc, m.id desc
  limit 1;
$$;

-- ---------------------------------------------------------------- bounces (EN463 D2)

-- A bounce the poll read (service role, through scopedDb): p_bounce {recipient, thread_id, permanent}. Recorded on the send it answers, once
-- (a temporary one becomes permanent if a permanent one follows); true when this call recorded it.
create function public.outreach_bounce_record(p_client_id bigint, p_mailbox_id bigint, p_bounce jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_send public.messages;
  v_hard boolean := coalesce((p_bounce ->> 'permanent')::boolean, false);
  v_email text;
begin
  if jsonb_typeof(p_bounce) is distinct from 'object' or jsonb_typeof(p_bounce -> 'permanent') is distinct from 'boolean' then
    raise exception 'not a bounce' using errcode = '22023';
  end if;
  v_send := private.outreach_answered_send(p_client_id, p_mailbox_id, p_bounce ->> 'recipient', p_bounce ->> 'thread_id');
  if v_send.id is null or (v_send.bounced_at is not null and (not v_hard or v_send.bounce_code = 'GMAIL_BOUNCED')) then
    return false;
  end if;
  update public.messages m set bounced_at = now(), bounce_code = case when v_hard then 'GMAIL_BOUNCED' else 'GMAIL_BOUNCED_SOFT' end
  where m.id = v_send.id;
  if v_hard then
    select private.email_canonical(k.email) into v_email from public.contacts k where k.client_id = p_client_id and k.id = v_send.contact_id;
    if v_email is not null then
      insert into private.email_suppressions (client_id, email_sha256, source) values (p_client_id, private.email_hash(v_email), 'bounce')
      on conflict do nothing;
      perform private.outreach_block_write('client', p_client_id, 'email', v_email, 'bounce');
    end if;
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
  v_send := private.outreach_answered_send(p_client_id, p_mailbox_id, p_reply ->> 'from', p_reply ->> 'thread_id');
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

-- What a reply's label does, once (blocks never change, a standing pause keeps its reason): stop blocks the contact's address for the client;
-- spam or abuse blocks it for the client and the platform and pauses the reply's mailbox; not interested blocks it for the client.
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
-- do. Audited with the labels only.
create function public.outreach_reply_relabel(p_client_id bigint, p_message_id bigint, p_label text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.messages;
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
  -- an automatic answer read as one queued no message.replied: a person's other label ends the sequence now (queued once by Gmail's id)
  if p_label not in ('out_of_office', 'auto_reply') then
    perform public.engine_event_add(p_client_id, 'message.replied', 'gmail', v.provider_id, 'contact', v.contact_id, v.contact_id, '{"match": {"channel": "email"}}'::jsonb);
  end if;
  perform private.audit(k.agency_id, k.id, 'outreach.reply_labelled', 'message', v.id::text, jsonb_build_object('label', v.reply_label),
                        jsonb_build_object('label', p_label), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;

-- The poll's list (service role): every connected, readable outreach mailbox of Trifecta's own account (never one in Deleted) not read in the
-- last 4.5 minutes, so each is read about every 5 minutes on the worker's minute; the longest unread first.
create function public.outreach_poll_due(p_at timestamptz) returns table (client_id bigint, mailbox_id bigint)
language sql stable security definer set search_path = ''
as $$
  select b.client_id, b.id from public.sender_mailboxes b join public.clients c on c.id = b.client_id
  where b.status = 'connected' and b.readable and c.deleted_at is null and private.is_trifecta_account(b.client_id)
    and (b.last_poll_at is null or b.last_poll_at <= p_at - interval '270 seconds')
  order by b.last_poll_at nulls first, b.id;
$$;

revoke execute on function private.outreach_answered_send(bigint, bigint, text, text), private.outreach_reply_effects(bigint, bigint, text)
  from public, anon, authenticated, service_role;
revoke execute on function public.outreach_bounce_record(bigint, bigint, jsonb), public.outreach_reply_record(bigint, bigint, jsonb),
  public.outreach_reply_settle(bigint, bigint, text, text), public.outreach_reply_relabel(bigint, bigint, text), public.outreach_poll_due(timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.outreach_bounce_record(bigint, bigint, jsonb), public.outreach_reply_record(bigint, bigint, jsonb),
  public.outreach_reply_settle(bigint, bigint, text, text), public.outreach_poll_due(timestamptz) to service_role;
grant execute on function public.outreach_reply_relabel(bigint, bigint, text) to authenticated;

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
-- it, so the poll reads what arrived while it could not be read; a first connect starts at Gmail's profile cursor.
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
  set address = v_address, status = 'connected', readable = true, history_id = coalesce(m.history_id, p_history_id), last_poll_at = now(),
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
