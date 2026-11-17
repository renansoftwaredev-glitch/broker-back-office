import { Mail, Phone } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";
import type { ActionKey, HeadlineAction, Part } from "@/lib/funding/headline";

// The headline card (spec §17.1 item 2): the sentence of two short clauses (the page's second heading, after the business name), the facts
// line from records only, the next action(s) and the route. An action goes to its phase ("#phase-lenders" opens it), a header panel
// ("#panel-edit"), a call or the contact's messages (Send a message on the contact page).
export function HeadlineCard({ sentence, facts, actions, hrefs, move = null, route }: {
  sentence: string[];
  facts: Part[][];
  actions: HeadlineAction[];
  hrefs: { call: string | null; email: string | null; programs: string; renewal: string | null };
  move?: ReactNode; // F2-J (ruling EN941, 5): the move in one press, the header's stage button, in place of the link to Move to another stage
  route: ReactNode;
}) {
  const href = (key: ActionKey): string | null =>
    key === "programs"
      ? hrefs.programs
      : key === "call"
      ? hrefs.call
      : key === "email"
        ? hrefs.email
        : key === "renewal_deal"
        ? hrefs.renewal // F2-F fix round 1 (M7): the renewal deal itself
        : ({
              documents: "#phase-documents",
              review: "#phase-review",
              lenders: "#phase-lenders",
              offers: "#phase-offers",
              edit: "#panel-edit",
              move: "#panel-move",
              mark_funded: "#panel-funded",
              record_bill: "#phase-funded",
              add_late_fee: "#phase-funded",
              mark_paid: "#phase-funded",
              missing: "#missing",
              application: "#phase-apply", // F2-H: Send the application, or Copy link (the e-sign stays in the header)
              watch: "#panel-watch", // F2-E: the header's "What did you find?" panel
              growth: "#growth", // C570: the growth card
              renewal: "#renewal", // F2-F: the Funded phase's Paid down block
            } as const)[key];
  const links = actions.flatMap((a) => {
    const to = href(a.key);
    return to ? [{ ...a, to }] : [];
  });
  return (
    <section aria-labelledby="deal-headline" className="@container mt-6 rounded-xl border bg-card px-10 py-8 shadow-sm inset-shadow-edge max-md:mt-4 max-md:px-4 max-md:py-5">
      {/* the sentence and its actions side by side while the card has room (a container query, so 200% text stacks them too) */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-12 gap-y-6 @max-3xl:grid-cols-[minmax(0,1fr)]">
        <div className="min-w-0">
          <h2
            id="deal-headline"
            className="font-heading text-[3.25rem] leading-[3.625rem] font-medium tracking-[-0.03em] text-balance max-md:text-[2.125rem] max-md:leading-10"
          >
            {sentence.map((line, i) => (
              <span key={line} className="block">
                {i > 0 && " "}
                {line}
              </span>
            ))}
          </h2>
          {facts.length > 0 && (
            <p className="mt-3 max-w-[46rem] text-[1.0625rem] leading-[1.625rem] text-muted-foreground max-md:text-[0.9375rem] max-md:leading-6">
              {facts.map((parts, i) => (
                <span key={i}>
                  {i > 0 && " "}
                  {parts.map((p, j) => (p.strong ? <b key={j} className="font-semibold text-foreground tabular-nums">{p.text}</b> : <span key={j}>{p.text}</span>))}
                </span>
              ))}
            </p>
          )}
        </div>
        {links.length > 0 && (
          <div className="flex min-w-68 flex-col items-stretch gap-2 @max-3xl:min-w-0 @max-3xl:flex-row @max-3xl:flex-wrap max-md:flex-col">
            {links.map((a, i) =>
              a.key === "move" && move ? (
                <div key={a.key}>{move}</div>
              ) : (
                <a
                  key={a.key}
                  href={a.to}
                  className={cn(buttonVariants({ variant: i === 0 ? "default" : "outline" }), "h-11 px-4 text-[0.9375rem] max-md:w-full")}
                >
                  {a.key === "call" ? <Phone aria-hidden="true" /> : a.key === "email" ? <Mail aria-hidden="true" /> : null}
                  {a.label}
                </a>
              ),
            )}
          </div>
        )}
      </div>
      {route}
    </section>
  );
}
