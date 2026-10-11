# Task 5 carries (binding, on top of task-5-brief.md)

The send gate is the compliance core of the engine: no text without consent, after STOP, on a closed day, outside the quiet window, before A2P approval, or (status-only clients) outside F rule 14. Treat every refusal path as load-bearing.

1. **Redaction (EN4 widened by EN14, preflight EF9):** message bodies never keep a link token or a sensitive number. A `before insert or update` trigger on `messages` (definer, `search_path=''`, postgres-owned) replaces `/d/<token>` with "[document link]" and `/p/<token>` with "[proposal link]", and masks SSNs and card numbers (reuse F's sensitive detection in SQL — the CR020 / `reject_sensitive` family — rather than a new regex; mask, do not refuse, because inbound texts must still be stored). Tests: outbound and inbound bodies with each pattern; a body with none is stored unchanged byte for byte.
2. **Status-only clients (F rule 14, A5, EN7):** `private.status_only_sms(client)` = `pack_key in ('funding','credit-repair')` (keys only on pack_key; credit-repair tables are on hold and must not be referenced). Gate 2a rules exactly as the brief's tests state.
3. **EF36:** `sms_suppressions.lifted_at` exists from this task; gate step 4 ignores lifted rows.
4. **EF10 / EF27:** back-date fixture clients one day; declare every fixture helper the brief's test text uses (`gu`, `ga`, `g2`, `gmail`, `gcall`, …).
5. **EF44:** `connection_secret_store/read` follow the brief's name rule (`conn_hook_<endpoint id>`), postgres-owned, no API role can read secrets; secrets never in logs or audit rows.
6. **Closed days (A3, Task 3 tables):** the gate reads the client's closed days from Task 3's table (see `task-3-report.md` for exact names) in the client's time zone; recurring yearly ranges across New Year hold correctly (brief tests).
7. **Lock order (Task 4 carry):** if the gate or anything here locks a workflow and its runs, lock the workflow first. The per-contact advisory lock the plan names is taken the same way every time.
8. **Funding guards:** nothing here writes deals, money or funding facts; a CR020 refusal on a message body must never be the way sensitive text is handled (item 1 masks instead).
9. **Database rules** (dispatch-common): new migration via `npx supabase migration new` in the worktree; definers `search_path=''` + aal2 where people call them; explicit grants; rls/schema/access fixtures for every new table; FK indexes; EN13.
