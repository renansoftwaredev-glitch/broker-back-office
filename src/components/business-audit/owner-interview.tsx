import { InterviewCard } from "@/components/business-audit/interview-form";
import { Chip } from "@/components/ui/chip";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { getInterview, healthPack, interviewOffered } from "@/lib/business-audit/interview";
import { PACK_BUSINESS_TYPES } from "@/lib/business-audit/readiness-registry";
import { formatDateTime } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";

// The audit page's Owner interview card (Task AR-2; ai-readiness-spec.md revision 2.1, §5, §12, §16), under Person checks while the audit is
// open (running or in review; frozen, it is gone), only in Trifecta's own account or a demo agency's: hidden anywhere else (BA012). A health
// business gets BA009's words and no form; otherwise not taken, a draft or finished, and the form (the client part). Server component.
export async function OwnerInterview({ client, audit, zone }: {
  client: { id: number; pack_key: string | null };
  audit: { id: number; status: string; packKey: string | null };
  zone: string;
}) {
  if (audit.status !== "running" && audit.status !== "review") return null;
  const supabase = await createServerSupabase();
  if (!(await interviewOffered(supabase, client))) return null;
  const health = await healthPack(supabase, audit.packKey);
  const saved = health ? null : await getInterview(supabase, client.id, audit.id);
  return (
    <section aria-labelledby="interview-title" className="card flex min-w-0 flex-col gap-4 p-5">
      <h2 id="interview-title" className="section-title">Owner interview</h2>
      {health ? (
        <p className="flex flex-wrap items-center gap-2 text-sm"><Chip dot>Not offered</Chip>{CODE_MESSAGES.BA009}</p>
      ) : (
        <InterviewCard
          clientId={client.id}
          auditId={audit.id}
          industry={audit.packKey !== null}
          industryType={audit.packKey ? (PACK_BUSINESS_TYPES[audit.packKey] ?? null) : null}
          saved={saved}
          savedWords={saved ? formatDateTime(saved.savedAt, zone) : null}
          finishedWords={saved?.finishedAt ? formatDateTime(saved.finishedAt, zone) : null}
        />
      )}
    </section>
  );
}
