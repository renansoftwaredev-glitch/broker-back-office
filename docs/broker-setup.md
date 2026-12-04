# Setting up a broker's copy

Each broker gets a copy of their own: their own Supabase project, their own Vercel project, their own name, logo and fee agreement. This
checklist turns a signed broker into a working copy. Steps marked **Renan** need his accounts; the rest the agent (or whoever runs the
setup) does from a terminal in this repository.

Have these from the broker before you start: their company's legal name, the name to show on screens, a logo (PNG, JPEG or WebP, at most
1 MB), a support email and phone number for their clients, the owner's email, their fee terms (fee percent, business days until it is due,
late fee per business day and for how many days, non-circumvention days), their domain, and their Anthropic API key.

## The steps

1. **Renan:** create a Supabase project in the Trifecta organization: Micro compute, a US West region near Vercel's `pdx1`. Give the
   agent the project ref, the database password, the project URL and the service role key (in the password manager, never in chat).
2. Apply `docs/go-live.md` sections 1 to 3 to the new project: project settings, auth with the broker's own SMTP sender, and the vault
   secrets.
3. Apply the database:

   ```
   npx supabase db push --db-url "postgresql://postgres.<project ref>:<url-encoded database password>@<pooler host>:5432/postgres"
   ```

   The pooler host is on the project's Connect page (session pooler), for example `aws-0-us-west-1.pooler.supabase.com`.
4. Create the agency and its people. In the project's SQL editor:

   ```sql
   insert into public.agencies (name) values ('<broker name>') returning id;
   ```

   Then, with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set to the copy's:

   ```
   npm run add-member -- <owner email> owner
   npm run add-member -- <Trifecta support email> admin
   ```

   And in the SQL editor: `select public.platform_owner_set(<agency id>);`
5. Load the funding pack (same two variables set): `npm run seed:packs -- --only funding`
6. Brand the copy. Upload the logo to the project's `brand` storage bucket (Storage, `brand`, Upload) and copy its public URL. Then in the
   SQL editor:

   ```sql
   select public.platform_brand_set('<name on screens>', '<logo public url>', '<support email>', '<support phone, +1 and 10 digits>');
   ```

   The database refuses a logo address that is not `https://`, a support email that is not an email and a phone that is not in `+15551234567`
   form.
7. Publish the broker's fee agreement (same two variables set):

   ```
   npm run publish:fee-agreement -- --company "<legal name>" --fee-percent 10 --due-days 2 --late-dollars 25 --late-max-days 100 --non-circumvention-days 120
   ```

   `--non-circumvention-days` must be 120 for now: the watch that guards it runs 120 days. It prints the version and the SHA-256 of the
   text the broker's clients will sign. Until this runs, the copy refuses every funding link
   that would ask for the agreement ("Publish your fee agreement first."). The template's wording is in `src/lib/funding/fee-agreement.ts`
   and goes in the lawyer packet.
8. **Renan:** create the Vercel project from this repository. Set the environment variables from `.env.example` with the copy's values: a
   fresh `VAULT_KEK_V1` for this copy (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`) and the broker's own
   `ANTHROPIC_API_KEY`. Set the production branch to `release`. Add the broker's domain.
9. Save the copy's `VAULT_KEK_V1` offline: in Renan's password manager and on one printed copy kept safe. **Losing it loses every stored
   document of this broker for good**; nobody can recover them.
10. The broker connects their own Twilio (and its A2P registration) and their email domain in Settings, Connections. We load their lenders.
11. Add the copy to `ops/copies.json` so every release reaches it:

    ```json
    { "name": "<short-name>", "projectRef": "<project ref>", "poolerHost": "<pooler host>" }
    ```
12. Smoke check, on the broker's domain:
    - the owner signs in and lands on New client, creates the funding desk, and from then on lands on the desk;
    - Team shows the Trifecta support login;
    - the partner sign-in page (`/partners/<program code>/sign-in`) shows the broker's name, in the page and in the tab;
    - no page says Trifecta (`npm run test:e2e -- brand-guard` checks the same against a local copy).
13. Optional, when the broker wants agents to sign up on their own: the broker turns on **Let agents sign up** on Partners, Program
    settings, and chooses the partner agreement and W-9 templates under Partner agreement and W-9 (or adds the starter ones). The join
    address (`/partners/<program code>/join`) shows there; agents who confirm their email wait under **Waiting for approval**. Approving one
    emails their sign-in link and sends the agreement and the W-9; they can send files once both are signed.

## Every release

`npm run release:copies` updates every copy in `ops/copies.json` in turn: it asks for each copy's database password and service role key
(nothing typed is shown), pushes the database, loads the funding pack, and stops at the first copy that fails. Only when every copy
succeeded does it move the `release` branch, which Vercel deploys to every copy. It ends with one line: `Updated: ... Failed: ... Not
started: ...` and whether the release branch moved.

## Rollback

- **The app:** in Vercel, open the copy's project, Deployments, and promote the previous deployment.
- **The database:** restore a Supabase daily backup (Database, Backups; kept 7 days on the paid plan). A restore loses every change made
  since that backup, so tell the broker first.

## When a broker leaves

1. Export their data and stored files by hand (the database as a dump, the vault files through Storage) and hand them over.
2. Delete the Vercel project and the Supabase project.
3. Remove the copy from `ops/copies.json`.

## Rehearsal log

The rehearsal runs steps 2 to 7 and 12 against a throwaway project (`broker-rehearsal`, which Renan creates and deletes afterwards)
before the first real broker. Until that project exists, the commands were tried against the local database (`npx supabase start`):

| Step | Where | Result | Time |
| --- | --- | --- | --- |
| 3. Database | local (`npx supabase db reset`) | every migration applied, the two broker ones included | about 2 min |
| 5. Funding pack | local | `Seeded 0 new pack(s); 1 already up to date` (a second run changes nothing) | 1 s |
| 6. Brand | local | `platform_brand_set` stored the name and the `+15551234567` phone; `platform_brand()` read them back; cleared again | under 1 s |
| 7. Fee agreement | local | `Published fee agreement version 2 for Rehearsal Funding LLC` with its SHA-256; `--due-days 0` refused with `--due-days needs a whole number from 1 to 30` before any database call | under 1 s |
| 12. Smoke check | local, by the browser tests | `broker-landing` (sign-in lands on New client, then on the desk) and `brand-guard` (no page says Trifecta; the sign-in and partner pages name the brand) pass | about 1 min |
| 2 to 7, 12 | `broker-rehearsal` | not run yet: waits for Renan to create the project | |
