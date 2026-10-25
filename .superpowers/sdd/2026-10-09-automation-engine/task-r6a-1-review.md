# Task R6a-1 review: outreach data, access and the single block writer (lane 2)

Reviewed `feat/lane2-r6a-1` at 20773ad7 (base feat f2b08748) in `Worktrees\lane2`, against the brief, the plan's Global Constraints,
spec rev 8 "Data", "RLS", "Run kinds", "How a run moves", "Stops and blocks", and EN416, EN419 and EN428 (C1, C7, C9, C12, C22, C29, C30).

Checks run (lane 2 stack, 563xx; no reset, no full suite):
- `npx supabase test db supabase/tests/outbound_core.test.sql`: 89/89 PASS.
- `npx vitest run` on `tests/unit/outreach/free-mail.test.ts`, `parity.test.ts`, `tests/unit/actions/outreach.test.ts`: 35/35 PASS.
- 10 pgTAP mutants, each a copy of `outbound_core.test.sql` with one function replaced inside its own transaction (rolled back), run
  with `psql` in the db container. Killed: OB018 ignoring `own_agency_id` (test 78), the writer without the free-mail rule (62, 67, 68),
  `outreach_blocked` ignoring the client (69). **Survived (all 89 still pass): 6** (finding I2).
- Catalog queries: the only function whose body writes `private.outreach_blocks` is `private.outreach_block_write`; only `postgres`
  holds privileges on the four private tables; `service_role` cannot execute the people's functions; the block trigger covers
  row update and delete only (no truncate).

What is right: every definer has `search_path = ''`; the people's functions start with `require_client_access` (or
`require_client_admin`, which calls it first), so membership, then aal2 (`accessible_client_ids`), then role; private helpers are
revoked from every API role; the five client tables are select-only for members through `accessible_client_ids()` and full for the
service role; `place_records`, `licence_records`, `outreach_blocks` and `platform_settings` have no API grant; `state_settings` has
no insert or update column grant (the existing column grants on `messaging_settings` do not include it, and the admin insert policy
cannot set it); the move matrix matches the spec's diagram and table; no function is re-created, so no newest-body or overload risk;
the free-mail list and the canonical form are one SQL source each with a fixture chain (fixture = pgTAP literal = SQL; fixture = TS).

## Findings

### I1 (Important): OB001 lets any agency's own account prospect; the brief says Trifecta's own account only
- **Where:** `supabase/migrations/20261025192817_outbound_core.sql:387-397` (`private.require_own_account`, used at 472-473 and
  543-544); `supabase/tests/outbound_core.test.sql:157-158` asserts the opposite ("another agency prospects in its own account").
- **Requirement:** the plan's Global Constraints, which every task's brief includes: "**Prospecting runs only in Trifecta's own
  account** (`OB001`); `private.place_records` is readable only by Trifecta's own account (`OB018`)." The house's BA001 rule itself
  is described as "Trifecta's own account only" (`20261024010200_business_audit_functions.sql:4`); it checks pack and internal flag
  only because no platform setting existed then.
- **Failure scenario:** agency 2's owner creates a prospecting run in agency 2's own account and presses Start: OB001 and OB017 pass
  (agency 2 can turn its own Texas setting on with any stored PDF). From then on every later path has to remember OB018 by itself:
  R6a-5's service-role pipeline, uploads (the `upload` source needs no place data), R6c sending. Mail would go out under Trifecta's
  footer ("This is a sales email from Trifecta", `company_name` "Trifecta"), Trifecta's Texas registration and Florida counsel
  reading, from another organisation's account. A single missed OB018 check in a service-role path shares the open data outside
  Trifecta, which the spec says reopens the licence reasoning.
- **Fix:** one predicate for both codes. `require_own_account` raises OB001 unless the client is an own (`internal`) ai-agency account
  **of the agency `private.platform_settings.own_agency_id` names** (the `require_trifecta_account` query); keep OB018 for open map
  data. Flip test 157-158 to `throws_ok(..., 'OB001')` and add an ai-agency client with `internal = false` (see I2). With
  `own_agency_id` null nobody prospects, which fails closed, the same as OB018 today.

### I2 (Important): six access and move-matrix mutants survive the pgTAP file
Each mutant below replaced one function; all 89 tests still passed:

| Mutant | Function (migration line) | What would ship unnoticed |
|---|---|---|
| Admin check only for `running` | `outbound_run_move` (539) | Assigned staff pause or **stop** a running run (Done is final) |
| `require_client_access` removed | `place_records_for_area` (679) | Another agency's owner, or unassigned staff, reads Trifecta's open map data by passing client A's id. R6a-2 re-creates this function from this body |
| `client_id` filter dropped from the delete | `outbound_lead_erase` (629) | An admin of client A erases client C's lead by id |
| `('review','done')`, `('draft','done')`, `('review','paused')` allowed | `outbound_run_move` (535-536) | Moves that are not in the diagram. Only draft to running is tested for OB002 |
| `internal` check removed | `require_own_account` (393) | A client account given the ai-agency pack prospects |
| `require_client_access` removed | `outbound_block_add` (644) | Any signed-in user writes blocks into any client |

- **Failure scenario:** a later re-creation (R6a-2 for `place_records_for_area`; any fix round on the move function) drops one of
  these lines, and the gate stays green.
- **Fix:** add these cases to `outbound_core.test.sql`: staff pause, and staff stop on a running run, each refused with CR007. A
  table-driven matrix over all 25 (from, to) pairs: every pair not in the diagram gives OB002, and `done` gives OB005. The other
  agency's owner calling `place_records_for_area(A, 'area-1')` gets 42501, and so does unassigned staff. The other agency's owner
  calling `outbound_block_add(A, ...)` gets 42501. `outbound_lead_erase(A, <lead_c>)` and `outbound_lead_decide(A, <lead_c>, ...)`
  each get 42501, and lead_c is still there. A client with the ai-agency pack and `internal = false` gets OB001 (after I1, so does an
  own account of agency 2). Run the six mutants again: each must fail at least one test.

### I3 (Important): `private.outreach_blocked` fails open on a phone number that is not E.164
- **Where:** migration `:370-383`, line 380: `private.phone_hash(btrim(p_phone))`.
- **Requirement:** EN428 C9 and pre-flight A5: canonical forms are applied inside the check. The writer only accepts E.164
  (`:338-342`) and hashes the raw string, so a block matches only the exact E.164 text.
- **Failure scenario:** R6a-6's `call_start`, or a phone-only task, checks a number as stored or typed ("2125550100" or
  "(212) 555-0100"). `outreach_blocked` returns null, and a number with a "Do not call" block (kept for 5 years federally, with no
  end date under Florida 501.059) is called. Nothing warns, because null means "not blocked".
- **Fix:** make the function plpgsql and raise 22023 when `p_phone` is not null and `btrim(p_phone) !~ '^\+[1-9][0-9]{1,14}$'`, so a
  wrong caller fails loudly. Add a pgTAP case: `outreach_blocked(a, null, null, '212-555-0100')` throws 22023.

### M1 (Minor): erasure leaves the CRM contact, and the erase is not recorded
- **Where:** migration `:619-637`.
- **Failure scenario:** a lead that was contacted (it has a `contact_id`) asks to be erased. The lead, facts and signals go and the
  platform block is written. The contact (name, address) and its messages stay, but the spec says "erasure keeps only hashes" (Safety
  rule 8). Nothing records who erased which lead.
- **Fix:** none in R6a-1. Note in the plan for R6a-7's drawer "Erase": also delete the linked contact (or say "This person is still
  in Contacts: delete them there too"). Optionally return `contact_id` from `outbound_lead_erase`, and write an `audit_log` row with
  ids only.

### M2 (Minor): "never deleted" does not cover TRUNCATE
- **Where:** migration `:105-112`.
- **Fix:** `create trigger outreach_blocks_no_truncate before truncate on private.outreach_blocks for each statement execute
  function private.outreach_blocks_kept();`, plus a pgTAP `throws_ok('truncate private.outreach_blocks', '42501')`.

### M3 (Minor): a skip writes no `name_postal` key
- **Where:** migration `:603-615`.
- **Failure scenario:** a skipped business with no website domain and no phone (for example one with only a free-mail address) leaves
  nothing in the seen ledger, so the pipeline offers it again the next day. R6a-7's e2e expects "Skip … does not return".
- **Fix:** add `select 'name_postal', p.name || '|' || p.postal from private.place_records p where p.id = any (v_lead.place_record_ids)
  and p.postal is not null` to the union. `outbound_seen_hash` already defines that form.

### M4 (Minor): TS and SQL free-mail rules differ on `www.`, and the address fixture is thin
- **Where:** `src/lib/outreach/free-mail.ts:12`; `src/lib/actions/outreach.ts:145`; `tests/fixtures/outreach/addresses.json`.
- **Failure scenario:** `addBlock({kind: 'domain', value: 'www.gmail.com'})` passes the TS check. SQL strips `www.`, refuses with
  22023, and the person sees a generic failure instead of the free-mail sentence. The fixture has no non-breaking space, accented
  capital or "dot then space" case, so R6a-4's `normaliseAddress` parity has little to catch.
- **Fix:** strip a leading `www.` in `isFreeMail` and add a unit case. Add fixture pairs such as `"joe@example.com "` →
  `joe@example.com` and `"JOSÉ@EXAMPLE.COM"` → `josé@example.com`. Both already hold in SQL on lane 2's en_US.UTF-8 database.

### M5 (Minor): `coverage_plan.current` is not checked
- **Where:** migration `:480-487`.
- **Failure scenario:** any member who saves a draft can send `{"current": "x"}` or `{"current": 99}`. R6a-5's `nextArea` then reads
  a value that is not an index.
- **Fix:** also refuse with 22023 unless `jsonb_typeof(v_plan -> 'current') = 'number'` and it is between 0 and the number of areas.

## Concerns: verdicts

1. **`own_agency_id` null, nothing sets it.** Failing closed is right; keep it. How to set it:
   - **Local:** R6a-2 (the first task that reads place data through the app) adds `public.platform_owner_set(p_agency_id bigint)`,
     a definer with `search_path = ''`, revoked from public, anon and authenticated and granted to service_role. `scripts/seed-demo.ts`
     calls it after creating the demo agency. `on delete set null` nulls the setting at every `demo:reset`, so every `demo:seed` must
     set it again. Integration tests set it the same way.
   - **Staging and production** (only when Renan says, EN383): Renan runs one statement in the SQL editor, `update
     private.platform_settings set own_agency_id = <Trifecta's agency id>` (the non-demo agency), checked by `select` afterwards.
     Add it to the "Renan first" list. Optionally, a Health line "Open map data is off: the platform owner is not set" makes the null
     visible. No migration should guess the id.
2. **`place_records_for_area` created here, not in R6a-2.** Accepted: the brief's step-1 test calls it, and EN428 C22 asks for an
   OB018 case in R6a-1. Update the plan's R6a-2 "Data" line from "creates" to "re-creates" (`create or replace` if the return type
   stays; drop and create if it changes, never a second signature), and keep `require_client_access` first (I2 adds the test that
   guards it).
3. **OB001 for any agency's own account vs OB018 for Trifecta's.** Not accepted: see I1. Prospecting itself is Trifecta's own
   account only.
4. **Staff save and move runs in Draft and Review.** Accepted: the spec's "How a run moves" table gives Draft and Review to owners,
   admins and assigned staff, and the code enforces that. Staff pause and stop are untested (I2).
5. **Blocks immutable, no foreign key, survive erasure and purge.** Accepted. This is the spec ("Blocks are never deleted"; federal
   5 years; Florida with no end date), and keeping only a hash after erasure is standard suppression-list practice. Add the
   truncate guard (M2). Integration tests must use unique values, as the report says.
6. **Erasure writes a platform block and leaves the CRM contact.** The platform block is right (C29). Leaving the contact is
   acceptable inside R6a-1's scope ("deletes the lead's data") but must be closed by R6a-7's Erase (M1).
7. **`unique (client_id, id)` on `business_audit_findings`.** Accepted: `id` is already the primary key, so the constraint cannot
   fail. It costs one index, and it makes the composite key match the house rule. Tell lane 1 (the audit tables' owner, R6a-3) so it
   does not add a constraint with the same name.

## Verdict

Spec: ❌ (I1: the Global Constraint "Prospecting runs only in Trifecta's own account (OB001)" is not met, and a test asserts the
opposite. Every other item in the brief is present; the deferred columns (paid in R6a-9, `yield_gate` in R6a-5, the lead's mailbox
in R6c) match the plan's owners.)

Quality: changes needed (I1, I2, I3).
