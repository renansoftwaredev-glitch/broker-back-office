-- Funding & Credit pack Task 15: the inputs of the funding-readiness checklist (spec §8; research BC §8.2), one row per contact.
--  * inputs holds the dated values staff enter ({ personal: { total_utilization: { value, as_of }, ... }, business: { ... } }); the
--    shape is checked by readinessInputsSchema (src/lib/funding/readiness.ts). The database keeps it an object of at most 20 KB and
--    refuses an SSN or card number in it (Task 2's guard: the score's bureau and model are free text).
--  * The checklist itself is computed in TypeScript (readiness()): counts and words, never a score.
--  * A members-of-the-client table (spec §13 "Deals"): every verb for whoever reaches the client; a save is in the saver's own name.

create table public.readiness_inputs (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint not null,
  inputs jsonb not null default '{}' check (jsonb_typeof(inputs) = 'object' and octet_length(inputs::text) <= 20480),
  updated_by uuid, -- no foreign key: the record outlives the account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- also the index of both foreign keys
  constraint readiness_inputs_contact_key unique (client_id, contact_id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade
);

create trigger set_updated_at before update on public.readiness_inputs for each row execute function private.set_updated_at();
create trigger reject_sensitive_inputs before insert or update of inputs on public.readiness_inputs
  for each row execute function private.reject_sensitive('inputs');

alter table public.readiness_inputs enable row level security;

revoke all on public.readiness_inputs from anon, authenticated, service_role;
grant select, insert, update, delete on public.readiness_inputs to authenticated, service_role;

create policy readiness_inputs_select on public.readiness_inputs for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy readiness_inputs_insert on public.readiness_inputs for insert to authenticated
  with check (client_id = any (array(select private.accessible_client_ids())) and updated_by = (select auth.uid()));
create policy readiness_inputs_update on public.readiness_inputs for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())))
  with check (client_id = any (array(select private.accessible_client_ids())) and updated_by = (select auth.uid()));
create policy readiness_inputs_delete on public.readiness_inputs for delete to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
