import { FUNDING_PACK, loadFundingFooter } from "@/lib/funding/footer";
import { isProgramCode } from "@/lib/partners/auth";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";

// Task F1-7 (funding spec §9): every partner portal page, signed in or public, ends with the program business's footer line, the one its
// funding emails end with (loadFundingFooter over its broker profile), and its privacy policy link, each when the broker profile has it.
// With no address there is no line, and the page works as before. Partners have no CRM user, so the program's client is reached with the
// service role (ruling 54's partner portal entry), for that client only (scopedDb), and only its business's public facts are read.
async function programFooter(code: string): Promise<{ line: string | null; privacy: string | null } | null> {
  if (!isProgramCode(code)) return null; // the page answers 404
  const admin = createAdminSupabase();
  const { data, error } = await admin
    .from("partner_programs")
    .select("client_id, clients!inner(name, pack_key, deleted_at)")
    .eq("code", code)
    .is("clients.deleted_at", null)
    .maybeSingle();
  if (error) throw Object.assign(new Error("Could not read the partner program"), { code: error.code });
  if (!data || data.clients.pack_key !== FUNDING_PACK) return null;
  const db = scopedDb(admin, data.client_id);
  const [location, profile] = await Promise.all([
    db.select("locations", "phone").order("id").limit(1).maybeSingle(),
    db.select("broker_profiles", "privacy_policy_url").maybeSingle(),
  ]);
  if (location.error || profile.error) throw Object.assign(new Error("Could not read the business's footer"), { code: (location.error ?? profile.error)?.code });
  const line = await loadFundingFooter(db, { name: data.clients.name, locationPhone: (location.data as { phone: string | null } | null)?.phone ?? null });
  const url = (profile.data as { privacy_policy_url: string | null } | null)?.privacy_policy_url ?? null;
  const privacy = url && /^https?:\/\//i.test(url) ? url : null; // saved only as http(s) (saveBrokerProfile); checked again before an href
  return line || privacy ? { line, privacy } : null;
}

export default async function PartnerPortalLayout({ children, params }: LayoutProps<"/partners/[code]">) {
  const footer = await programFooter((await params).code);
  return (
    <>
      {children}
      {footer && (
        <footer className="mx-auto flex w-full max-w-5xl flex-col items-center gap-1 border-t px-4 py-6 text-center text-sm text-muted-foreground md:px-8 [overflow-wrap:anywhere]">
          {footer.line && <p>{footer.line}</p>}
          {footer.privacy && (
            <a href={footer.privacy} className="inline-flex min-h-6 items-center font-medium text-foreground underline underline-offset-4">
              Privacy policy
            </a>
          )}
        </footer>
      )}
    </>
  );
}
