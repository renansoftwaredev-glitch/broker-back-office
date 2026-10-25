import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import type { AuditListRow } from "@/lib/business-audit/load";
import { dayIn } from "@/lib/format";

// A prospect audit's state on the list (Audit Task 8): running with its count of automated checks finished, ready for review, reviewed. The
// Reviewed day is the account's day, as the list's Started column is (72d31d58; review M-5 pins it).
export function AuditState({ audit, zone }: { audit: AuditListRow; zone: string }) {
  if (audit.status === "running") {
    return <Chip tone="info"><LoaderCircle aria-hidden="true" />Running: {audit.automated.done} of {audit.automated.total} checks done</Chip>;
  }
  if (audit.status === "review") return <Chip tone="warning"><CircleAlert aria-hidden="true" />Ready for review</Chip>;
  if (audit.status === "done") return <Chip tone="success"><CircleCheck aria-hidden="true" />Reviewed{audit.reviewedAt ? ` ${dayIn(audit.reviewedAt, zone)}` : ""}</Chip>;
  return <Chip tone="danger"><CircleAlert aria-hidden="true" />Could not finish</Chip>;
}
