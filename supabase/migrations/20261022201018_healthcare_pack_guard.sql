-- Audit Task 1 (audit spec §13, §16 item 7): the med-spa pack serves audits and proposals, but no client account stores data on a pack
-- whose compliance_flags hold 'hipaa' until the healthcare cell exists. The New client form and its action already leave held packs out
-- (HELD_PACKS); this guard also covers an owner's direct insert or update through the API (clients_insert, clients_update), apply_pack
-- and create_client_with_pack. Any version of the pack that carries the flag counts. Nothing is re-created.

create function private.refuse_healthcare_pack() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.pack_key is not null
     and exists (select 1 from public.packs p where p.key = new.pack_key and coalesce(p.definition -> 'compliance_flags', '[]'::jsonb) ? 'hipaa') then
    raise exception 'This pack needs the healthcare setup first.' using errcode = 'BA006';
  end if;
  return new;
end;
$$;

revoke execute on function private.refuse_healthcare_pack() from public, anon, authenticated, service_role;

create trigger refuse_healthcare_pack before insert or update of pack_key, pack_version on public.clients
  for each row execute function private.refuse_healthcare_pack();
