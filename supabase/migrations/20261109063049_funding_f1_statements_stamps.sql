-- Task F1-3b: 20261109055929_funding_f1_statements.sql stays as committed. Every public table carries created_at, updated_at and the
-- set_updated_at trigger (supabase/tests/schema.test.sql's catalogue guard); statement_periods and statement_flags were made without
-- updated_at, so they gain it here. Nothing else changes: both stay written only by the reader's definers.
alter table public.statement_periods add column updated_at timestamptz not null default now();
alter table public.statement_flags add column updated_at timestamptz not null default now();
create trigger set_updated_at before update on public.statement_periods for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.statement_flags for each row execute function private.set_updated_at();
