-- Automation engine Task 38: messages.sent_by (20261014050227_one_off_messages.sql) is a foreign key to auth.users; deleting a user sets it
-- null, which needs an index (every foreign key is covered by one). Only one-off messages carry it.
create index messages_sent_by_idx on public.messages (sent_by) where sent_by is not null;
