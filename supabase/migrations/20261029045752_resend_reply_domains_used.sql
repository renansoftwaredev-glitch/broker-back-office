-- Task R6d-3c (C253): replies to email a client sent before it moved to another sending domain still file in that client. The reply
-- address's tag (an HMAC over the client and the contact, reply-address.ts) does not cover the domain, so inbound.ts accepts a tag that
-- verifies for the client on any reply domain the client's Resend connection has used: the current one (reply.<the From address's
-- domain>) and these, the ones it used before, newest first. connectResend adds the old reply domain when the From domain changes and
-- takes the new one off the list; at most 10 [A] (older ones drop off). Only the service role reads or writes it: like hook_key, it is not
-- in the members' column grant on connections (20261016015223_connections_hook_key_hidden.sql), so the table's grants are unchanged. A
-- Disconnect deletes the row and the list with it. No function changes.
alter table public.connections add column reply_domains text[] not null default '{}'
  constraint connections_reply_domains_max check (cardinality(reply_domains) <= 10);

comment on column public.connections.reply_domains is
  'Task R6d-3c (C253): the Resend reply domains (reply.<domain>) this connection used before its current one, newest first; a reply to one with a tag that verifies for the client still files in it.';
