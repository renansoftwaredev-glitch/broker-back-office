-- Task ES-2a (item 9): a void racing a decline or the last signature deadlocked. signing_void locked the request row and then inserted its
-- voided events (the event chain's advisory lock, and each event's key lock on its signer), while signing_decline and signing_complete lock
-- the signer first (private.signing_open), insert their event (the chain lock) and then update the request row: each waited for the other
-- and Postgres killed one (40P01), so the sender read "Could not void the document" or the signer "Try again" instead of one of them
-- simply winning. Found by tests/integration/signing-races.test.ts.
-- The fix takes the locks in the order every signer step takes them: the request's signers first (in id order, the order signing_complete
-- reaches the next signer in), then the request. A void that comes second now waits for the signer step and is refused with SG005, or
-- goes first and the signer step is refused. The body is signing_void's current one (20261122140000 left it as Task 85a's fix round 1
-- made it) with that one statement added; CREATE OR REPLACE keeps its grants (authenticated only).

create or replace function public.signing_void(p_client_id bigint, p_request_id bigint, p_reason text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r public.signing_requests;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- the signers before the request, as signing_open, signing_decline and signing_complete take them (Task ES-2a, item 9)
  perform 1 from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id order by x.id for update;
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id for update;
  if r.id is null then
    raise exception 'request not found' using errcode = '42501';
  end if;
  if r.sent_by is distinct from (select auth.uid()) and not private.is_client_admin(p_client_id) then
    raise exception 'Only owners, admins or the sender can void this document.' using errcode = 'CR007';
  end if;
  if r.status not in ('sent', 'viewed', 'partly_signed', 'expired') then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  perform private.signing_stop(r.id, null); -- a voided event on every signer (fix round 1, M4)
  update public.signing_requests x set status = 'voided', voided_reason = left(nullif(btrim(private.redact_text(p_reason)), ''), 500)
  where x.id = r.id returning * into r;
  perform private.signing_timeline(r, 'voided', (select auth.uid()));
  perform private.audit(c.agency_id, p_client_id, 'signing.voided', 'signing_request', r.id::text, null, null, (select auth.uid()))
  from public.clients c where c.id = p_client_id;
end;
$function$;
