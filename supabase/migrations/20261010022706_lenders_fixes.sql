-- Funding & Credit pack Task 18, fix round 1 (review of ea297d4). 20261010020151_lenders.sql stays as committed; every changed function
-- is a create or replace that keeps its security mode and search_path, with its revokes and grants restated.
--  * C1: the request guard's scope check read public.lenders for whatever client a row named, before RLS refused the row, so the error
--    code told another agency's real lender names and ids from guesses (22023 against 42501), for any signed-in user. A member's request
--    for a client they cannot reach now gets RLS's own answer (42501) first, whatever its scope (accessible_client_ids already needs
--    aal2), so no scope check, present or future, runs for a client the caller cannot reach.
--  * M1: a source with no visible character (a tab, a newline, a no-break space) is blank.
--  * M4 (controller ruling): only owners and admins delete a lender or an agreement; staff pause or offboard a lender (Task 21). A delete
--    cascades to commission rules, which are money.
--  * M5: grow-only retention keeps a mistyped far date forever, so an agreement's dates are before 2200.
--  * M6: the sensitive-number guard also covers trade_references, a program's method, a lender's turn-time source and a rule's payout
--    timing.
--  * M7: lender_criteria_sourced is parallel unsafe (the default): its exception block opens a subtransaction.

-- ---------------------------------------------------------------- C1

-- As 20261010020151_lenders.sql, plus: a member's insert for a client they cannot reach is refused as RLS refuses it, before any check.
create or replace function private.document_requests_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_member boolean := current_setting('role') = 'authenticated';
begin
  if tg_op = 'INSERT' then
    if v_member and not (new.client_id = any (array(select private.accessible_client_ids()))) then
      raise exception 'new row violates row-level security policy for table "document_requests"' using errcode = '42501';
    end if;
    if v_member and (new.status <> 'needed'
                     or num_nonnulls(new.received_at, new.vault_document_id, new.authorization_id, new.reason, new.stip_id, new.offer_id) > 0) then
      raise exception 'A request starts as needed.' using errcode = '42501';
    end if;
    if v_member and not private.authorization_scope_valid(new.scope, new.client_id) then
      raise exception 'a scope value is not valid' using errcode = '22023';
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
         and (to_jsonb(new) - array['status', 'reason', 'updated_at'] is distinct from to_jsonb(old) - array['status', 'reason', 'updated_at']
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

-- ---------------------------------------------------------------- M1, M7

-- As 20261010020151_lenders.sql, except: a source needs a visible character (a tab, a newline or a no-break space alone is blank; the
-- regex class [:space:] follows the database's locale, so U+00A0 is named), and the function is parallel unsafe (its exception block is a
-- subtransaction).
create or replace function public.lender_criteria_sourced(p_stated jsonb, p_sources jsonb) returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  v_key text;
  v_entry jsonb;
begin
  for v_key in select jsonb_object_keys(jsonb_strip_nulls(p_stated)) loop
    v_entry := p_sources -> v_key;
    if jsonb_typeof(v_entry) is distinct from 'object'
       or jsonb_typeof(v_entry -> 'source') is distinct from 'string'
       or jsonb_typeof(v_entry -> 'verified_on') is distinct from 'string' then
      return false;
    end if;
    if (v_entry ->> 'source') !~ ('[^[:space:]' || chr(160) || ']') or char_length(v_entry ->> 'source') > 500
       or (v_entry ->> 'verified_on') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    begin
      perform (v_entry ->> 'verified_on')::date; -- 2026-02-30 and 2026-13-01 raise
    exception when datetime_field_overflow or invalid_datetime_format then
      return false;
    end;
  end loop;
  return true;
end;
$$;

revoke execute on function public.lender_criteria_sourced(jsonb, jsonb) from public, anon;
grant execute on function public.lender_criteria_sourced(jsonb, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------- M4: owners and admins delete lenders and agreements

alter policy lenders_delete on public.lenders
  using (client_id = any (array(select private.admin_client_ids())));
alter policy lender_agreements_delete on public.lender_agreements
  using (client_id = any (array(select private.admin_client_ids())));

-- ---------------------------------------------------------------- M5: dates before 2200

alter table public.lender_agreements
  add constraint lender_agreements_ends_on_bound_check check (ends_on < date '2200-01-01'),
  add constraint lender_agreements_signed_on_bound_check check (signed_on < date '2200-01-01');

-- ---------------------------------------------------------------- M6: more free text refuses a sensitive number (CR020)

create trigger reject_sensitive_turn_time_source before insert or update of turn_time_source on public.lenders
  for each row execute function private.reject_sensitive('turn_time_source');
create trigger reject_sensitive_method before insert or update of method on public.lender_programs
  for each row execute function private.reject_sensitive('method');
create trigger reject_sensitive_payout_timing before insert or update of payout_timing on public.lender_commission_rules
  for each row execute function private.reject_sensitive('payout_timing');
create trigger reject_sensitive_trade_references before insert or update of trade_references on public.broker_profiles
  for each row execute function private.reject_sensitive('trade_references');
