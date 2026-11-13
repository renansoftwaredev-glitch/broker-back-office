import { ArrowRight, CalendarCheck, ListTodo, Phone } from "lucide-react";
import Link from "next/link";
import type { ReactNode, Ref } from "react";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";
import { SUMMARY_LABELS } from "@/lib/calls/words";
import { DEMO_WORDS } from "@/lib/demo/words";
import type { AfterChat as After } from "@/lib/demo/chat";

// Task DS-3 (demo spec §5 Flow B): what the chat left in the client's records, after End or the receptionist's own end: the call's summary
// (Wanted / Agreed / Next step, or why there is none), the call, the visit and the task, and the way to the contact page that shows them.
// `children`: the screen's own next step beside the contact page (New chat)
export function AfterChat({ after, headingRef, children }: { after: After; headingRef?: Ref<HTMLHeadingElement>; children?: ReactNode }) {
  const words = DEMO_WORDS.after;
  const saved = [
    { icon: Phone, text: words.call },
    ...(after.visit ? [{ icon: CalendarCheck, text: words.visit(after.visit) }] : []),
    ...(after.task ? [{ icon: ListTodo, text: words.task(after.task) }] : []),
  ];
  return (
    <section aria-labelledby="after-chat-title" className="flex flex-col gap-4 border-t pt-5">
      <h2 id="after-chat-title" ref={headingRef} tabIndex={-1} className="section-title focus:outline-none">
        {words.title}
      </h2>
      {after.summary ? (
        <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm max-sm:grid-cols-1 max-sm:gap-y-0.5">
          {after.summary.map((line, i) => (
            <div key={SUMMARY_LABELS[i] ?? i} className="contents">
              <dt className="text-muted-foreground max-sm:mt-2 max-sm:first:mt-0">{SUMMARY_LABELS[i]}</dt>
              <dd className="break-words">{line}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{words.noSummary}</p>
      )}
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">{words.saved}</h3>
        <ul className="flex flex-col gap-1.5 text-sm">
          {saved.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-start gap-2">
              <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="break-words">{text}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href={after.contactPath} className={cn(buttonVariants(), "max-sm:w-full")}>
          {words.open}
          <ArrowRight aria-hidden="true" data-icon="inline-end" />
        </Link>
        {children}
      </div>
    </section>
  );
}
