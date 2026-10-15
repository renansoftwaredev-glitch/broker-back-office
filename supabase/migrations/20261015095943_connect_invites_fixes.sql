-- Automation engine Task 69, fix round 1 (task-69-review.md I1, M1). 20261015091446_connect_invites.sql is not edited.
--  * connect_invite_finish takes the provider of the callback the state came to: a state brought to another provider's callback is not
--    taken (M1). The one-argument body is dropped, so there is one body and no overload.
--  * connect_invite_reopen (service role): a try that took the state but did not connect (the person unticked every permission, the
--    provider refused the code, a short outage) opens the invite again, so the client opens the same link once more (I1). Only an invite
--    that is used, has no account noted, is not cancelled, is not expired, and has no other open invite beside it.

drop function public.connect_invite_finish(text);

-- As 20261015091446_connect_invites.sql, plus: only a state made for p_provider is taken.
create function public.connect_invite_finish(p_state text, p_provider text) returns table (id bigint, client_id bigint, provider text, scopes text[])
language plpgsql security definer set search_path = ''
as $$
declare
  s private.oauth_states;
begin
  if p_state is null or p_state !~ '^[A-Za-z0-9_-]{43}$' then
    return;
  end if;
  delete from private.oauth_states x
  where x.state_sha256 = sha256(convert_to(p_state, 'UTF8')) and x.invite_id is not null and x.provider = p_provider
  returning x.* into s;
  if s.state_sha256 is null or s.expires_at <= now() then
    return;
  end if;
  return query
  update public.connect_invites i set used_at = now()
  where i.id = s.invite_id and i.used_at is null and i.revoked_at is null and i.expires_at > now()
    and exists (select 1 from public.clients c join public.agencies a on a.id = c.agency_id
                where c.id = i.client_id and c.deleted_at is null and not a.is_demo)
  returning i.id, i.client_id, i.provider, i.scopes;
end;
$$;

-- Opens a used invite of the client again after a try that did not connect. True when it did.
create function public.connect_invite_reopen(p_client_id bigint, p_invite_id bigint) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update public.connect_invites i set used_at = null
  where i.client_id = p_client_id and i.id = p_invite_id
    and i.used_at is not null and i.account_ref is null and i.revoked_at is null and i.expires_at > now()
    and not exists (select 1 from public.connect_invites o
                    where o.client_id = i.client_id and o.provider = i.provider and o.id <> i.id
                      and o.used_at is null and o.revoked_at is null);
  return found;
end;
$$;

revoke execute on function public.connect_invite_finish(text, text), public.connect_invite_reopen(bigint, bigint) from public, anon, authenticated;
grant execute on function public.connect_invite_finish(text, text), public.connect_invite_reopen(bigint, bigint) to service_role;
