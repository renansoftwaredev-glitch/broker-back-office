-- Task F2-B (funding F-2 spec revision 3, r3.1, §5.2 (a) to (c), §5.5; ruling EN896): the client signs the Fee Agreement inside the CRM.
-- The committed migrations stay as they are; each re-created function starts from its newest body, every guard, search_path, revoke and
-- grant restated.
--  * (a) The agreement's text and terms: private.fee_agreement_body() (the 7 clauses of Renan's PDF word for word, Appendix A, joined by a
--    blank line), private.fee_agreement_sha256() (its hex, 4c1447ea...), private.fee_agreement_terms() (10% of the funded amount, due 2
--    business days after funding, $25 a business day late up to 100 business days, version 1; src/lib/funding/fee-agreement.ts is the twin,
--    tests/fixtures/funding/fee-agreement-terms.json pins both). private.fee_agreement_text_id(client): the client's fee_terms text "Fee
--    agreement 2026", made on first use under a per-client transaction lock (two links made at once share one text).
--  * Scope keys: public.authorization_scope_keys and private.authorization_scope_valid (newest bodies: 20261107020142_funding_fx0_fixes.sql)
--    take due_business_days (0-30), late_cents_per_business_day (1-100000), late_max_business_days (1-365) and agreement_version (1), and
--    any of the 4 only on the agreement's exact terms: "Another fee" never carries them (I1).
--  * (b) A fee request's text, by its scope (private.document_requests_fee, a new before-insert trigger, every caller): the agreement's
--    terms take the agreement's text (title "Fee agreement", item key fee_agreement); any other fee takes the newest fee_terms text whose
--    body hash is not the agreement's, or is refused in plain words (FN011). The request guard (private.document_requests_guard, newest body
--    20261110084637_funding_f1_followups_fix.sql) lets any member add exactly the agreement request, only on a link of the deal's own
--    contact, without the money grant; another fee still needs it (CR007). public.document_link_create (newest body:
--    20261108232611_funding_f1_stips.sql) no longer needs a published fee text for the agreement. private.funding_link_make (newest body:
--    20261107135809_funding_f1_intake.sql) asks the agreement on the applicant's link of a business funding deal, unless their agreement is
--    in force. public.fee_agreement_ask (new, any member): the Missing band's Ask, on the deal's newest open link or a link of its own.
--    private.funding_item_keys gains fee_agreement (tests/fixtures/funding/item-keys.json); private.funding_item_keys_held keeps it off a
--    lender's list and a stip (Trifecta's own document).
--  * (c) Signing it: signing_requests.purpose allows fee_agreement; the portal's definers public.link_fee_agreement_begin and
--    link_fee_agreement_sign (service role, as link_application_document_begin and link_application_sign: hash first, the document stored
--    on the deal as a contract, the request made with no invite email) over private.link_fee_agreement_check and
--    private.fee_agreement_request. The grant is written by link_authorize, unchanged. link_portal_view is not re-created: it already
--    counts only funding_application requests as the application.
--  * C574 (G8): authorizations.scope and document_requests.scope hold fee_bp (and now the late terms) and every member of the client read
--    them. A fee_terms row is now read only by a holder of the money grant (private.money_client_ids: owners, admins, the money grant),
--    except the agreement's own rows (scope has agreement_version): their terms are the published agreement's, the same for every client,
--    and the Missing band and the Apply phase read them for every member. A revocation copies its grant's scope, so it is read where its
--    grant is. The portal (service role) and the definers read as before.

-- ---------------------------------------------------------------- (a) the text and the terms

create function private.fee_agreement_body() returns text
language sql immutable parallel safe set search_path = ''
as $$
  select concat_ws(E'\n\n',
    'I agree that Trifecta Credit Solutions has a loan funding contingency fee of 10% of the total loan amount. The funding contingency fee is due to Trifecta Credit Solutions within 2 business days from receiving access to the funds. A late fee will accrue 2 business days after I receive access to the funds, the accruing late fees will be $25.00 each day Trifecta Credit Solutions accepts payment through their processing company FastAppPros LLC. Once funded you will receive an invoice. Invoices will be submitted through a third-party processing company that accepts check, debit or credit card, or through an ACH bank wire.',
    'I agree that by proceeding with Trifecta Credit Solutions that I am granting Trifecta Credit Solutions power of attorney to represent me, only in the act of the application and loan process, either written, electronically, verbally, or otherwise Trifecta Credit Solutions does not have the authority to either accept or decline any loan on my behalf. I grant Trifecta Credit Solutions the right to communicate with all lenders on my behalf verbally or through e-mail. I also grant access to my credit report and understand that Trifecta Credit Solutions may pull and view my credit report for up to 120 days from ending service with Trifecta Credit Solutions. This would only be required to verify if the loan was taken and if the loan funding contingency fee was not paid.',
    'I understand that Trifecta Credit Solutions may refer me to apply or have me applied from 3-6 different financial establishments. Some credit providers have direct relationships with, and some will use their expert placement skills to obtain my approvals. Each individual lender will do its own credit check.',
    'I will not utilize the same lenders that Trifecta Credit Solutions has applied or recommended to me for up to 120 days regarding an unsecured loan, revenue-based funding, equipment, or credit card lenders. If I decide to accept a loan with any lender that I was recommended or applied to, I understand that their funding contingency fee would be due at that time plus and applicable late charges.',
    'There will never be any application costs or fees to be paid up front. Fees would only be paid if I take the loan and only then after the loan funded to my account.',
    'I am under no obligation to accept any loan presented to me from Trifecta Credit Solutions.',
    'I understand that there will be a late fee of $25 per day if I am not able to make payment within 2 business days of receiving access to the funds.');
$$;
revoke execute on function private.fee_agreement_body() from public, anon, authenticated, service_role;

create function private.fee_agreement_sha256() returns text
language sql immutable parallel safe set search_path = ''
as $$
  select '4c1447ea87c939aa86d3b9ace34d478c7b4f062e8d845ddd87c6c3b75f61c18c'::text;
$$;
revoke execute on function private.fee_agreement_sha256() from public, anon, authenticated, service_role;

create function private.fee_agreement_terms() returns jsonb
language sql immutable parallel safe set search_path = ''
as $$
  select '{"fee_bp": 1000, "fee_basis": "funded_amount", "due_business_days": 2, "late_cents_per_business_day": 2500, "late_max_business_days": 100, "agreement_version": 1}'::jsonb;
$$;
revoke execute on function private.fee_agreement_terms() from public, anon, authenticated, service_role;

-- The client's fee agreement text, made on first use (published by nobody: it is Trifecta's own, word for word, and Settings shows it as
-- fixed). A per-client transaction lock, then a second look, so two links made at once share one text.
create function private.fee_agreement_text_id(p_client_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_hash bytea := decode(private.fee_agreement_sha256(), 'hex');
begin
  select t.id into v_id from public.authorization_texts t
  where t.client_id = p_client_id and t.kind = 'fee_terms' and t.body_sha256 = v_hash order by t.id limit 1;
  if v_id is not null then
    return v_id;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fee_agreement:' || p_client_id, 0));
  select t.id into v_id from public.authorization_texts t
  where t.client_id = p_client_id and t.kind = 'fee_terms' and t.body_sha256 = v_hash order by t.id limit 1;
  if v_id is null then
    insert into public.authorization_texts (client_id, kind, title, body, body_sha256, published_by)
    values (p_client_id, 'fee_terms', 'Fee agreement 2026', private.fee_agreement_body(), v_hash, null)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;
revoke execute on function private.fee_agreement_text_id(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- scope keys (both twins; src/lib/funding/authorizations.ts AUTH_SCOPE_KEYS)

-- As 20261107020142_funding_fx0_fixes.sql, plus the fee agreement's 4 keys for fee_terms.
create or replace function public.authorization_scope_keys(p_kind text) returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select case p_kind
    when 'data_sharing' then array['data_classes', 'lender_classes', 'lender_ids', 'lender_names']
    when 'credit_pull' then array['lender_ids', 'lender_names', 'pull_type']
    when 'application' then array['attested', 'issuer', 'lender_ids', 'lender_names', 'product']
    when 'fee_terms' then array['agreement_version', 'due_business_days', 'fee_basis', 'fee_bp', 'fee_cents', 'late_cents_per_business_day',
                                'late_max_business_days']
    when 'share_summary' then array['reports', 'target_client_id', 'target_name']
    else array[]::text[]
  end;
$$;

revoke execute on function public.authorization_scope_keys(text) from public, anon;
grant execute on function public.authorization_scope_keys(text) to authenticated, service_role;

-- As 20261107020142_funding_fx0_fixes.sql, plus (F2-B) the fee agreement's 4 keys, each bounded, and any of them only on the agreement's
-- exact terms (private.fee_agreement_terms()), so another fee never carries them.
create or replace function private.authorization_scope_valid(p_scope jsonb, p_client_id bigint) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_key text;
begin
  if p_scope ? 'target_client_id' then
    if jsonb_typeof(p_scope -> 'target_client_id') <> 'number' then
      return false;
    end if;
    if not (p_scope ->> 'target_client_id')::numeric in (select private.accessible_client_ids()) then
      return false;
    end if;
  end if;
  if p_scope ? 'target_name' then
    if jsonb_typeof(p_scope -> 'target_name') <> 'string' or char_length(btrim(p_scope ->> 'target_name')) not between 1 and 200 then
      return false;
    end if;
    -- FR28: the name the client is shown is the receiving client's own (snapshotted now; a later rename does not change the consent)
    if p_scope ? 'target_client_id'
       and not exists (select 1 from public.clients c
                       where c.id = (p_scope ->> 'target_client_id')::bigint and c.name = p_scope ->> 'target_name') then
      return false;
    end if;
  end if;
  if p_scope ? 'reports' and jsonb_typeof(p_scope -> 'reports') <> 'boolean' then
    return false;
  end if;
  if p_scope ? 'pull_type' and (p_scope -> 'pull_type') not in ('"soft"'::jsonb, '"hard"'::jsonb) then
    return false;
  end if;
  if p_scope ? 'lender_ids' then
    if jsonb_typeof(p_scope -> 'lender_ids') <> 'array' then
      return false;
    end if;
    -- Task 23: a recipient list names someone
    if jsonb_array_length(p_scope -> 'lender_ids') = 0 then
      return false;
    end if;
    if jsonb_path_exists(p_scope -> 'lender_ids', 'strict $[*] ? (@.type() != "number" || @ < 1 || @.floor() != @)') then
      return false;
    end if;
    -- Task 18: each one of this client's lenders (compared as numeric: an id past bigint is simply no lender)
    if exists (select 1 from jsonb_array_elements(p_scope -> 'lender_ids') e
               where not exists (select 1 from public.lenders l where l.client_id = p_client_id and l.id = (e #>> '{}')::numeric)) then
      return false;
    end if;
  end if;
  -- Task 18, FR28: the lender names the client is shown
  if p_scope ? 'lender_names' then
    if jsonb_typeof(p_scope -> 'lender_names') <> 'array' then
      return false;
    end if;
    if jsonb_array_length(p_scope -> 'lender_names') = 0
       or exists (select 1 from jsonb_array_elements(p_scope -> 'lender_names') e where jsonb_typeof(e) <> 'string') then
      return false;
    end if;
    if p_scope ? 'lender_ids' then
      if jsonb_array_length(p_scope -> 'lender_names') <> jsonb_array_length(p_scope -> 'lender_ids')
         or exists (select 1
                    from jsonb_array_elements(p_scope -> 'lender_ids') with ordinality i (id, n)
                    left join public.lenders l on l.client_id = p_client_id and l.id = (i.id #>> '{}')::numeric
                    where l.name is distinct from (p_scope -> 'lender_names' ->> (i.n - 1)::int)) then
        return false;
      end if;
    elsif exists (select 1 from jsonb_array_elements_text(p_scope -> 'lender_names') e (name)
                  where not exists (select 1 from public.lenders l where l.client_id = p_client_id and l.name = e.name)) then
      return false;
    end if;
  end if;
  foreach v_key in array array['lender_classes', 'data_classes'] loop
    if p_scope ? v_key then
      if jsonb_typeof(p_scope -> v_key) <> 'array' then
        return false;
      end if;
      if jsonb_array_length(p_scope -> v_key) not between 1 and 20
         or exists (select 1 from jsonb_array_elements(p_scope -> v_key) e
                    where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and 60 or btrim(e #>> '{}') = '') then
        return false;
      end if;
    end if;
  end loop;
  foreach v_key in array array['product', 'issuer'] loop
    if p_scope ? v_key and (jsonb_typeof(p_scope -> v_key) <> 'string' or char_length(p_scope ->> v_key) not between 1 and 120
                            or btrim(p_scope ->> v_key) = '') then
      return false;
    end if;
  end loop;
  -- FR29
  if p_scope ? 'product' and not ((p_scope ->> 'product') = any (public.funding_product_options())) then
    return false;
  end if;
  if p_scope ? 'attested' then
    if jsonb_typeof(p_scope -> 'attested') <> 'object' then
      return false;
    end if;
    if jsonb_path_exists(p_scope -> 'attested', 'strict $.* ? (@.type() != "number" || @ < 0 || @ > 100000000000 || @.floor() != @)') then
      return false;
    end if;
  end if;
  -- FX-0 (C397): the fee the client agrees to
  if p_scope ? 'fee_cents' and not coalesce(jsonb_typeof(p_scope -> 'fee_cents') = 'number' and (p_scope ->> 'fee_cents') ~ '^(0|[1-9][0-9]{0,11})$'
                                            and (p_scope ->> 'fee_cents')::bigint <= 100000000000, false) then
    return false;
  end if;
  if p_scope ? 'fee_bp' and not coalesce(jsonb_typeof(p_scope -> 'fee_bp') = 'number' and (p_scope ->> 'fee_bp') ~ '^(0|[1-9][0-9]{0,3})$'
                                         and (p_scope ->> 'fee_bp')::int <= 5000, false) then
    return false;
  end if;
  if p_scope ? 'fee_basis' and (p_scope -> 'fee_basis') not in ('"funded_amount"'::jsonb, '"net_disbursed"'::jsonb) then
    return false;
  end if;
  if (p_scope ? 'fee_bp') <> (p_scope ? 'fee_basis') or (p_scope ? 'fee_cents' and p_scope ? 'fee_bp') then
    return false;
  end if;
  -- F2-B: the fee agreement's terms, each a whole number in its bounds, and any of them only on the agreement's exact terms (I1)
  if p_scope ? 'due_business_days' and not coalesce(jsonb_typeof(p_scope -> 'due_business_days') = 'number'
                                                    and (p_scope ->> 'due_business_days') ~ '^(0|[1-9][0-9]?)$' and (p_scope ->> 'due_business_days')::int <= 30, false) then
    return false;
  end if;
  if p_scope ? 'late_cents_per_business_day' and not coalesce(jsonb_typeof(p_scope -> 'late_cents_per_business_day') = 'number'
                                                              and (p_scope ->> 'late_cents_per_business_day') ~ '^[1-9][0-9]{0,5}$'
                                                              and (p_scope ->> 'late_cents_per_business_day')::int <= 100000, false) then
    return false;
  end if;
  if p_scope ? 'late_max_business_days' and not coalesce(jsonb_typeof(p_scope -> 'late_max_business_days') = 'number'
                                                         and (p_scope ->> 'late_max_business_days') ~ '^[1-9][0-9]{0,2}$'
                                                         and (p_scope ->> 'late_max_business_days')::int <= 365, false) then
    return false;
  end if;
  if p_scope ? 'agreement_version' and (p_scope -> 'agreement_version') is distinct from '1'::jsonb then
    return false;
  end if;
  if p_scope ?| array['due_business_days', 'late_cents_per_business_day', 'late_max_business_days', 'agreement_version']
     and p_scope is distinct from private.fee_agreement_terms() then
    return false;
  end if;
  return true;
end;
$$;

revoke execute on function private.authorization_scope_valid(jsonb, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- (b) a fee request's text, by its scope

-- Every fee request, whoever inserts it (a member's link, funding_link_make, fee_agreement_ask, a script): the agreement's terms take the
-- agreement's own text, titled "Fee agreement" for the client, with the Missing item's key; any other fee takes the newest fee_terms text
-- that is not the agreement's (I1: a 3% box never carries the agreement), or is refused in plain words. Security definer, owned by
-- postgres, called only as a trigger; it runs before the request guard (triggers fire by name), which then checks who may ask it.
create function private.document_requests_fee() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  t public.authorization_texts;
begin
  if new.scope ?| array['due_business_days', 'late_cents_per_business_day', 'late_max_business_days', 'agreement_version'] then
    new.text_id := private.fee_agreement_text_id(new.client_id); -- made on first use, before any read of it
    new.title := 'Fee agreement';
    new.item_key := 'fee_agreement';
  else
    select * into t from public.authorization_texts x
    where x.client_id = new.client_id and x.kind = 'fee_terms' and x.body_sha256 <> decode(private.fee_agreement_sha256(), 'hex')
    order by x.version desc
    limit 1;
    if t.id is null then
      raise exception 'No other fee text is published. Publish one in Settings › Authorizations first.' using errcode = 'FN011';
    end if;
    new.title := t.title;
    new.text_id := t.id;
  end if;
  return new;
end;
$$;
revoke execute on function private.document_requests_fee() from public, anon, authenticated, service_role;
create trigger document_requests_fee before insert on public.document_requests
  for each row when (new.kind = 'authorization' and new.authorization_kind = 'fee_terms') execute function private.document_requests_fee();

-- As 20261110084637_funding_f1_followups_fix.sql, plus (F2-B, §5.2 (b)): a member adds exactly the fee agreement request (its scope is the
-- agreement's terms, which authorization_scope_valid holds to exactly private.fee_agreement_terms(), on the agreement's text, which
-- document_requests_fee set) without the money grant, only on a link of a deal whose contact is the link's; another fee still names the
-- fee and needs the money grant (CR007).
create or replace function private.document_requests_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := current_setting('role') = 'authenticated';
  -- F1-2h fix round 1 (I1): private.stip_request_handoff names the request it hands to another condition; only stip_id may change then
  v_handoff text := case when tg_op = 'UPDATE' and coalesce(current_setting('trifecta.stip_handoff', true), '') = old.id::text then 'stip_id' else '' end;
begin
  if tg_op = 'INSERT' then
    if v_member and not (new.client_id = any (array(select private.accessible_client_ids()))) then
      raise exception 'new row violates row-level security policy for table "document_requests"' using errcode = '42501';
    end if;
    if v_member and (new.status <> 'needed'
                     or num_nonnulls(new.received_at, new.vault_document_id, new.authorization_id, new.reason) > 0
                     or (new.offer_id is not null
                         and coalesce(current_setting('trifecta.offer_publish', true), '') is distinct from new.offer_id::text)) then
      raise exception 'A request starts as needed.' using errcode = '42501';
    end if;
    if v_member and new.stip_id is not null
       and not exists (select 1
                       from public.submission_stips s
                       join public.submissions u on u.client_id = s.client_id and u.id = s.submission_id
                       join public.document_links l on l.client_id = new.client_id and l.id = new.link_id
                       where s.client_id = new.client_id and s.id = new.stip_id and u.opportunity_id = l.opportunity_id) then
      raise exception 'a stip is asked on a link of its deal' using errcode = '22023';
    end if;
    if v_member and not private.authorization_scope_valid(new.scope, new.client_id) then
      raise exception 'a scope value is not valid' using errcode = '22023';
    end if;
    if v_member and new.authorization_kind = 'fee_terms' then
      if new.scope ? 'agreement_version' then
        -- F2-B: the fee agreement, which any member may ask, on a link of the deal's own contact only
        if not exists (select 1 from public.document_links l
                       join public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id and o.contact_id = l.contact_id
                       join public.authorization_texts t on t.client_id = l.client_id and t.id = new.text_id
                                                         and t.body_sha256 = decode(private.fee_agreement_sha256(), 'hex')
                       where l.client_id = new.client_id and l.id = new.link_id) then
          raise exception 'The fee agreement is asked only on a link of the deal''s own contact.' using errcode = '22023';
        end if;
      else
        if not (new.scope ? 'fee_cents' or new.scope ? 'fee_bp') then
          raise exception 'a fee consent names the fee' using errcode = '22023';
        end if;
        if not (new.client_id in (select private.money_client_ids())) then
          raise exception 'Only owners, admins and staff with money access set the client''s fee.' using errcode = 'CR007';
        end if;
      end if;
    end if;
    return new;
  end if;
  if not exists (select 1 from public.clients c where c.id = old.client_id) then
    return new;
  end if;
  if (new.client_id, new.link_id, new.kind, new.position, new.authorization_kind, new.text_id, new.scope)
       is distinct from (old.client_id, old.link_id, old.kind, old.position, old.authorization_kind, old.text_id, old.scope)
     or (old.kind = 'authorization' and (new.class, new.title) is distinct from (old.class, old.title))
     or (v_member
         and (to_jsonb(new) - array['status', 'reason', 'updated_at', v_handoff] is distinct from to_jsonb(old) - array['status', 'reason', 'updated_at', v_handoff]
              or ((new.status, new.reason) is distinct from (old.status, old.reason)
                  and not (old.kind in ('document', 'stip') and old.status in ('received', 'accepted', 'replace')
                           and new.status in ('accepted', 'replace'))))) then
    raise exception 'What a client is asked does not change; staff review a received file only.' using errcode = '42501';
  end if;
  if v_member and (new.status, new.reason) is distinct from (old.status, old.reason)
     and not (old.client_id in (select private.vault_client_ids())) then
    raise exception 'Only someone who can open the file reviews it.' using errcode = 'CR007';
  end if;
  if v_member and new.status = 'accepted' and old.status is distinct from 'accepted'
     and not exists (select 1 from public.vault_documents d
                     where d.client_id = new.client_id and d.id = new.vault_document_id and d.status = 'stored') then
    raise exception 'accept a stored file' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function private.document_requests_guard() from public, anon, authenticated, service_role;

-- As 20261108232611_funding_f1_stips.sql, except (F2-B) that the fee agreement needs no published fee text: document_requests_fee gives it
-- the agreement's own (made on first use), and another fee its text or the plain refusal (FN011).
create or replace function public.document_link_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint,
  p_expires_at timestamptz, p_items jsonb, p_due_at timestamptz) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  v_item jsonb;
  v_scope jsonb;
  v_link_id bigint;
  v_documents bigint;
  v_task_id bigint;
begin
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
  values (p_client_id, p_contact_id, p_opportunity_id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), p_expires_at, (select auth.uid()))
  returning id into v_link_id;

  if not (p_expires_at > now()) then
    raise exception 'a link expires in the future' using errcode = '22023';
  end if;
  if p_opportunity_id is not null
     and not exists (select 1 from public.opportunities o
                     where o.client_id = p_client_id and o.id = p_opportunity_id and o.contact_id = p_contact_id) then
    raise exception 'the deal is not the contact''s' using errcode = '22023';
  end if;
  if coalesce(case when jsonb_typeof(p_items) = 'array' then jsonb_array_length(p_items) end, 0) not between 1 and 50 then
    raise exception 'a link asks for 1 to 50 items' using errcode = '22023';
  end if;

  for v_item in select e from jsonb_array_elements(p_items) e loop
    if coalesce(v_item ->> 'kind', '') not in ('document', 'stip', 'authorization') then
      raise exception 'a link asks for documents, stips and authorizations' using errcode = '22023';
    end if;
    if v_item ->> 'kind' = 'authorization'
       and not (v_item ->> 'authorization_kind' = 'fee_terms' and coalesce(jsonb_typeof(v_item -> 'scope') = 'object' and v_item -> 'scope' ? 'agreement_version', false))
       and not exists (select 1 from public.authorization_texts t where t.client_id = p_client_id and t.kind = v_item ->> 'authorization_kind') then
      raise exception 'no published text for this authorization' using errcode = '22023';
    end if;
    v_scope := coalesce(v_item -> 'scope', '{}');
    if jsonb_typeof(v_scope) <> 'object' then
      raise exception 'a scope is an object' using errcode = '22023';
    end if;
    if v_scope - public.authorization_scope_keys(case when v_item ->> 'kind' = 'authorization' then v_item ->> 'authorization_kind' end)
       <> '{}'::jsonb then
      raise exception 'a scope key that is not on the list for this item' using errcode = '22023';
    end if;
    if v_scope -> 'attested' is not null and p_opportunity_id is null then
      raise exception 'attested figures need the deal they are for' using errcode = '22023';
    end if;
  end loop;

  insert into public.document_requests (client_id, link_id, kind, position, title, class, authorization_kind, text_id, scope, item_key)
  select p_client_id, v_link_id, i.e ->> 'kind',
         row_number() over (order by i.e ->> 'kind' = 'authorization',
                                     array_position(array['e_records', 'data_sharing', 'credit_pull', 'application', 'fee_terms', 'texts',
                                                          'privacy_notice', 'report_import', 'share_summary'], i.e ->> 'authorization_kind'),
                                     i.n),
         case when i.e ->> 'kind' = 'authorization' then t.title else nullif(btrim(i.e ->> 'title'), '') end, -- an authorization: its text's
         i.e ->> 'class', i.e ->> 'authorization_kind', t.id,
         coalesce(i.e -> 'scope', '{}'),
         case when i.e ->> 'kind' in ('document', 'stip') then i.e ->> 'item_key' end
  from jsonb_array_elements(p_items) with ordinality i (e, n)
  left join lateral (select t.id, t.title from public.authorization_texts t
                     where i.e ->> 'kind' = 'authorization' and t.client_id = p_client_id and t.kind = i.e ->> 'authorization_kind'
                     order by t.version desc
                     limit 1) t on true;

  select count(*) into v_documents from public.document_requests r where r.link_id = v_link_id and r.kind in ('document', 'stip');
  if v_documents > 0 then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    values (p_client_id, p_contact_id, p_opportunity_id, format('Documents still missing: %s of %s', v_documents, v_documents), p_due_at,
            (select auth.uid()))
    returning id into v_task_id;
    perform set_config('trifecta.link_reminder', v_link_id::text, true);
    update public.document_links set reminder_task_id = v_task_id where id = v_link_id;
    perform set_config('trifecta.link_reminder', '', true);
  end if;
  return v_link_id;
end;
$$;
revoke execute on function public.document_link_create(bigint, bigint, bigint, timestamptz, jsonb, timestamptz) from public, anon;
grant execute on function public.document_link_create(bigint, bigint, bigint, timestamptz, jsonb, timestamptz) to authenticated;

-- As 20261107135809_funding_f1_intake.sql, plus (F2-B, §5.2 (b)) the fee agreement, before the application, on the applicant's link of a
-- business funding deal: never on a link for another contact than the deal's, and not while their agreement is in force.
create or replace function private.funding_link_make(p_client_id bigint, p_contact_id bigint, p_deal_id bigint, p_source text) returns public.document_links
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
  insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
  select p_client_id, v.id, 'authorization', (select count(*) + 1 from public.document_requests r where r.client_id = p_client_id and r.link_id = v.id),
         'Fee agreement', 'fee_terms', private.fee_agreement_text_id(p_client_id), private.fee_agreement_terms()
  where exists (select 1 from public.opportunities o join public.pipelines p on p.client_id = o.client_id and p.id = o.pipeline_id
                where o.client_id = p_client_id and o.id = p_deal_id and o.contact_id = p_contact_id and p.key = 'business_funding')
    and private.authorization_in_force(p_client_id, p_contact_id, 'fee_terms', '{"agreement_version": 1}') is null;
  insert into public.document_requests (client_id, link_id, kind, position, title)
  select p_client_id, v.id, 'application', count(*) + 1, 'Review and sign your application' from public.document_requests r where r.client_id = p_client_id and r.link_id = v.id;
  return v;
end;
$$;
revoke execute on function private.funding_link_make(bigint, bigint, bigint, text) from public, anon, authenticated, service_role;

-- The Missing band's Ask (§5.2 (b)): any member who reaches the client asks the deal's own contact to sign the fee agreement, on an open
-- business funding deal. Exactly the agreement request goes on the contact's newest open link of the deal (as client_message_approve finds
-- it: EN154, issued or made in the last minute), unless that link already asks it; with none open, on a link of its own. Then the Send
-- dialog sends fee_agreement_ready on that link (or, on a demo client, the page shows its one-time Copy link). Returns the link's id.
create function public.fee_agreement_ask(p_opportunity_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_first text;
  v_link bigint;
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  perform private.require_client_access(v_deal.client_id); -- null (no such deal) is refused like a client out of reach
  if v_deal.status <> 'open'
     or not exists (select 1 from public.pipelines p join public.clients c on c.id = p.client_id
                    where p.client_id = v_deal.client_id and p.id = v_deal.pipeline_id and p.key = 'business_funding' and c.pack_key = 'funding') then
    raise exception 'The fee agreement is asked on an open business funding file.' using errcode = '22023';
  end if;
  if v_deal.contact_id is null then
    raise exception 'Add a contact to this deal first.' using errcode = '22023';
  end if;
  if private.authorization_in_force(v_deal.client_id, v_deal.contact_id, 'fee_terms', '{"agreement_version": 1}') is not null then
    select nullif(btrim(k.first_name), '') into v_first from public.contacts k where k.client_id = v_deal.client_id and k.id = v_deal.contact_id;
    raise exception '%', format('%s already signed the fee agreement.', coalesce(v_first, 'The client')) using errcode = '22023';
  end if;
  select l.id into v_link
  from public.document_links l
  where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id and l.contact_id = v_deal.contact_id
    and l.revoked_at is null and l.expires_at > now() and (l.issued_at is not null or l.created_at > now() - interval '1 minute')
  order by l.created_at desc, l.id desc
  limit 1
  for update;
  if v_link is null then
    insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_by)
    values (v_deal.client_id, v_deal.contact_id, v_deal.id, extensions.digest(extensions.gen_random_bytes(32), 'sha256'), now() + interval '14 days',
            (select auth.uid()))
    returning id into v_link;
  end if;
  if not exists (select 1 from public.document_requests r
                 where r.client_id = v_deal.client_id and r.link_id = v_link and r.kind = 'authorization' and r.authorization_kind = 'fee_terms'
                   and r.scope ? 'agreement_version' and r.status = 'needed') then
    insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
    select v_deal.client_id, v_link, 'authorization', coalesce(max(r.position), 0) + 1, 'Fee agreement', 'fee_terms',
           private.fee_agreement_text_id(v_deal.client_id), private.fee_agreement_terms()
    from public.document_requests r where r.client_id = v_deal.client_id and r.link_id = v_link;
  end if;
  return v_link;
end;
$$;
revoke execute on function public.fee_agreement_ask(bigint) from public, anon;
grant execute on function public.fee_agreement_ask(bigint) to authenticated;

-- As 20261107135809_funding_f1_intake.sql, plus fee_agreement after the identity numbers (the Missing band's order).
create or replace function private.funding_item_keys() returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select array['bank_statements', 'owner_id', 'details', 'fee_agreement', 'articles', 'ein_letter', 'operating_agreement', 'tax_return', 'pnl_ytd',
               'balance_sheet', 'debt_schedule', 'merchant_statements', 'ar_aging', 'equipment_quote', 'sba_1919', 'sba_413', 'voided_check',
               'landlord_letter', 'payoff_letter', 'other']::text[];
$$;
revoke execute on function private.funding_item_keys() from public, anon, authenticated, service_role;

-- As 20261108232611_funding_f1_stips.sql, except that the fee agreement is never a lender's required item or a stip's: it is Trifecta's own.
create or replace function private.funding_item_keys_held() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_keys text[] := array_remove(array_remove(private.funding_item_keys(), 'other'), 'fee_agreement');
begin
  if tg_table_name = 'lender_criteria' then
    if not (new.required_items <@ v_keys) then
      raise exception 'not an item of the catalogue' using errcode = '23514';
    end if;
  elsif new.item_key is not null and not (new.item_key = any (v_keys)) then
    raise exception 'not an item of the catalogue' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.funding_item_keys_held() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- (c) signing it in the portal

alter table public.signing_requests drop constraint signing_requests_purpose_check,
  add constraint signing_requests_purpose_check check (purpose is null or purpose in ('funding_application', 'fee_agreement'));

-- The link's deal, locked, when this link may sign the fee agreement now: a funding client's, the link's contact's and open, with the
-- agreement asked and not yet signed. 22023 with a message the route reads: "not a funding file", "no open file", "already signed" or
-- "no fee agreement to sign" (as private.link_application_check).
create function private.link_fee_agreement_check(p_client_id bigint, p_link public.document_links) returns public.opportunities
language plpgsql set search_path = ''
as $$
declare
  o public.opportunities;
begin
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.pack_key = 'funding') then
    raise exception 'not a funding file' using errcode = '22023';
  end if;
  select * into o from public.opportunities x
  where x.client_id = p_client_id and x.id = p_link.opportunity_id and x.contact_id = p_link.contact_id and x.status = 'open'
  for update;
  if not found then
    raise exception 'no open file' using errcode = '22023';
  end if;
  if not exists (select 1 from public.document_requests r
                 where r.client_id = p_client_id and r.link_id = p_link.id and r.authorization_kind = 'fee_terms' and r.scope ? 'agreement_version'
                   and r.status = 'needed') then
    if exists (select 1 from public.document_requests r
               where r.client_id = p_client_id and r.link_id = p_link.id and r.authorization_kind = 'fee_terms' and r.scope ? 'agreement_version') then
      raise exception 'already signed' using errcode = '22023';
    end if;
    raise exception 'no fee agreement to sign' using errcode = '22023';
  end if;
  return o;
end;
$$;
revoke execute on function private.link_fee_agreement_check(bigint, public.document_links) from public, anon, authenticated, service_role;

-- The portal's agreement request: "Fee agreement", the link's contact its one signer (name and email from the contact), a first link nobody
-- holds until the server issues one, a day to sign, no reminders, the first event 'portal' (as private.funding_application_request's portal
-- branch), purpose fee_agreement.
create function private.fee_agreement_request(p_client_id bigint, p_deal public.opportunities, p_contact_id bigint, p_document_id bigint,
  p_sha256 bytea, p_page_count int) returns public.signing_signers
language plpgsql set search_path = ''
as $$
declare
  k public.contacts;
  r public.signing_requests;
  s public.signing_signers;
  v_email text;
begin
  select * into k from public.contacts x where x.client_id = p_client_id and x.id = p_contact_id;
  if k.id is null then
    raise exception 'contact not found' using errcode = '23503';
  end if;
  v_email := nullif(btrim(k.email), '');
  if v_email is null then
    raise exception 'This contact has no email address.' using errcode = 'SG001';
  end if;
  if octet_length(p_sha256) is distinct from 32 or p_page_count is null or p_page_count not between 1 and 100 then
    raise exception 'not a document' using errcode = '22023';
  end if;
  insert into public.signing_requests (client_id, contact_id, opportunity_id, title, source, original_document_id, original_sha256, page_count,
                                       remind_every_days, sent_by, expires_in_days, purpose)
  values (p_client_id, k.id, p_deal.id, 'Fee agreement', 'text', p_document_id, p_sha256, p_page_count, 0, null, 1, 'fee_agreement')
  returning * into r;
  insert into public.signing_signers (client_id, request_id, position, contact_id, name, email, token_hash, expires_at, status)
  values (p_client_id, r.id, 1, k.id, left(nullif(btrim(concat_ws(' ', nullif(btrim(k.first_name), ''), nullif(btrim(k.last_name), ''))), ''), 200), v_email,
          sha256(extensions.gen_random_bytes(32)), now() + interval '1 day 1 minute', 'sent')
  returning * into s;
  perform private.signing_event(p_client_id, s.id, 'portal', null, null, null);
  perform private.audit(c.agency_id, p_client_id, 'signing.sent', 'signing_request', r.id::text, null,
                        jsonb_build_object('signer_id', s.id, 'document_id', p_document_id, 'purpose', 'fee_agreement', 'portal', true), null)
  from public.clients c where c.id = p_client_id;
  return s;
end;
$$;
revoke execute on function private.fee_agreement_request(bigint, public.opportunities, bigint, bigint, bytea, int) from public, anon, authenticated, service_role;

-- The agreement's composed PDF begun as a pending contract on the deal and its contact (as link_application_document_begin), when this
-- link may sign the agreement now; the route seals it under documentContext(id, 'contract') and link_fee_agreement_sign stores it.
create function public.link_fee_agreement_begin(p_client_id bigint, p_token_hash bytea, p_size int, p_wrapped_key bytea, p_kek_version text)
returns table (id bigint, storage_path text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities := private.link_fee_agreement_check(p_client_id, v_link);
  v_n bigint;
  v_doc public.vault_documents;
begin
  if p_size is null or p_size not between 1 and 10485760 then -- MAX_PDF_BYTES
    raise exception 'not a document' using errcode = '22023';
  end if;
  select count(*) + 1 into v_n from public.vault_documents d
  where d.client_id = p_client_id and d.class = 'contract' and d.mime = 'application/pdf' and d.opportunity_id = v_deal.id;
  insert into public.vault_documents as d (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  values (p_client_id, v_link.contact_id, v_deal.id, 'contract', 'contract-' || v_n || '.pdf', 'application/pdf', p_size, 'pending', 'signing',
          p_client_id || '/' || gen_random_uuid())
  returning * into v_doc;
  insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) values (p_client_id, v_doc.id, p_wrapped_key, p_kek_version);
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, null, 'document', v_doc.id, 'upload');
  return query select v_doc.id, v_doc.storage_path;
end;
$$;
revoke execute on function public.link_fee_agreement_begin(bigint, bytea, int, bytea, text) from public, anon, authenticated;
grant execute on function public.link_fee_agreement_begin(bigint, bytea, int, bytea, text) to service_role;

-- The agreement's signing request, as link_application_sign makes the application's: {request_id, signer_id, email, reused}. Hash first:
-- an unsigned agreement request of this deal whose document has this SHA-256, still open for the link's contact, is reused (two presses
-- at once: one signs, the other is refused by signing_complete); else, without p_document_id, {"request_id": null}; else the document begun
-- for this link is stored and the request made. The route issues the signer's token and runs signing's own consent and sign steps, then
-- writes the grant through link_authorize.
create function public.link_fee_agreement_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count int) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.document_links := private.document_link_take(p_client_id, p_token_hash);
  v_deal public.opportunities := private.link_fee_agreement_check(p_client_id, v_link);
  s public.signing_signers;
begin
  if octet_length(p_sha256) is distinct from 32 then
    raise exception 'not a document' using errcode = '22023';
  end if;
  select x.* into s from public.signing_signers x join public.signing_requests r on r.id = x.request_id
  where r.client_id = p_client_id and r.opportunity_id = v_deal.id and r.purpose = 'fee_agreement' and r.original_sha256 = p_sha256
    and r.status in ('sent', 'viewed') and x.position = 1 and x.status in ('sent', 'viewed', 'consented') and x.contact_id = v_link.contact_id
  order by r.id desc
  limit 1
  for update of x;
  if found then
    return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', true);
  end if;
  if p_document_id is null then
    return jsonb_build_object('request_id', null);
  end if;
  update public.vault_documents d set status = 'stored', received_on = current_date
  where d.id = p_document_id and d.client_id = p_client_id and d.class = 'contract' and d.mime = 'application/pdf' and d.status = 'pending'
    and d.source = 'signing' and d.opportunity_id = v_deal.id and d.contact_id = v_link.contact_id
    and not exists (select 1 from public.signing_requests q where q.client_id = p_client_id and p_document_id in (q.original_document_id, q.signed_document_id));
  if not found then
    raise exception 'not a document begun for this link' using errcode = '22023';
  end if;
  s := private.fee_agreement_request(p_client_id, v_deal, v_link.contact_id, p_document_id, p_sha256, p_page_count);
  return jsonb_build_object('request_id', s.request_id, 'signer_id', s.id, 'email', s.email, 'reused', false);
end;
$$;
revoke execute on function public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, int) from public, anon, authenticated;
grant execute on function public.link_fee_agreement_sign(bigint, bytea, bigint, bytea, int) to service_role;

-- ---------------------------------------------------------------- C574 (G8): the fee figures behind the money grant

-- As 20261009172644_authorizations.sql, plus: a fee_terms row (a grant or its revocation, which copies the grant's scope) only for a holder
-- of the money grant, unless it is the fee agreement's (its terms are the published agreement's, the same for every client).
drop policy authorizations_select on public.authorizations;
create policy authorizations_select on public.authorizations for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids()))
         and (kind <> 'fee_terms' or scope ? 'agreement_version' or client_id = any (array(select private.money_client_ids()))));

-- As 20261009182838_document_links.sql, plus the same rule for a fee request's scope (another fee's figures, before it is signed).
drop policy document_requests_select on public.document_requests;
create policy document_requests_select on public.document_requests for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids()))
         and (authorization_kind is distinct from 'fee_terms' or scope ? 'agreement_version' or client_id = any (array(select private.money_client_ids()))));
