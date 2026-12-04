-- Broker P1 Task 7 (spec 6.2 step 3, 6.3): what the broker's team sees of an agent's file.
--   agent_files_new: Funding HQ's "Sent by agents": open deals an agent sent (a referral from their form) still in the pipeline's first stage,
--     newest first, with the agent and the titles of what the deal's newest live link still needs. Security invoker: row-level security
--     decides what the member reads.
--   pipeline_board_cards gains partner_name: the agent whose referral the deal is, for the card's "from <agent>".
--   agent_file_alert: an upload received, or a signature given, on an agent's file alerts the deal's owner, or each owner and admin while
--     it has none; once per request and status.

create function public.agent_files_new(p_client_id bigint)
returns table (opportunity_id bigint, deal_name text, partner_name text, sent_at timestamptz, missing text[])
language sql stable set search_path = ''
as $$
  select o.id, o.name, x.name, r.created_at,
         coalesce((select array_agg(coalesce(q.title, initcap(replace(q.class, '_', ' ')), 'A document') order by q.position)
                   from public.document_requests q
                   where q.client_id = o.client_id and q.status in ('needed', 'replace') and q.kind in ('document', 'stip', 'authorization', 'application')
                     and q.link_id = (select l.id from public.document_links l where l.client_id = o.client_id and l.opportunity_id = o.id
                                      and l.revoked_at is null order by l.id desc limit 1)), '{}')
  from public.referrals r
  join public.partners x on x.client_id = r.client_id and x.id = r.partner_id
  join public.opportunities o on o.client_id = r.client_id and o.id = r.opportunity_id and o.status = 'open'
  where r.client_id = p_client_id and r.source = 'form'
    and o.stage_id = (select s.id from public.pipeline_stages s where s.pipeline_id = o.pipeline_id order by s.position, s.id limit 1)
  order by r.created_at desc, r.id desc
  limit 50;
$$;
revoke execute on function public.agent_files_new(bigint) from public, anon, service_role;
grant execute on function public.agent_files_new(bigint) to authenticated;

-- As in its newest migration, with partner_name (the return type changes, so it is dropped and made again, with the same grant).
drop function public.pipeline_board_cards(bigint, bigint, bigint, bigint, integer);
create function public.pipeline_board_cards(p_client_id bigint, p_pipeline_id bigint, p_stage_id bigint default null, p_before bigint default null,
  p_per_stage integer default 20)
returns table (id bigint, name text, value_cents bigint, status text, stage_id bigint, stage_entered_at timestamptz, owner_user_id uuid, contact_id bigint,
               first_name text, last_name text, email text, phone text, partner_name text)
language sql stable set search_path = ''
as $$
  select o.id, o.name, o.value_cents, o.status, o.stage_id, o.stage_entered_at, o.owner_user_id, k.id as contact_id,
         k.first_name, k.last_name, k.email, k.phone,
         (select x.name from public.referrals r join public.partners x on x.client_id = r.client_id and x.id = r.partner_id
          where r.client_id = p_client_id and r.opportunity_id = o.id) as partner_name
  from public.pipeline_stages s
  cross join lateral (
    select d.id, d.name, d.value_cents, d.status, d.stage_id, d.stage_entered_at, d.owner_user_id, d.contact_id
    from public.opportunities d
    where d.client_id = p_client_id and d.stage_id = s.id and (p_before is null or d.id < p_before)
    order by d.id desc
    limit least(greatest(coalesce(p_per_stage, 20), 1), 100)
  ) o
  left join public.contacts k on k.client_id = p_client_id and k.id = o.contact_id
  where s.client_id = p_client_id and s.pipeline_id = p_pipeline_id and (p_stage_id is null or s.id = p_stage_id)
  order by s.position, s.id, o.id desc;
$$;
revoke execute on function public.pipeline_board_cards(bigint, bigint, bigint, bigint, integer) from public, anon, service_role;
grant execute on function public.pipeline_board_cards(bigint, bigint, bigint, bigint, integer) to authenticated;

create function private.agent_file_alert() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_text text;
  v_what text := coalesce(new.title, initcap(replace(new.class, '_', ' ')), 'document');
begin
  if new.status is not distinct from old.status or not (
       (new.kind in ('document', 'stip') and new.status = 'received') or (new.kind in ('authorization', 'application') and new.status = 'done')) then
    return null;
  end if;
  select o.* into v_deal from public.document_links l join public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id
  where l.client_id = new.client_id and l.id = new.link_id;
  if v_deal.id is null or not exists (select 1 from public.referrals r where r.client_id = v_deal.client_id and r.opportunity_id = v_deal.id) then
    return null;
  end if;
  v_text := left(v_deal.name || case when new.kind in ('authorization', 'application') then ': the owner signed ' || lower(v_what)
                                     else ': new ' || lower(v_what) || ' from the '
                                          || case when exists (select 1 from public.partner_uploads p where p.client_id = new.client_id
                                                               and p.vault_document_id = new.vault_document_id) then 'agent' else 'owner' end end, 300);
  perform public.notification_add(new.client_id, u.user_id, v_text, '/clients/' || new.client_id || '/opportunities/' || v_deal.id,
                                  'agent_file:' || new.id || ':' || new.status || ':' || coalesce(new.received_at::text, now()::text) || ':' || u.user_id)
  from (select v_deal.owner_user_id as user_id where v_deal.owner_user_id is not null
        union
        select m.user_id from public.agency_members m join public.clients c on c.agency_id = m.agency_id
        where v_deal.owner_user_id is null and c.id = new.client_id and m.role in ('owner', 'admin')) u;
  return null;
end;
$$;
revoke execute on function private.agent_file_alert() from public, anon, authenticated, service_role;
create trigger agent_file_alert after update of status on public.document_requests
  for each row execute function private.agent_file_alert();
