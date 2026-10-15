-- Task 92-7 (carried from 92-6, task-92-6-review.md concern 3): the payout gate counts the taxpayer ID the partner gave
-- (partners.tin_value_id, set by partner_tin_save), not any SSN or EIN in the contact's file (a funding application's). Re-created from its
-- only body (20261015010910_partner_commissions.sql), with that one condition changed; the signature is unchanged, grants restated.

-- As in 20261015010910_partner_commissions.sql, reading the value the partner gave.
create or replace function private.partner_on_file(p_client_id bigint, p_partner_id bigint, out agreement boolean, out w9 boolean, out tin boolean)
language sql stable set search_path = ''
as $$
  select
    exists (select 1 from public.signing_requests q join public.signing_signers s on s.request_id = q.id and s.position = 1
            where q.client_id = x.client_id and q.id = x.agreement_request_id and q.status = 'signed' and lower(s.email) = u.email
              and q.template_id = case when x.earns_commission then p.agreement_template_id else p.unpaid_agreement_template_id end),
    x.earns_commission
      and exists (select 1 from public.signing_requests q join public.signing_signers s on s.request_id = q.id and s.position = 1
                  where q.client_id = x.client_id and q.id = x.w9_request_id and q.status = 'signed' and lower(s.email) = u.email),
    x.earns_commission
      and exists (select 1 from public.vault_values v join public.contacts k on k.client_id = v.client_id and k.id = v.contact_id
                  where v.client_id = x.client_id and v.id = x.tin_value_id and v.contact_id = x.contact_id and v.disposed_at is null
                    and k.email_key = u.email and exists (select 1 from private.vault_secrets z where z.value_id = v.id))
  from public.partners x
  join public.partner_programs p on p.client_id = x.client_id
  left join lateral (select y.email from public.partner_users y where y.client_id = x.client_id and y.partner_id = x.id order by y.id limit 1) u on true
  where x.client_id = p_client_id and x.id = p_partner_id;
$$;

revoke execute on function private.partner_on_file(bigint, bigint) from public, anon, authenticated, service_role;
