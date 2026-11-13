"use client";

// Task DS-5 (demo-sprint-spec.md §6): one sample part of the full office, step by step. The step list, then the step's time, heading and
// line with Previous step and Next step (no autoplay; the buttons stay put while the screen under them changes), then a sample screen in
// the app's own look: the area it stands for, who it is about, the "Sample data" tag, and the step's blocks (messages, events, a booking
// page, an invoice, an approval…). The buttons at an end say so (aria-disabled) and keep focus; the new step is read out (a polite live
// region). Below lg the step list is one row of numbered buttons (each keeps its heading and time as its name), so on a phone the sample
// screen starts above the fold (EN819, DS-5 review M2). Task DS-6: a dispatch board by tech, a signature and a job's photos.
import {
  Ban,
  Bell,
  CalendarCheck,
  CalendarDays,
  Camera,
  ChartColumn,
  Check,
  Clock,
  Columns3,
  CreditCard,
  Eye,
  FileSignature,
  FileText,
  Inbox,
  Info,
  ListFilter,
  type LucideIcon,
  Mail,
  Megaphone,
  MessageSquare,
  MessagesSquare,
  Phone,
  Receipt,
  Share2,
  ShieldCheck,
  SquareKanban,
  Star,
  Sunrise,
  TriangleAlert,
  Truck,
  User,
  UserPlus,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import type { Area, Block, Icon, Step, Tone } from "@/lib/demo/office-parts";

const ICONS: Record<Icon, LucideIcon> = {
  phone: Phone,
  message: MessageSquare,
  calendar: CalendarCheck,
  check: Check,
  bell: Bell,
  alert: TriangleAlert,
  stop: Ban,
  star: Star,
  mail: Mail,
  file: FileText,
  user: User,
  clock: Clock,
  eye: Eye,
  truck: Truck,
};
const AREAS: Record<Area, LucideIcon> = {
  Conversations: MessagesSquare,
  "Booking page": CalendarDays,
  "New lead": UserPlus,
  "Lead lanes": ListFilter,
  "Team alerts": Bell,
  Quotes: FileText,
  Approvals: ShieldCheck,
  Jobs: Wrench,
  Reviews: Star,
  Invoices: Receipt,
  Inbox,
  "Morning brief": Sunrise,
  Results: ChartColumn,
  Estimates: FileSignature,
  Pipeline: SquareKanban,
  "Dispatch board": Columns3,
  Payments: CreditCard,
  Campaigns: Megaphone,
  "Social posts": Share2,
};
const CHIP: Record<Tone, ChipTone> = { ok: "success", warn: "warning", info: "info", wait: "brand", neutral: "neutral" };
// an event's round icon, in its tone's pair (the chip pairs of tests/unit/design/contrast.test.ts)
const DISC: Record<Tone, string> = {
  ok: "bg-success-soft text-success",
  warn: "bg-warning-soft text-warning",
  info: "bg-info-soft text-info",
  wait: "bg-brand-soft text-brand-strong",
  neutral: "bg-secondary text-muted-foreground",
};

export function PartScreen({ steps }: { steps: Step[] }) {
  const [at, setAt] = useState(0);
  const step = steps[at]!;
  const last = steps.length - 1;
  const AreaIcon = AREAS[step.area];
  const go = (n: number) => n >= 0 && n <= last && setAt(n);

  return (
    <div className="grid gap-6 lg:grid-cols-[16.5rem_minmax(0,1fr)] lg:items-start lg:gap-8">
      <ol aria-label="Steps" className="flex gap-1 overflow-x-auto max-lg:-m-1 max-lg:p-1 lg:sticky lg:top-6 lg:flex-col lg:gap-0.5">
        {steps.map((s, n) => (
          <li key={n}>
            <button
              type="button"
              aria-current={n === at ? "step" : undefined}
              onClick={() => setAt(n)}
              className="group flex items-start gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent aria-[current=step]:bg-accent lg:w-full"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "mt-px grid size-6 shrink-0 place-items-center rounded-full border text-xs font-medium tabular-nums",
                  n === at ? "border-primary bg-primary text-primary-foreground" : n < at ? "border-transparent bg-success-soft text-success" : "bg-card text-muted-foreground",
                )}
              >
                {n < at ? <Check className="size-3.5" /> : n + 1}
              </span>
              <span className="flex min-w-0 flex-col max-lg:sr-only">
                <span className="text-sm leading-5 font-medium text-pretty">{s.heading}</span>
                <span className="meta tabular-nums">{s.at}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>

      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="flex max-w-[60ch] min-w-0 flex-col gap-1">
            <p className="meta tabular-nums">
              <span data-testid="step-count">{`Step ${at + 1} of ${steps.length}`}</span>
              <span aria-hidden="true"> · </span>
              {step.at}
            </p>
            <h2 className="section-title text-balance">{step.heading}</h2>
            <p className="text-sm leading-6 text-pretty text-muted-foreground">{step.line}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" aria-disabled={at === 0} onClick={() => go(at - 1)} className={cn(buttonVariants({ variant: "outline" }), "aria-disabled:cursor-not-allowed aria-disabled:opacity-50")}>
              Previous step
            </button>
            <button type="button" aria-disabled={at === last} onClick={() => go(at + 1)} className={cn(buttonVariants(), "aria-disabled:cursor-not-allowed aria-disabled:opacity-50")}>
              Next step
            </button>
          </div>
        </div>

        <section aria-label="Sample screen" className="card overflow-hidden">
          <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b bg-muted px-4 py-2.5">
            <span className="flex items-center gap-2 text-sm font-medium">
              <AreaIcon aria-hidden="true" className="size-4 text-muted-foreground" />
              {step.area}
            </span>
            {/* on a phone the who line takes its own row under the area and the tag, so a long one stays two lines, not five */}
            <Chip className="ml-auto sm:order-last">Sample data</Chip>
            <span className="meta min-w-0 [overflow-wrap:anywhere] max-sm:basis-full sm:flex-1 sm:truncate">{step.who}</span>
          </header>
          <div key={at} className="flex min-h-56 flex-col gap-3.5 p-4 motion-safe:animate-in motion-safe:duration-300 motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 sm:p-5">
            {step.screen.map((block, n) => (
              <BlockView key={n} block={block} />
            ))}
          </div>
        </section>
        <p aria-live="polite" className="sr-only">{`Step ${at + 1} of ${steps.length}: ${step.heading}`}</p>
      </div>
    </div>
  );
}

const bubble = "rounded-2xl px-3.5 py-2.5 text-sm leading-[1.375rem] [overflow-wrap:anywhere]";

function BlockView({ block: b }: { block: Block }) {
  switch (b.kind) {
    case "event": {
      const Glyph = ICONS[b.icon];
      return (
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className={cn("grid size-8 shrink-0 place-items-center rounded-full", DISC[b.tone])}>
            <Glyph className="size-4" />
          </span>
          <div className="flex min-w-0 flex-col pt-0.5">
            <p className="text-sm leading-5 font-medium [overflow-wrap:anywhere]">{b.text}</p>
            <p className="meta [overflow-wrap:anywhere]">{b.meta}</p>
          </div>
        </div>
      );
    }
    case "out":
    case "draft":
      return (
        <div className="flex max-w-[min(32rem,90%)] flex-col items-end gap-1 self-end">
          <p className={cn(bubble, "rounded-br-sm", b.kind === "out" ? "bg-primary text-primary-foreground" : "border border-dashed border-primary/60 bg-card")}>{b.text}</p>
          <p className="text-xs text-muted-foreground">{b.meta}</p>
        </div>
      );
    case "in":
      return (
        <div className="flex max-w-[min(32rem,90%)] flex-col gap-1 self-start">
          <p className={cn(bubble, "rounded-bl-sm bg-secondary")}>{b.text}</p>
          <p className="text-xs text-muted-foreground">{b.meta}</p>
        </div>
      );
    case "note":
      return (
        <p className="flex gap-2 text-sm leading-5 text-muted-foreground">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {b.text}
        </p>
      );
    case "slots":
      return (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">{b.day}</p>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {b.times.map((time, n) => (
              <li
                key={time}
                className={cn(
                  "flex h-10 items-center justify-center gap-1.5 rounded-md border text-sm tabular-nums",
                  n === b.pick ? "border-primary bg-primary font-medium text-primary-foreground" : "bg-card",
                )}
              >
                {n === b.pick && (
                  <>
                    <Check aria-hidden="true" className="size-4" />
                    <span className="sr-only">Picked: </span>
                  </>
                )}
                {time}
              </li>
            ))}
          </ul>
        </div>
      );
    case "kv":
      return (
        <dl className="divide-y rounded-md border text-sm">
          {b.rows.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[minmax(6.5rem,32%)_minmax(0,1fr)] gap-3 px-3 py-2">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="[overflow-wrap:anywhere]">{v}</dd>
            </div>
          ))}
        </dl>
      );
    case "alert":
      return (
        <div className="flex items-start gap-3 rounded-md bg-info-soft p-3">
          <Bell aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
          <div className="flex min-w-0 flex-col gap-0.5 text-sm">
            <p className="font-medium [overflow-wrap:anywhere]">{b.title}</p>
            <p className="text-info [overflow-wrap:anywhere]">{b.text}</p>
          </div>
        </div>
      );
    case "chips":
      return (
        <div className="flex flex-wrap gap-2">
          {b.items.map(([tone, text]) => (
            <Chip key={text} tone={CHIP[tone]} dot>
              {text}
            </Chip>
          ))}
        </div>
      );
    case "total":
      return (
        <dl className="flex flex-col rounded-md border px-3 text-sm">
          {b.rows.map(([k, v], n) => (
            <div key={k} className={cn("flex items-baseline justify-between gap-4 py-2", n === b.rows.length - 1 && "border-t font-semibold")}>
              <dt className="min-w-0 [overflow-wrap:anywhere]">{k}</dt>
              <dd className="shrink-0 tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      );
    case "email":
      return (
        <div className="rounded-md border bg-card">
          <p className="flex items-center gap-2 border-b px-3 py-2 text-xs text-muted-foreground">
            <Mail aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              From <span className="font-medium text-foreground">{b.from}</span>
            </span>
          </p>
          <div className="flex flex-col gap-1.5 px-3 py-2.5 text-sm leading-6">
            <p className="font-medium">{b.subject}</p>
            {b.lines.map((line) => (
              <p key={line} className="text-pretty">
                {line}
              </p>
            ))}
          </div>
        </div>
      );
    case "approve":
      return (
        <div className="flex flex-col gap-2.5 rounded-md bg-brand-soft p-3">
          <p className="flex items-center gap-2 text-sm font-medium text-brand-strong">
            <ShieldCheck aria-hidden="true" className="size-4 shrink-0" />
            Waiting for your approval
          </p>
          <p className="text-sm">{b.text}</p>
          {/* a picture of the buttons the owner gets, not controls: nothing is sent from a sample */}
          <div aria-hidden="true" className="flex gap-2">
            <span className={cn(buttonVariants({ size: "sm" }), "pointer-events-none")}>Approve</span>
            <span className={cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-events-none")}>Edit</span>
          </div>
        </div>
      );
    case "bars": {
      const top = Math.max(1, ...b.rows.map(([, n]) => n));
      return (
        <ul className="flex flex-col gap-3">
          {b.rows.map(([label, n]) => (
            <li key={label} className="flex flex-col gap-1.5">
              <span className="flex items-baseline justify-between gap-4 text-sm">
                <span>{label}</span>
                <span className="font-medium tabular-nums">{n}</span>
              </span>
              <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-secondary">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${(n / top) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      );
    }
    case "sign":
      return (
        <figure className="flex flex-col gap-2 rounded-md border bg-card px-4 pt-3 pb-3.5">
          <figcaption className="meta">Signature</figcaption>
          <p className="border-b border-dashed pb-1.5 font-heading text-2xl leading-9 italic [overflow-wrap:anywhere]">{b.name}</p>
          <p className="meta [overflow-wrap:anywhere]">{b.meta}</p>
        </figure>
      );
    case "board":
      return (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
          {b.lanes.map((lane) => (
            <div key={lane.who} className="flex min-w-0 flex-col gap-2 rounded-md bg-muted p-2.5">
              <div className="flex items-baseline justify-between gap-2 px-1">
                <h3 className="text-sm font-medium">{lane.who}</h3>
                <span className="meta tabular-nums">{lane.jobs.length} jobs</span>
              </div>
              <ul className="flex flex-col gap-2">
                {lane.jobs.map((job) => (
                  <li key={job.at} className="flex flex-col gap-1.5 rounded-md border bg-card p-2.5">
                    <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span className="text-xs font-medium tabular-nums">{job.at}</span>
                      <Chip tone={CHIP[job.tone]} dot>
                        {job.status}
                      </Chip>
                    </span>
                    <span className="text-sm leading-5 [overflow-wrap:anywhere]">{job.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      );
    case "photos":
      return (
        <ul aria-label="Photos from the job" className="grid grid-cols-3 gap-2">
          {b.items.map((caption) => (
            <li key={caption} className="flex min-w-0 flex-col gap-1.5">
              <span aria-hidden="true" className="grid aspect-[4/3] place-items-center rounded-md border bg-secondary text-muted-foreground">
                <Camera className="size-5" />
              </span>
              <span className="text-xs leading-4 text-muted-foreground">{caption}</span>
            </li>
          ))}
        </ul>
      );
  }
}
