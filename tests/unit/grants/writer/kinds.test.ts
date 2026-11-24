// Grant writer Phase 4 Task 1 (spec §7.2, §7.4; ruling T1-a): the closed lists that gain the writer's values.
import { expect, test } from "vitest";
import { AI_MODELS, GRANT_WRITER_MAX_TOKENS, GRANT_WRITER_TIMEOUT_MS } from "@/lib/ai/step";
import { costByWorkflow } from "@/lib/grants/costs";
import { documentView, GRANT_DOC_KINDS } from "@/lib/grants/documents";
import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { JobError, type GrantJob, type GrantJobKind } from "@/lib/grants/jobs/queue";
import { PLATFORM_EXPORT_KIND } from "@/lib/grants/writer/kinds";

const WRITER_JOBS = ["write_outline", "write_section", "build_budget", "review_proposal"] as const satisfies readonly GrantJobKind[];

test("every writer model kind is Claude Opus 5.5", () => {
  for (const kind of ["grant_outline", "grant_write", "grant_budget", "grant_review"] as const) expect(AI_MODELS[kind], kind).toBe("claude-opus-5-5");
});

test("the writer's output and time limits are the Values table's", () => {
  expect(GRANT_WRITER_MAX_TOKENS).toEqual({ grant_outline: 8_000, grant_write: 12_000, grant_budget: 8_000, grant_review: 6_000 });
  expect(GRANT_WRITER_TIMEOUT_MS).toEqual({ grant_outline: 150_000, grant_write: 240_000, grant_budget: 150_000, grant_review: 150_000 });
});

// the kinds whose task has built the handler (each refuses an empty payload at once)
const BUILT: readonly GrantJobKind[] = ["write_outline", "write_section", "build_budget", "review_proposal"]; // Tasks 6, 10, 15 and 17

test("each writer job has a handler that refuses until its task builds it, and a built one refuses an empty payload", async () => {
  for (const kind of WRITER_JOBS) {
    const handler = grantJobHandlers[kind];
    expect(handler, kind).toBeTypeOf("function");
    const job: GrantJob = { id: 1, kind, payload: {}, client_id: 1, attempts: 0 };
    const failed = await handler!(job, { admin: {} as never, deadline: Date.now() + 1_000 }).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(JobError);
    expect(failed, kind).toMatchObject({ code: BUILT.includes(kind) ? "bad_payload" : "not_built_yet", retryable: false });
  }
});

// Task 24 (ruling T22-b): the stored client package on the Documents tab is ours, never evidence: "Package made here", nothing to read or retry
test("a platform_export row reads \"Package made here\" and offers neither Try again nor Read it anyway", () => {
  for (const text_status of ["pending", "awaiting_ack", "blocked", "read", "no_text", "too_large", "failed"] as const) {
    for (const policy of ["ask", "block", "allow"] as const) {
      const view = documentView({
        id: 5, vault_document_id: 50, kind: PLATFORM_EXPORT_KIND, text_status, scan_status: "unscanned", unscanned_ack_at: null, pages: null,
        created_at: "2026-11-19T15:00:00Z", file_name: "client-package.zip", vault_status: "stored", facts: 0, consent: null, last_code: null,
      }, { policy, archived: false, timeZone: "America/Chicago" });
      expect(view, `${text_status} ${policy}`).toMatchObject({ kind: "Client package", status: { words: "Package made here" }, actions: [], canOpen: true, consent: null });
      // fix wave FW-e M7: a package whose release then failed is stored too, so the tab never says it was released; the Release page says which
      expect(view.detail).toBe("Made on the Release page, which says whether it was released to the client. It is never read for facts.");
    }
  }
});

test("platform_export is a database kind only: never offered on the upload form (T1-a)", () => {
  expect(PLATFORM_EXPORT_KIND).toBe("platform_export");
  expect(GRANT_DOC_KINDS).not.toContain(PLATFORM_EXPORT_KIND); // sync S2: reviewer_feedback is an upload kind since Phase 3 Task 39
});

test("costByWorkflow sums each workflow's runs, the costliest first", () => {
  expect(costByWorkflow([])).toEqual([]);
  expect(
    costByWorkflow([
      { workflow: "plan", cost_microcents: 250 },
      { workflow: "section_write", cost_microcents: 300 },
      { workflow: "section_write", cost_microcents: 200 },
      { workflow: "review", cost_microcents: 250 },
    ]),
  ).toEqual([
    { workflow: "section_write", costMicrocents: 500, runs: 2 },
    { workflow: "plan", costMicrocents: 250, runs: 1 },
    { workflow: "review", costMicrocents: 250, runs: 1 },
  ]);
});
