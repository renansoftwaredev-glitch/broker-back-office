-- Broker P0 Task 9: each copy of the broker back office carries its broker's own name, logo and support contacts. One row, the platform
-- settings' own (one copy per broker). Anyone may read it, the sign-in page included; only the service role (the setup script) sets it.

alter table private.platform_settings
  add column brand_name text check (char_length(brand_name) between 1 and 80),
  add column brand_logo_url text check (brand_logo_url ~ '^https://'),
  add column support_email text check (support_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column support_phone text check (support_phone ~ '^\+[1-9][0-9]{7,14}$');

create function public.platform_brand() returns table (name text, logo_url text, support_email text, support_phone text)
language sql stable security definer set search_path = ''
as $$
  select s.brand_name, s.brand_logo_url, s.support_email, s.support_phone from private.platform_settings s where s.id;
$$;
revoke execute on function public.platform_brand() from public;
grant execute on function public.platform_brand() to anon, authenticated, service_role;

create function public.platform_brand_set(p_name text, p_logo_url text, p_support_email text, p_support_phone text) returns void
language sql security definer set search_path = ''
as $$
  update private.platform_settings
  set brand_name = p_name, brand_logo_url = p_logo_url, support_email = p_support_email, support_phone = p_support_phone
  where id; -- the one row (and the API's safe-update rule wants a where)
$$;
revoke execute on function public.platform_brand_set(text, text, text, text) from public, anon, authenticated;
grant execute on function public.platform_brand_set(text, text, text, text) to service_role;

-- The logo's home. Public, so the sign-in page and e-mails can show it; storage.objects has no policy for this bucket, so only the service
-- role (which bypasses row level security) can write to it. No SVG: a public SVG opened on its own can run script.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brand', 'brand', true, 1048576, array['image/png', 'image/jpeg', 'image/webp']);
