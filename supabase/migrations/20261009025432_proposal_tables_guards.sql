-- Proposal Generator, guards on the proposal tables (review of Task 7). Adds to 20261009024521_proposal_tables.sql, which stays as committed.

-- Size caps on the offer's jsonb columns, like the caps on proposals.draft and proposal_versions.content.
alter table public.agency_offer
  add constraint agency_offer_plans_size check (octet_length(plans::text) <= 100000),
  add constraint agency_offer_guarantee_size check (octet_length(guarantee::text) <= 100000),
  add constraint agency_offer_terms_size check (octet_length(terms::text) <= 100000);

-- Ruling PG10: a deal with a sent proposal (any proposal_versions row) cannot be hard-deleted, by any role. What was promised to a
-- prospect is a record, and a sent version is immutable. The parity pack's trash (soft delete) is how such a deal goes away later.
-- Security definer, because staff cannot read proposal_versions and the check must see them. It runs only as a trigger.
-- A delete that cascades from the client (or the agency) is let through: by then the client row is already gone, and a client or
-- agency delete is meant to take its deals, proposals and versions with it.
create function private.guard_deal_delete() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.clients c where c.id = old.client_id)
     and exists (select 1
                 from public.proposals p
                 join public.proposal_versions v on v.client_id = p.client_id and v.proposal_id = p.id
                 where p.client_id = old.client_id and p.opportunity_id = old.id) then
    raise exception 'This deal has a sent proposal and cannot be deleted' using errcode = 'PR004';
  end if;
  return old;
end;
$$;

revoke execute on function private.guard_deal_delete() from public, anon, authenticated;

create trigger guard_deal_delete before delete on public.opportunities
  for each row execute function private.guard_deal_delete();

-- A proposal stays on its client and deal, and created_by never changes, except to null (the auth.users on delete set null
-- cascade is an update too). The update policy alone would let an owner or admin move a proposal between their own clients' deals.
create function private.freeze_proposal_columns() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.client_id is distinct from old.client_id or new.opportunity_id is distinct from old.opportunity_id then
    raise exception 'A proposal cannot move to another client or deal' using errcode = 'PR005';
  end if;
  if new.created_by is distinct from old.created_by and new.created_by is not null then
    raise exception 'The author of a proposal cannot change' using errcode = 'PR005';
  end if;
  return new;
end;
$$;

revoke execute on function private.freeze_proposal_columns() from public, anon, authenticated;

create trigger freeze_proposal_columns before update on public.proposals
  for each row execute function private.freeze_proposal_columns();
