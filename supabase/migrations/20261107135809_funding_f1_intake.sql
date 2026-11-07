-- Task F1-2a (funding spec revision 1.5, §11, §13, §14.1, §15.5, §18.2's F1-2a part): the data under the online application and the client
-- portal. Lane 2 draws their screens on it (F1-4, F1-5); signing in the portal is F1-2d's.
--  * The items catalogue's twin, private.funding_item_keys() (tests/fixtures/funding/item-keys.json); document_requests.item_key, held to it
--    by a trigger (a member's insert cannot reach schema private from a check); request kinds add `details` and `application`.
--  * document_links.source: `staff` or `online_application` (I13), set on insert only and never by a member.
--  * private.document_link_tokens: one stored token per send (I2), each valid to its own expiry (14 days); a new token never ends an older
--    one; every token insert pushes the link's own expiry (R3), so the existing finders of "the deal's open link" keep finding it. Turn off
--    (revoked_at) ends every token at once. In schema private, as the booking page's token hashes are (private.booking_confirms): only the
--    definers read or write it, no API role at all (the spec's "RLS on, no policy, service role only", made stricter).
--  * private.document_link_by_token: the one check every portal route goes through: a link not turned off whose token is either its own
--    first hash (valid 14 days from issued_at, however far a token pushed the link's expiry) or a token row not yet expired.
--    public.document_link_resolve is resolveDocumentLink's door to it; link_document_begin, link_document_complete, link_authorize,
--    link_disclosure_key and link_offer_choice are re-created from their newest bodies to use it (link_disclosure_open calls
--    link_disclosure_key and is left as it is).
--  * public.vault_value_reviews (C1): a number given on the portal for a contact that already has one waits here, sealed as vault_values
--    is, for a person with the vault grant and fresh MFA (vault_value_review_decide); never replaced from the portal.
--  * The online application: funding_intake_view (the warnings' summary), funding_intake_take (5 an hour per IP, 200 a day per client),
--    funding_intake_submit (C1: any contact with the email gets the continue email at the address on file and no access).
--  * The portal's definers (service role, each finding its link through the one check): link_application_answers (steps 2 and 3; never
--    edits an existing company; refused once signed), link_vault_value_set (10 tries an hour per link), link_close_file,
--    link_new_link_request (any token the link still has a record of; the email on file only), link_token_add (the send path), and
--    link_preferences_set.
--  * client_messages: approval (`person` or `system`, the two system templates only), link_id (the system emails' link; F1-2b uses it too),
--    and status `cancelled` (Close my file and the sweep cancel what is queued).
--  * The sweep (hourly): online-application files in business funding before Submitted with nothing done for 60 days become Did not
--    finish (G5); staff-entered and personal files are never swept. The nightly trim: token rows 30 days past their expiry, reviews left
--    30 days. Pack funding v18 (packs/overlays/funding.json) adds the stage and the three fields; a client gets them when its pack is
--    applied again, and until then the sweep skips it.
-- Every definer: search_path ''; public ones revoked from public and anon and granted only to the role named.

-- ---------------------------------------------------------------- 1. the items catalogue's twin

-- The keys of src/lib/funding/items.ts, in order (tests/unit/funding/items.test.ts reads this body).
create function private.funding_item_keys() returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select array['bank_statements', 'owner_id', 'details', 'articles', 'ein_letter', 'operating_agreement', 'tax_return', 'pnl_ytd', 'balance_sheet',
               'debt_schedule', 'merchant_statements', 'ar_aging', 'equipment_quote', 'sba_1919', 'sba_413', 'voided_check', 'landlord_letter',
               'payoff_letter', 'other']::text[];
$$;
revoke execute on function private.funding_item_keys() from public, anon, authenticated, service_role;

alter table public.document_requests add column item_key text;
alter table public.document_requests drop constraint document_requests_kind_check,
  add constraint document_requests_kind_check check (kind in ('document', 'authorization', 'stip', 'offer', 'details', 'application'));
-- As before, plus the two new kinds: no class, authorization kind or text (the identity numbers are vault values; the signature is signing's)
alter table public.document_requests drop constraint document_requests_shape_check,
  add constraint document_requests_shape_check check (case kind
    when 'authorization' then authorization_kind is not null and text_id is not null and class is null
    when 'offer' then class is null and authorization_kind is null and text_id is null
    when 'details' then class is null and authorization_kind is null and text_id is null
    when 'application' then class is null and authorization_kind is null and text_id is null
    else title is not null and class is not null and authorization_kind is null and text_id is null end);

-- A request's item key is one of the catalogue's (23514). A trigger, owned by postgres: a check could not call schema private for a member.
create function private.document_requests_item_key() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.item_key is not null and not (new.item_key = any (private.funding_item_keys())) then
    raise exception 'not an item of the catalogue' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.document_requests_item_key() from public, anon, authenticated, service_role;
create trigger document_requests_item_key before insert or update of item_key on public.document_requests
  for each row execute function private.document_requests_item_key();

-- ---------------------------------------------------------------- 2. where a link came from (I13)

alter table public.document_links add column source text not null default 'staff' check (source in ('staff', 'online_application'));

-- As 20261013182135_link_tokens_2.sql, plus: a member's new link is a staff link, and a link's source never changes (I13: only the online
-- application's own definers make an online-application link, so no member can make a staff file sweepable).
create or replace function private.document_links_guard_update() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := coalesce(current_setting('role', true) = 'authenticated', false);
begin
  if tg_op = 'INSERT' then
    if v_member then
      if new.reminder_task_id is not null then
        raise exception 'A link''s reminder is set by document_link_create only.' using errcode = '42501';
      end if;
      new.created_at := now();
      new.token_hash := extensions.digest(extensions.gen_random_bytes(32), 'sha256'); -- EN153: a hash nobody holds; the server issues the token
      new.issued_at := null; -- EN154: not the deal's open link until the server issues its token
      new.source := 'staff'; -- F1-2a (I13)
    end if;
    return new;
  end if;
  if (new.client_id, new.contact_id, new.created_by, new.created_at, new.source)
       is distinct from (old.client_id, old.contact_id, old.created_by, old.created_at, old.source)
     -- EN153, EN154: the hash and the issue time change only in document_link_issue_token (its marker), never in a member's session
     or ((new.token_hash is distinct from old.token_hash or new.issued_at is distinct from old.issued_at)
         and (v_member or coalesce(current_setting('trifecta.link_token', true), '') <> new.id::text))
     or (new.opportunity_id is distinct from old.opportunity_id and new.opportunity_id is not null)
     or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at)
     or (new.uploads is distinct from old.uploads and v_member)
     or (old.reminder_task_id is not null and new.reminder_task_id is distinct from old.reminder_task_id and new.reminder_task_id is not null)
     or (v_member and new.reminder_task_id is distinct from old.reminder_task_id
         -- the foreign key's set-null, under the delete of the task: nested, and the task is gone
         and not (new.reminder_task_id is null and pg_trigger_depth() > 1
                  and not exists (select 1 from public.tasks t where t.client_id = old.client_id and t.id = old.reminder_task_id))
         -- document_link_create giving its new link the reminder it just made (the marker is unset in a cold session: '')
         and not (old.reminder_task_id is null and coalesce(current_setting('trifecta.link_reminder', true), '') = new.id::text)) then
    raise exception 'Only a link''s expiry changes, and a turned-off link stays off.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.document_links_guard_update() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 3. the token rows (I2) and the one check

create table private.document_link_tokens (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  link_id bigint not null,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  expires_at timestamptz not null check (isfinite(expires_at)),
  -- staff: Copy link; intake: the application's first; email: a person-approved message (F1-2b); continue, new_link: the system emails
  reason text not null check (reason in ('staff', 'intake', 'email', 'continue', 'new_link')),
  created_at timestamptz not null default now(),
  foreign key (client_id, link_id) references public.document_links (client_id, id) on delete cascade
);
comment on table private.document_link_tokens is
  'One stored token hash per send of a /d/ link (funding spec §13.1): each works until its own expiry; Turn off ends all.';
create index document_link_tokens_link_idx on private.document_link_tokens (client_id, link_id, reason, created_at);
revoke all on private.document_link_tokens from public, anon, authenticated, service_role; -- definers only

-- The link whose token has this hash, for this client: not turned off, and the hash either the link's own first one (live until its own
-- expiry and at most 14 days after the server issued it, so a token pushing the link's expiry never lengthens the first token's life) or a
-- token row not yet expired. Null otherwise. Both lookups go by a unique hash index.
create function private.document_link_by_token(p_client_id bigint, p_token_hash bytea) returns public.document_links
language sql stable set search_path = ''
as $$
  select l.* from public.document_links l
  where l.client_id = p_client_id and l.revoked_at is null
    and l.id = coalesce(
      (select x.id from public.document_links x
       where x.token_hash = p_token_hash and x.client_id = p_client_id and x.expires_at > now() and x.issued_at > now() - interval '14 days'),
      (select t.link_id from private.document_link_tokens t where t.token_hash = p_token_hash and t.client_id = p_client_id and t.expires_at > now()));
$$;
revoke execute on function private.document_link_by_token(bigint, bytea) from public, anon, authenticated, service_role;

-- The same link, locked for a write; 22023 "link not found" for every dead case, as the link functions have always answered.
create function private.document_link_take(p_client_id bigint, p_token_hash bytea) returns public.document_links
language plpgsql volatile set search_path = ''
as $$
declare
  v public.document_links;
begin
  select * into v from public.document_links l
  where l.client_id = p_client_id and l.id = (private.document_link_by_token(p_client_id, p_token_hash)).id and l.revoked_at is null
  for update;
  if not found then
    raise exception 'link not found' using errcode = '22023';
  end if;
  return v;
end;
$$;
revoke execute on function private.document_link_take(bigint, bytea) from public, anon, authenticated, service_role;

-- A new token row, valid 14 days (LINK_EXPIRY_DAYS), and the link's own expiry pushed to it (R3; at most a year after the link was made,
-- document_links_expiry_ceiling_check).
create function private.link_token_insert(p_client_id bigint, p_link_id bigint, p_token_hash bytea, p_reason text) returns void
language plpgsql volatile set search_path = ''
as $$
declare
  v_expires timestamptz := now() + interval '14 days';
begin
  if octet_length(p_token_hash) is distinct from 32 then
    raise exception 'not a token hash' using errcode = '22023';
  end if;
  insert into private.document_link_tokens (client_id, link_id, token_hash, expires_at, reason) values (p_client_id, p_link_id, p_token_hash, v_expires, p_reason);
  update public.document_links l set expires_at = least(greatest(l.expires_at, v_expires), l.created_at + interval '1 year')
  where l.client_id = p_client_id and l.id = p_link_id;
end;
$$;
revoke execute on function private.link_token_insert(bigint, bigint, bytea, text) from public, anon, authenticated, service_role;

-- resolveDocumentLink (src/lib/vault/link.ts): the link a token opens, with its business's name and time zone, through the one check; no
-- row for a token never issued, expired, of a link turned off or of a client in Deleted (EN100). Service role only: the page has no user.
create function public.document_link_resolve(p_token_hash bytea)
returns table (link_id bigint, client_id bigint, contact_id bigint, opportunity_id bigint, business text, timezone text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client bigint := coalesce((select l.client_id from public.document_links l where l.token_hash = p_token_hash),
                              (select t.client_id from private.document_link_tokens t where t.token_hash = p_token_hash));
  v_link public.document_links;
begin
  if v_client is null then
    return;
  end if;
  v_link := private.document_link_by_token(v_client, p_token_hash);
  return query select v_link.id, v_link.client_id, v_link.contact_id, v_link.opportunity_id, c.name, c.timezone
               from public.clients c where v_link.id is not null and c.id = v_link.client_id and c.deleted_at is null;
end;
$$;
revoke execute on function public.document_link_resolve(bytea) from public, anon, authenticated;
grant execute on function public.document_link_resolve(bytea) to service_role;

-- The send path's token (src/lib/connectors/client-messages.ts; Copy link and person-approved messages in F1-2b): a token only the server
-- saw, for a link of this client that is not turned off. The intake's first token is funding_intake_submit's alone.
create function public.link_token_add(p_client_id bigint, p_link_id bigint, p_token_hash bytea, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_reason is null or p_reason not in ('staff', 'email', 'continue', 'new_link') then
    raise exception 'not a reason a token is added for' using errcode = '22023';
  end if;
  perform 1 from public.document_links l where l.client_id = p_client_id and l.id = p_link_id and l.revoked_at is null for update;
  if not found then
    raise exception 'not an open link of this client' using errcode = '22023';
  end if;
  perform private.link_token_insert(p_client_id, p_link_id, p_token_hash, p_reason);
end;
$$;
revoke execute on function public.link_token_add(bigint, bigint, bytea, text) from public, anon, authenticated;
grant execute on function public.link_token_add(bigint, bigint, bytea, text) to service_role;

-- ---------------------------------------------------------------- 4. the six link definers on the one check

-- As 20261009185247_document_links_consent_integrity.sql, except that the link is found through private.document_link_by_token.
create or replace function public.link_document_begin(p_client_id bigint, p_token_hash bytea, p_request_id bigint, p_mime text, p_size int,
  p_wrapped_key bytea, p_kek_version text)
returns table (id bigint, storage_path text, class text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_ext text := case p_mime when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
                            when 'image/heic' then 'heic' when 'text/plain' then 'txt' end;
  v_link public.document_links;
  v_class text;
  v_n bigint;
  v_doc public.vault_documents;
begin
  v_link := private.document_link_take(p_client_id, p_token_hash); -- F1-2a: the one check (22023 "link not found")
  select r.class into v_class from public.document_requests r
  where r.client_id = p_client_id and r.link_id = v_link.id and r.id = p_request_id
    and r.kind in ('document', 'stip') and r.status in ('needed', 'replace')
  for update;
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;
  if v_ext is null then
    raise exception 'unknown file type' using errcode = '22023';
  end if;
  if v_link.uploads >= 50 then -- LINK_MAX_FILES
    raise exception 'upload limit' using errcode = '22023';
  end if;
  update public.document_links l set uploads = l.uploads + 1 where l.id = v_link.id;

  -- ponytail: two uploads begun at the same moment can get the same number; a name labels a file, it is not a key (as Task 7).
  select count(*) + 1 into v_n
  from public.vault_documents d
  where d.client_id = p_client_id and d.class = v_class
    and case when v_link.opportunity_id is not null then d.opportunity_id = v_link.opportunity_id
             else d.contact_id = v_link.contact_id end;

  insert into public.vault_documents as d (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source,
                                           uploaded_by, storage_path)
  values (p_client_id, v_link.contact_id, v_link.opportunity_id, v_class, replace(v_class, '_', '-') || '-' || v_n || '.' || v_ext, p_mime,
          p_size, 'pending', 'link', null, p_client_id || '/' || gen_random_uuid())
  returning * into v_doc;
  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  values (p_client_id, v_doc.id, p_wrapped_key, p_kek_version);
  update public.document_requests r set vault_document_id = v_doc.id where r.id = p_request_id;

  return query select v_doc.id, v_doc.storage_path, v_doc.class;
end;
$$;

-- As 20261009185247_document_links_consent_integrity.sql, except that the link is found through private.document_link_by_token.
create or replace function public.link_document_complete(p_client_id bigint, p_token_hash bytea, p_document_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link_id bigint;
  v_request_id bigint;
begin
  v_link_id := (private.document_link_take(p_client_id, p_token_hash)).id; -- F1-2a: the one check (22023 "link not found")
  select r.id into v_request_id from public.document_requests r
  where r.client_id = p_client_id and r.link_id = v_link_id and r.vault_document_id = p_document_id and r.status in ('needed', 'replace')
  for update;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where v_request_id is not null and d.client_id = p_client_id and d.id = p_document_id and d.status = 'pending';
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;

  update public.document_requests r set status = 'received', received_at = now() where r.id = v_request_id;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, null, 'document', p_document_id, 'upload');
end;
$$;

-- As 20261009185247_document_links_consent_integrity.sql, except that the link is found through private.document_link_by_token.
create or replace function public.link_authorize(p_client_id bigint, p_token_hash bytea, p_request_id bigint, p_ip text, p_user_agent text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links;
  v_request public.document_requests;
  v_contact public.contacts;
  v_scope jsonb;
  v_id bigint;
begin
  v_link := private.document_link_take(p_client_id, p_token_hash); -- F1-2a: the one check (22023 "link not found")
  select * into v_request from public.document_requests r
  where r.client_id = p_client_id and r.link_id = v_link.id and r.id = p_request_id and r.kind = 'authorization' and r.status = 'needed'
  for update;
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;
  if v_request.authorization_kind = 'application'
     and ((v_link.opportunity_id is not null
           and not exists (select 1 from public.opportunities o
                           where o.client_id = p_client_id and o.id = v_link.opportunity_id and o.contact_id = v_link.contact_id))
          or (v_link.opportunity_id is null and v_request.scope ? 'attested')) then
    raise exception 'request not found' using errcode = '22023';
  end if;
  select * into v_contact from public.contacts c where c.client_id = p_client_id and c.id = v_link.contact_id;

  v_scope := (v_request.scope - 'signer' - 'opportunity_id') || jsonb_build_object('signer', jsonb_strip_nulls(jsonb_build_object(
    'name', left(nullif(btrim(concat_ws(' ', v_contact.first_name, v_contact.last_name)), ''), 200),
    'email', left(v_contact.email, 320), 'phone', left(v_contact.phone, 320))));
  if v_request.authorization_kind = 'application' and v_link.opportunity_id is not null then
    v_scope := v_scope || jsonb_build_object('opportunity_id', v_link.opportunity_id);
  end if;

  insert into public.authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, ip, user_agent)
  select p_client_id, v_link.contact_id, v_link.opportunity_id, t.kind, t.id, t.body_sha256, 'granted', v_scope, left(p_ip, 100),
         left(p_user_agent, 400)
  from public.authorization_texts t
  where t.client_id = p_client_id and t.id = v_request.text_id and t.kind = v_request.authorization_kind
  returning id into v_id;
  if v_id is null then
    raise exception 'request not found' using errcode = '22023';
  end if;

  if v_request.authorization_kind = 'application' and v_link.opportunity_id is not null
     and jsonb_typeof(v_request.scope -> 'attested') = 'object' then
    update public.opportunities o set custom = o.custom || (v_request.scope -> 'attested')
    where o.client_id = p_client_id and o.id = v_link.opportunity_id;
  end if;
  if v_request.authorization_kind = 'texts' then
    insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
    values (p_client_id, v_link.contact_id, 'sms', 'transactional', 'granted', 'document link', 'authorization #' || v_id);
  end if;
  update public.document_requests r set status = 'done', authorization_id = v_id where r.id = p_request_id;
  return v_id;
end;
$$;

-- As 20261011025921_plans_final_fixes.sql, except that the link is found through private.document_link_by_token.
create or replace function public.link_disclosure_key(p_client_id bigint, p_token_hash bytea, p_offer_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_doc public.vault_documents;
  v_secret private.vault_secrets;
  v_link_id bigint := (private.document_link_by_token(p_client_id, p_token_hash)).id; -- F1-2a: the one check
begin
  select d.* into v_doc
  from public.document_links l
  join public.clients c on c.id = l.client_id
  join public.opportunities deal on deal.client_id = l.client_id and deal.id = l.opportunity_id and deal.contact_id = l.contact_id
  join public.offers o on o.client_id = l.client_id and o.opportunity_id = l.opportunity_id
  join public.submissions u on u.client_id = o.client_id and u.id = o.submission_id
  join public.vault_documents d on d.client_id = o.client_id and d.id = o.disclosure_document_id
  where l.client_id = p_client_id and l.id = v_link_id
    and o.id = p_offer_id and o.published_at is not null
    and u.status not in ('declined', 'withdrawn')
    and (o.expires_on is null or o.expires_on >= (now() at time zone c.timezone)::date)
    and d.status = 'stored';
  select * into v_secret from private.vault_secrets s where s.client_id = p_client_id and s.document_id = v_doc.id;
  if v_secret.id is null then
    raise exception 'offer not found' using errcode = '22023';
  end if;
  perform private.require_module(p_client_id, 'lender_hub'); -- PL17: offers are the lender hub's, on the link too
  return jsonb_build_object('document_id', v_doc.id, 'class', v_doc.class, 'storage_path', v_doc.storage_path,
                            'wrapped_key', encode(v_secret.wrapped_key, 'base64'), 'kek_version', v_secret.kek_version);
end;
$$;

-- As 20261011025921_plans_final_fixes.sql, except that the link is found through private.document_link_by_token.
create or replace function public.link_offer_choice(p_client_id bigint, p_token_hash bytea, p_offer_id bigint, p_choice text, p_user_agent text) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_offer public.offers;
  v_link_id bigint := (private.document_link_by_token(p_client_id, p_token_hash)).id; -- F1-2a: the one check
begin
  select o.* into v_offer
  from public.document_links l
  join public.clients c on c.id = l.client_id
  join public.opportunities deal on deal.client_id = l.client_id and deal.id = l.opportunity_id and deal.contact_id = l.contact_id
  join public.offers o on o.client_id = l.client_id and o.opportunity_id = l.opportunity_id
  join public.submissions u on u.client_id = o.client_id and u.id = o.submission_id
  where l.client_id = p_client_id and l.id = v_link_id
    and o.id = p_offer_id and o.published_at is not null
    and u.status not in ('declined', 'withdrawn')
    and (o.expires_on is null or o.expires_on >= (now() at time zone c.timezone)::date)
  for update of o;
  if v_offer.id is null then
    raise exception 'offer not found' using errcode = '22023';
  end if;
  perform private.require_module(p_client_id, 'lender_hub'); -- PL17: offers are the lender hub's, on the link too
  if coalesce(p_choice, '') not in ('accepted', 'declined') then
    raise exception 'a choice is accepted or declined' using errcode = '22023';
  end if;
  if v_offer.client_choice is not null then
    raise exception 'This offer''s choice is already recorded.' using errcode = '22023';
  end if;
  if v_offer.disclosure_document_id is not null
     and not exists (select 1 from public.vault_access_log g
                     where g.client_id = p_client_id and g.item_kind = 'document' and g.item_id = v_offer.disclosure_document_id
                       and g.action = 'download' and g.user_id is null) then
    raise exception 'Open the disclosure first.' using errcode = '22023';
  end if;
  update public.offers
  set client_choice = p_choice, chosen_at = now(), chosen_user_agent = left(p_user_agent, 300)
  where id = p_offer_id;
end;
$$;

revoke execute on function public.link_document_begin(bigint, bytea, bigint, text, int, bytea, text), public.link_document_complete(bigint, bytea, bigint),
  public.link_authorize(bigint, bytea, bigint, text, text), public.link_disclosure_key(bigint, bytea, bigint),
  public.link_offer_choice(bigint, bytea, bigint, text, text) from public, anon, authenticated;
grant execute on function public.link_document_begin(bigint, bytea, bigint, text, int, bytea, text), public.link_document_complete(bigint, bytea, bigint),
  public.link_authorize(bigint, bytea, bigint, text, text), public.link_disclosure_key(bigint, bytea, bigint),
  public.link_offer_choice(bigint, bytea, bigint, text, text) to service_role;

-- ---------------------------------------------------------------- 5. numbers waiting for review (C1, §13.4)

create table public.vault_value_reviews (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint not null,
  kind text not null check (kind in ('ssn', 'itin', 'ein', 'dob')),
  last4 text not null check (last4 ~ '^([0-9]{4})?$'),
  -- sealed as vault_values is: the value under its own data key with valueContext(client, contact, kind), the key wrapped by the KEK
  ciphertext bytea not null check (octet_length(ciphertext) <= 1024),
  wrapped_key bytea not null check (octet_length(wrapped_key) <= 256),
  kek_version text not null check (kek_version ~ '^v[1-9][0-9]{0,2}$'),
  link_id bigint,
  received_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, contact_id, kind),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade,
  foreign key (client_id, link_id) references public.document_links (client_id, id) on delete set null (link_id)
);
comment on table public.vault_value_reviews is
  'A number given on the portal for a contact that already has one (C1): never replaced until a person with the vault grant decides.';
create index vault_value_reviews_link_idx on public.vault_value_reviews (client_id, link_id);
create trigger set_updated_at before update on public.vault_value_reviews for each row execute function private.set_updated_at();
alter table public.vault_value_reviews enable row level security;
revoke all on public.vault_value_reviews from public, anon, authenticated, service_role;
-- metadata only for members, as vault_values: every column but the sealed parts (column grants, as receptionist_sessions); the service role
-- reads (the portal's reads, src/lib/vault/link.ts portalView, select only the kind); only the definers write it
grant select (id, client_id, contact_id, kind, last4, link_id, received_at, created_at, updated_at) on public.vault_value_reviews to authenticated;
grant select on public.vault_value_reviews to service_role;
create policy vault_value_reviews_select on public.vault_value_reviews for select to authenticated
  using (client_id = any (array(select private.vault_client_ids())));

-- Use the new number (it replaces the stored value: the vault log and audit_log record both) or keep the one on file (the review row goes).
-- Owners, admins and staff with the vault grant (CR007), with MFA verified in the last 5 minutes (42501).
create function public.vault_value_review_decide(p_review_id bigint, p_use_new boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.vault_value_reviews;
  v_id bigint;
  v_held boolean;
begin
  select * into r from public.vault_value_reviews x where x.id = p_review_id for update;
  if not found or r.client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant decide a number.' using errcode = 'CR007';
  end if;
  if not private.mfa_fresh() then
    raise exception 'Verify your sign-in code again first.' using errcode = '42501';
  end if;
  if p_use_new is null then
    raise exception 'use the new number or keep the one on file' using errcode = '22023';
  end if;
  select v.id, v.legal_hold into v_id, v_held from public.vault_values v
  where v.client_id = r.client_id and v.contact_id = r.contact_id and v.kind = r.kind
  for update;
  if p_use_new then
    if v_held then
      raise exception 'A vault item under legal hold cannot be changed.' using errcode = '55000';
    end if;
    if v_id is null then
      insert into public.vault_values (client_id, contact_id, kind, last4, received_on, updated_by)
      values (r.client_id, r.contact_id, r.kind, r.last4, current_date, (select auth.uid()))
      returning id into v_id;
    else
      update public.vault_values v set last4 = r.last4, received_on = current_date, updated_by = (select auth.uid()), disposed_at = null where v.id = v_id;
    end if;
    insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
    values (r.client_id, v_id, r.wrapped_key, r.ciphertext, r.kek_version)
    on conflict (value_id) do update set wrapped_key = excluded.wrapped_key, ciphertext = excluded.ciphertext, kek_version = excluded.kek_version;
    insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (r.client_id, (select auth.uid()), 'value', v_id, 'replace');
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = r.client_id), r.client_id,
                        case when p_use_new then 'vault.review_used' else 'vault.review_kept' end, 'vault_value_review', r.id::text, null,
                        jsonb_build_object('contact_id', r.contact_id, 'kind', r.kind, 'value_id', v_id), (select auth.uid()));
  update public.tasks t set done_at = now() where t.client_id = r.client_id and t.engine_key = 'vault_review:' || r.id and t.done_at is null;
  delete from public.vault_value_reviews x where x.id = r.id;
end;
$$;
revoke execute on function public.vault_value_review_decide(bigint, boolean) from public, anon, service_role;
grant execute on function public.vault_value_review_decide(bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- 6. the counters (in SQL: every server shares them)

create table private.funding_intake_hits (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  ip_hash bytea not null check (octet_length(ip_hash) = 32),
  at timestamptz not null default now()
);
create index funding_intake_hits_idx on private.funding_intake_hits (client_id, ip_hash, at);
create index funding_intake_hits_at_idx on private.funding_intake_hits (client_id, at);
revoke all on private.funding_intake_hits from public, anon, authenticated, service_role;

create table private.link_details_hits (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  link_id bigint not null,
  at timestamptz not null default now(),
  foreign key (client_id, link_id) references public.document_links (client_id, id) on delete cascade
);
create index link_details_hits_idx on private.link_details_hits (client_id, link_id, at);
revoke all on private.link_details_hits from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 7. client_messages: the system emails (I16)

alter table public.client_messages
  add column approval text not null default 'person' check (approval in ('person', 'system')),
  add column link_id bigint,
  add constraint client_messages_link_fkey foreign key (client_id, link_id) references public.document_links (client_id, id) on delete cascade,
  -- I16: the two system templates, and only they, are system messages, each with its link (no member queues one: their approval is 'person')
  add constraint client_messages_system_check check ((approval = 'system') = (template in ('application_continue', 'link_new'))
                                                     and (approval <> 'system' or link_id is not null)),
  drop constraint client_messages_status_check,
  add constraint client_messages_status_check check (status in ('queued', 'sent', 'task', 'cancelled'));
create index client_messages_link_idx on public.client_messages (client_id, link_id);

-- One of the two system emails for a link, to its contact (the address on file: the send reads the contact), at most 3 a day per link for the
-- two together (counted from the queued rows, so a burst before the engine's tick cannot pass it). The link row is locked so two asks at once
-- count each other. True when queued.
create function private.link_system_email(p_link public.document_links, p_template text) returns boolean
language plpgsql volatile set search_path = ''
as $$
begin
  perform 1 from public.document_links l where l.id = p_link.id for update;
  if (select count(*) from public.client_messages m
      where m.client_id = p_link.client_id and m.link_id = p_link.id and m.approval = 'system' and m.created_at > now() - interval '24 hours') >= 3 then
    return false;
  end if;
  insert into public.client_messages (client_id, contact_id, opportunity_id, template, content_class, fallback_title, assignee_user_id, due_at, approval, link_id)
  select p_link.client_id, p_link.contact_id, p_link.opportunity_id, p_template, 'document',
         case p_template when 'application_continue' then 'Send the client: Continue your application' else 'Send the client: Your new link' end,
         (select o.owner_user_id from public.opportunities o where o.client_id = p_link.client_id and o.id = p_link.opportunity_id), now(), 'system', p_link.id;
  return true;
end;
$$;
revoke execute on function private.link_system_email(public.document_links, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 8. the online application (§11)

-- The client a /apply/<slug> page is for: on the funding pack, its plan holding the lender hub, not in Deleted. Null otherwise (the page is 404).
create function private.funding_intake_client(p_client text) returns public.clients
language sql stable set search_path = ''
as $$
  select c.* from public.clients c
  where c.booking_slug = p_client and c.pack_key = 'funding' and c.deleted_at is null and private.client_has_module(c.id, 'lender_hub');
$$;
revoke execute on function private.funding_intake_client(text) from public, anon, authenticated, service_role;

-- The answer checks the definers repeat (22023 for each refusal): a string of p_min to p_max characters with no identity or card number,
-- and a whole number in bounds.
create function private.intake_text(p jsonb, p_key text, p_min int, p_max int) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := btrim(coalesce(p ->> p_key, ''));
begin
  if (p ? p_key and jsonb_typeof(p -> p_key) not in ('string', 'null')) or char_length(v) not between p_min and p_max
     or private.sensitive_kind(v) is not null then
    raise exception 'an answer out of bounds: %', p_key using errcode = '22023';
  end if;
  return nullif(v, '');
end;
$$;
create function private.intake_int(p jsonb, p_key text, p_min bigint, p_max bigint) returns bigint
language plpgsql immutable set search_path = ''
as $$
begin
  if jsonb_typeof(p -> p_key) is distinct from 'number' or (p ->> p_key)::numeric <> floor((p ->> p_key)::numeric)
     or (p ->> p_key)::numeric not between p_min and p_max then
    raise exception 'an answer out of bounds: %', p_key using errcode = '22023';
  end if;
  return (p ->> p_key)::bigint;
end;
$$;
revoke execute on function private.intake_text(jsonb, text, int, int), private.intake_int(jsonb, text, bigint, bigint) from public, anon, authenticated, service_role;

-- The warnings' summary (§11.3), over the active lenders with an active agreement and their business criteria: each bar the lowest every
-- lender states (null when a row leaves it unstated, so it never warns), the highest minimum age for the positive note, the lowest stated cap
-- on open advances, and the states and industries every row excludes. Numbers and words only, never a lender's name. Also the business's
-- name. Null for a page that does not exist. Service role only.
create function public.funding_intake_view(p_client text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  with c as (select x.id, x.name from private.funding_intake_client(p_client) x where x.id is not null),
  n as (select l.id from c join public.lenders l on l.client_id = c.id and l.status = 'active'
        where exists (select 1 from public.lender_agreements a where a.client_id = l.client_id and a.lender_id = l.id and a.status = 'active')),
  -- each lender's business criteria; a lender with none is one row of nulls (it states nothing, so it excludes nobody)
  r as (select n.id as lender_id, k.min_months, k.min_monthly_revenue_cents, k.min_score, k.max_positions, k.excluded_states, k.excluded_industries
        from n left join public.lender_criteria k on k.client_id = (select id from c) and k.lender_id = n.id
          and coalesce(k.product, '') not in ('Personal loan', '0% card', 'Consolidation loan')),
  per_lender as (select r.lender_id, case when bool_and(r.min_months is not null) then min(r.min_months) end as min_months,
                        case when bool_and(r.max_positions is not null) then max(r.max_positions) end as cap
                 from r group by r.lender_id)
  select jsonb_build_object(
    'business', c.name,
    'summary', jsonb_build_object(
      'lenders', (select count(*) from n),
      'minMonths', (select case when bool_and(r.min_months is not null) then min(r.min_months) end from r),
      'maxMinMonths', (select case when bool_and(p.min_months is not null) then max(p.min_months) end from per_lender p),
      'minMonthlyRevenueCents', (select case when bool_and(r.min_monthly_revenue_cents is not null) then min(r.min_monthly_revenue_cents) end from r),
      'minScore', (select case when bool_and(r.min_score is not null) then min(r.min_score) end from r),
      'minMaxPositions', (select min(p.cap) from per_lender p),
      'excludedStates', coalesce((select jsonb_agg(distinct s) from r, unnest(r.excluded_states) s
                                  where not exists (select 1 from r x where not (s = any (coalesce(x.excluded_states, '{}'))))), '[]'),
      'excludedIndustries', coalesce((select jsonb_agg(distinct i) from r, unnest(r.excluded_industries) i
                                      where not exists (select 1 from r x where not (i = any (coalesce(x.excluded_industries, '{}'))))), '[]')))
  from c;
$$;
revoke execute on function public.funding_intake_view(text) from public, anon, authenticated;
grant execute on function public.funding_intake_view(text) to service_role;

-- One try of the public form (§11.5), on booking_take's pattern: 'gone' for a page that does not exist, 'ip' for the sixth try in an hour
-- from one IP [A], 'client' past 200 in a day for the client [A]; else null and the try is counted. Hits older than a day go here.
-- ponytail: counted without a lock, so tries at the same instant can pass a limit by a few, as booking_take; a lock per IP if that matters.
create function public.funding_intake_take(p_client text, p_ip text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint := (private.funding_intake_client(p_client)).id;
  v_ip bytea := sha256(convert_to(coalesce(left(nullif(btrim(p_ip), ''), 100), 'unknown'), 'UTF8'));
begin
  if v_client is null then
    return 'gone';
  end if;
  delete from private.funding_intake_hits h where h.client_id = v_client and h.at < now() - interval '1 day';
  if (select count(*) from private.funding_intake_hits h where h.client_id = v_client and h.ip_hash = v_ip and h.at > now() - interval '1 hour') >= 5 then
    return 'ip';
  end if;
  if (select count(*) from private.funding_intake_hits h where h.client_id = v_client) >= 200 then
    return 'client';
  end if;
  insert into private.funding_intake_hits (client_id, ip_hash) values (v_client, v_ip);
  return null;
end;
$$;
revoke execute on function public.funding_intake_take(text, text) from public, anon, authenticated;
grant execute on function public.funding_intake_take(text, text) to service_role;

-- A portal link for a contact's deal with the portal's first requests (§14.4): the secure details, the statements, an ID, the two
-- permissions (each only when its text is published) and the application. Its own hash is one nobody holds; tokens are rows.
create function private.funding_link_make(p_client_id bigint, p_contact_id bigint, p_deal_id bigint, p_source text) returns public.document_links
language plpgsql volatile set search_path = ''
as $$
declare
  v public.document_links;
begin
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, source)
  values (p_client_id, p_contact_id, p_deal_id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), now() + interval '14 days', p_source)
  returning * into v;
  insert into public.document_requests (client_id, link_id, kind, position, title, class, item_key)
  values (p_client_id, v.id, 'details', 1, 'Your identity numbers (secure)', null, 'details'),
         (p_client_id, v.id, 'document', 2, 'Business bank statements, last 3 months, all pages', 'bank_statement', 'bank_statements'),
         (p_client_id, v.id, 'document', 3, 'A photo ID for each owner', 'identity', 'owner_id');
  insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select p_client_id, v.id, 'authorization', 3 + row_number() over (order by k.n), t.title, k.kind, t.id, k.scope
  from (values (1, 'data_sharing', '{"lender_classes": ["Banks and SBA lenders", "Term loan lenders", "Equipment finance lenders", "Merchant cash advance providers",
                                     "Revenue-based financing providers", "Card issuers", "Lending marketplaces (they pass your file to many lenders)"],
                                     "data_classes": ["Application", "Bank statements", "Business documents", "ID documents"]}'::jsonb),
               (2, 'credit_pull', '{"pull_type": "soft"}'::jsonb)) k (n, kind, scope)
  join lateral (select x.id, x.title from public.authorization_texts x where x.client_id = p_client_id and x.kind = k.kind order by x.version desc limit 1) t on true;
  insert into public.document_requests (client_id, link_id, kind, position, title)
  select p_client_id, v.id, 'application', count(*) + 1, 'Review and sign your application' from public.document_requests r where r.client_id = p_client_id and r.link_id = v.id;
  return v;
end;
$$;
revoke execute on function private.funding_link_make(bigint, bigint, bigint, text) from public, anon, authenticated, service_role;

-- Step 1 of the online application (§11.4), after the route's honeypot, take and zod; the bounds checked again here. 'gone' for a page that
-- does not exist; else the page's answer, the same body whatever the email:
--  * 'portal': a new person (no contact of the client has the email, matched on lower(email)): the contact, a business funding deal at New
--    Application, the portal link (online_application) with its first requests, its first token (p_token_hash, the route's: EN153), the
--    consent rows with their evidence and one audit row (actor null, source form). With save (Save and finish later): no token; the continue
--    email instead, and the answer is 'email'.
--  * 'email' (C1): a contact already has the email. Nothing typed touches that contact and no token is issued: the continue email goes to the
--    address on file, on the newest open business deal's link (a new deal and link when it has none; a link with the first requests when
--    the deal has none), and what was typed is a deal note for staff. With several contacts on the email, the one with the newest open
--    business funding deal, else the most recently updated (m2).
create function public.funding_intake_submit(p_client text, p_answers jsonb, p_ip text, p_user_agent text, p_form_version int, p_form_sha256 bytea,
  p_token_hash bytea) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  c public.clients := private.funding_intake_client(p_client);
  v_first text;
  v_last text;
  v_email text := lower(btrim(coalesce(p_answers ->> 'email', '')));
  v_phone text := btrim(coalesce(p_answers ->> 'phone', ''));
  v_share bigint;
  v_texts boolean := coalesce((p_answers ->> 'texts')::boolean, false);
  v_marketing boolean := coalesce((p_answers ->> 'marketing')::boolean, false);
  v_save boolean := coalesce((p_answers ->> 'save')::boolean, false);
  v_utm text;
  v_evidence text;
  v_pipeline bigint;
  v_stage bigint;
  v_contact bigint;
  v_deal bigint;
  v_link public.document_links;
  v_name text;
begin
  if c.id is null then
    return 'gone';
  end if;
  if jsonb_typeof(p_answers) is distinct from 'object' or octet_length(p_token_hash) is distinct from 32 or p_form_version is null
     or octet_length(p_form_sha256) is distinct from 32 then
    raise exception 'not an application' using errcode = '22023';
  end if;
  v_first := private.intake_text(p_answers, 'first_name', 1, 100);
  v_last := private.intake_text(p_answers, 'last_name', 1, 100);
  if char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or v_phone !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'an answer out of bounds: email or phone' using errcode = '22023';
  end if;
  v_share := private.intake_int(p_answers, 'ownership_percent', 1, 100);
  v_utm := concat_ws(' / ', private.intake_text(p_answers, 'utm_source', 0, 100), private.intake_text(p_answers, 'utm_medium', 0, 100),
                     private.intake_text(p_answers, 'utm_campaign', 0, 100));
  select p.id, s.id into v_pipeline, v_stage from public.pipelines p join public.pipeline_stages s on s.pipeline_id = p.id and s.key = 'new_application'
  where p.client_id = c.id and p.key = 'business_funding';
  if v_stage is null then
    raise exception 'the client has no business funding pipeline' using errcode = '22023';
  end if;

  -- C1: any contact of this client with this email, whatever it has
  select k.id into v_contact
  from public.contacts k
  left join lateral (select max(o.created_at) as newest from public.opportunities o
                     where o.client_id = k.client_id and o.contact_id = k.id and o.pipeline_id = v_pipeline and o.status = 'open') d on true
  where k.client_id = c.id and k.email_key = v_email
  order by d.newest desc nulls last, k.updated_at desc, k.id desc
  limit 1;

  if v_contact is not null then
    select o.id into v_deal from public.opportunities o
    where o.client_id = c.id and o.contact_id = v_contact and o.pipeline_id = v_pipeline and o.status = 'open'
    order by o.created_at desc, o.id desc limit 1;
    if v_deal is null then
      select coalesce(nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), ''), 'Online application') into v_name from public.contacts k where k.id = v_contact;
      insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name) values (c.id, v_pipeline, v_stage, v_contact, left(v_name, 200))
      returning id into v_deal;
      v_link := private.funding_link_make(c.id, v_contact, v_deal, 'online_application');
    else
      select l.* into v_link from public.document_links l
      where l.client_id = c.id and l.opportunity_id = v_deal and l.contact_id = v_contact and l.revoked_at is null
      order by l.created_at desc, l.id desc limit 1;
      if v_link.id is null then
        v_link := private.funding_link_make(c.id, v_contact, v_deal, 'staff'); -- a staff-entered file stays one (I13)
      end if;
    end if;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body)
    values (c.id, v_contact, v_deal, 'note', jsonb_build_object('text', left(format('Typed on the online application: name %s, phone %s%s.', concat_ws(' ', v_first, v_last), v_phone,
      concat(case when v_texts then '; texts box ticked' end, case when v_marketing then '; other funding options box ticked' end)), 2000)));
    perform private.link_system_email(v_link, 'application_continue');
    perform private.audit(c.agency_id, c.id, 'funding.intake', 'opportunity', v_deal::text, null, jsonb_build_object('source', 'form', 'path', 'on_file'), null);
    return 'email';
  end if;

  insert into public.contacts (client_id, first_name, last_name, email, phone, source, custom)
  values (c.id, v_first, v_last, v_email, v_phone, 'Online application',
          jsonb_build_object('ownership_percent', v_share, 'lead_source_detail', concat_ws(' · ', 'Online application', nullif(v_utm, ''))))
  returning id into v_contact;
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  values (c.id, v_pipeline, v_stage, v_contact, left(concat_ws(' ', v_first, v_last), 200))
  returning id into v_deal;
  v_link := private.funding_link_make(c.id, v_contact, v_deal, 'online_application');
  v_evidence := left(format('online application form v%s, text sha256 %s, ip %s, browser %s', p_form_version, encode(p_form_sha256, 'hex'),
                            coalesce(left(nullif(btrim(p_ip), ''), 100), 'unknown'), coalesce(left(nullif(btrim(p_user_agent), ''), 300), 'unknown')), 1000);
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select c.id, v_contact, x.channel, x.purpose, 'granted', 'online application', v_evidence
  from (values ('email', 'transactional', true), ('voice', 'transactional', true), ('email', 'marketing', v_marketing), ('voice', 'marketing', v_marketing),
               ('sms', 'transactional', v_texts)) x (channel, purpose, given)
  where x.given;
  perform private.audit(c.agency_id, c.id, 'funding.intake', 'opportunity', v_deal::text, null, jsonb_build_object('source', 'form', 'path', 'new'), null);
  if v_save then
    perform private.link_system_email(v_link, 'application_continue');
    return 'email';
  end if;
  perform private.link_token_insert(c.id, v_link.id, p_token_hash, 'intake');
  return 'portal';
end;
$$;
revoke execute on function public.funding_intake_submit(text, jsonb, text, text, int, bytea, bytea) from public, anon, authenticated;
grant execute on function public.funding_intake_submit(text, jsonb, text, text, int, bytea, bytea) to service_role;

-- ---------------------------------------------------------------- 9. the portal's definers (§11.4, §13)

-- Steps 2 and 3 (the route ran the same zod schema; the bounds are checked again here). Only on a link that asks for the application, not yet
-- signed, of an open deal. Step 2 writes the deal's business fields and its name, a company only when the contact has none (linked to the
-- contact and the deal), never an existing one (a different legal name is a staff task, C1), and other owners as contacts on the company
-- unless their email is already on a contact, which is left as it is. Step 3 writes what the business needs.
create function public.link_application_answers(p_client_id bigint, p_token_hash bytea, p_step int, p_answers jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities;
  v_contact public.contacts;
  v_company public.companies;
  v_legal text;
  v_started text;
  v_owner jsonb;
  v_email text;
  v_name text;
  v_set jsonb;
begin
  if jsonb_typeof(p_answers) is distinct from 'object' or p_step is null or p_step not in (2, 3) then
    raise exception 'not a step' using errcode = '22023';
  end if;
  if not exists (select 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = v_link.id and r.kind = 'application' and r.status <> 'done') then
    raise exception 'no application to answer' using errcode = '22023'; -- none asked, or signed (a change after signing goes through staff)
  end if;
  select * into v_deal from public.opportunities o
  where o.client_id = p_client_id and o.id = v_link.opportunity_id and o.contact_id = v_link.contact_id and o.status = 'open'
  for update;
  if not found then
    raise exception 'no open file' using errcode = '22023';
  end if;

  if p_step = 3 then
    if p_answers -> 'business_purpose' is distinct from 'true'::jsonb
       or (p_answers ->> 'product' is not null and p_answers ->> 'product' not in ('Term loan', 'Line of credit', 'Equipment', 'SBA', 'Business credit card'))
       or (p_answers ->> 'needed_by' is not null and (p_answers ->> 'needed_by' !~ '^\d{4}-\d{2}-\d{2}$' or (p_answers ->> 'needed_by')::date < current_date)) then
      raise exception 'an answer out of bounds: step 3' using errcode = '22023';
    end if;
    v_set := jsonb_build_object('amount_requested', private.intake_int(p_answers, 'amount_cents', 1, 100000000000),
                                'use_of_funds', private.intake_text(p_answers, 'use_of_funds', 1, 500));
    update public.opportunities o
    set custom = (o.custom - 'needed_by' - 'product') || v_set
                 || jsonb_strip_nulls(jsonb_build_object('needed_by', p_answers ->> 'needed_by', 'product', p_answers ->> 'product'))
    where o.id = v_deal.id;
    return;
  end if;

  v_legal := private.intake_text(p_answers, 'legal_name', 1, 200);
  v_started := p_answers ->> 'started';
  if v_started is null or v_started !~ '^\d{4}-(0[1-9]|1[0-2])$' or v_started > to_char(now(), 'YYYY-MM') or v_started < '1900-01'
     or p_answers ->> 'entity_type' is null or p_answers ->> 'entity_type' not in ('LLC', 'Corporation', 'S corporation', 'Partnership', 'Sole proprietorship', 'Nonprofit')
     or coalesce(p_answers ->> 'state', '') !~ '^[A-Z]{2}$'
     or p_answers ->> 'credit_range' is null or p_answers ->> 'credit_range' not in ('Under 550', '550-599', '600-649', '650-699', '700-749', '750 and up')
     or jsonb_typeof(coalesce(p_answers -> 'owners', '[]')) <> 'array' or jsonb_array_length(coalesce(p_answers -> 'owners', '[]')) > 3 then
    raise exception 'an answer out of bounds: step 2' using errcode = '22023';
  end if;
  v_set := jsonb_build_object(
    'entity_type', p_answers ->> 'entity_type', 'industry', private.intake_text(p_answers, 'industry', 1, 100), 'state', p_answers ->> 'state',
    'business_started_on', v_started || '-01',
    'months_in_business', (extract(year from now())::int - left(v_started, 4)::int) * 12 + extract(month from now())::int - right(v_started, 2)::int,
    'monthly_revenue_stated', private.intake_int(p_answers, 'monthly_sales_cents', 0, 100000000000),
    'existing_advances', private.intake_int(p_answers, 'existing_advances', 0, 2), 'credit_range_stated', p_answers ->> 'credit_range');
  perform private.intake_text(p_answers, 'dba', 0, 200);

  select * into v_contact from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id for update;
  select * into v_company from public.companies x where x.client_id = p_client_id and x.id = v_contact.company_id;
  if v_company.id is null then
    insert into public.companies (client_id, name, custom)
    values (p_client_id, v_legal, jsonb_strip_nulls(jsonb_build_object('dba', private.intake_text(p_answers, 'dba', 0, 200))))
    returning * into v_company;
    update public.contacts k set company_id = v_company.id where k.id = v_contact.id;
  elsif lower(btrim(v_company.name)) <> lower(v_legal) then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
    values (p_client_id, v_contact.id, v_deal.id, left(format('Check the business name: typed %s, on file %s', v_legal, v_company.name), 200), now(), v_deal.owner_user_id,
            left('business_name:' || v_deal.id || ':' || md5(lower(v_legal)), 200))
    on conflict (client_id, engine_key) do nothing;
  end if;
  update public.opportunities o set custom = o.custom || v_set, name = v_legal, company_id = coalesce(o.company_id, v_company.id) where o.id = v_deal.id;

  for v_owner in select e from jsonb_array_elements(coalesce(p_answers -> 'owners', '[]')) e loop
    v_name := private.intake_text(v_owner, 'name', 1, 100);
    v_email := lower(btrim(coalesce(v_owner ->> 'email', '')));
    if char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'an answer out of bounds: an owner''s email' using errcode = '22023';
    end if;
    if not exists (select 1 from public.contacts k where k.client_id = p_client_id and k.email_key = v_email) then -- C1: a contact on file is left as it is
      insert into public.contacts (client_id, company_id, first_name, last_name, email, source, custom)
      values (p_client_id, v_company.id, split_part(v_name, ' ', 1), nullif(btrim(substr(v_name, char_length(split_part(v_name, ' ', 1)) + 1)), ''), v_email,
              'Online application', jsonb_build_object('ownership_percent', private.intake_int(v_owner, 'ownership_percent', 1, 100)));
    end if;
  end loop;
end;
$$;
revoke execute on function public.link_application_answers(bigint, bytea, int, jsonb) from public, anon, authenticated;
grant execute on function public.link_application_answers(bigint, bytea, int, jsonb) to service_role;

-- The secure details (§13.4, C1): p_values, 1 to 3 numbers sealed by the route as the vault seals ([{kind, last4, ciphertext, wrapped_key,
-- kek_version}], the sealed parts in base64), on a link that asks for the details. 10 tries an hour per link [A] (m3): past it, {"limited":
-- true} and nothing is written. A kind the contact has no stored value of is written to vault_values (the EIN as the contact's, as staff
-- entry does) and logged as an upload with the link as the actor; a stored one is never replaced: the new value waits in
-- vault_value_reviews with a staff task. The details item is done once an SSN or ITIN, a date of birth and an EIN are all on file. Answers
-- only what was just given, as kind and last 4, and whether one was on file. Never logs a value.
create function public.link_vault_value_set(p_client_id bigint, p_token_hash bytea, p_values jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v jsonb;
  v_kind text;
  v_cipher bytea;
  v_wrapped bytea;
  v_id bigint;
  v_live boolean;
  v_review bigint;
  v_out jsonb := '[]';
  v_name text;
begin
  if not exists (select 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = v_link.id and r.kind = 'details') then
    raise exception 'request not found' using errcode = '22023';
  end if;
  if jsonb_typeof(p_values) is distinct from 'array' or jsonb_array_length(p_values) not between 1 and 3
     or (select count(distinct e ->> 'kind') from jsonb_array_elements(p_values) e) <> jsonb_array_length(p_values)
     or exists (select 1 from jsonb_array_elements(p_values) e
                where e ->> 'kind' is null or e ->> 'kind' not in ('ssn', 'itin', 'dob', 'ein') or coalesce(e ->> 'last4', '-') !~ '^([0-9]{4})?$'
                   or coalesce(e ->> 'kek_version', '') !~ '^v[1-9][0-9]{0,2}$' or jsonb_typeof(e -> 'ciphertext') <> 'string' or jsonb_typeof(e -> 'wrapped_key') <> 'string')
     or (select count(*) from jsonb_array_elements(p_values) e where e ->> 'kind' in ('ssn', 'itin')) > 1 then
    raise exception 'not a set of numbers' using errcode = '22023';
  end if;
  delete from private.link_details_hits h where h.client_id = p_client_id and h.link_id = v_link.id and h.at < now() - interval '1 day';
  if (select count(*) from private.link_details_hits h where h.client_id = p_client_id and h.link_id = v_link.id and h.at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('limited', true);
  end if;
  insert into private.link_details_hits (client_id, link_id) values (p_client_id, v_link.id);
  select nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), '') into v_name from public.contacts k where k.client_id = p_client_id and k.id = v_link.contact_id;

  for v in select e from jsonb_array_elements(p_values) e loop
    v_kind := v ->> 'kind';
    v_cipher := decode(v ->> 'ciphertext', 'base64');
    v_wrapped := decode(v ->> 'wrapped_key', 'base64');
    if octet_length(v_cipher) not between 1 and 1024 or octet_length(v_wrapped) not between 1 and 256 then
      raise exception 'not a sealed number' using errcode = '22023';
    end if;
    select x.id, exists (select 1 from private.vault_secrets s where s.value_id = x.id) into v_id, v_live
    from public.vault_values x where x.client_id = p_client_id and x.contact_id = v_link.contact_id and x.kind = v_kind
    for update;
    if coalesce(v_live, false) then
      insert into public.vault_value_reviews as r (client_id, contact_id, kind, last4, ciphertext, wrapped_key, kek_version, link_id)
      values (p_client_id, v_link.contact_id, v_kind, v ->> 'last4', v_cipher, v_wrapped, v ->> 'kek_version', v_link.id)
      on conflict (client_id, contact_id, kind) do update
        set last4 = excluded.last4, ciphertext = excluded.ciphertext, wrapped_key = excluded.wrapped_key, kek_version = excluded.kek_version,
            link_id = excluded.link_id, received_at = now()
      returning r.id into v_review;
      insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
      values (p_client_id, v_link.contact_id, v_link.opportunity_id,
              left(format('Check a new %s given on the portal for %s', case v_kind when 'ssn' then 'SSN' when 'itin' then 'ITIN' when 'ein' then 'EIN' else 'date of birth' end,
                          coalesce(v_name, 'this contact')), 200),
              now(), (select o.owner_user_id from public.opportunities o where o.client_id = p_client_id and o.id = v_link.opportunity_id), 'vault_review:' || v_review)
      on conflict (client_id, engine_key) do nothing;
    else
      if v_id is null then
        insert into public.vault_values (client_id, contact_id, kind, last4, received_on) values (p_client_id, v_link.contact_id, v_kind, v ->> 'last4', current_date)
        returning id into v_id;
      else
        update public.vault_values x set last4 = v ->> 'last4', received_on = current_date, updated_by = null, disposed_at = null where x.id = v_id;
      end if;
      insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
      values (p_client_id, v_id, v_wrapped, v_cipher, v ->> 'kek_version')
      on conflict (value_id) do update set wrapped_key = excluded.wrapped_key, ciphertext = excluded.ciphertext, kek_version = excluded.kek_version;
      insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, null, 'value', v_id, 'upload');
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('kind', v_kind, 'last4', v ->> 'last4', 'on_file', coalesce(v_live, false)));
  end loop;

  update public.document_requests r set status = 'done'
  where r.client_id = p_client_id and r.link_id = v_link.id and r.kind = 'details' and r.status <> 'done'
    and (select count(distinct case when k in ('ssn', 'itin') then 'id' else k end)
         from (select x.kind from public.vault_values x join private.vault_secrets s on s.value_id = x.id
               where x.client_id = p_client_id and x.contact_id = v_link.contact_id
               union select y.kind from public.vault_value_reviews y where y.client_id = p_client_id and y.contact_id = v_link.contact_id) q (k)
         where k in ('ssn', 'itin', 'dob', 'ein')) = 3;
  return jsonb_build_object('values', v_out);
end;
$$;
revoke execute on function public.link_vault_value_set(bigint, bytea, jsonb) from public, anon, authenticated;
grant execute on function public.link_vault_value_set(bigint, bytea, jsonb) to service_role;

-- Close my file (§13.6): the open deal moves to the lost stage Changed Mind (the pipeline's first lost stage when it has none) with the
-- reason "Closed by the client", its queued messages are cancelled, its links turned off, the deal owner alerted; after a submission, the
-- owner also gets the task to withdraw the open submissions (they stay until staff withdraw them with the lender). Audited (actor null).
create function public.link_close_file(p_client_id bigint, p_token_hash bytea) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities;
  v_stage bigint;
begin
  select * into v_deal from public.opportunities o
  where o.client_id = p_client_id and o.id = v_link.opportunity_id and o.contact_id = v_link.contact_id and o.status = 'open'
  for update;
  if not found then
    raise exception 'link not found' using errcode = '22023';
  end if;
  select s.id into v_stage from public.pipeline_stages s where s.pipeline_id = v_deal.pipeline_id and s.kind = 'lost'
  order by s.key = 'changed_mind' desc, s.position limit 1;
  if v_stage is null then
    raise exception 'link not found' using errcode = '22023';
  end if;
  perform public.move_opportunity(v_deal.id, v_stage);
  insert into public.activities (client_id, contact_id, opportunity_id, type, body)
  values (p_client_id, v_deal.contact_id, v_deal.id, 'note', jsonb_build_object('text', 'Closed by the client'));
  update public.client_messages m set status = 'cancelled', locked_until = null where m.client_id = p_client_id and m.opportunity_id = v_deal.id and m.status = 'queued';
  update public.document_links l set revoked_at = now() where l.client_id = p_client_id and l.opportunity_id = v_deal.id and l.revoked_at is null;
  if exists (select 1 from public.submissions s where s.client_id = p_client_id and s.opportunity_id = v_deal.id
             and s.status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested', 'offer', 'accepted')) then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
    values (p_client_id, v_deal.contact_id, v_deal.id, 'Withdraw the open submissions: the client closed the file', now(), v_deal.owner_user_id, 'client_close:' || v_deal.id)
    on conflict (client_id, engine_key) do nothing;
  end if;
  if v_deal.owner_user_id is not null then
    perform public.notification_add(p_client_id, v_deal.owner_user_id, left('The client closed their file: ' || v_deal.name, 300),
                                    '/clients/' || p_client_id || '/opportunities/' || v_deal.id, 'client_close:' || v_deal.id);
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'funding.client_close', 'opportunity', v_deal.id::text,
                        null, jsonb_build_object('source', 'portal'), null);
end;
$$;
revoke execute on function public.link_close_file(bigint, bytea) from public, anon, authenticated;
grant execute on function public.link_close_file(bigint, bytea) to service_role;

-- Email me a new link (§13.1, §15.5): the one function that takes a token past its expiry. Any token the link still has a record of (its own
-- first hash, or a token row, expired or not), the link not turned off, its client not in Deleted, its deal (when it has one) open and the
-- link contact's: the new-link email is queued to that contact, under the daily limit, and audited. Answers nothing either way.
create function public.link_new_link_request(p_token_hash bytea) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links;
begin
  select l.* into v_link from public.document_links l where l.token_hash = p_token_hash;
  if v_link.id is null then
    select l.* into v_link from private.document_link_tokens t join public.document_links l on l.client_id = t.client_id and l.id = t.link_id
    where t.token_hash = p_token_hash;
  end if;
  if v_link.id is null or v_link.revoked_at is not null
     or not exists (select 1 from public.clients c where c.id = v_link.client_id and c.deleted_at is null)
     or (v_link.opportunity_id is not null
         and not exists (select 1 from public.opportunities o where o.client_id = v_link.client_id and o.id = v_link.opportunity_id
                         and o.contact_id = v_link.contact_id and o.status = 'open')) then
    return;
  end if;
  if private.link_system_email(v_link, 'link_new') then
    perform private.audit((select c.agency_id from public.clients c where c.id = v_link.client_id), v_link.client_id, 'funding.link_resend', 'document_link',
                          v_link.id::text, null, jsonb_build_object('source', 'portal'), null);
  end if;
end;
$$;
revoke execute on function public.link_new_link_request(bytea) from public, anon, authenticated;
grant execute on function public.link_new_link_request(bytea) to service_role;

-- Email and text preferences (§7, §13.2): other funding options by email, and status texts, on or off; a consent row (source portal) only
-- when the newest one in force says otherwise.
create function public.link_preferences_set(p_client_id bigint, p_token_hash bytea, p_email_marketing boolean, p_texts boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  x record;
begin
  if p_email_marketing is null or p_texts is null then
    raise exception 'say on or off for each' using errcode = '22023';
  end if;
  for x in select * from (values ('email', 'marketing', p_email_marketing), ('sms', 'transactional', p_texts)) v (channel, purpose, wanted) loop
    if (select k.status from public.consents k
        where k.client_id = p_client_id and k.contact_id = v_link.contact_id and k.channel = x.channel and k.purpose = x.purpose
        order by k.captured_at desc, k.id desc limit 1) is distinct from (case when x.wanted then 'granted' else 'revoked' end) then
      insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
      values (p_client_id, v_link.contact_id, x.channel, x.purpose, case when x.wanted then 'granted' else 'revoked' end, 'portal', 'portal preferences, link #' || v_link.id);
    end if;
  end loop;
end;
$$;
revoke execute on function public.link_preferences_set(bigint, bytea, boolean, boolean) from public, anon, authenticated;
grant execute on function public.link_preferences_set(bigint, bytea, boolean, boolean) to service_role;

-- ---------------------------------------------------------------- 10. the sweep (I13, G5) and the nightly trim

-- Hourly. An open business funding deal with an online-application link (made only from this migration on), at a stage before Submitted,
-- whose newest action (the deal, its activities and tasks, its links' requests and tokens, its authorizations) is more than 60 days old [A]:
-- moved to Did not finish, its queued messages cancelled, its links turned off. The owners and admins get the count. Staff-entered and
-- personal funding files are never swept; a client whose pack has no Did not finish stage yet is skipped. 500 a run.
create function private.funding_abandoned_sweep() returns int
language plpgsql set search_path = ''
as $$
declare
  d record;
  v_n int := 0;
  v_counts jsonb := '{}';
  v_client text;
  v_user uuid;
begin
  for d in
    select o.id, o.client_id, lost.id as lost_stage
    from public.opportunities o
    join public.clients c on c.id = o.client_id and c.pack_key = 'funding' and c.deleted_at is null
    join public.pipelines p on p.id = o.pipeline_id and p.key = 'business_funding'
    join public.pipeline_stages s on s.id = o.stage_id
    join public.pipeline_stages sub on sub.pipeline_id = o.pipeline_id and sub.key = 'submitted'
    join public.pipeline_stages lost on lost.pipeline_id = o.pipeline_id and lost.key = 'did_not_finish' and lost.kind = 'lost'
    where o.status = 'open' and s.position < sub.position
      and exists (select 1 from public.document_links l where l.client_id = o.client_id and l.opportunity_id = o.id and l.source = 'online_application')
      and greatest(o.created_at, o.updated_at, o.stage_entered_at,
                   (select max(a.created_at) from public.activities a where a.client_id = o.client_id and a.opportunity_id = o.id),
                   (select max(t.updated_at) from public.tasks t where t.client_id = o.client_id and t.opportunity_id = o.id),
                   (select max(r.updated_at) from public.document_requests r join public.document_links l on l.client_id = r.client_id and l.id = r.link_id
                    where l.client_id = o.client_id and l.opportunity_id = o.id),
                   (select max(t.created_at) from private.document_link_tokens t join public.document_links l on l.client_id = t.client_id and l.id = t.link_id
                    where l.client_id = o.client_id and l.opportunity_id = o.id),
                   (select max(z.captured_at) from public.authorizations z where z.client_id = o.client_id and z.opportunity_id = o.id)) < now() - interval '60 days'
    order by o.client_id, o.id
    limit 500
    for update of o skip locked
  loop
    perform public.move_opportunity(d.id, d.lost_stage);
    update public.client_messages m set status = 'cancelled', locked_until = null where m.client_id = d.client_id and m.opportunity_id = d.id and m.status = 'queued';
    update public.document_links l set revoked_at = now() where l.client_id = d.client_id and l.opportunity_id = d.id and l.revoked_at is null;
    v_n := v_n + 1;
    v_counts := v_counts || jsonb_build_object(d.client_id::text, coalesce((v_counts ->> d.client_id::text)::int, 0) + 1);
  end loop;
  for v_client in select jsonb_object_keys(v_counts) loop
    for v_user in select u from public.engine_owners_and_admins(v_client::bigint) u loop
      perform public.notification_add(v_client::bigint, v_user,
        format('%s online application%s closed as Did not finish after 60 days with no action.', v_counts ->> v_client,
               case when (v_counts ->> v_client)::int = 1 then '' else 's' end),
        '/clients/' || v_client || '/funding', 'funding-sweep:' || to_char(now(), 'YYYYMMDDHH24') || ':' || v_user);
    end loop;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.funding_abandoned_sweep() from public, anon, authenticated, service_role;
select cron.schedule('funding-abandoned-sweep', '29 * * * *', 'select private.funding_abandoned_sweep()');

-- Nightly: token rows 30 days past their expiry [A], and numbers left in review 30 days [A] (their tasks closed).
create function private.funding_intake_trim() returns void
language sql set search_path = ''
as $$
  delete from private.document_link_tokens t where t.expires_at < now() - interval '30 days';
  update public.tasks t set done_at = now()
  from public.vault_value_reviews r
  where r.received_at < now() - interval '30 days' and t.client_id = r.client_id and t.engine_key = 'vault_review:' || r.id and t.done_at is null;
  delete from public.vault_value_reviews r where r.received_at < now() - interval '30 days';
$$;
revoke execute on function private.funding_intake_trim() from public, anon, authenticated, service_role;
select cron.schedule('funding-intake-trim', '43 3 * * *', 'select private.funding_intake_trim()');
