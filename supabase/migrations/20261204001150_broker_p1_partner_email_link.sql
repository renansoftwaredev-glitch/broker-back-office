-- Broker P1 Task 5: the owner's "Finish your application" (application_from_partner) carries the link, so it joins the templates that
-- go only with a link and a person's approval or as a system email (as in the F2-A0 migration, with the one template added).
alter table public.client_messages drop constraint client_messages_link_check;
alter table public.client_messages add constraint client_messages_link_check check (
  template not in ('documents_missing', 'stip_requested', 'offer_ready', 'application_ready', 'application_continue', 'link_new', 'fee_agreement_ready',
                   'owner_sign_ready', 'lenders_consent_ready', 'application_from_partner')
  or (link_id is not null and (approval = 'system' or approved_at is not null))
);
