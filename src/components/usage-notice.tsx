import { type Entitlements, USAGE_METRIC_KEYS, USAGE_METRICS, usageNotice } from "@/lib/plans/setup";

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

// This month's use against the caps, in the agency's words, for owners and admins (Billing and Plan tabs; plans spec §7.3): the figures the
// client's team never reads. The cap is the enforced one (the tier's cap times the locations); "No cap" is an own account or an uncapped tier,
// "No AI tier" a cap of 0. A metric the read did not return is left out.
export function AiUse({ usage }: { usage: Entitlements["usage"] }) {
  const counted = USAGE_METRIC_KEYS.flatMap((metric) => (usage[metric] ? [{ metric, ...usage[metric] }] : []));
  if (counted.length === 0) return <p className="meta">AI use cannot be read right now.</p>;
  const count = (n: number) => n.toLocaleString("en-US");
  return (
    <div className="card max-w-xl overflow-x-auto">
      <table className="data-table">
        <caption className="sr-only">AI use this month</caption>
        <thead>
          <tr>
            <th scope="col">What</th>
            <th scope="col">Used</th>
            <th scope="col">Cap</th>
          </tr>
        </thead>
        <tbody>
          {counted.map(({ metric, used, included }) => (
            <tr key={metric}>
              <th scope="row">{USAGE_METRICS[metric].label}</th>
              <td>{count(used)}</td>
              <td>{included === null ? "No cap" : included === 0 ? "No AI tier" : count(included)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
