-- Grant intelligence Phase 3 Task 34 fix round 1 (task-34-review.md M-3; ruling T34-a). private.grant_banned_words, re-created whole from
-- 20261124100119, also refuses funding-rate wording: "success rate", "funding rate", "award rate", and "%" or "percent" within 40 characters
-- of "proposals", "applications" or "applicants". Its callers (the brief save, staff claims and notes) are unchanged.

-- PROMISE, then AWARD_WORDING (claims.ts), with JavaScript's \b (an ASCII word boundary) and . (any character but a line break) spelled out,
-- so both answer alike next to an accented letter or across a line break (brief-sql-lists.test.ts)
create or replace function private.grant_banned_words(t text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(t ~* 'guarantee|will win|likely to win|(?<![A-Za-z0-9_])chances?(?![A-Za-z0-9_])|(?<![A-Za-z0-9_])odds(?![A-Za-z0-9_])|probability|success rate|funding rate|award rate|%[^\n\r\u2028\u2029]{0,40}(?:success|approval)|(?:success|approval)[^\n\r\u2028\u2029]{0,40}%|(?:%|percent)[^\n\r\u2028\u2029]{0,40}(?:proposals|applications|applicants)|(?:proposals|applications|applicants)[^\n\r\u2028\u2029]{0,40}(?:%|percent)'
                  or t ~* 'winning application|successful proposal|winners', false);
$$;
revoke execute on function private.grant_banned_words(text) from public, anon, authenticated, service_role;
