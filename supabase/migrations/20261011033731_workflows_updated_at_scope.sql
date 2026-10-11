-- Automation engine Task 13, fix round 1: workflows.updated_at is the builder's version of the draft (WF001 compares it), so it moves only
-- when the draft or the name changes. Publishing (current_version_id, trigger_kinds, next_fire_at), switching (enabled, enabled_at), the
-- engine's own columns (alerted_on) and any column added later leave it alone. EN13: re-stamped before the merge; nothing depends on it.

-- As in 20261010201552_engine_events_fixes.sql (EN36), with the condition narrowed from "anything but next_fire_at" to the draft and the name.
drop trigger set_updated_at on public.workflows;
create trigger set_updated_at before update on public.workflows for each row
  when (old.draft is distinct from new.draft or old.name is distinct from new.name)
  execute function private.set_updated_at();
