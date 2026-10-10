import { type Entitlements, USAGE_METRIC_KEYS, usageNotice } from "@/lib/plans/setup";

// The notice above a client's pages when a metered allowance is near its cap or used up (plans spec §7.3), in the client's team's words.
// One status line per such metric, in the registry's order; nothing when none is, and for a client with no AI tier (a cap of 0).
export function UsageNotice({ usage }: { usage: Entitlements["usage"] }) {
  const lines = USAGE_METRIC_KEYS.flatMap((metric) => {
    const counted = usage[metric];
    const text = counted ? usageNotice(metric, counted) : null;
    return text ? [{ metric, text }] : [];
  });
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {lines.map(({ metric, text }) => (
        <p key={metric} role="status" className="rounded-md border bg-muted px-4 py-2.5 text-sm">
          {text}
        </p>
      ))}
    </div>
  );
}
