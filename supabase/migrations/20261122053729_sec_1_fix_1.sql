-- Task SEC-1 fix round 1 (task-sec-1-review.md; Ruling EN973). Earlier migrations stay as committed (G9): each changed function is
-- re-created from its newest body with only the change named, keeping its signature, security mode and search_path, its revokes and grants
-- restated.
--  * I1 and M4: private.invoice_link_gone (newest: 20261122041637_sec_1_links.sql) counts its 30 days [A] from the later of the record's
--    closing time and its key's created_at, no longer from link_issued_at. "Make a new link" (invoice_link_renew) sets created_at to now,
--    so it alone opens a closed link again; Copy link, Send and a workflow's {{invoice.link}} or {{estimate.link}} never do (a record
--    with no key, linked before SEC-1: greatest() ignores the null). Closing times: paid (paid_at), void and uncollectible (updated_at:
--    nothing changes either after that), accepted or declined (decided_at), and an estimate past its last valid day, open or swept to
--    expired (the end of expires_on in the client's zone; an expired one with no day: updated_at).
--  * I1 and M2: issuing refuses a closed link (PY004, nothing written) and a token made with a key that changed since it was read
--    (40001: a new link came between the key read and the issue; the app tries once more with the new key), both under the record's row
--    lock, which invoice_link_renew takes too. New public.invoice_issue_link and public.estimate_issue_link take the key the token was made
--    with (new names, not a 4-argument overload: two overloads of one name type as one argument list in the app). The 3-argument
--    public.invoice_issue_token (newest: 20261014070602_invoices_run.sql) and public.estimate_issue_token (20261015160232_estimates.sql)
--    are re-created to make the same checks with no key, so an old-style issue never replaces a keyed record's link or reopens a closed
--    one. The app no longer calls them; they stay for the old code between a db push and its deploy.
--  * M3: public.booking_pay_legacy (newest: 20261122041637_sec_1_links.sql) also opens an appointment the old code linked after the
--    migration ran (a change link and no key, link_key's own rule), so a pay link made between a db push and its deploy keeps working.
--  * M5: public.estimate_viewed (newest: 20261018184726_estimate_viewed.sql) records nothing for a closed estimate.

-- ---------------------------------------------------------------- I1, M4: when a link closes

-- As 20261122041637_sec_1_links.sql, with the key's created_at in place of link_issued_at and the uncollectible and expired closings.
create or replace function private.invoice_link_gone(i public.invoices) returns boolean
language sql stable set search_path = ''
as $$
  select x.closed is not null
     and greatest(x.closed, (select k.created_at from private.invoice_link_keys k where k.invoice_id = i.id)) < now() - interval '30 days'
  from (select case
                 when i.status = 'paid' then coalesce(i.paid_at, i.updated_at)
                 when i.status in ('void', 'uncollectible') then i.updated_at
                 when i.status in ('accepted', 'declined') then coalesce(i.decided_at, i.updated_at)
                 when i.kind = 'estimate' and i.status in ('open', 'expired') and i.expires_on is not null
                   then (i.expires_on + 1)::timestamp at time zone (select c.timezone from public.clients c where c.id = i.client_id)
                 when i.status = 'expired' then i.updated_at
               end) x (closed);
$$;
revoke execute on function private.invoice_link_gone(public.invoices) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- I1, M2: issuing a link

-- The checks every issue makes, under the record's row lock: the token was made with the record's key now (null: none), and the link is
-- not closed.
create function private.link_issue_check(i public.invoices, p_key text) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if p_key is distinct from (select encode(k.link_key, 'hex') from private.invoice_link_keys k where k.invoice_id = i.id) then
    raise exception 'the link''s key changed' using errcode = '40001';
  end if;
  if private.invoice_link_gone(i) then
    raise exception 'this link has expired' using errcode = 'PY004';
  end if;
end;
$$;
revoke execute on function private.link_issue_check(public.invoices, text) from public, anon, authenticated, service_role;

-- As invoice_issue_token (20261014070602_invoices_run.sql), with the key the token was made with and the two checks under the row lock.
create function public.invoice_issue_link(p_client_id bigint, p_invoice_id bigint, p_token_hash bytea, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  i public.invoices;
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  select * into i from public.invoices x
  where x.client_id = p_client_id and x.id = p_invoice_id and x.kind = 'invoice' and x.status <> 'void'
  for update;
  if not found then
    raise exception 'not an invoice of this client' using errcode = '22023';
  end if;
  perform private.link_issue_check(i, p_key);
  perform set_config('trifecta.invoice_token', p_invoice_id::text, true);
  update public.invoices x set link_token_hash = p_token_hash, link_issued_at = now() where x.id = p_invoice_id;
  perform set_config('trifecta.invoice_token', '', true);
end;
$$;
revoke execute on function public.invoice_issue_link(bigint, bigint, bytea, text) from public, anon, authenticated;
grant execute on function public.invoice_issue_link(bigint, bigint, bytea, text) to service_role;

-- As estimate_issue_token (20261015160232_estimates.sql), with the key the token was made with and the two checks under the row lock.
create function public.estimate_issue_link(p_client_id bigint, p_invoice_id bigint, p_token_hash bytea, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  i public.invoices;
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  select * into i from public.invoices x
  where x.client_id = p_client_id and x.id = p_invoice_id and x.kind = 'estimate' and x.status <> 'void'
  for update;
  if not found then
    raise exception 'not an estimate of this client' using errcode = '22023';
  end if;
  perform private.link_issue_check(i, p_key);
  perform set_config('trifecta.invoice_token', p_invoice_id::text, true);
  update public.invoices x set link_token_hash = p_token_hash, link_issued_at = now() where x.id = p_invoice_id;
  perform set_config('trifecta.invoice_token', '', true);
end;
$$;
revoke execute on function public.estimate_issue_link(bigint, bigint, bytea, text) from public, anon, authenticated;
grant execute on function public.estimate_issue_link(bigint, bigint, bytea, text) to service_role;

-- As 20261014070602_invoices_run.sql, now with the new function's checks and no key: an old-style issue (the old code's, for an invoice
-- linked before SEC-1) never replaces a keyed invoice's link (40001) or reopens a closed one (PY004).
create or replace function public.invoice_issue_token(p_client_id bigint, p_invoice_id bigint, p_token_hash bytea) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.invoice_issue_link(p_client_id, p_invoice_id, p_token_hash, null::text);
end;
$$;
revoke execute on function public.invoice_issue_token(bigint, bigint, bytea) from public, anon, authenticated;
grant execute on function public.invoice_issue_token(bigint, bigint, bytea) to service_role;

-- As 20261015160232_estimates.sql, the same way.
create or replace function public.estimate_issue_token(p_client_id bigint, p_invoice_id bigint, p_token_hash bytea) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.estimate_issue_link(p_client_id, p_invoice_id, p_token_hash, null::text);
end;
$$;
revoke execute on function public.estimate_issue_token(bigint, bigint, bytea) from public, anon, authenticated;
grant execute on function public.estimate_issue_token(bigint, bigint, bytea) to service_role;

-- ---------------------------------------------------------------- M3: pay links made between a db push and its deploy

-- As 20261122041637_sec_1_links.sql, plus an appointment the old code linked after the migration ran (a change link and no key).
create or replace function public.booking_pay_legacy(p_client_id bigint, p_appointment_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.appointments a
                 where a.client_id = p_client_id and a.id = p_appointment_id
                   and (a.created_at < (select s.since from private.link_keys_since s)
                        or (exists (select 1 from private.booking_changes b where b.appointment_id = a.id)
                            and not exists (select 1 from private.appointment_link_keys k where k.appointment_id = a.id))));
$$;
revoke execute on function public.booking_pay_legacy(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.booking_pay_legacy(bigint, bigint) to service_role;

-- ---------------------------------------------------------------- M5: a closed estimate's "opened"

-- As 20261018184726_estimate_viewed.sql, plus the SEC-1 check after the estimate is found.
create or replace function public.estimate_viewed(p_token text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  i public.invoices;
  v_zone text;
  v_first bigint;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return;
  end if;
  select * into i from public.invoices x
  where x.link_token_hash = sha256(convert_to(p_token, 'UTF8')) and x.kind = 'estimate' and x.status not in ('draft', 'void');
  if not found then
    return;
  end if;
  if private.invoice_link_gone(i) then -- SEC-1 fix round 1 (M5): a closed estimate's link records nothing
    return;
  end if;
  select c.timezone into v_zone from public.clients c where c.id = i.client_id and c.deleted_at is null; -- EN100
  if v_zone is null then
    return;
  end if;
  update public.invoices x set viewed_at = now(), last_viewed_at = now()
  where x.id = i.id and x.viewed_at is null
  returning x.id into v_first;
  if v_first is null then
    return;
  end if;
  if i.status = 'open' and (i.expires_on is null or i.expires_on >= (now() at time zone v_zone)::date) then
    perform private.engine_emit(i.client_id, 'estimate.viewed', 'invoice', i.id, i.contact_id,
                                jsonb_build_object('match', jsonb_build_object('provider', i.provider, 'kind', i.kind)));
  end if;
  if i.contact_id is not null or i.opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body)
    values (i.client_id, i.contact_id, i.opportunity_id, 'system', jsonb_build_object('text', format('Estimate %s opened', i.number)));
  end if;
end;
$$;
revoke execute on function public.estimate_viewed(text) from public, anon, authenticated;
grant execute on function public.estimate_viewed(text) to service_role;
