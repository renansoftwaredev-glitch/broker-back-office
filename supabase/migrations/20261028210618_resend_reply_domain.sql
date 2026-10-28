-- Task R6d-3 fix round (EN477 I1): one client per reply domain reads replies. Resend's webhooks cover the whole Resend account, and two
-- clients of an agency may connect the same account and sending domain, so only one of them may hold `receiving` (its email carries the
-- Reply-To and its webhook files email.received); the other keeps sending without a Reply-To. The reply domain is reply.<the domain of the
-- From address> (account_ref; connectResend makes the From address's domain the sending domain), compared in lower case. A second
-- client's write of `receiving` for the same domain is 23505, which the connect and check actions read as "replies arrive in another
-- client's Conversations". No function changes; the table's grants are unchanged (only the service role writes connections).
create unique index connections_resend_reply_domain_key on public.connections (lower(split_part(account_ref, '@', -1)))
  where provider = 'resend' and 'receiving' = any (scopes);

comment on index public.connections_resend_reply_domain_key is
  'Task R6d-3 (EN477 I1): at most one client holds receiving (replies read into its Conversations) per Resend sending domain.';
