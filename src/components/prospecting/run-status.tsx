import { Chip, type ChipTone } from "@/components/ui/chip";
import { RUN_STATUS_WORDS } from "@/lib/outreach/lead-words";
import type { RunStatus } from "@/lib/outreach/types";

// A run's state in words and a shape (Task R6a-7; spec "Screens": words plus a shape for every status).
const TONE: Record<RunStatus, ChipTone> = { draft: "neutral", review: "info", running: "success", paused: "warning", done: "neutral" };
export function RunStatusChip({ status }: { status: RunStatus }) {
  return <Chip tone={TONE[status]} dot>{RUN_STATUS_WORDS[status]}</Chip>;
}
