# Grant writer fixtures

These files are test data. They are not research.

`packets/` holds five research packets that we wrote by hand. Each one stands in for the packet Phase 3 will hand the writer once its handoff is built (Phase 3 Task 51). None of them was read from a funder, a database or a client. Every customer, award recipient, fact and quote in them is made up.

| File | What it tests |
|---|---|
| `nsf-rubric-full.json` | A federal grant with a published rubric with points. The AI rule allows drafting. |
| `nih-review-only.json` | A federal grant whose rule bars AI-written text (`no_substantial_ai`). Only strategy, outlines and review are allowed. |
| `state-no-rubric.json` | A state program with no published scoring criteria and no recorded AI rule (`not_stated`). |
| `cost-share-indirect.json` | A grant that requires cost share and caps the indirect cost rate. |
| `no-parts.json` | A grant whose instructions name no narrative parts, so sections have to come from the rubric. |

How you can tell they are fixtures:

- Each file starts with `"recorded": "hand-written <date> by the Phase 4 build"` and carries `"fixture": true`, `"origin": "fixture"`, `"dataOrigin": "fixture"` and the label "TEST DATA: hand-written stand-in for a Phase 3 packet". The schema (`src/lib/grants/writer/contract/packet-v1.ts`) refuses a fixture that lacks any of these, and it refuses these marks on a live packet.
- Every id is negative, so a fixture row can never match a live row.
- Every link points to `example.org`.
- Each customer has one canary string in its `project_summary` fact, `CANARY-<file name>-7f3a`. If a canary turns up in another customer's prompt, draft or export, one customer's data has leaked into another's work.

Rules:

- Never treat these files as live research, and never copy real client data into them.
- They reach the database only through the seed path (`grant_writer_input_seed`, with `app.grants_seed = 'on'`). A fixture can never reach client review, get the client release sign-off or produce a client package, and every page it exports says "TEST DATA. NOT FOR SUBMISSION."
- Nothing under `src/app` or `src/lib/actions` imports them.
- A change to the packet shape changes `packet-v1.ts` and every fixture in the same commit, and `tests/unit/grants/writer/contract.test.ts` must pass.
