import { CircleCheck, Info, Plus, X } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { APPLY_COPY } from "@/lib/funding/apply-copy";
import { ADVANCE_EVERY, CREDIT_RANGES, ENTITY_TYPES, FUNDING_KINDS, INTAKE_WORDS, MAX_ADVANCES, STATES } from "@/lib/funding/intake";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { type Note, rowFocus } from "./steps";

// The online application's questions (Task F1-4, funding spec §11.2, §11.3, §17.4, §17.7; F2-C1, F-2 spec §6.2), shared by the public step
// 1, the portal's steps 2 to 4 and the staff form. Plain inputs read through FormData by the form that holds them (a native post still never puts an answer in a
// URL: every form is method="post"). Each answer is tied to its hint, its notes and its error (aria-describedby), and an error marks it
// invalid. 44 px tall on a phone (§17.7).

export const INPUT =
  "h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 text-base aria-invalid:border-destructive sm:h-10 sm:text-sm disabled:opacity-60";
const LABEL = "text-sm font-medium";

export type Described = { hint?: string | null; error?: string | null; notes?: readonly Note[] };
export const describedBy = (id: string, d: Described): string | undefined =>
  [d.error && `${id}-error`, d.hint && `${id}-hint`, ...(d.notes ?? []).map((_, i) => `${id}-note-${i}`)].filter(Boolean).join(" ") || undefined;
export const invalid = (d: Described) => (d.error ? true : undefined);

/** §11.3's notes under the answer they concern: a soft amber warning, or the green positive note; words, with an icon beside them. */
export function Notes({ id, notes = [] }: { id: string; notes?: readonly Note[] }) {
  return (
    <div aria-live="polite" className="flex flex-col gap-1.5 empty:hidden">
      {notes.map((note, i) => (
        <p
          key={note.text}
          id={`${id}-note-${i}`}
          className={cn(
            "grid grid-cols-[auto_minmax(0,1fr)] gap-2 rounded-md px-2.5 py-2 text-sm leading-[1.375rem] [&_svg]:mt-0.5 [&_svg]:size-4",
            note.kind === "note" ? "bg-success-soft [&_svg]:text-success" : "bg-warning-soft [&_svg]:text-warning",
          )}
        >
          {note.kind === "note" ? <CircleCheck aria-hidden="true" /> : <Info aria-hidden="true" />}
          <span>{note.text}</span>
        </p>
      ))}
    </div>
  );
}

const FieldError = ({ id, error }: { id: string; error?: string | null }) =>
  error ? (
    <p id={`${id}-error`} className="text-sm font-medium text-destructive">
      {error}
    </p>
  ) : null;

/** One question: its label, the control (which takes `describedBy(id, …)` and `invalid(…)`), its hint, notes and error. */
export function Field({ id, label, hint, error, notes, children }: Described & { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="meta">
          {hint}
        </p>
      )}
      <Notes id={id} notes={notes} />
      <FieldError id={id} error={error} />
    </div>
  );
}

type Text = { id: string; name: string; label: string; value?: string; type?: string; inputMode?: "numeric" | "decimal" | "email" | "tel" | "url"; autoComplete?: string } & Described;
export function TextField({ id, name, label, value, type = "text", inputMode, autoComplete, ...d }: Text) {
  return (
    <Field id={id} label={label} {...d}>
      <input
        id={id}
        name={name}
        type={type}
        inputMode={inputMode}
        autoComplete={autoComplete}
        defaultValue={value}
        aria-describedby={describedBy(id, d)}
        aria-invalid={invalid(d)}
        className={INPUT}
      />
    </Field>
  );
}

export function SelectField({ id, name, label, value, options, ...d }: { id: string; name: string; label: string; value?: string; options: readonly (string | [string, string])[] } & Described) {
  return (
    <Field id={id} label={label} {...d}>
      <select id={id} name={name} defaultValue={value ?? ""} aria-describedby={describedBy(id, d)} aria-invalid={invalid(d)} className={INPUT}>
        <option value="">{LINK_COPY.choose}</option>
        {options.map((o) => {
          const [v, words] = typeof o === "string" ? [o, o] : o;
          return (
            <option key={v} value={v}>
              {words}
            </option>
          );
        })}
      </select>
    </Field>
  );
}

/** A box to tick, its words as its label; `errorId` ties an error to it. */
export function Tick({ id, name, words, checked = false, ...d }: { id: string; name: string; words: string; checked?: boolean } & Described) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex min-h-11 items-start gap-3 py-1 text-sm sm:min-h-8">
        <input id={id} name={name} type="checkbox" defaultChecked={checked} aria-describedby={describedBy(id, d)} aria-invalid={invalid(d)} className="mt-0.5 size-5 shrink-0" />
        <span>{words}</span>
      </label>
      <FieldError id={id} error={d.error} />
    </div>
  );
}

// ---------------------------------------------------------------- the questions

/** Step 1's questions (and the staff form's About the applicant): name, email, phone with §11.4's call line, the share owned. */
export function AboutFields({
  prefix,
  errors,
  shareLabel = LINK_COPY.ownership,
  shareHint = LINK_COPY.ownershipHint,
  callLine = true,
}: {
  prefix: string;
  errors: Record<string, string>;
  shareLabel?: string;
  shareHint?: string;
  callLine?: boolean;
}) {
  const f = (name: string) => ({ id: `${prefix}-${name}`, name, error: errors[name] });
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
      <TextField {...f("first_name")} label={LINK_COPY.firstName} autoComplete="given-name" />
      <TextField {...f("last_name")} label={LINK_COPY.lastName} autoComplete="family-name" />
      <TextField {...f("email")} label={LINK_COPY.email} type="email" inputMode="email" autoComplete="email" />
      <TextField {...f("phone")} label={LINK_COPY.phone} type="tel" inputMode="tel" autoComplete="tel" hint={callLine ? INTAKE_WORDS.callLine : null} />
      <TextField {...f("ownership_percent")} label={shareLabel} inputMode="numeric" hint={shareHint} />
    </div>
  );
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map(
  (m, i): [string, string] => [String(i + 1).padStart(2, "0"), m],
);
const YES_NO: [string, string][] = [
  ["yes", APPLY_COPY.yes],
  ["no", APPLY_COPY.no],
];
const PLACES: [string, string][] = [
  ["Rent", APPLY_COPY.placeRent],
  ["Mortgage", APPLY_COPY.placeMortgage],
  ["Neither", APPLY_COPY.placeNeither],
];
// EN942 (4): the staff form's, about the applicant's business
const STAFF_PLACES: [string, string][] = [
  ["Rent", APPLY_COPY.staffPlaceRent],
  ["Mortgage", APPLY_COPY.staffPlaceMortgage],
  ["Neither", APPLY_COPY.placeNeither],
];
const EVERY: [string, string][] = ADVANCE_EVERY.map((e) => [
  e,
  { daily: LINK_COPY.everyDaily, weekly: LINK_COPY.everyWeekly, every_2_weeks: LINK_COPY.everyTwoWeeks, monthly: LINK_COPY.everyMonthly }[e],
]);
/** A yes or no answer as the choices hold it: "yes", "no", or "" when not answered. */
export const yesNoValue = (v: unknown) => (v === true ? "yes" : v === false ? "no" : "");

/** A question answered by one of a few choices, side by side: its legend the question, then its hint, notes and error, all tied to it. */
export function Choices({
  id,
  name,
  legend,
  choices,
  value,
  onChoose,
  columns = choices.length,
  ...d
}: { id: string; name: string; legend: string; choices: readonly [string, string][]; value?: string; onChoose?: (value: string) => void; columns?: number } & Described) {
  return (
    <fieldset role="radiogroup" aria-labelledby={`${id}-legend`} className="flex min-w-0 flex-col gap-1.5" aria-describedby={describedBy(id, d)} aria-invalid={invalid(d)}>
      <legend id={`${id}-legend`} className={cn(LABEL, "mb-1.5")}>
        {legend}
      </legend>
      <div className={cn("grid gap-2", columns === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2")}>
        {choices.map(([v, words]) => (
          <label
            key={v}
            className="flex min-h-11 items-center justify-center gap-2 rounded-md border border-input bg-card px-2 text-center text-sm font-medium has-[:checked]:border-primary has-[:checked]:bg-secondary sm:min-h-10"
          >
            <input
              type="radio"
              name={name}
              value={v}
              defaultChecked={value === v}
              onChange={onChoose ? () => onChoose(v) : undefined}
              aria-describedby={describedBy(id, d)}
              className="size-4 shrink-0"
            />
            {words}
          </label>
        ))}
      </div>
      {d.hint && (
        <p id={`${id}-hint`} className="meta">
          {d.hint}
        </p>
      )}
      <Notes id={id} notes={d.notes} />
      <FieldError id={id} error={d.error} />
    </fieldset>
  );
}

/** What may be left blank, folded under one line that says so; open once it holds an answer or an error, so nothing marked is hidden. */
export function Fold({ summary, open, children }: { summary: string; open: boolean; children: ReactNode }) {
  return (
    <details open={open || undefined} className="group flex min-w-0 flex-col">
      <summary className="inline-flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-brand-strong underline-offset-4 hover:underline sm:min-h-8 [&::-webkit-details-marker]:hidden">
        <Plus aria-hidden="true" className="size-4 transition-transform group-open:rotate-45" />
        {summary}
      </summary>
      <div className="mt-3 flex flex-col gap-5">{children}</div>
    </details>
  );
}

/** A group of questions: its legend as a small heading (only for screen readers where a heading above says it) and the line under it. */
function Group({ id, legend, lead, quiet = false, children }: { id: string; legend: string; lead?: string; quiet?: boolean; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-5 border-t pt-5 first:border-t-0 first:pt-0" aria-describedby={lead ? `${id}-lead` : undefined}>
      <legend className={quiet ? "sr-only" : "float-left mb-1 w-full font-heading text-lg leading-7 font-semibold"}>{legend}</legend>
      {lead && (
        <p id={`${id}-lead`} className="-mt-4 text-sm text-muted-foreground">
          {lead}
        </p>
      )}
      {children}
    </fieldset>
  );
}

export type AddressNames = { street: string; city: string; state: string; zip: string };
/** A street, then the city, state and ZIP side by side (one under another on a phone). */
export function AddressFields({
  prefix,
  names,
  streetLabel,
  values,
  errors,
  notes = {},
  onState,
  autofill = false,
}: {
  prefix: string;
  names: AddressNames;
  streetLabel: string;
  values: Partial<Record<keyof AddressNames, string>>;
  errors: Record<string, string>;
  notes?: Partial<Record<string, readonly Note[]>>;
  onState?: (state: string) => void;
  autofill?: boolean; // the person's own address (step 4): the browser may fill it in
}) {
  const id = (name: string) => `${prefix}-${name}`;
  const state = { error: errors[names.state], notes: notes[names.state] };
  const fill = (token: string) => (autofill ? token : undefined);
  return (
    <>
      <TextField id={id(names.street)} name={names.street} label={streetLabel} value={values.street} error={errors[names.street]} autoComplete={fill("address-line1")} />
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-[minmax(0,1fr)_7rem_8rem]">
        <TextField id={id(names.city)} name={names.city} label={APPLY_COPY.city} value={values.city} error={errors[names.city]} autoComplete={fill("address-level2")} />
        <Field id={id(names.state)} label={APPLY_COPY.state} {...state}>
          <select
            id={id(names.state)}
            name={names.state}
            defaultValue={values.state ?? ""}
            autoComplete={fill("address-level1")}
            onChange={onState ? (event) => onState(event.currentTarget.value) : undefined}
            aria-describedby={describedBy(id(names.state), state)}
            aria-invalid={invalid(state)}
            className={INPUT}
          >
            <option value="">{LINK_COPY.choose}</option>
            {STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        <TextField id={id(names.zip)} name={names.zip} label={APPLY_COPY.zip} value={values.zip} inputMode="numeric" error={errors[names.zip]} autoComplete={fill("postal-code")} />
      </div>
    </>
  );
}

export type AdvanceDefaults = { lender?: string; balance?: string; payment?: string; every?: string };

export type BusinessDefaults = {
  legal_name?: string;
  dba?: string;
  entity_type?: string;
  industry?: string;
  state?: string;
  started?: string; // YYYY-MM
  monthly_sales?: string;
  existing_advances?: string;
  credit_range?: string;
  // Task F2-C1 (funding F-2 spec §6.2): the new questions, as the fields show them
  business_street?: string;
  business_city?: string;
  business_zip?: string;
  location_phone?: string;
  website?: string;
  incorporation_state?: string;
  annual_sales?: string;
  card_sales?: string;
  property_type?: string;
  property_current?: string; // "yes", "no" or ""
  property_payment?: string;
  landlord_name?: string;
  landlord_contact?: string;
  landlord_phone?: string;
  seasonal?: string;
  has_advances?: string;
  advances?: AdvanceDefaults[];
};

/** The rows of loans or advances, read from the form in the order they show (each row's inputs are named advance-<key>-<part>). */
export function advanceRows(data: FormData): { lender: string; balance: string; payment: string; every: string }[] {
  const t = (name: string) => String(data.get(name) ?? "").trim();
  return [...data.keys()]
    .map((k) => /^advance-(\d+)-lender$/.exec(k)?.[1])
    .filter((key): key is string => key !== undefined)
    .map((key) => ({ lender: t(`advance-${key}-lender`), balance: t(`advance-${key}-balance`), payment: t(`advance-${key}-payment`), every: t(`advance-${key}-every`) }));
}

/**
 * EN897 M5: after rows change, focus goes where rowFocus says: a new row's first field, or the row before a removed one, or the Add button
 * when the first row went. The first render and an unchanged list move nothing.
 */
function useRowFocus(keys: number[], firstField: (key: number) => string, add: RefObject<HTMLButtonElement | null>) {
  const before = useRef(keys);
  useEffect(() => {
    const target = rowFocus(before.current, keys);
    before.current = keys;
    if (target === "add") add.current?.focus();
    else if (target !== null) document.getElementById(firstField(target))?.focus();
  }, [keys, firstField, add]);
}

/** Step 2's loans or advances (§7.2): up to 4 rows, each a lender and its balance, the payment folded; a row's errors marked on it. */
function AdvanceRows({ prefix, initial, errors }: { prefix: string; initial: AdvanceDefaults[]; errors: Record<string, string> }) {
  const [keys, setKeys] = useState<number[]>(() => (initial.length > 0 ? initial.map((_, i) => i) : [0]));
  const next = useRef(Math.max(initial.length, 1));
  const addRef = useRef<HTMLButtonElement>(null);
  useRowFocus(keys, (key) => `${prefix}-advance-${key}-lender`, addRef);
  return (
    <div className="flex flex-col gap-3">
      {keys.map((key, i) => {
        const was = initial[key] ?? {};
        const f = (part: string, field: string) => ({ id: `${prefix}-advance-${key}-${part}`, name: `advance-${key}-${part}`, error: errors[`advances.${i}.${field}`] });
        const n = String(i + 1);
        return (
          <fieldset key={key} className="flex min-w-0 flex-col gap-3 rounded-md border p-3">
            <legend className="px-1 text-sm font-semibold">{APPLY_COPY.advanceOf.replace("{n}", n)}</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
              <TextField {...f("lender", "lender")} label={APPLY_COPY.advanceLender} value={was.lender} />
              <TextField {...f("balance", "balance_cents")} label={APPLY_COPY.advanceBalance} value={was.balance} inputMode="decimal" hint={APPLY_COPY.advanceBalanceHint} />
            </div>
            <Fold summary={APPLY_COPY.morePayment} open={Boolean(was.payment || was.every || errors[`advances.${i}.payment_cents`] || errors[`advances.${i}.payment_every`])}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <TextField {...f("payment", "payment_cents")} label={APPLY_COPY.advancePayment} value={was.payment} inputMode="decimal" hint={APPLY_COPY.advancePaymentHint} />
                <SelectField {...f("every", "payment_every")} label={APPLY_COPY.advanceEvery} value={was.every} options={EVERY} />
              </div>
            </Fold>
            {keys.length > 1 && (
              <div>
                <Button type="button" variant="outline" onClick={() => setKeys((all) => all.filter((k) => k !== key))} className="max-sm:h-11">
                  <X aria-hidden="true" />
                  {APPLY_COPY.removeAdvance.replace("{n}", n)}
                </Button>
              </div>
            )}
          </fieldset>
        );
      })}
      {keys.length < MAX_ADVANCES && (
        <div>
          <Button ref={addRef} type="button" variant="outline" onClick={() => setKeys((all) => [...all, next.current++])} className="max-sm:h-11">
            {APPLY_COPY.addAdvance}
          </Button>
        </div>
      )}
      <FieldError id={`${prefix}-advances`} error={errors.advances} />
    </div>
  );
}

/**
 * Step 2's questions (§11.2; F2-C1, F-2 spec §6.2, §6.5), in three groups so the step reads short: the business; Where the business is
 * (the address, whose state is the file's state, the state formed starting as it, the phone and website folded); Money and place of
 * business (the sales, the place of business with its follow-ups only for rent or a mortgage and the landlord's contact folded, seasonal,
 * the loans or advances listed, the credit range). §11.3's notes sit under the answers they concern. The staff form (`staff`) has no DBA
 * and asks the count of open advances as before; its rows come with F2-D.
 */
export function BusinessFields({
  prefix,
  values,
  errors,
  notes,
  staff = false,
}: {
  prefix: string;
  values: BusinessDefaults;
  errors: Record<string, string>;
  notes: Partial<Record<string, readonly Note[]>>;
  staff?: boolean;
}) {
  const id = (name: string) => `${prefix}-${name}`;
  const [year = "", month = ""] = values.started?.split("-") ?? [];
  const started = { error: errors.started, notes: notes.started };
  const [place, setPlace] = useState(values.property_type ?? "");
  const [owing, setOwing] = useState(values.has_advances ?? "");
  const formed = useRef<HTMLSelectElement>(null);
  const formedChosen = useRef(Boolean(values.incorporation_state)); // once chosen, the state above no longer moves it
  const renting = place === "Rent" || place === "Mortgage";
  // W-1 (b): on the staff form the words speak to staff about the applicant
  const w = staff
    ? { formed: APPLY_COPY.staffFormedInHint, annual: APPLY_COPY.staffAnnualSalesHint, card: APPLY_COPY.staffCardSalesHint, place: APPLY_COPY.staffPlace, places: STAFF_PLACES, seasonal: APPLY_COPY.staffSeasonal, monthly: APPLY_COPY.staffMonthlySalesHint, credit: APPLY_COPY.staffCreditHint }
    : { formed: APPLY_COPY.formedInHint, annual: APPLY_COPY.annualSalesHint, card: APPLY_COPY.cardSalesHint, place: APPLY_COPY.place, places: PLACES, seasonal: APPLY_COPY.seasonal, monthly: LINK_COPY.monthlySalesHint, credit: LINK_COPY.creditHint };
  return (
    <div className="flex flex-col gap-5">
      <Group id={id("group-business")} legend={APPLY_COPY.groupBusiness} quiet={staff}>
        <TextField id={id("legal_name")} name="legal_name" label={LINK_COPY.legalName} value={values.legal_name} error={errors.legal_name} autoComplete="organization" />
        {!staff && <TextField id={id("dba")} name="dba" label={LINK_COPY.dba} value={values.dba} error={errors.dba} />}
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <SelectField id={id("entity_type")} name="entity_type" label={LINK_COPY.entityType} value={values.entity_type} options={ENTITY_TYPES} error={errors.entity_type} />
          <TextField id={id("industry")} name="industry" label={LINK_COPY.industry} value={values.industry} error={errors.industry} notes={notes.industry} />
        </div>
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className={cn(LABEL, "mb-1.5")}>{LINK_COPY.started}</legend>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={id("started_month")} className="meta">
                {LINK_COPY.startedMonth}
              </label>
              <select id={id("started_month")} name="started_month" defaultValue={month} aria-describedby={describedBy(id("started"), started)} aria-invalid={invalid(started)} className={INPUT}>
                <option value="">{LINK_COPY.choose}</option>
                {MONTHS.map(([v, words]) => (
                  <option key={v} value={v}>
                    {words}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={id("started_year")} className="meta">
                {LINK_COPY.startedYear}
              </label>
              <input
                id={id("started_year")}
                name="started_year"
                inputMode="numeric"
                maxLength={4}
                defaultValue={year}
                aria-describedby={describedBy(id("started"), started)}
                aria-invalid={invalid(started)}
                className={INPUT}
              />
            </div>
          </div>
          <Notes id={id("started")} notes={notes.started} />
          <FieldError id={id("started")} error={errors.started} />
        </fieldset>
      </Group>

      <Group id={id("group-where")} legend={APPLY_COPY.groupWhere} lead={APPLY_COPY.groupLead}>
        <AddressFields
          prefix={prefix}
          names={{ street: "business_street", city: "business_city", state: "state", zip: "business_zip" }}
          streetLabel={APPLY_COPY.businessStreet}
          values={{ street: values.business_street, city: values.business_city, state: values.state, zip: values.business_zip }}
          errors={errors}
          notes={notes}
          onState={(state) => {
            if (!formedChosen.current && formed.current) formed.current.value = state;
          }}
        />
        <Field id={id("incorporation_state")} label={APPLY_COPY.formedIn} hint={w.formed} error={errors.incorporation_state}>
          <select
            ref={formed}
            id={id("incorporation_state")}
            name="incorporation_state"
            defaultValue={values.incorporation_state || values.state || ""}
            onChange={() => {
              formedChosen.current = true;
            }}
            aria-describedby={describedBy(id("incorporation_state"), { hint: w.formed, error: errors.incorporation_state })}
            aria-invalid={invalid({ error: errors.incorporation_state })}
            className={INPUT}
          >
            <option value="">{LINK_COPY.choose}</option>
            {STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        <Fold summary={APPLY_COPY.moreContact} open={Boolean(values.location_phone || values.website || errors.location_phone || errors.website)}>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <TextField id={id("location_phone")} name="location_phone" label={APPLY_COPY.locationPhone} value={values.location_phone} type="tel" inputMode="tel" autoComplete="tel" error={errors.location_phone} />
            <TextField id={id("website")} name="website" label={APPLY_COPY.website} value={values.website} inputMode="url" autoComplete="url" hint={APPLY_COPY.websiteHint} error={errors.website} />
          </div>
        </Fold>
      </Group>

      <Group id={id("group-money")} legend={APPLY_COPY.groupMoney} lead={APPLY_COPY.groupLead}>
        <TextField
          id={id("monthly_sales")}
          name="monthly_sales"
          label={LINK_COPY.monthlySales}
          value={values.monthly_sales}
          inputMode="decimal"
          hint={w.monthly}
          error={errors.monthly_sales_cents}
          notes={notes.monthly_sales_cents}
        />
        <TextField id={id("annual_sales")} name="annual_sales" label={APPLY_COPY.annualSales} value={values.annual_sales} inputMode="decimal" hint={w.annual} error={errors.annual_sales_cents} />
        <TextField id={id("card_sales")} name="card_sales" label={APPLY_COPY.cardSales} value={values.card_sales} inputMode="decimal" hint={w.card} error={errors.card_sales_cents} />
        <Choices id={id("property_type")} name="property_type" legend={w.place} choices={w.places} value={values.property_type} onChoose={setPlace} error={errors.property_type} />
        {renting && (
          <div className="flex flex-col gap-5 border-l pl-4">
            <Choices id={id("property_current")} name="property_current" legend={APPLY_COPY.placeCurrent} choices={YES_NO} value={values.property_current} error={errors.property_current} />
            <TextField id={id("property_payment")} name="property_payment" label={APPLY_COPY.placePayment} value={values.property_payment} inputMode="decimal" error={errors.property_payment_cents} />
            <TextField id={id("landlord_name")} name="landlord_name" label={APPLY_COPY.landlord} value={values.landlord_name} error={errors.landlord_name} />
            <Fold summary={APPLY_COPY.moreLandlord} open={Boolean(values.landlord_contact || values.landlord_phone || errors.landlord_contact || errors.landlord_phone)}>
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <TextField id={id("landlord_contact")} name="landlord_contact" label={APPLY_COPY.landlordContact} value={values.landlord_contact} error={errors.landlord_contact} />
                <TextField id={id("landlord_phone")} name="landlord_phone" label={APPLY_COPY.landlordPhone} value={values.landlord_phone} type="tel" inputMode="tel" error={errors.landlord_phone} />
              </div>
            </Fold>
          </div>
        )}
        <Choices id={id("seasonal")} name="seasonal" legend={w.seasonal} choices={YES_NO} value={values.seasonal} hint={APPLY_COPY.seasonalHint} error={errors.seasonal} />
        {/* F2-H: staff are not asked how many advances; the deal's advances card holds them, one row each (F2-D) */}
        {!staff && (
          <>
            <Choices
              id={id("has_advances")}
              name="has_advances"
              legend={APPLY_COPY.hasAdvances}
              choices={YES_NO}
              value={values.has_advances}
              onChoose={setOwing}
              hint={APPLY_COPY.hasAdvancesHint}
              error={errors.has_advances}
              notes={notes.existing_advances}
            />
            {owing === "yes" && <AdvanceRows prefix={prefix} initial={values.advances ?? []} errors={errors} />}
          </>
        )}
        <SelectField
          id={id("credit_range")}
          name="credit_range"
          label={LINK_COPY.credit}
          value={values.credit_range}
          options={CREDIT_RANGES}
          hint={w.credit}
          error={errors.credit_range}
          notes={notes.credit_range}
        />
      </Group>
    </div>
  );
}

export type HomeDefaults = { home_street?: string; home_city?: string; home_state?: string; home_zip?: string; home_phone?: string };

/** Step 4's home address (F2-C1, §6.2), a card above the secure details; the staff form's, all optional, in About the applicant. */
export function HomeFields({
  prefix,
  values,
  errors,
  legend,
  lead,
  boxed = true,
}: {
  prefix: string;
  values: HomeDefaults;
  errors: Record<string, string>;
  legend: string;
  lead?: string;
  boxed?: boolean; // its own card beside the secure details on step 4; on the staff form a group inside its card
}) {
  return (
    <fieldset className={cn("flex min-w-0 flex-col gap-4", boxed && "rounded-lg border p-4")} aria-describedby={lead ? `${prefix}-home-lead` : undefined}>
      <legend className={cn("float-left mb-1 w-full font-semibold", boxed ? "font-heading text-xl leading-7" : "text-sm")}>{legend}</legend>
      {lead && (
        <p id={`${prefix}-home-lead`} className="meta -mt-3">
          {lead}
        </p>
      )}
      <AddressFields
        prefix={prefix}
        names={{ street: "home_street", city: "home_city", state: "home_state", zip: "home_zip" }}
        streetLabel={APPLY_COPY.street}
        autofill
        values={{ street: values.home_street, city: values.home_city, state: values.home_state, zip: values.home_zip }}
        errors={errors}
      />
      <TextField id={`${prefix}-home_phone`} name="home_phone" label={APPLY_COPY.homePhone} value={values.home_phone} type="tel" inputMode="tel" autoComplete="tel" error={errors.home_phone} />
    </fieldset>
  );
}

/** Other owners with 20% or more (§11.2): up to 3, each a name, an email and a share; `keys` are the rows shown. */
export function OwnerFields({ prefix, keys, errors, onAdd, onRemove }: { prefix: string; keys: number[]; errors: Record<string, string>; onAdd: () => void; onRemove: (key: number) => void }) {
  const addRef = useRef<HTMLButtonElement>(null);
  useRowFocus(keys, (key) => `${prefix}-owner-${key}-name`, addRef); // EN897 M5
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" aria-describedby={`${prefix}-owners-hint`}>
      <legend className={LABEL}>{LINK_COPY.owners}</legend>
      <p id={`${prefix}-owners-hint`} className="meta">
        {LINK_COPY.ownersHint}
      </p>
      {keys.map((key, i) => {
        const f = (name: string) => ({ id: `${prefix}-owner-${key}-${name}`, name: `owner-${key}-${name}`, error: errors[`owners.${i}.${name === "share" ? "ownership_percent" : name}`] });
        const n = String(i + 1);
        return (
          <fieldset key={key} className="flex min-w-0 flex-col gap-3 rounded-md border p-3">
            <legend className="px-1 text-sm font-semibold">{LINK_COPY.ownerOf.replace("{n}", n)}</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]">
              <TextField {...f("name")} label={LINK_COPY.ownerName} />
              <TextField {...f("email")} label={LINK_COPY.ownerEmail} type="email" inputMode="email" />
              <TextField {...f("share")} label={LINK_COPY.ownerShare} inputMode="numeric" />
            </div>
            <div>
              <Button type="button" variant="outline" onClick={() => onRemove(key)} className="max-sm:h-11">
                <X aria-hidden="true" />
                {LINK_COPY.removeOwner.replace("{n}", n)}
              </Button>
            </div>
          </fieldset>
        );
      })}
      {keys.length < 3 && (
        <div>
          <Button ref={addRef} type="button" variant="outline" onClick={onAdd} className="max-sm:h-11">
            {LINK_COPY.addOwner}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

export type NeedDefaults = { amount?: string; use_of_funds?: string; needed_by?: string; kind?: string; business_purpose?: boolean };

/** Step 3's questions (§11.2): the amount, what it is for, by when, the kind of funding or Not sure, and the business-purpose box. */
export function NeedFields({ prefix, values, errors, todayIso, purpose = INTAKE_WORDS.businessPurpose }: { prefix: string; values: NeedDefaults; errors: Record<string, string>; todayIso: string; purpose?: string }) {
  const id = (name: string) => `${prefix}-${name}`;
  const use = { error: errors.use_of_funds };
  return (
    <div className="flex flex-col gap-5">
      <TextField id={id("amount")} name="amount" label={LINK_COPY.amount} value={values.amount} inputMode="decimal" hint={LINK_COPY.amountHint} error={errors.amount_cents} />
      <Field id={id("use_of_funds")} label={LINK_COPY.useOfFunds} {...use}>
        <textarea
          id={id("use_of_funds")}
          name="use_of_funds"
          maxLength={500}
          rows={3}
          defaultValue={values.use_of_funds}
          aria-describedby={describedBy(id("use_of_funds"), use)}
          aria-invalid={invalid(use)}
          className={cn(INPUT, "h-auto py-2.5 sm:h-auto")}
        />
      </Field>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field id={id("needed_by")} label={LINK_COPY.neededBy} error={errors.needed_by}>
          <input
            id={id("needed_by")}
            name="needed_by"
            type="date"
            min={todayIso}
            defaultValue={values.needed_by}
            aria-describedby={describedBy(id("needed_by"), { error: errors.needed_by })}
            aria-invalid={invalid({ error: errors.needed_by })}
            className={INPUT}
          />
        </Field>
        <SelectField id={id("kind")} name="kind" label={LINK_COPY.kind} value={values.kind} options={Object.keys(FUNDING_KINDS)} error={errors.kind} />
      </div>
      <Tick id={id("business_purpose")} name="business_purpose" words={purpose} checked={values.business_purpose} error={errors.business_purpose} />
    </div>
  );
}

/** The first error's field in the form, focused (the field marked invalid; for a group of choices, its first choice). */
export function focusFirstInvalid(form: HTMLFormElement | null) {
  const marked = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
  (marked?.matches("input, select, textarea") ? marked : marked?.querySelector<HTMLElement>("input"))?.focus();
}

/** zod's issues as the form's errors: each path's first message, keyed by the dotted path. */
export function issuesToErrors(issues: readonly { path: readonly PropertyKey[]; message: string }[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) errors[issue.path.map(String).join(".")] ??= issue.message;
  return errors;
}
