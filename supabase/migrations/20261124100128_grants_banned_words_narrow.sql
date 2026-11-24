-- Grant intelligence Phase 3 Task 34 fix round 2 (ruling T34-b). private.grant_banned_words, re-created whole from 20261124100127, refuses
-- only funding-rate wording: "success rate", "funding rate", "award rate", and "%" or "percent" followed within 12 characters by "of", an
-- optional "the", and "proposals", "applications", "applicants" or "submissions". A cost share ("Applicants must provide a 20% match") is
-- allowed again. Its callers (the brief save, staff claims and notes) are unchanged.

-- PROMISE, then AWARD_WORDING (claims.ts), with JavaScript's \b (an ASCII word boundary) and . (any character but a line break) spelled out,
-- so both answer alike next to an accented letter or across a line break (brief-sql-lists.test.ts)
create or replace function private.grant_banned_words(t text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(t ~* 'guarantee|will win|likely to win|(?<![A-Za-z0-9_])chances?(?![A-Za-z0-9_])|(?<![A-Za-z0-9_])odds(?![A-Za-z0-9_])|probability|success rate|funding rate|award rate|%[^\n\r\u2028\u2029]{0,40}(?:success|approval)|(?:success|approval)[^\n\r\u2028\u2029]{0,40}%|(?:%|percent)[^\n\r\u2028\u2029]{0,12}(?<![A-Za-z0-9_])of (?:the )?(?:proposals|applications|applicants|submissions)'
                  or t ~* 'winning application|successful proposal|winners', false);
$$;
revoke execute on function private.grant_banned_words(text) from public, anon, authenticated, service_role;
