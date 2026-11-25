import "server-only";
import type { Supabase } from "@/lib/actions/common";
import { getAgencyRole } from "@/lib/data/load";
import { type GuideSnapshot, type GuideStep, guideFor } from "../guide/steps";
import { getWriting, loadWriterSnapshot } from "../writer/data";
import { writerGuide } from "../writer/guide/steps";
import { withOpsSteps } from "./guide";
import { opsNextStep, type Stage, writesHere } from "./next-step";
import { getOpsSnapshot } from "./snapshot";

// Grant platform Phase 5 (bridge B2, the Phase 4 merge; fix round 1, M2): one application's guide as its page and its Strategy page show it, the same list
// with the same numbers: Phase 3's steps, Phase 4's writing (read until the release) and Phase 5's next step. `base`: the application page's address;
// a step done in one of its sections links there.
// shortcut: OpsSections reads the operations snapshot again for its own sections (B2); one shared read if the page gets slow
export async function applicationGuide(supabase: Supabase, client: { id: number; agency_id: number; timezone: string }, snapshot: GuideSnapshot, base: string): Promise<GuideStep[]> {
  const stage = snapshot.stage as Stage;
  const [ops, role] = await Promise.all([getOpsSnapshot(supabase, snapshot.applicationId), getAgencyRole(client.agency_id)]);
  const track = ops?.prepTrack ?? null;
  const opsStep = ops ? opsNextStep(ops, stage, role === "owner" || role === "admin" ? role : "staff") : null;
  const writing = writesHere(track, stage) ? await getWriting(client.id, snapshot.applicationId) : null;
  const writer = writing && writerGuide((await loadWriterSnapshot(supabase, writing, base, client.timezone)).snapshot);
  return withOpsSteps(guideFor(snapshot), { track, stage, base, writer }, opsStep);
}
