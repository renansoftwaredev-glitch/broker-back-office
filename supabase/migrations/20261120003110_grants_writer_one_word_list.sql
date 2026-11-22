-- Grant writer Phase 4, sync S2 (ruling S2-a): one banned-word list with Phase 3. private.grant_writer_banned, re-created from
-- 20261120000600 with only this change: its promise, odds, rate and award words are Phase 3's private.grant_banned_words
-- (20261115003420, the twin of bannedWords in src/lib/grants/research/claims.ts), with no copy here, and Phase 4 keeps only its own
-- additions (the AI tools, vendors and models, "AI-generated" and "written by AI"). Phase 4's pairing of a percent with "success" or
-- "approv" anywhere in the text goes, for Phase 3's narrower percent rule. As bannedIn (src/lib/grants/writer/draft/words.ts) gives it,
-- the hit for Phase 3's words is the shortest stretch private.grant_banned_words refuses, cut only where no word is split.
-- private.grant_writer_banned_refuse and every check that calls this function are unchanged; supabase/tests/grants_p4_versions.test.sql
-- runs the shared word samples through it.

create or replace function private.grant_writer_banned(p_text text) returns text
language sql immutable set search_path = ''
as $$
  select case when private.grant_banned_words(p_text) then
    (with cut as (
       select n from generate_series(0, char_length(p_text)) n
       where not (substr(p_text, n, 1) ~ '^[A-Za-z0-9_]$' and substr(p_text, n + 1, 1) ~ '^[A-Za-z0-9_]$')
     ), e as (select min(n) as e from cut where private.grant_banned_words(left(p_text, n)))
     select substr(p_text, c.n + 1, e.e - c.n)
     from e, cut c
     where c.n < e.e and private.grant_banned_words(substr(p_text, c.n + 1, e.e - c.n))
     order by c.n desc
     limit 1)
  else
    (select (regexp_match(p_text, w.re, 'i'))[1]
     from unnest(array[
       '(?<![A-Za-z0-9_])(?:claude|anthropic|openai|chatgpt|gpt|gemini|co-?pilot)(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])AI[- ](?:generated|written)(?![A-Za-z0-9_])',
       '(?<![A-Za-z0-9_])(?:written|generated) by (?:an )?AI(?![A-Za-z0-9_])']) with ordinality w (re, n)
     where p_text ~* w.re
     order by w.n
     limit 1)
  end
$$;

revoke execute on function private.grant_writer_banned(text) from public, anon, authenticated, service_role;
