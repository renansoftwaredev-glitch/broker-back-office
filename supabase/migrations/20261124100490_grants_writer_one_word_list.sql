-- Grant writer Phase 4, sync S2 (rulings S2-a, S2-f, S2-g): one banned-word list with Phase 3. private.grant_writer_banned, re-created
-- from 20261124100330 with only this change: its promise, odds, rate and award words are Phase 3's private.grant_banned_words
-- (20261124000128, the twin of bannedWords in src/lib/grants/research/claims.ts), with no copy here. Phase 4 keeps only its own additions:
-- the AI tools, vendors and models, "AI-generated" and "written by AI", and (S2-f, S2-g, until Phase 3 adopts them) plural probabilities,
-- a single winner, and a share ("%", "percent", "per cent") within 40 characters of "success" or any "approv" word, in either order. Phase
-- 4's earlier pairing of a percent with "success" or "approv" anywhere in the text goes. As bannedIn (src/lib/grants/writer/draft/words.ts)
-- gives it, the hit for Phase 3's words is the shortest stretch private.grant_banned_words refuses, cut only where no word is split; fix
-- round 1 (M1): each search stops at its first refused cut. private.grant_writer_banned_refuse and every check that calls this function are
-- unchanged; supabase/tests/grants_p4_versions.test.sql runs the shared word samples through it.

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
            '(?<![A-Za-z0-9_])winner(?![A-Za-z0-9_])',
            '(?:%|(?<![A-Za-z0-9_])per ?cent(?![A-Za-z0-9_]))[^\n\r  ]{0,40}(?<![A-Za-z0-9_])(?:success|approv)[A-Za-z0-9_]*|(?<![A-Za-z0-9_])(?:success|approv)[A-Za-z0-9_]*[^\n\r  ]{0,40}(?:%|(?<![A-Za-z0-9_])per ?cent(?![A-Za-z0-9_]))'
          ]) with ordinality w (re, n)
          where p_text ~* w.re
          order by w.n
          limit 1);
end;
$$;

revoke execute on function private.grant_writer_banned(text) from public, anon, authenticated, service_role;
