-- Task F1-2h, C471 (ruling EN744; funding spec §16.4; F1-6b M2's remainder, task-f1-10-report.md): statement_figures keeps the proposal
-- each confirmation was made against, so the deal page says "Changed" only when a later read truly differs from it. The committed
-- migrations stay as they are.
--  * statement_figures.proposed (new, bigint): p_proposed at confirm time, which src/lib/actions/statements.ts works out on the server (m6);
--    null when the statements proposed no number. Rows confirmed before this column read null too (none outside test databases: the
--    reader has not reached staging or production). Read as the other columns are: select for vault holders only (G1, the table's policy);
--    no API role writes it.
--  * public.statement_figure_confirm: re-created from its only body (20261109055929_funding_f1_statements.sql), every guard kept (security
--    definer, search_path '', the vault grant, the lender hub, FN008, CR033, CR020; authenticated only), plus the one column.

alter table public.statement_figures add column proposed bigint;
comment on column public.statement_figures.proposed is 'C471: the proposal (worked out on the server) this confirmation was made against; null when none was proposed';

create or replace function public.statement_figure_confirm(p_opportunity_id bigint, p_key text, p_value bigint, p_proposed bigint, p_corrected boolean,
                                                p_note text, p_seen_at timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_note text := nullif(btrim(p_note), '');
begin
  select * into v_deal from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_deal.client_id);
  if v_deal.client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant confirm the statement numbers.' using errcode = 'CR007';
  end if;
  perform private.require_module(v_deal.client_id, 'lender_hub');
  if p_key is null or p_key not in ('avg_monthly_deposits', 'lowest_monthly_deposits', 'avg_daily_balance', 'nsfs_90d', 'negative_days_90d', 'positions') then
    raise exception 'not one of the six statement numbers' using errcode = '22023';
  end if;
  if p_value is null or p_corrected is null or p_seen_at is null
     or (p_key in ('avg_monthly_deposits', 'lowest_monthly_deposits', 'avg_daily_balance') and abs(p_value) > 100000000000)
     or (p_key in ('nsfs_90d', 'negative_days_90d', 'positions') and p_value not between 0 and 10000) then
    raise exception 'That number is out of range.' using errcode = '22023';
  end if;
  if v_note is not null and (char_length(v_note) > 500 or private.sensitive_kind(v_note) is not null) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;

  select * into v_deal from public.opportunities o where o.id = p_opportunity_id for update;
  if exists (select 1 from public.commissions m where m.client_id = v_deal.client_id and m.opportunity_id = v_deal.id)
     or exists (select 1 from public.deal_fees f where f.client_id = v_deal.client_id and f.opportunity_id = v_deal.id) then
    raise exception 'The funding figures are locked once the deal is marked funded.' using errcode = 'CR033';
  end if;
  if exists (select 1 from public.statement_reads r
             where r.client_id = v_deal.client_id and r.opportunity_id = v_deal.id and (r.read_at > p_seen_at or r.discarded_at > p_seen_at)) then
    raise exception 'This number changed since the page loaded. Check it again.' using errcode = 'FN008';
  end if;

  insert into public.statement_figures as f (client_id, opportunity_id, key, value, corrected, note, read_ids, confirmed_by, confirmed_at, proposed)
  values (v_deal.client_id, v_deal.id, p_key, p_value, p_corrected, v_note,
          array(select r.id from public.statement_reads r where r.client_id = v_deal.client_id and r.opportunity_id = v_deal.id and r.status = 'read' order by r.id),
          (select auth.uid()), clock_timestamp(), p_proposed) -- C471: the proposal this confirmation was made against
  on conflict (client_id, opportunity_id, key) do update
    set value = excluded.value, corrected = excluded.corrected, note = excluded.note, read_ids = excluded.read_ids,
        confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at, proposed = excluded.proposed;
  update public.opportunities o set custom = o.custom || jsonb_build_object(p_key, p_value) where o.id = v_deal.id;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_deal.client_id), v_deal.client_id, 'statement.figure_confirmed',
                        'opportunity', v_deal.id::text, jsonb_build_object(p_key, v_deal.custom -> p_key),
                        jsonb_build_object(p_key, p_value, 'proposed', p_proposed, 'corrected', p_corrected, 'note', v_note), (select auth.uid()));
end;
$$;

revoke execute on function public.statement_figure_confirm(bigint, text, bigint, bigint, boolean, text, timestamptz) from public, anon, service_role;
grant execute on function public.statement_figure_confirm(bigint, text, bigint, bigint, boolean, text, timestamptz) to authenticated;
