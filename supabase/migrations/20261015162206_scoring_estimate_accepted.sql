-- Merge 36 (Task 71 D2): an accepted estimate can score. estimate_decide (20261015160233) emits estimate.accepted with the estimate's
-- contact, so private.apply_scoring needs no change: only scoring_rules' kind check, re-created from 20261015075808 with the new kind
-- (src/lib/automation/scoring.ts SCORING_KINDS lists the same kinds).
alter table public.scoring_rules drop constraint scoring_rules_event_kind_check;
alter table public.scoring_rules add constraint scoring_rules_event_kind_check
  check (event_kind in ('appointment.booked', 'payment.received', 'link.clicked', 'message.replied', 'lead.received', 'review.received',
                        'estimate.accepted'));
