# Task 80 carries (binding, on top of task-80-brief.md)

Read `task-13-report.md`, `task-17-report.md`, `task-18-report.md` and `task-78-report.md` (with fix rounds) for the exact names that shipped. Today's templates are `packs/shared/workflows.json` (`speed_to_lead`, in every base) and `packs/overlays/ai-agency.json` (two checklists).

1. **Who may add (EN81):** any member, as the brief says. Today any member can create a blank workflow, and a template lands off and unpublished; owners and admins publish and switch it on.
   - `createDraftWorkflow` is owner/admin only and takes no key (Task 18 carry), so do not call it. Use the existing private insert path (`insertDraft`, or whatever Task 18 shipped for Duplicate), extended with an optional `key`.
   - Keep the strict parse and publish-shape checks.
   - Duplicate stays owner/admin. Do not change it.
2. **Trashed key (Task 78 carry):** a trashed workflow keeps its key for 90 days. When the client's workflow with that key is in Deleted, the card says "In Deleted", with a link to the Deleted view (owners and admins can restore there) and "Add a copy" (no key, "<name> (copy)").
   - The add must never fail with "That already exists".
   - The key check counts trashed rows too.
   - Re-applying a pack (Task 17) may keep skipping it. Say so in the report; do not change `apply_pack`.
3. **Regulated packs (EN82):** templates from the `funding` and `credit-repair` overlays appear in the gallery only for clients on that pack, and `addTemplate` refuses them for any other client with plain words. The funding offer policy says funding talk never goes to a client's consumers. Every other pack's templates are open to every client.
   - Test it with a fixture template, because neither overlay has templates today.
4. **Packs version:** read each pack's latest version (EN64: packs can have v2).
   - `addTemplate` reads the template on the server from that version. Never trust a definition from the browser.
   - An unknown `template_key` gets plain words, not a 500.
5. **Needs for this client:** use `neededConnectors` against the client's real connections. Steps that need a deal or contact field the client lacks show in Needs, using the same words as the builder.
6. **Words:**
   - The `describe` sentences carry names, not keys or codes.
   - No AI or tool names in any template text the gallery shows.
   - Category headings: "For every business", then the pack names.
   - The URL holds only `q` (1–80) and `category`, so no contact data.
7. **"New workflow" offers both starts:** "Start from a template" and "Start blank". Keep the existing blank path, and keep `createWorkflow`'s behaviour unchanged.
8. **Accessibility:** the gallery works at 375 px and passes axe. Preview is a `<details>`. After a failed add, focus stays on the card's Add button and the refusal is announced. After a success, go to the new workflow or announce "Added" with a link.
9. **Rules:** follow dispatch-common.md.
   - No SQL is expected. If any is needed, use a new migration with the newest bodies and restated grants.
   - Run `demo:reset` after e2e.
