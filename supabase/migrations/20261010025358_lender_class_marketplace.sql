-- Funding & Credit pack Task 19, fix round 1 (review of 6241f58). 20261010020151_lenders.sql stays as committed.
--  * FR42: lenders.class gains 'marketplace'. A marketplace (Lendflow) passes the client's file to several lenders of mixed classes, so
--    no other class is true of it, and a consent that names "Term loan lenders" must not cover it. The class words clients read
--    (lender_classes in a document request's scope) are free text checked by length, not an allow-list, so no function changes.
--  * FR43: lender_criteria gains min_annual_revenue_cents. Fora states $240,000 a year (DL §3.2); dividing by 12 into the monthly column
--    would turn a stated figure into a derived one.

alter table public.lenders drop constraint lenders_class_check;
alter table public.lenders add constraint lenders_class_check
  check (class in ('mca', 'revenue_based', 'term', 'equipment', 'bank_sba', 'card_issuer', 'personal', 'marketplace'));

alter table public.lender_criteria
  add column min_annual_revenue_cents bigint check (min_annual_revenue_cents between 1 and 100000000000);

-- As in 20261010020151_lenders.sql, plus min_annual_revenue_cents: a stated annual revenue needs its source like every other criterion.
-- The check function itself lists no column (it reads whatever object it is given), so only this constraint is restated.
alter table public.lender_criteria drop constraint lender_criteria_sourced_check;
alter table public.lender_criteria add constraint lender_criteria_sourced_check check (public.lender_criteria_sourced(jsonb_build_object(
  'min_score', min_score, 'score_model', score_model, 'min_months', min_months, 'min_monthly_revenue_cents', min_monthly_revenue_cents,
  'min_avg_deposits_cents', min_avg_deposits_cents, 'max_nsfs_90d', max_nsfs_90d, 'max_negative_days_90d', max_negative_days_90d,
  'min_avg_daily_balance_cents', min_avg_daily_balance_cents, 'max_positions', max_positions, 'entity_types', entity_types,
  'bankruptcy_rule', bankruptcy_rule, 'excluded_states', excluded_states, 'excluded_industries', excluded_industries,
  'min_amount_cents', min_amount_cents, 'max_amount_cents', max_amount_cents, 'min_term_months', min_term_months,
  'max_term_months', max_term_months, 'pull_type', pull_type, 'hard_pull_when', hard_pull_when, 'required_documents', required_documents,
  'max_dti_bp', max_dti_bp, 'min_annual_income_cents', min_annual_income_cents, 'min_annual_revenue_cents', min_annual_revenue_cents), sources));
