-- Grant writer Phase 4, sync S3b (sync-s3b-fix-brief.md, failure 2). Phase 3's final review M-2 (20261124100205) made its award wording the
-- word "winning", "winner" or "winners", and "successful proposal(s)" or "successful application(s)", so private.grant_banned_words now
-- refuses a single winner. private.grant_writer_banned is re-created from 20261124100490 with only this change: Phase 4's own pattern for
-- a single winner (ruling S2-g, kept until Phase 3 adopted it) goes, as it goes from BANNED_WORDS (src/lib/grants/writer/draft/words.ts).
-- Its security, empty search path and revoke are 20261124100490's; every caller is unchanged. supabase/tests/grants_p4_versions.test.sql runs the
-- shared word samples through it.

create or replace function private.grant_writer_banned(p_text text) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v_end int;
begin
  if private.grant_banned_words(p_text) then
    -- a cut is any place but between two word characters (JavaScript's \w, which \b reads)
    for n in 0 .. char_length(p_text) loop
      if not (substr(p_text, n, 1) ~ '^[A-Za-z0-9_]$' and substr(p_text, n + 1, 1) ~ '^[A-Za-z0-9_]$')
         and private.grant_banned_words(left(p_text, n)) then
        v_end := n;
        exit;
      end if;
    end loop;
    for n in reverse v_end - 1 .. 0 loop
      if not (substr(p_text, n, 1) ~ '^[A-Za-z0-9_]$' and substr(p_text, n + 1, 1) ~ '^[A-Za-z0-9_]$')
         and private.grant_banned_words(substr(p_text, n + 1, v_end - n)) then
        return substr(p_text, n + 1, v_end - n);
      end if;
    end loop;
  end if;
  -- Phase 4
  return (select (regexp_match(p_text, w.re, 'i'))[1]
          from unnest(array[
            '(?<![A-Za-z0-9_])(?:claude|anthropic|openai|chatgpt|gpt|gemini|co-?pilot)(?![A-Za-z0-9_])',
            '(?<![A-Za-z0-9_])AI[- ](?:generated|written)(?![A-Za-z0-9_])',
            '(?<![A-Za-z0-9_])(?:written|generated) by (?:an )?AI(?![A-Za-z0-9_])',
            '(?<![A-Za-z0-9_])probabilit(?:y|ies)(?![A-Za-z0-9_])',
            '(?:%|(?<![A-Za-z0-9_])per ?cent(?![A-Za-z0-9_]))[^\n\r  ]{0,40}(?<![A-Za-z0-9_])(?:success|approv)[A-Za-z0-9_]*|(?<![A-Za-z0-9_])(?:success|approv)[A-Za-z0-9_]*[^\n\r  ]{0,40}(?:%|(?<![A-Za-z0-9_])per ?cent(?![A-Za-z0-9_]))'
          ]) with ordinality w (re, n)
          where p_text ~* w.re
          order by w.n
          limit 1);
end;
$$;

revoke execute on function private.grant_writer_banned(text) from public, anon, authenticated, service_role;
