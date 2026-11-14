// Grant intelligence Task 12 (spec §4.3.2; ruling T12-d) against the local Supabase: loadDueForDisposal, which the Review page's "Due for
// disposal" reads (Task 22), returns exactly the documents grant_dispose_confirm disposes of. Grant evidence of one company, each linked
// to its workspace with its own rule (the owner's own calls): past (1 month from 2020-01-01), future (1200 months), unknown (no date yet),
// hold (past, under a legal hold), none (only an off rule) and pending (a grant upload begun 3 hours ago whose file never arrived, still
// protected, past its keep-until: fix round 1, ruling T12-k). Each is then offered to grant_dispose_confirm as the owner: the ones it
// takes are the ones loadDueForDisposal listed, and nothing else. Staff are refused (GR004).
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => null }));

import { loadDueForDisposal, loadRetention } from "@/lib/grants/data";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "../db";

const admin = localAdmin();
const FILES = ["past", "future", "unknown", "hold", "none", "pending"] as const;
let fx: Fixture;
let clientId = 0;
let owner: Member;
let staff: Member;
const docs = new Map<string, number>();

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant retention ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Harbor Seeds Co" }).select("id").single(), "make the company").id;
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ines", company_id: company }).select("id").single(), "make the contact").id;
  owner = await fx.owner();
  staff = await fx.member("staff", [clientId]);
  const workspace = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: contact, p_staff: [staff.id] }), "make the workspace");
  superuserExec(`insert into public.vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path, legal_hold, created_at)
    select ${clientId}, ${company}, 'grant_evidence', n || '-1.pdf', 'application/pdf', 10, case when n = 'pending' then 'pending' else 'stored' end, 'staff',
           '${clientId}/' || gen_random_uuid(), n = 'hold', now() - case when n = 'pending' then interval '3 hours' else interval '0' end
    from unnest(array['${FILES.join("','")}']) with ordinality as f (n, at) order by at`);
  for (const row of superuserQuery(`select id, file_name from public.vault_documents where client_id = ${clientId}`) as { id: number; file_name: string }[]) {
    docs.set(row.file_name.replace(/-1\.pdf$/, ""), Number(row.id));
  }
  superuserExec(`insert into public.grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
    select client_id, company_id, ${workspace}, id, 'other' from public.vault_documents where client_id = ${clientId}`);
  const rule = async (name: string, months: number, active: boolean) =>
    ok(
      await owner.client.rpc("grant_retention_policy_save", {
        p_agency_id: fx.agencyId, p_policy_id: null as unknown as number, p_name: name, p_basis: "contract", p_citation: null as unknown as string,
        p_citation_url: null as unknown as string, p_period_months: months, p_starts_on_event: "contract_end", p_applies_to: "all",
        p_applies_kind: null as unknown as string, p_active: active,
      }),
      `save ${name}`,
    );
  const short = await rule("One month", 1, true);
  const long = await rule("A century", 1200, true);
  const off = await rule("Off", 1, false);
  for (const [file, policy, date] of [["past", short, "2020-01-01"], ["future", long, "2020-01-01"], ["unknown", short, null], ["hold", short, "2020-01-01"], ["none", off, "2020-01-01"], ["pending", short, "2020-01-01"]] as const) {
    const { error } = await owner.client.rpc("grant_retention_assign", {
      p_workspace_id: workspace, p_policy_id: policy, p_vault_document_id: docs.get(file)!, p_event_date: date as string, p_on: true,
    });
    if (error) throw new Error(`assign ${file}: ${error.code}`);
  }
});
afterAll(async () => {
  if (clientId) {
    // the hold lifted first: the vault refuses to delete a held row (55000), disposed or not
    superuserExec(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
                   update public.vault_documents set legal_hold = false where client_id = ${clientId} and legal_hold;
                   update public.vault_documents set status = 'disposed', disposed_at = now() where client_id = ${clientId} and status <> 'disposed'; end $$`);
  }
  await fx?.cleanup();
});

it("lists as due exactly the documents grant_dispose_confirm disposes of (T12-d)", async () => {
  const due = await loadDueForDisposal(owner.client, clientId);
  expect(due.map((d) => d.file_name)).toEqual(["past-1.pdf"]);
  expect(due[0]).toMatchObject({ keep_until: "2020-02-01", unknown: false, legal_hold: false, in_use: false, due: true, company: "Harbor Seeds Co" });
  const taken: string[] = [];
  for (const file of FILES) {
    const { error } = await owner.client.rpc("grant_dispose_confirm", { p_document_id: docs.get(file)!, p_note: "Retention ended (synthetic)" });
    if (!error) taken.push(`${file}-1.pdf`);
    else expect(error.code, file).toBe("GR003");
  }
  expect(taken).toEqual(due.map((d) => d.file_name));
  expect(await loadDueForDisposal(owner.client, clientId)).toEqual([]);
});

it("the page's read: every rule of the agency, where each applies, and the documents still kept with their reasons", async () => {
  const page = await loadRetention(owner.client, clientId, fx.agencyId);
  expect(page.policies.map((p) => p.name)).toEqual(expect.arrayContaining(["A century", "Off", "One month"]));
  expect(page.assignments).toHaveLength(6);
  expect(page.workspaces).toEqual([expect.objectContaining({ company: "Harbor Seeds Co", archived: false })]);
  expect(page.documents.map((d) => [d.file_name, d.keep_until, d.unknown])).toEqual([
    ["future-1.pdf", "2120-01-01", false], ["unknown-1.pdf", null, true], ["hold-1.pdf", "2020-02-01", false], ["none-1.pdf", null, false], ["pending-1.pdf", "2020-02-01", false],
  ]);
});

it("staff are refused by the database (GR004)", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(loadDueForDisposal(staff.client, clientId)).rejects.toThrow("Could not load the grant documents' retention.");
  expect(logged).toHaveBeenCalledWith("could not load the grant documents' retention", { code: "GR004" });
  logged.mockRestore();
});
