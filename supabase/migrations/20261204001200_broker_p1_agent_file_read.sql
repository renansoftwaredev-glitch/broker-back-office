-- Broker P1 Task 6 (spec 6.2 step 5, 6.4, 6.5): what an agent's file page reads. Null for anything that is not the session's agent's own
-- file (another agent's, a missing one, no session): the page answers 404 the same way for each. Never a lender's name: offers are read
-- from the deal's published offers only, with their terms; lenders is never joined.
--   state: received_check (a known business, before the broker decides), declined (the broker gave no credit), open, funded, lost, or
--          stopped (the owner closed the file, or their latest sharing-with-lenders authorization is revoked)
--   waiting_on: the open document and stip requests on the deal's newest live link (what the owner, or the agent, can still upload)
--   commission: expected_cents from the program's rule on the deal's billed fee (null before a fee is billed, or when the agent earns
--               none), paid_cents the agent's paid lines on this file
--   uploads: the agent's own uploads that arrived (stored), by name
create function public.partner_file_read(p_code text, p_session_hash bytea, p_referral_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_partner public.partners;
  v_ref public.referrals;
  v_deal public.opportunities;
  v_stage public.pipeline_stages;
  v_fee bigint;
  v_state text;
  v_paid bigint;
begin
  select x.* into v_partner
  from public.partner_programs p
  join public.clients c on c.id = p.client_id and c.deleted_at is null
  join public.partner_sessions s on s.client_id = p.client_id and s.id_hash = p_session_hash and s.expires_at > now()
  join public.partner_users u on u.client_id = s.client_id and u.id = s.partner_user_id
  join public.partners x on x.client_id = u.client_id and x.id = u.partner_id and x.status = 'active'
  where p.code = p_code;
  if not found then
    return null;
  end if;
  select r.* into v_ref from public.referrals r where r.client_id = v_partner.client_id and r.id = p_referral_id and r.partner_id = v_partner.id;
  if not found then
    return null;
  end if;
  select coalesce(sum(l.amount_cents), 0) into v_paid from public.commission_lines l
  where l.client_id = v_ref.client_id and l.referral_id = v_ref.id and l.status = 'paid';
  if v_ref.opportunity_id is null then
    return jsonb_build_object('business', v_ref.business_name, 'opened_at', v_ref.created_at, 'stage', null,
                              'state', case v_ref.outcome when 'claim_declined' then 'declined' else 'received_check' end,
                              'waiting_on', '[]'::jsonb, 'offers', '[]'::jsonb, 'funded', null,
                              'commission', jsonb_build_object('expected_cents', null, 'paid_cents', v_paid, 'earns', v_partner.earns_commission),
                              'uploads', '[]'::jsonb);
  end if;
  select o.* into v_deal from public.opportunities o where o.client_id = v_ref.client_id and o.id = v_ref.opportunity_id;
  select s.* into v_stage from public.pipeline_stages s where s.id = v_deal.stage_id;
  v_state := case
    when v_stage.key = 'changed_mind'
      or (select a.status from public.authorizations a
          where a.client_id = v_deal.client_id and a.contact_id = v_deal.contact_id and a.kind = 'data_sharing'
          order by a.captured_at desc nulls last, a.id desc limit 1) = 'revoked' then 'stopped'
    when v_deal.status = 'won' then 'funded'
    when v_deal.status = 'lost' then 'lost'
    else 'open' end;
  select f.amount_cents into v_fee from public.deal_fees f
  where f.client_id = v_deal.client_id and f.opportunity_id = v_deal.id and f.status <> 'void'
  order by f.id desc limit 1;
  return jsonb_build_object(
    'business', v_ref.business_name,
    'opened_at', v_ref.created_at,
    'stage', v_stage.name,
    'state', v_state,
    'waiting_on', coalesce((
      select jsonb_agg(jsonb_build_object('request_id', r.id, 'title', r.title, 'class', r.class, 'status', r.status) order by r.position)
      from public.document_requests r
      where r.client_id = v_deal.client_id and r.kind in ('document', 'stip') and r.status in ('needed', 'replace')
        and r.link_id = (select l.id from public.document_links l where l.client_id = v_deal.client_id and l.opportunity_id = v_deal.id
                         and l.revoked_at is null order by l.id desc limit 1)), '[]'::jsonb),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object('amount_cents', f.amount_cents, 'term_months', f.term_months, 'payment_cents', f.payment_cents,
                                          'payment_frequency', f.payment_frequency, 'total_repayment_cents', f.total_repayment_cents) order by f.id)
      from public.offers f where f.client_id = v_deal.client_id and f.opportunity_id = v_deal.id and f.published_at is not null), '[]'::jsonb),
    'funded', case when v_deal.status = 'won'
                   then jsonb_build_object('amount_cents', (v_deal.custom ->> 'funded_amount')::bigint, 'on', v_deal.custom ->> 'funded_on') end,
    'commission', jsonb_build_object(
      'expected_cents', case when v_partner.earns_commission and v_fee is not null
                             then (private.commission_amount(v_partner.client_id, v_partner.id, v_fee)).amount_cents end,
      'paid_cents', v_paid,
      'earns', v_partner.earns_commission),
    'uploads', coalesce((
      select jsonb_agg(jsonb_build_object('name', d.file_name, 'at', p.created_at) order by p.id)
      from public.partner_uploads p join public.vault_documents d on d.client_id = p.client_id and d.id = p.vault_document_id and d.status = 'stored'
      where p.client_id = v_ref.client_id and p.referral_id = v_ref.id), '[]'::jsonb));
end;
$$;
revoke execute on function public.partner_file_read(text, bytea, bigint) from public, anon, authenticated;
grant execute on function public.partner_file_read(text, bytea, bigint) to service_role;

-- The agent's list of their files carries each row's id, so a row links to its file page (the five words stay on the list).
do $$
declare
  v_def text := pg_get_functiondef('public.partner_referrals_list'::regproc);
  v_new text;
begin
  v_new := replace(v_def, 'jsonb_build_object(''date'', f.created_at,', 'jsonb_build_object(''id'', f.id, ''date'', f.created_at,');
  if v_new = v_def or (length(v_new) - length(v_def)) <> length('''id'', f.id, ') then
    raise exception 'partner_referrals_list: the row shape to change was not found exactly once';
  end if;
  execute v_new;
end $$;
