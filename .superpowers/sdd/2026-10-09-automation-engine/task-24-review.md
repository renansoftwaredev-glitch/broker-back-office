# Task 24 review: the payment seam (5347633..42a940c: 76e6132, dfc6655, 6ad894e, 42a940c)

1. **Spec Compliance:** ❌. Two items are open. (a) EN10: payment amounts are copied into `activities` for funding clients, and staff without the money grant can read them there. (b) EN158 (a ruling made after the implementation, so it is a required fix and not held against the implementer): invoice numbers come from the platform-wide identity.
   ⚠️ What I could not verify: I re-ran no suite, so the report's counts (pgTAP 4460, unit 4622, int 406, e2e 300) are unverified. I made one read-only check, `pg_policies` for `activities` on the local engine stack (55322). WCAG was checked by reading the code, not with a screen reader.

2. **Strengths.**
   - Money access is correct at the table level. `private.payment_reader_ids()` (migration :28-37) is `accessible_client_ids` (aal2, no client in Deleted) minus status-only clients outside `money_client_ids()`. I checked its newest body (20261012194253, which excludes Deleted from the grant branch). Invoices and payments are select-only for members, and writes go only through definers or scopedDb after a session check.
   - `agency_hq_summary` was re-created from its true newest body. I diffed it against 20261011080303: the only changes are the new column, the `collected` CTE and the money cell. The later migrations (pack_template_needs, stale_set_aside_targeting, email_and_alerts) only re-grant `hq_engine_problems`. It is dropped and re-created with no overload, and its grants are restated.
   - Funding guards hold. Deals in `business_funding` and `personal_funding` pipelines are never touched (EF5). The deal move runs in a subtransaction, so a refused move never rolls back the payment (carry 5). The lock order is always invoice then deal, and `move_opportunity`'s updates and stage_change line are copied from its newest body (20261007225722).
   - `payment_record` is idempotent and forward-only: insert-or-lock, status rank, refunds that only grow. Concurrent manual payments re-read the invoice under `for update` before the amount-due check.
   - Credit-repair hold (carry 1) is enforced at four points: PY002 (always refuses), `createInvoice`, `createLink` (which throws before any provider call) and `paymentProvidersFor`. PY001 applies to exactly the two status-only packs. `CREDIT_REPAIR_PROVIDERS` is ["authorize_net","nmi"] with its basis comment.
   - The invoice due-date wait (step.ts:498-538) follows carry 4. It keeps `wait.invoice` and re-reads it by id at every visit. Paid or closed gives INVOICE_CLOSED, a deleted invoice gives NO_INVOICE, and a due date moved later re-arms the wait. It uses the EN116 on-time margin and the `max_days` hard bound (WAIT_MAX), and the unit tests cover each branch. Every loop is bounded (`setDefaultProvider` makes 2 rounds).
   - `vars.pay_link` is dropped for status-only runs (step.ts:798). Event payloads carry only `{provider, kind}`, so no amount or link reaches `enrollments.vars` or `enrollment_events.detail` (carry 2).

3. **Issues.**

   **Critical:** none.

   **Important**

   - **I1. EN10 leak: a funding client's payment amounts are written to the timeline, which every member reads.** Evidence: `supabase/migrations/20261013222233_payments.sql:297-304` writes `Payment received: $X (Provider)` for every newly counted payment, and `:472-478` writes `Payment removed: $X …`. Neither checks the client's pack. On the local stack `activities_select` is `client_id = any(accessible_client_ids())`, with no money check. So staff assigned to a funding client without the money grant cannot see the invoice (the list shows "—", pgTAP :151) but can read "Payment received: $500.00 (Manual)" on the same deal's timeline. This breaks EN10 ("totals readable only through payment_reader_ids") and the l.114 carry assigned to Task 24, and it is the gap carry 2 exists to prevent. No test covers it: the funding block (:143-161) never reads `activities` as S.
     **Fix:** in `payment_effects` and `payment_void_manual`, drop the amount when the client's `pack_key in ('funding','credit-repair')`. For example `Payment received (Manual)` and `Payment removed (Manual), recorded by mistake`, keeping `payment_id` (an id, not an amount). Do this in a new migration that re-creates both functions from these bodies. Add one pgTAP test: S, without the grant on FD, reads no `$` in FD's activities.
     **Same pattern, controller's call:** a funding client also has non-funding pipelines (`packs/overlays/funding.json`: business_credit, renewals, nurture, lender_programs). A paid invoice on a deal there sets `opportunities.value_cents` to the net paid (:282-286), and every member can read that column. If EN10 covers it, skip the `value_cents` write (keep the stage move) for status-only clients.

   - **I2. EN158: invoice numbers leak platform volume across clients and are not sequential per client.** Evidence: `private.invoice_number()` (migration :119-128) sets `'INV-' || new.id` from the global identity. Client A's first invoice can be INV-5231, and two invoices a client makes a day apart show how many invoices the whole platform issued in between. That is a cross-tenant leak, small but permanent, because issued numbers never change. It also breaks the per-client gap-free sequence that bookkeeping expects. Rating: Important. It must land before any number is issued on staging or production; today only the local stack has any.
     **Smallest fix** (one new migration; the committed one stays as is):
     ```sql
     create table private.invoice_counters (
       client_id bigint primary key references public.clients (id) on delete cascade,
       last_number bigint not null check (last_number > 0)
     );
     revoke all on private.invoice_counters from public, anon, authenticated, service_role;

     -- As in 20261013222233_payments.sql, numbered per client. Security definer: the service role (which inserts invoices) has no right on private.
     create or replace function private.invoice_number() returns trigger
     language plpgsql security definer set search_path = ''
     as $$
     declare v_n bigint;
     begin
       if new.number is not null then return new; end if; -- a provider's own number
       insert into private.invoice_counters as k (client_id, last_number) values (new.client_id, 1)
       on conflict (client_id) do update set last_number = k.last_number + 1
       returning k.last_number into v_n;
       new.number := 'INV-' || lpad(v_n::text, 4, '0');
       return new;
     end;
     $$;
     revoke execute on function private.invoice_number() from public, anon, authenticated, service_role;
     -- renumber what exists (local data only) and seed the counters
     with n as (select id, client_id, row_number() over (partition by client_id order by id) as k from public.invoices where number = 'INV-' || id)
     update public.invoices i set number = 'INV-' || lpad(n.k::text, 4, '0') from n where i.id = n.id;
     insert into private.invoice_counters (client_id, last_number)
     select client_id, count(*) from public.invoices where number ~ '^INV-[0-9]+$' group by client_id;
     ```
     - **Why it is concurrency-safe:** `insert … on conflict do update` takes the counter row's lock. Two inserts for one client queue behind each other until commit, and two inserts for a new client cannot both insert row 1 because the conflict clause serializes them.
     - **Why the sequence has no gaps:** the counter is rolled back with its invoice. PY002 fires after `invoice_number` (triggers run in alphabetical order), and its exception rolls back the increment.
     - **Who waits:** only invoices of the same client wait on each other.
     - **Prefix:** EN156 already gives the per-client prefix to Task 34 (invoice settings). Until then the trigger uses `'INV-'`. Task 34 adds `payment_settings.invoice_prefix` (admin column grant, `check (invoice_prefix ~ '^[A-Z0-9-]{1,12}$')`) and reads it here as `coalesce(prefix, 'INV-')`. The prefix only changes future numbers, so deferring it is safe. The global id is what has to go now.
     - **No unique index on `(client_id, number)` yet:** a provider's own number could collide with this format. Task 34 can add one together with the prefix.
     - **Follow-ups:** update the comments in `tests/e2e/users.ts:1409` and the invoices table, and add pgTAP tests for "first invoice of each of two clients is INV-0001" and "a refused (PY002) insert uses no number".

   **Minor**

   - **M1. Lost keyboard focus in the invoice list** (WCAG 2.4.3). In `src/components/invoice-list.tsx:111-128`, "Record a payment" hides itself when pressed (`paying !== invoice.id`), so focus falls to `<body>`. Cancel and Save also remove the focused form. Fix: `autoFocus` on "Amount paid" (the `useCloseCollapsible` and `focused-error` components already manage focus), and return focus to the invoice's button or the live-region notice on Cancel or Save.
   - **M2. The deal-move handler swallows every error silently.** `payment_effects` (migration :290) uses `exception when others then null`. Since funding pipelines are excluded before this point, the handler mostly hides unexpected failures, such as a broken trigger on `opportunities` or a lock timeout, and leaves no trace. Fix: `raise warning` with SQLSTATE, or catch only the guard codes (CR024, CR033, 22023). The payment must still stand.
   - **M3. `{{invoice.pay_link}}` on a status-only client** (`src/lib/automation/placeholders.ts:54`, reported by the implementer). It resolves `invoice.hosted_url` into a stored message body, which `messages_select` shows to staff without money. This cannot happen yet: Manual makes no links, Stripe is refused for funding clients, and credit repair is on hold. It becomes possible with the first Authorize.net or NMI task. Carry it to that task by name: redact the link in the stored copy for status-only clients, as link tokens already are.
   - **M4. Contact-subject invoice lookup misses partly paid invoices.** `loadInvoice` for a contact-subject run reads only `status = 'open'` (`src/lib/automation/conditions.ts:337`). A partly paid invoice is still chased by an armed wait (`invoiceOpen`) but is never picked up at the start. This matches the brief's literal "most recent `open` invoice", so it is left to the controller: `in ('open','partially_paid')` would match `invoiceOpen`.
   - **M5. `client_powers(c.id)` runs once per status-only HQ row** (migration :658-660). It is correct and the client count is small. Note it for when HQ grows.

   **The implementer's deviations**
   1. **`forClient(db, packKey)`: accepted.** scopedDb cannot read `clients`, the pack is already on StepContext, and the registry still fails closed.
   2. **`paymentProvider` returns null for providers not built yet: accepted.** Callers fail closed with NO_PAYMENT_PROVIDER and never fall back to another provider.
   3. **Extra columns and numbering: columns accepted, numbering not.** `invoices.description` and `payments.note` are bounded and pass `reject_sensitive`. The `INV-<id>` numbering is not accepted (I2).
   4. **A voided manual payment is kept as failed with failure_code VOIDED, and the deal stays where it is: accepted.** The payment counts nowhere, is audited and gets a timeline line. Moving the deal back is left to a person, which is right given CR024-style guards.
   5. **"Collected" is net of refunds: accepted.** It is labelled "Payments recorded, less refunds", which is facts-only copy.
   6. **`createInvoice` works only with Manual: accepted.** No provider with hosted invoices exists yet, and every other default answers "not connected".
   7. **A link made for "invoice_total" adopts an invoice that has no provider id: accepted.** The invoice's provider changes, but its earlier payments keep their own provider rows, and a retry with the same step key finds the same invoice.
   8. **The dashboard cell is not a link: accepted.** It renders as a plain `div`, not an anchor to nowhere.
   - **Settings tab count 11 → 12 instead of the brief's 10 → 11: accepted.** The count had already reached 11 before this task.
   - **PY001 not re-checked when a client's pack changes: accepted for now.** The registry refuses at use and the settings page names the saved provider. A trigger on `clients.pack_key` can come later.

4. **Assessment.**
   **Task quality:** Needs fixes
   **Reasoning:** The seam is solid: money access, idempotency, the funding guards, the credit-repair hold and the bounded due-date wait are all correct. But the timeline copies funding-client payment amounts to staff without the money grant (I1, EN10), and the global `INV-<id>` numbering must be replaced per client before any number becomes permanent (I2, EN158). One small fix migration with two pgTAP tests and the M1 focus fix closes both.
