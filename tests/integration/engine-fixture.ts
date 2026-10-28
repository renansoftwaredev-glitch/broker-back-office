// Helpers for the engine's integration tests (Task 9): publish a workflow as the service role, run one engine tick against the local
// database, and fake senders that record what they would have sent. Never import from app code.
import { randomUUID } from "node:crypto";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { type EngineDeps, runEngine, type SmsSender } from "@/lib/automation/run";
import type { EmailSender } from "@/lib/connectors/email";
import type { Json } from "@/lib/database.types";
import { addDays, isoToWallClock, wallClockToIso } from "@/lib/time";
import { type Fixture, localAdmin, ok } from "./db";

const admin = localAdmin();

/** Version `version` of a workflow, made current (the service role does what workflow_publish does, without its checks). */
export async function publishVersion(fx: Fixture, client: { id: number }, workflowId: number, def: WorkflowDefinition, version: number): Promise<number> {
  const row = ok(
    await fx.admin.from("workflow_versions").insert({ client_id: client.id, workflow_id: workflowId, version, definition: def as unknown as { [key: string]: Json } }).select("id").single(),
    "add a version",
  );
  ok(
    await fx.admin
      .from("workflows")
      .update({ draft: def as unknown as { [key: string]: Json }, current_version_id: row.id, trigger_kinds: def.triggers.map((t) => t.kind) })
      .eq("id", workflowId)
      .select("id"),
    "make the version current",
  );
  return row.id;
}

/** A workflow with version 1 published, on unless `enabled: false`. */
export async function publishWorkflow(fx: Fixture, client: { id: number }, def: WorkflowDefinition, opts: { enabled?: boolean } = {}): Promise<{ workflowId: number; versionId: number }> {
  const workflow = ok(
    await fx.admin.from("workflows").insert({ client_id: client.id, name: "Test workflow", draft: def as unknown as { [key: string]: Json }, enabled: opts.enabled ?? true }).select("id").single(),
    "make a workflow",
  );
  return { workflowId: workflow.id, versionId: await publishVersion(fx, client, workflow.id, def, 1) };
}

/** One engine tick against the local database. */
export const tick = (deps: Omit<EngineDeps, "admin"> = {}) => runEngine({ admin, ...deps });

/**
 * C238: `days` calendar days from `ms` at the same clock time in `zone` (negative: before), seconds kept, as the engine counts a wait's
 * days around an appointment or a due date: 3 days before is an hour more or less than 72 hours across a daylight-saving change.
 */
export function clockDays(ms: number, days: number, zone: string): number {
  const wall = isoToWallClock(new Date(ms).toISOString(), zone);
  return Date.parse(wallClockToIso(`${addDays(wall.slice(0, 10), days)}T${wall.slice(11)}`, zone)!) + (ms % 60_000);
}

/** An email sender that sends nothing and records each message it was given. */
export function fakeEmail(): { sender: EmailSender; sent: { to: string; subject: string; body: string }[] } {
  const sent: { to: string; subject: string; body: string }[] = [];
  return {
    sent,
    sender: {
      async send({ to, subject, body }) {
        sent.push({ to, subject, body });
        return { providerId: `fake-${randomUUID()}` };
      },
    },
  };
}

/** A text sender that sends nothing and records each text it was given. */
export function fakeSms(): { sender: SmsSender; sent: { to: string; body: string }[] } {
  const sent: { to: string; body: string }[] = [];
  return {
    sent,
    sender: {
      async send({ to, body }) {
        sent.push({ to, body });
        return { providerId: `fake-${randomUUID()}` };
      },
    },
  };
}
