import { FUNDING_PACK, fundingFooter } from "@/lib/funding/footer";
import { isProgramCode } from "@/lib/partners/auth";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";

// Task F1-7 (funding spec §9): every partner portal page, signed in or public, ends with the program business's footer line, the one its
// funding emails end with (fundingFooter over its broker profile, as loadFundingFooter reads it), and its privacy policy link, each when the
// broker profile has it. With no address there is no line, and the page works as before. Partners have no CRM user, so the program's client
// is reached with the service role (ruling 54's partner portal entry), for that client only (scopedDb), and only its business's public facts
// are read. A failed read is logged by its code and the page shows without the footer (fix round 1, M5): the footer never takes a page down.
type Profile = { legal_name: string | null; dba: string | null; address: string | null; phone: string | null; privacy_policy_url: string | null };

async function programFooter(code: string): Promise<{ line: string | null; privacy: string | null } | null> {
  if (!isProgramCode(code)) return null; // the page answers 404
  let clientId: number | null = null;
  try {
    const admin = createAdminSupabase();
    const { data, error } = await admin
      .from("partner_programs")
      .select("client_id, clients!inner(name, pack_key, deleted_at)")
      .eq("code", code)
      .is("clients.deleted_at", null)
      .maybeSingle();
    if (error) throw error;
    if (!data || data.clients.pack_key !== FUNDING_PACK) return null;
    clientId = data.client_id;
    const db = scopedDb(admin, data.client_id);
    const [location, profile] = await Promise.all([
      db.select("locations", "phone").order("id").limit(1).maybeSingle(),
      db.select("broker_profiles", "legal_name, dba, address, phone, privacy_policy_url").maybeSingle(),
    ]);
    if (location.error) throw location.error;
    if (profile.error) throw profile.error;
    const p = (profile.data ?? {}) as Partial<Profile>;
    const line = fundingFooter({
      clientName: data.clients.name,
      legalName: p.legal_name ?? null,
      dba: p.dba ?? null,
      address: p.address ?? null,
      phone: p.phone ?? null,
      locationPhone: (location.data as { phone: string | null } | null)?.phone ?? null,
    });
    const url = p.privacy_policy_url ?? null;
    const privacy = url && /^https?:\/\//i.test(url) ? url : null; // saved only as http(s) (saveBrokerProfile); checked again before an href
    return line || privacy ? { line, privacy } : null;
  } catch (failure) {
    console.error("partner footer: not shown", { code: (failure as { code?: unknown } | null)?.code ?? "UNEXPECTED", clientId });
    return null;
  }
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
