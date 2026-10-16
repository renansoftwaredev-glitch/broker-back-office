-- Task 92-12 (C127). private.redact_text re-created from its newest body (20261015224907_sensitive_guards_fixes.sql); only the eight
-- scheme patterns change: the part between "http(s)://" and the link's marker is \S{0,255}, not \S*, as in the TypeScript twin
-- (src/lib/automation/redact.ts). 255 is the largest bound Postgres' regex allows ("invalid repetition count(s)" above it). Postgres' regex
-- does not backtrack, so this keeps the twins the same rather than fixing a slowness here. A link whose part before the marker is longer
-- is still redacted by the bare pattern that follows (its tag never stays). Same signature, so no overload; the grant is restated.

create or replace function private.redact_text(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select private.mask_sensitive(
    regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(p_text,
      'https?://\S{0,255}/d/[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      'https?://\S{0,255}/p/[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      'https?://\S{0,255}/s/[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      'https?://\S{0,255}/i/[A-Za-z0-9_-]{43}', '[invoice link]', 'gi'),
      'https?://\S{0,255}/e/[A-Za-z0-9_-]{43}', '[estimate link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)d(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)p(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)s(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)i(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[invoice link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)e(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[estimate link]', 'gi'),
      'https?://\S{0,255}/u/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      'https?://\S{0,255}/r/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)u(?:/|%(?:25)*2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)r(?:/|%(?:25)*2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'),
      'https?://\S{0,255}/pay/[A-Za-z0-9_-]{1,100}\.[A-Za-z0-9_-]{43}', '[payment link]', 'gi'),
      '[^[:space:]/]{0,253}(?:/|%(?:25)*2f)pay(?:/|%(?:25)*2f)[A-Za-z0-9_-]{1,100}\.[A-Za-z0-9_-]{43}', '[payment link]', 'gi'));
$$;
revoke execute on function private.redact_text(text) from public, anon, authenticated, service_role;
