import { notFound } from "next/navigation";
import { ApplyFrame, CARD } from "@/components/funding/apply/apply-frame";
import { StepOne } from "@/components/funding/apply/step-one";
import { formatPhone } from "@/lib/contacts/phone";
import { intakePage } from "@/lib/funding/intake-server";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { createAdminSupabase } from "@/lib/supabase/admin";

// The online application's public page, /apply/<booking slug> (Task F1-4, funding spec §10, §11, §17.4, §20): the intro in the three goals'
// words and step 1, About you, whose one submit goes to /apply/<slug>/send (lane 1). That route answers every submit with a 303 here:
// ?sent=1 is "Check your email", the same words whatever happened (a new email, an email on file, the honeypot, a turned-off link, the day's
// email limit; EN662, EN673 (5)), and ?busy=1 is too many tries (§11.5). Neither says anything about the email typed, and nothing here
// links into a file: steps 2 to 5 open only from the emailed link. A slug that is not a funding client's is the 404. The query's UTM values
// go with the form (§11.2), cut to 100 characters; nothing else from the query is used.
export default async function ApplyPage({ params, searchParams }: PageProps<"/apply/[client]">) {
  const { client } = await params;
  const page = (await intakePage(client)) ?? notFound();
  const query = await searchParams;
  const utm = (key: string) => (typeof query[key] === "string" ? query[key].slice(0, 100) : "");
  const sent = query.sent === "1";
  const busy = !sent && query.busy === "1";
  const phone = busy ? await callPhone(client) : null;
  return (
    <ApplyFrame business={page.business} logoUrl={null} current={sent ? 2 : 1} intro={LINK_COPY.applyIntro}>
      {sent ? (
        <section aria-labelledby="apply-sent" className={CARD}>
          <h2 id="apply-sent" className="font-heading text-[2rem] leading-10 font-medium tracking-[-0.015em] max-md:text-[1.75rem] max-md:leading-9">
            {LINK_COPY.checkEmailTitle}
          </h2>
          <p className="text-lg leading-7">{LINK_COPY.checkEmailBody}</p>
        </section>
      ) : busy ? (
        <section aria-labelledby="apply-busy" className={CARD}>
          <h2 id="apply-busy" className="font-heading text-[2rem] leading-10 font-medium tracking-[-0.015em] max-md:text-[1.75rem] max-md:leading-9">
            {LINK_COPY.applyStepAbout}
          </h2>
          <p className="text-lg leading-7">{phone ? LINK_COPY.tooMany.replace("{phone}", formatPhone(phone)) : LINK_COPY.tooManyLater}</p>
        </section>
      ) : (
        <StepOne slug={client} utm={{ utm_source: utm("utm_source"), utm_medium: utm("utm_medium"), utm_campaign: utm("utm_campaign") }} />
      )}
      {page.footer && (
        <footer className="border-t pt-6">
          <p className="meta">{page.footer}</p>
        </footer>
      )}
    </ApplyFrame>
  );
}

// The number to call when the limit is reached (§11.5): the business's first location's, as its booking page shows it; none without one.
async function callPhone(slug: string): Promise<string | null> {
  const { data, error } = await createAdminSupabase()
    .from("clients")
    .select("locations(phone)")
    .eq("booking_slug", slug)
    .order("id", { referencedTable: "locations" })
    .maybeSingle();
  if (error) throw Object.assign(new Error("Could not read the business's phone"), { code: error.code });
  return (data as { locations: { phone: string | null }[] } | null)?.locations.find((l) => l.phone)?.phone ?? null;
}
