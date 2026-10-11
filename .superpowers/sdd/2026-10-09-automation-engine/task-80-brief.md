### Task 80: Template gallery for existing clients

Runs after Task 79 (Amendments B5). GHL's template library browses by category with search, sort and preview, and "Continue" copies the whole workflow into the editor to adjust (https://help.gohighlevel.com/support/solutions/articles/155000005613-template-library-for-workflows); its landing page offers three starts: describe it, browse templates, or from scratch (https://help.gohighlevel.com/support/solutions/articles/155000004871-workflows-landing-page). Until now Trifecta's templates arrived only with the pack when a client was created (Task 17); this task lets any client browse every pack's templates later and add one, switched off, for review.

**Used by:** "New workflow" ("Start from a template" or "Start blank"); "Browse templates" on the Workflows list; every later template (Tasks 23, 26, 30, 33, 35–37) appears here with no change.

**Files:**
- Create: `src/lib/automation/gallery.ts`, `src/components/template-gallery.tsx`, `"src/app/(app)/clients/[clientId]/workflows/templates/page.tsx"`, `tests/unit/automation/gallery.test.ts`
- Modify: `src/lib/actions/workflows.ts` (`addTemplate`), `src/components/workflow-list.tsx` ("Browse templates"; "New workflow" offers both starts), `tests/unit/actions/workflows.test.ts`, `tests/e2e/workflows.spec.ts`; no new e2e helper: a client with no workflows is `createClientAsAdmin(name)` (`tests/e2e/users.ts`, a client without a pack; EF45)

**Interfaces:**
- Consumes: the `packs` table (members read it), `WorkflowTemplate` and `loadAllPacks` (Task 17), `createDraftWorkflow` (Task 18), `neededConnectors` (Task 13), each spec's `describe`.
- Produces (`gallery.ts`, no server imports):
  - `type GalleryTemplate = { key: string; name: string; category: string; packKeys: string[]; triggers: string[]; steps: string[]; needs: Needs[]; definition: WorkflowDefinition }`.
  - `galleryFrom(packs: { key: string; name: string; definition: { workflows?: Record<string, WorkflowTemplate> } }[]): GalleryTemplate[]`: one entry per template key (a key in every base pack is "For every business"; otherwise the pack's name), sorted by category, then name.
  - `describeDefinition(def: WorkflowDefinition): { triggers: string[]; steps: string[] }`: each trigger's and step's `describe`, in order; branches as "If <describeWhen>: …" lines.
- `addTemplate(input: { client_id: number; template_key: string }): Promise<ActionResult<{ id: number }>>` (members): reads the template from the latest version of the packs and calls `createDraftWorkflow` (strict-parsed, off, unpublished) with `key = template_key` (members may insert `key`: Task 3's column grant, EF22) when the client has no workflow with that key, else no key and the name "<name> (copy)". Owners and admins publish and switch it on as usual.
- Page `/clients/[clientId]/workflows/templates` (title "Workflow templates"): a search box and a category select (`?q=`, `?category=`: template names only); a card per template with its name, "Starts when …", the number of steps, "Needs: …" for this client, "Preview" (a `<details>` with the step sentences), and "Add to this client" (`method="post"`), or "Added" with a link when the client already has that key.
- **Usability acceptance:** an owner finds "Speed to lead" by typing "lead", reads its steps as sentences, and adds it in one click; it lands in the list Off, as a draft, with its Needs.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/gallery.test.ts
test("a shared template appears once, under For every business", ...)
test("an industry template is listed under its pack's name", ...)
test("every gallery template passes the strict schema and publish checks", ...)   // over loadAllPacks()
test("describeDefinition reads triggers and steps as sentences with no codes", ...)
// tests/unit/actions/workflows.test.ts (added)
test("addTemplate creates an off, unpublished workflow with the template key", ...)
test("adding the same template twice makes a copy with no key", ...)
// tests/e2e/workflows.spec.ts
test("a client with no workflows adds Speed to lead from the gallery and sees it Off in the list", ...)   // createClientAsAdmin()
test("a template the client already has shows Added with a link", ...)
test("the gallery works at 375 px and passes axe", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation/gallery.test.ts tests/unit/actions/workflows.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/gallery.ts src/components/template-gallery.tsx "src/app/(app)/clients/[clientId]/workflows/templates/page.tsx" src/lib/actions/workflows.ts src/components/workflow-list.tsx tests/unit/automation/gallery.test.ts tests/unit/actions/workflows.test.ts tests/e2e/workflows.spec.ts`, then `git commit -m "feat(workflows): template gallery for existing clients, added off for review"`.

---

