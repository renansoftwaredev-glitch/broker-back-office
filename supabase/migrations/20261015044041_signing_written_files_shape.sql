-- Engine Task 88 fix round 1: public.signing_written_files takes the shape every public table has (schema.test.sql): updated_at with its
-- trigger, and the service role's full grant. Members still only read it and list a file through signing_template_save.
alter table public.signing_written_files add column updated_at timestamptz not null default now();
create trigger set_updated_at before update on public.signing_written_files for each row execute function private.set_updated_at();
grant update on public.signing_written_files to service_role;
