-- Task F2-B fix round 2 (ruling EN904; the re-review's last two items). The committed migrations stay as they are; each re-created function
-- starts from its newest body, every guard, search_path and revoke restated.
--  * One signature answers every link that asks it: once a fee agreement grant is written (link_authorize, the service role's, on the link
--    the client signed on), every other agreement request of that contact still waiting, on any link, is done too and points at that grant,
--    so step 5 of an applicant link never asks the seven initials again after the client signed on another link (Ask Dana's). Another fee's
--    grant answers none of them. private.link_fee_agreement_check's "already signed" stays as the backstop.
--  * FN011's words: an owner publishes another fee's text (private.document_requests_fee, newest body:
--    20261117010000_funding_f2_b_fix_1.sql).

-- ---------------------------------------------------------------- one signature answers every link that asks it

-- After a fee agreement grant is inserted: the contact's other agreement requests still waiting are done, each pointing at the grant (the
-- request the client signed is done by link_authorize itself, at the same grant). Security definer, owned by postgres, called only as a
-- trigger; outside a member's session (link_authorize is the service role's), so the request guard lets the status change.
create function private.fee_agreement_answers() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.document_requests r set status = 'done', authorization_id = new.id
  from public.document_links l
  where l.client_id = new.client_id and l.contact_id = new.contact_id
    and r.client_id = l.client_id and r.link_id = l.id and r.kind = 'authorization' and r.authorization_kind = 'fee_terms'
    and r.scope ? 'agreement_version' and r.status = 'needed';
  return null;
end;
$$;
revoke execute on function private.fee_agreement_answers() from public, anon, authenticated, service_role;
create trigger fee_agreement_answers after insert on public.authorizations
  for each row when (new.kind = 'fee_terms' and new.status = 'granted' and new.contact_id is not null and new.scope ? 'agreement_version')
  execute function private.fee_agreement_answers();

-- ---------------------------------------------------------------- FN011's words

-- As 20261117010000_funding_f2_b_fix_1.sql, with FN011 saying who publishes another fee's text.
create or replace function private.document_requests_fee() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  t public.authorization_texts;
begin
  if new.scope ?| array['due_business_days', 'late_cents_per_business_day', 'late_max_business_days', 'agreement_version'] then
    -- EN901 (M3): an agreement-flagged scope is the agreement's exact terms, whoever inserts it (a member's are checked again by the guard)
    if new.scope is distinct from private.fee_agreement_terms() then
      raise exception 'a scope value is not valid' using errcode = '22023';
    end if;
    new.text_id := private.fee_agreement_text_id(new.client_id); -- made on first use, before any read of it
    new.title := 'Fee agreement';
    new.item_key := 'fee_agreement';
  else
    select * into t from public.authorization_texts x
    where x.client_id = new.client_id and x.kind = 'fee_terms' and x.body_sha256 <> decode(private.fee_agreement_sha256(), 'hex')
    order by x.version desc
    limit 1;
    if t.id is null then
      raise exception 'No other fee text is published. Ask an owner to publish one in Settings › Authorizations.' using errcode = 'FN011';
    end if;
    new.title := t.title;
    new.text_id := t.id;
  end if;
  return new;
end;
$$;
revoke execute on function private.document_requests_fee() from public, anon, authenticated, service_role;
