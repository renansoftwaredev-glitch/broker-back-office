import { ViewScreenshot } from "@/components/business-audit/evidence-upload";
import { ObservationForm } from "@/components/business-audit/observation-form";
import { TestFollowUp, TestLogForm } from "@/components/business-audit/test-log-form";
import type { AuditDetail, AuditTest } from "@/lib/business-audit/load";
import { OBSERVATION_FIELDS, SOCIAL_NETWORKS, type SocialNetwork, socialField } from "@/lib/business-audit/people";
import { formatDateTime } from "@/lib/format";

// The audit page's person checks (Audit Task 10; spec §4.3, §5.5-§5.9): the test call (and the test text when the site offers texting),
// each logged test with its follow-up, and what a person saw on the public listing, the ad libraries and the linked profiles, with the
// public pages to look at. Server component; the forms are the client parts.

const OUTCOME_WORDS: Record<string, string> = {
  answered_live: "a person answered", voicemail: "went to voicemail", rang_out: "rang out", busy: "was busy", phone_menu: "reached a phone menu",
  waiting: "no reply yet", replied: "a person replied", auto_reply: "an automatic reply", no_reply: "no reply", not_delivered: "not delivered",
  not_textable: "the number takes no texts",
};
const MISSED = new Set(["voicemail", "rang_out", "busy", "phone_menu"]);

function Logged({ test, clientId, auditId, zone }: { test: AuditTest; clientId: number; auditId: number; zone: string }) {
  const open = test.channel === "call" ? MISSED.has(test.outcome) && test.replyAt === null : (test.outcome === "waiting" || test.outcome === "no_reply") && test.replyAt === null;
  const followed = test.checkedUntil ? ` · looked for an answer until ${formatDateTime(test.checkedUntil, zone)}` : "";
  return (
    <li className="flex flex-col gap-2 border-t py-2 first:border-t-0">
      <p className="text-sm [overflow-wrap:anywhere]">
        {`${test.channel === "call" ? "Call" : "Text"} ${formatDateTime(test.placedAt, zone)}${test.outsideHours ? " (after hours)" : ""}: ${OUTCOME_WORDS[test.outcome] ?? test.outcome}`}
        {test.replyAt ? ` · ${test.channel === "call" ? "called back" : "replied"} ${formatDateTime(test.replyAt, zone)}` : followed}
      </p>
      {test.evidenceId !== null && <ViewScreenshot clientId={clientId} evidenceId={test.evidenceId} />}
      {open && <TestFollowUp clientId={clientId} auditId={auditId} testId={test.id} zone={zone} channel={test.channel === "text" ? "text" : "call"} />}
    </li>
  );
}

export function PersonChecks({ audit, clientId, zone, question }: { audit: AuditDetail; clientId: number; zone: string; question: string | null }) {
  const { people } = audit;
  const status = (key: string) => audit.checks.find((c) => c.key === key)?.status;
  const name = audit.company || audit.domain || "";
  const listing = audit.placeId
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${audit.city ?? ""}`.trim())}&query_place_id=${encodeURIComponent(audit.placeId)}`
    : null;
  const domain = audit.domain ?? new URL(audit.url).hostname.replace(/^www\./, "");
  const profiles = people.profiles.filter((p): p is { network: SocialNetwork; url: string } => Object.hasOwn(SOCIAL_NETWORKS, p.network));
  const section = (id: string, title: string, children: React.ReactNode) => (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 border-t pt-4 first:border-t-0 first:pt-0">
      <h3 id={id} className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
  return (
    <section aria-labelledby="people-title" className="card flex min-w-0 flex-col gap-4 p-5">
      <h2 id="people-title" className="section-title">Person checks</h2>
      {section("call-title", "Test call", <>
        <TestLogForm clientId={clientId} auditId={audit.id} channel="call" zone={zone} phones={people.phones} question={question} />
        {people.tests.length > 0 && <ul aria-label="Tests logged">{people.tests.map((t) => <Logged key={t.id} test={t} clientId={clientId} auditId={audit.id} zone={zone} />)}</ul>}
      </>)}
      {people.texting && section("text-title", "Test text", <TestLogForm clientId={clientId} auditId={audit.id} channel="text" zone={zone} phones={people.phones} question={question} />)}
      {status("reviews") !== "skipped" && section("reviews-title", "Google reviews", (
        <ObservationForm clientId={clientId} auditId={audit.id} check="reviews" fields={OBSERVATION_FIELDS.reviews} seen={people.observations} submitLabel="Save the reviews check"
          links={listing ? [{ label: "Open the Google listing (sort its reviews by newest)", href: listing }] : []} />
      ))}
      {section("ads-title", "Ads running", (
        <ObservationForm clientId={clientId} auditId={audit.id} check="ads" fields={OBSERVATION_FIELDS.ads} seen={people.observations} submitLabel="Save the ads check"
          links={[
            { label: "Meta's Ad Library, searched for the business's name", href: `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=US&q=${encodeURIComponent(name)}&search_type=keyword_unordered` },
            { label: "Google's Ads Transparency Center, for the site's domain", href: `https://adstransparency.google.com/?region=US&domain=${encodeURIComponent(domain)}` },
          ]} />
      ))}
      {profiles.length > 0 && section("social-title", "Social profiles", (
        <ObservationForm clientId={clientId} auditId={audit.id} check="social" fields={profiles.map((p) => socialField(p.network))} seen={people.observations} submitLabel="Save the social check"
          links={profiles.map((p) => ({ label: `${SOCIAL_NETWORKS[p.network]} profile the site links to`, href: p.url }))} />
      ))}
    </section>
  );
}
