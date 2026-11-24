-- Task ES-2a: signing_deadline (20261122150000) locked the request row and then its signer, the reverse of the signer steps (private.signing_open
-- locks the signer, then signing_decline and signing_complete reach the request), so a deadline change at the moment a signer declined or
-- signed could deadlock (40P01), as signing_void did (20261122170000). The fix takes the request's signers' locks first, in id order. The
-- body is signing_deadline's current one with that one statement added; CREATE OR REPLACE keeps its grants (authenticated only).

CREATE OR REPLACE FUNCTION public.signing_deadline(p_client_id bigint, p_request_id bigint, p_expires_at timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.signing_requests;
  s public.signing_signers;
  v_revived boolean;
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- the signers' locks before the request's, in the order every signer step takes them (as signing_void, 20261122170000)
  perform 1 from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id order by x.id for update;
  select * into r from public.signing_requests x where x.id = p_request_id and x.client_id = p_client_id for update;
  select * into s from public.signing_signers x where x.request_id = p_request_id and x.client_id = p_client_id and x.status <> 'signed'
  order by x.position limit 1 for update;
  if r.id is null or r.status not in ('sent', 'viewed', 'partly_signed', 'expired') or s.id is null or s.status not in ('sent', 'viewed', 'consented', 'expired')
     or s.token_hash is null or exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is not null) then
    raise exception 'This document can no longer be signed.' using errcode = 'SG005';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '1 day' or p_expires_at > now() + interval '60 days 1 hour' then
    raise exception 'a link lasts 1 to 60 days' using errcode = '22023';
  end if;
  v_revived := s.status = 'expired' or s.expires_at <= now();
  update public.signing_signers x set expires_at = p_expires_at, status = case when v_revived then 'sent' else x.status end where x.id = s.id;
  update public.signing_requests x
  set status = case when exists (select 1 from public.signing_signers y where y.request_id = r.id and y.status = 'signed') then 'partly_signed' else 'sent' end
  where x.id = r.id and x.status = 'expired';
  perform private.signing_event(p_client_id, s.id, 'deadline_changed', null, null, s.email,
                                jsonb_build_object('from', s.expires_at, 'to', p_expires_at, 'revived', v_revived));
  perform private.audit(c.agency_id, p_client_id, 'signing.deadline_changed', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'expires_at', p_expires_at, 'revived', v_revived), (select auth.uid()))
  from public.clients c where c.id = p_client_id;
  return s.id;
end;
$function$;
