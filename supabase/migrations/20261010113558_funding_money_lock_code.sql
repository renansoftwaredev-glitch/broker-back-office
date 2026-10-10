-- Funding & Credit pack Task 26, fix round 3 (re-review 2: R3). 20261010111501_funding_money_freeze.sql stays as committed;
-- private.lock_funded_figures is a create or replace that keeps its security mode and search_path, with its revoke restated.
--  * R3: the lock raised 42501, which the app shows as the sign-in message, and its text pointed to a correction that does not exist. It
--    raises its own code, CR033 (the next free one: CR026 to CR032 are the plan's, CR026 also earmarked for Task 27's deal-delete message),
--    with a sentence that is true. CODE_MESSAGES (src/lib/actions/common.ts) holds the same sentence.

-- As 20261010111501_funding_money_freeze.sql, except the raise.
create or replace function private.lock_funded_figures() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
begin
  foreach v_key in array array['funded_on', 'funded_amount', 'net_disbursed', 'sba_deal', 'card_product', 'product'] loop
    if new.custom -> v_key is distinct from old.custom -> v_key
       and (exists (select 1 from public.commissions m where m.client_id = old.client_id and m.opportunity_id = old.id)
            or exists (select 1 from public.deal_fees f where f.client_id = old.client_id and f.opportunity_id = old.id)) then
      raise exception 'The funding figures are locked once the deal is marked funded, so the fee and commission stay true. They cannot be edited.'
        using errcode = 'CR033';
    end if;
  end loop;
  return new;
end;
$$;

revoke execute on function private.lock_funded_figures() from public, anon, authenticated, service_role;
