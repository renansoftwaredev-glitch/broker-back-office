# Task 81 carries and rulings (controller, 2026-10-12)

Not a connector task: no "Verify first". Exact values stay in task-81-brief.md.

1. **From address (EN96):** Gmail's From address stays the Google account email saved at connect time. `settings.sender.from_name` only sets the display name; `reply_to` only adds `Reply-To`. Never let either change the From address.
2. **Header safety (Task 21 buildMime):** `from_name` and `reply_to` go through buildMime's existing guards (no CR/LF, one address, RFC 2047 for a non-ASCII display name, no header it writes itself). A per-step override is validated the same way as the workflow setting (zod at the boundary).
3. **Gate order:** the send window only narrows sending: hold `SEND_WINDOW` first, then the gate (quiet hours, closed days, caps, consent) runs unchanged. Internal notices (Task 21 `internal_notice`, purpose `internal`) are internal steps: never held by the window.
4. **Delete client (EN100–EN102):** a run held by `SEND_WINDOW` for a client that is then deleted is paused like any other held run (client_delete pauses active runs); nothing new to build — keep any re-created engine function from its newest body (Delete client migrations / 20261012220525).
5. **Memory:** integration and e2e runs with `NODE_OPTIONS=--max-old-space-size=4096`; any loop computing the next opening has a hard bound (at most 8 days of candidates).
