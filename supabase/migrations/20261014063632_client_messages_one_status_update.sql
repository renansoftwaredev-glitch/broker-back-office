-- Automation engine Task 72, review m5 (EN189): one status update waits per deal. A second "Send a status update" while one is still queued
-- (or held by the gate) is refused with 23505, which queueClientMessage says as "A status update is already waiting to go."
-- client_message_queue is unchanged (20261014055449_client_messages.sql), so no function is re-created here.
create unique index client_messages_one_status_update_idx on public.client_messages (client_id, opportunity_id)
  where status = 'queued' and template = 'status_update';
