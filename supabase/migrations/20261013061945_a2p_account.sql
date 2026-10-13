-- Automation engine Task 29: the Twilio account a client's A2P registration belongs to. Set by the service role when the fees are ticked;
-- connecting another account starts the steps over (the registration's profile, brand and campaign are that account's), and connecting
-- the same account again reads the registration back at once (Task 27: Disconnect resets gate 5's status). Members read it with the row
-- (owners and admins); they have no column grant to write it.
alter table public.a2p_registrations add column twilio_account_sid text check (twilio_account_sid ~ '^AC[0-9a-f]{32}$');
