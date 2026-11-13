"use client";

// Task DS-4 (demo-sprint-spec.md §2 D-e, §5 Flow A; EN808's fields): the demo line's two forms. NewProspect is step 1 (name, phone, website,
// trade, town, time zone): Start makes the prospect's demo account and reads its website, then the full form opens in place, pre-filled, at
// the prospect's own edit address (a reload opens the stored values there). ProspectEditor is the full form: the business, its hours, top
// services, the diagnostic or trip fee, the words that make a call urgent and the on-call number. Save writes them and makes the prospect
// live, then the list opens. Plain words only: the prospect may see these screens (§8).
import { CircleAlert, Globe } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { flatWeek, type Week, WeekRanges, weekOf } from "@/components/business-hours-form";
import { PageHeader } from "@/components/page-header";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { type FeeKind, type ProspectForm, type SiteNotice, saveProspect, startProspect } from "@/lib/actions/demo-prospects";
import { TRADE_FACTS, TRADES, type Trade } from "@/lib/demo/trades";

const BACK = { href: "/agency/demo", label: "Demo line" };
const FEES: { key: FeeKind; label: string }[] = [
  { key: "diagnostic", label: "Diagnostic fee" },
  { key: "trip", label: "Trip fee" },
  { key: "none", label: "No fee quoted" },
];
const linesOf = (text: string) => text.split(/\r?\n/);

// A labelled group of choices as tiles, one click each (the trade, the fee). `error`: said under the legend; the first choice carries it.
function Choices<K extends string>({ legend, name, choices, value, onChange, error, columns }: {
  legend: string; name: string; choices: { key: K; label: string }[]; value: K | null; onChange: (key: K) => void; error?: string; columns: string;
}) {
  const errorId = `${name}-error`;
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={error ? errorId : undefined}>
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className={cn("grid gap-2", columns)}>
        {choices.map((choice, i) => (
          <label
            key={choice.key}
            className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md border bg-card px-3 text-sm hover:bg-surface-2 has-checked:border-primary has-checked:bg-surface-2 has-checked:shadow-[inset_0_0_0_1px_var(--primary)] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
          >
            <input
              type="radio"
              name={name}
              value={choice.key}
              checked={value === choice.key}
              onChange={() => onChange(choice.key)}
              aria-invalid={error && i === 0 ? true : undefined}
              className="size-4 shrink-0 accent-primary focus-visible:outline-none"
            />
            {choice.label}
          </label>
        ))}
      </div>
      <FormError id={errorId} message={error ?? null} />
    </fieldset>
  );
}

/** Step 1: the facts of EN808's first step (and the time zone), then Start. */
export function NewProspect({ timeZones }: { timeZones: { value: string; label: string }[] }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [trade, setTrade] = useState<Trade | null>(null);
  const [started, setStarted] = useState<{ form: ProspectForm; notice: SiteNotice } | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const made = await submit(() =>
      startProspect({ businessName: text("businessName"), businessPhone: text("businessPhone"), website: text("website"), trade: trade as Trade, area: text("area"), timeZone: text("timeZone") }),
    );
    if (!made) return;
    // the prospect exists now: a reload opens its stored form, never step 1 again (which would make a second demo account)
    window.history.replaceState(null, "", `/agency/demo/${made.prospectId}/edit`);
    setStarted({ form: made.form, notice: made.notice });
  }

  if (started) return <ProspectEditor initial={started.form} notice={started.notice} saved={false} />;
  return (
    <>
      <PageHeader back={BACK} title="New prospect" intro="A few facts about the business. Start makes its demo account and reads up to 3 pages of its website into the full form." />
      <form ref={formRef} onSubmit={onSubmit} noValidate className="card flex flex-col gap-5 p-6 max-md:p-4">
        <div className="grid gap-4 md:grid-cols-2">
          <TextField label="Business name" id="businessName" autoComplete="off" maxLength={120} required error={fieldErrors.businessName} />
          <TextField label="Business phone" id="businessPhone" type="tel" autoComplete="off" required error={fieldErrors.businessPhone} />
        </div>
        <TextField label="Website (optional)" id="website" inputMode="url" autoComplete="off" placeholder="valleyheating.com" error={fieldErrors.website} />
        <Choices
          legend="Trade"
          name="trade"
          choices={TRADES.map((key) => ({ key, label: TRADE_FACTS[key].label }))}
          value={trade}
          onChange={setTrade}
          error={fieldErrors.trade}
          columns="grid-cols-2 sm:grid-cols-3"
        />
        <div className="grid gap-4 md:grid-cols-2">
          <TextField label="Town or area" id="area" autoComplete="off" maxLength={160} required error={fieldErrors.area} />
          <SelectField label="Time zone" id="timeZone" defaultValue="America/New_York" error={fieldErrors.timeZone}>
            {timeZones.map((zone) => (
              <option key={zone.value} value={zone.value}>
                {zone.label}
              </option>
            ))}
          </SelectField>
        </div>
        <FormError id="start-error" message={error} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy}>
            Start
          </Button>
          <p role="status" className="meta">
            {busy ? "Making the demo account and reading the website. This can take about a minute and a half." : ""}
          </p>
        </div>
      </form>
    </>
  );
}

function Section({ title, intro, children }: { title: string; intro: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t px-6 py-5 first:border-t-0 max-md:px-4">
      <div className="flex flex-col gap-0.5">
        <h2 className="section-title">{title}</h2>
        <p className="meta">{intro}</p>
      </div>
      {children}
    </section>
  );
}

/** The full form: every field of EN808, then Save, which makes the prospect live. `saved`: it was saved before (Edit), else it is set up now. */
export function ProspectEditor({ initial, notice, saved }: { initial: ProspectForm; notice: SiteNotice | null; saved: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [week, setWeek] = useState<Week>(() => weekOf(initial.hours));
  const [fee, setFee] = useState<FeeKind>(initial.feeKind);
  const trade = TRADE_FACTS[initial.trade];
  // EN817 (DS-4 review M1): after Start the button that had focus is gone; focus goes to the notice, so the keys go on from here and a
  // screen reader reads it (a live region inserted with its text is often not announced)
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => noticeRef.current?.focus(), []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const done = await submit(
      () =>
        saveProspect({
          prospectId: initial.prospectId,
          businessName: text("businessName"),
          businessPhone: text("businessPhone"),
          website: text("website"),
          area: text("area"),
          hours: flatWeek(week),
          services: linesOf(text("services")),
          feeKind: fee,
          fee: text("fee"),
          urgentWords: linesOf(text("urgentWords")),
          onCallPhone: text("onCallPhone"),
        }),
      true,
    );
    if (done) router.push("/agency/demo");
  }

  return (
    <>
      <PageHeader
        back={BACK}
        title={`${saved ? "Edit" : "Set up"} ${initial.businessName}`}
        intro="Save writes the hours, services and receptionist settings, and makes this prospect the live one."
        meta={`${trade.label} · ${initial.area}`}
      />
      {notice && (
        <p ref={noticeRef} tabIndex={-1} role="status" className={cn("flex items-start gap-2 rounded-md px-4 py-3 text-sm", notice.read ? "bg-info-soft text-info" : "bg-warning-soft text-warning")}>
          {notice.read ? <Globe aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> : <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
          {notice.words}
        </p>
      )}
      <form ref={formRef} onSubmit={onSubmit} noValidate className="card flex flex-col">
        <Section title="The business" intro={`The receptionist answers as this business. Trade: ${trade.label}, set when the demo was made.`}>
          <div className="grid gap-4 md:grid-cols-2">
            <TextField label="Business name" id="businessName" defaultValue={initial.businessName} autoComplete="off" maxLength={120} required error={fieldErrors.businessName} />
            <TextField label="Business phone" id="businessPhone" type="tel" defaultValue={initial.businessPhone} autoComplete="off" required error={fieldErrors.businessPhone} />
            <TextField label="Website (optional)" id="website" inputMode="url" defaultValue={initial.website} autoComplete="off" error={fieldErrors.website} />
            <TextField label="Town or area" id="area" defaultValue={initial.area} autoComplete="off" maxLength={160} required error={fieldErrors.area} />
          </div>
        </Section>
        <Section title="Hours" intro="The receptionist offers visits inside these hours. A closed day gets no times.">
          <WeekRanges week={week} onChange={setWeek} editable fieldErrors={fieldErrors} field="hours" />
          <FormError id="hours-error" message={fieldErrors.hours ?? null} />
        </Section>
        <Section title="Services" intro="What callers can book. No prices here.">
          <TextAreaField
            label="Top services, one a line"
            id="services"
            defaultValue={initial.services.join("\n")}
            hint="Up to 8. New ones take an hour; ones already listed keep their length."
            rows={5}
            error={fieldErrors.services}
          />
        </Section>
        <Section title="Fee" intro="Said when a caller asks what it costs, with the line that the technician prices the repair once they have seen it.">
          <Choices legend="Diagnostic or trip fee" name="feeKind" choices={FEES} value={fee} onChange={setFee} error={fieldErrors.feeKind} columns="grid-cols-1 sm:grid-cols-3" />
          <div className="max-w-56">
            <TextField label="Fee in dollars" id="fee" inputMode="decimal" defaultValue={initial.fee} disabled={fee === "none"} autoComplete="off" error={fieldErrors.fee} />
          </div>
        </Section>
        <Section title="Urgent calls" intro="When a caller says one of these, the receptionist offers to put them through to on-call at once.">
          <TextAreaField
            label="Words that make a call urgent, one a line"
            id="urgentWords"
            defaultValue={initial.urgentWords.join("\n")}
            hint={`Up to 20, filled in for ${trade.label}.`}
            rows={6}
            error={fieldErrors.urgentWords}
          />
          <div className="max-w-80">
            <TextField
              label="On-call number"
              id="onCallPhone"
              type="tel"
              defaultValue={initial.onCallPhone}
              autoComplete="off"
              hint="Your checked cell in My alerts, unless you type another."
              error={fieldErrors.onCallPhone}
            />
          </div>
        </Section>
        <div className="flex flex-wrap items-center gap-3 border-t px-6 py-5 max-md:px-4">
          <Button type="submit" disabled={busy}>
            Save and make live
          </Button>
          <FormError id="save-error" message={error} />
        </div>
      </form>
    </>
  );
}
