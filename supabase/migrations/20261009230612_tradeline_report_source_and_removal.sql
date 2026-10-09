-- Funding & Credit pack Task 14, fix round 1 (review of 59be11d). 20261009223800_tradelines.sql stays as committed; changed functions are
-- create or replace with their security mode, search_path and revokes restated.
--  * FR34: a verified report names its source: the vault document of the report it was seen on, or a note saying where it was seen.
--  * FR35: only owners and admins remove a tradeline or a verified report, every removal is audited, and a report is never edited (it is
--    corrected by removal and a new report). A tradeline never moves to another deal or client.
--  * The tradeline insert trigger refuses a client the caller cannot reach before it writes anything (no cross-tenant probe); an approval
--    cleared back to empty deletes the open file-check task; the vendor name gets the sensitive-number guard.

-- ---------------------------------------------------------------- FR34: the source of a verified report

-- source_note: where the tradeline was seen when no report is saved ("Experian business report, pulled by staff"); never invented.
alter table public.tradeline_reports
  add column source_note text check (char_length(source_note) <= 200 and btrim(source_note) <> ''),
  add constraint tradeline_reports_source_check check (vault_document_id is not null or source_note is not null);
create trigger reject_sensitive_source_note before insert or update of source_note on public.tradeline_reports
  for each row execute function private.reject_sensitive('source_note');

-- tradeline_reports.vault_document_id (this replaces the comment in 20261009223800_tradelines.sql, which said a deleted document leaves
-- the date standing): the report the bureau was seen on. NO ACTION: a document a verification names cannot be deleted under it (23503).
-- A disposed-of document keeps its row (vault_mark_disposed), so the source stays named; a client's delete removes both together.
alter table public.tradeline_reports drop constraint tradeline_reports_client_id_vault_document_id_fkey;
alter table public.tradeline_reports add constraint tradeline_reports_client_id_vault_document_id_fkey
  foreign key (client_id, vault_document_id) references public.vault_documents (client_id, id);

-- ---------------------------------------------------------------- FR35: removal by owners and admins, audited; no edits of a report

alter policy tradelines_delete on public.tradelines using (client_id = any (array(select private.admin_client_ids())));
alter policy tradeline_reports_delete on public.tradeline_reports using (client_id = any (array(select private.admin_client_ids())));
-- a report is corrected by removal and a new report
drop policy tradeline_reports_update on public.tradeline_reports;
revoke update on public.tradeline_reports from authenticated;

-- As 20261009223800_tradelines.sql, plus, first: a caller (a member; auth.uid() set) must reach the client, or nothing is written
-- (42501, before the file-check task); and a tradeline never moves to another client or deal (42501).
create or replace function private.tradeline_check_task() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_due timestamptz;
  v_task_id bigint;
begin
  if (select auth.uid()) is not null and not private.has_client_access(new.client_id) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.client_id, new.opportunity_id) is distinct from (old.client_id, old.opportunity_id) then
    raise exception 'A tradeline stays on its deal.' using errcode = '42501';
  end if;
  if (tg_op = 'INSERT' and new.check_task_id is not null)
     or (tg_op = 'UPDATE' and new.check_task_id is distinct from old.check_task_id
         and not (new.check_task_id is null
                  and not exists (select 1 from public.tasks t where t.client_id = old.client_id and t.id = old.check_task_id))) then
    raise exception 'Only the approval sets a tradeline''s file-check task.' using errcode = '42501';
  end if;
  if new.approved_on is null
     or (tg_op = 'UPDATE' and new.approved_on is not distinct from old.approved_on and new.vendor is not distinct from old.vendor) then
    return new;
  end if;

  -- TRADELINE_EXPECTED_DAYS = 90
  select ((new.approved_on + 90) + time '23:59') at time zone c.timezone into v_due from public.clients c where c.id = new.client_id;
  if new.check_task_id is not null then
    update public.tasks t set title = format('Check the business credit files for %s', new.vendor), due_at = v_due
    where t.client_id = new.client_id and t.id = new.check_task_id and t.done_at is null;
  elsif (tg_op = 'INSERT' or old.approved_on is null)
        and not exists (select 1 from public.tradeline_reports r where r.client_id = new.client_id and r.tradeline_id = new.id) then
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
    select new.client_id, o.contact_id, new.opportunity_id, format('Check the business credit files for %s', new.vendor), v_due, (select auth.uid())
    from public.opportunities o
    where o.client_id = new.client_id and o.id = new.opportunity_id
    returning id into v_task_id;
    new.check_task_id := v_task_id;
  end if;
  return new;
end;
$$;

revoke execute on function private.tradeline_check_task() from public, anon, authenticated, service_role;

-- After an approval is cleared back to empty: its open file-check task goes (a done one stays). The task's delete sets check_task_id to
-- null through the foreign key, which tradeline_check_task lets through. After, not before: a delete from a before trigger would change
-- the row being updated. Security definer, owned by postgres (FC1).
create function private.tradeline_approval_cleared() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.tasks t where t.client_id = new.client_id and t.id = new.check_task_id and t.done_at is null;
  return null;
end;
$$;

revoke execute on function private.tradeline_approval_cleared() from public, anon, authenticated, service_role;

create trigger tradeline_approval_cleared after update of approved_on on public.tradelines
  for each row when (old.approved_on is not null and new.approved_on is null and new.check_task_id is not null)
  execute function private.tradeline_approval_cleared();

-- After a tradeline or a verified report is removed: one audit row, tradeline.removed or tradeline_report.removed, with ids, codes and
-- dates only (no vendor name, terms or note: free text). The join on clients writes nothing when the client (or its agency) is being
-- deleted; a report removed with its tradeline (or the tradeline's deal) is covered by the tradeline's row. When a tradeline's last
-- verified report goes, its file-check task is open again. Security definer, owned by postgres (FC1): private.audit has no grant.
create function private.tradeline_removed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'tradeline_reports' then
    if not exists (select 1 from public.tradelines l where l.client_id = old.client_id and l.id = old.tradeline_id) then
      return null;
    end if;
    perform private.audit(c.agency_id, old.client_id, 'tradeline_report.removed', 'tradeline_report', old.id::text,
      jsonb_build_object('tradeline_id', old.tradeline_id, 'bureau', old.bureau, 'seen_on', old.seen_on, 'vault_document_id', old.vault_document_id),
      null, (select auth.uid()))
    from public.clients c
    where c.id = old.client_id;
    if found and not exists (select 1 from public.tradeline_reports r where r.client_id = old.client_id and r.tradeline_id = old.tradeline_id) then
      update public.tasks t set done_at = null
      from public.tradelines l
      where l.client_id = old.client_id and l.id = old.tradeline_id and t.client_id = l.client_id and t.id = l.check_task_id;
    end if;
  else
    perform private.audit(c.agency_id, old.client_id, 'tradeline.removed', 'tradeline', old.id::text,
      jsonb_build_object('opportunity_id', old.opportunity_id, 'type', old.type, 'applied_on', old.applied_on, 'approved_on', old.approved_on,
                         'claimed_bureaus', to_jsonb(old.claimed_bureaus), 'check_task_id', old.check_task_id),
      null, (select auth.uid()))
    from public.clients c
    where c.id = old.client_id;
  end if;
  return null;
end;
$$;

revoke execute on function private.tradeline_removed() from public, anon, authenticated, service_role;

create trigger tradeline_removed after delete on public.tradelines for each row execute function private.tradeline_removed();
create trigger tradeline_removed after delete on public.tradeline_reports for each row execute function private.tradeline_removed();

-- ---------------------------------------------------------------- the vendor's name

create trigger reject_sensitive_vendor before insert or update of vendor on public.tradelines
  for each row execute function private.reject_sensitive('vendor');
