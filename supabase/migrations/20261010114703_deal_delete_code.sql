-- Funding Task 27, carry 9: a deal delete refused for its send record or its money raises its own code, CR034, so the app shows "This
-- deal has submissions, offers or money on record and cannot be deleted. Move it to a closed stage instead." and not the legal-hold
-- message that 55000 carries everywhere else (CR026 to CR032 are the plan's, CR033 the funding-figures lock).
-- As 20261010094949_funding_money.sql, except the code and the sentence of the two refusals that raised 55000.
create or replace function private.guard_deal_delete() returns trigger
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
  if exists (select 1 from public.clients c where c.id = old.client_id)
     and (exists (select 1 from public.submissions s
                  where s.client_id = old.client_id and s.opportunity_id = old.id and s.status <> 'packaged')
          or exists (select 1 from public.offers o
                     where o.client_id = old.client_id and o.opportunity_id = old.id and o.published_at is not null)) then
    raise exception 'This deal has submissions, offers or money on record and cannot be deleted. Move it to a closed stage instead.'
      using errcode = 'CR034';
  end if;
  if exists (select 1 from public.clients c where c.id = old.client_id)
     and (exists (select 1 from public.deal_fees f where f.client_id = old.client_id and f.opportunity_id = old.id)
          or exists (select 1 from public.commissions m where m.client_id = old.client_id and m.opportunity_id = old.id)) then
    raise exception 'This deal has submissions, offers or money on record and cannot be deleted. Move it to a closed stage instead.'
      using errcode = 'CR034';
  end if;
  return old;
end;
$$;

revoke execute on function private.guard_deal_delete() from public, anon, authenticated;
