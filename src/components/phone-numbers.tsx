"use client";

import { Check, ChevronDown, Phone, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { NumberCallSettings } from "@/components/phone-number-settings";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { RowMenu } from "@/components/ui/row-menu";
import { useSubmit } from "@/components/use-submit";
import { buyTwilioNumber, type FoundNumbers, findTwilioNumbers } from "@/lib/actions/connections";
import { makeNumberDefault, setCallsAbroad, setNumberLabel, setNumberMember } from "@/lib/actions/phone-numbers";
import { ABROAD_WORDS, forwardRefusal, spokenNumber } from "@/lib/calls/words";
import type { NumberCalls } from "@/lib/connectors/twilio/spec";

// Settings > Phone numbers (Task R4b-4, Ruling EN345): one row per number of the client: its name, the number, Local or Toll-free when
// known, and Default; owners and admins rename it and make it the default from the row's menu. "Call settings" opens the number's own
// settings under its row (moved here from the Connections page's Twilio row; staff read them in one sentence). Add a number (owners and
// admins, Twilio connected): search Twilio's numbers by area code or by city and state, choose one, and buy it only after the yes to
// "Buy <number> for $<price> a month on your Twilio account?", the price being Twilio's. Task F2-O (EN963): a number given to one team
// member says who has it; owners and admins give it from the row's menu, or make it shared again.
export type PhoneNumberRow = NumberCalls & { label: string | null; number_type: string | null; is_default: boolean; member_user_id: string | null };
const TYPE_WORDS: Record<string, string> = { local: "Local", toll_free: "Toll-free", mobile: "Mobile" };
type TeamOption = { userId: string; email: string };

export function PhoneNumberItem({ clientId, number, admin, editable, business, hipaa, abroad, team }: {
  clientId: number;
  number: PhoneNumberRow;
  admin: boolean;
  editable: boolean; // owners and admins while Twilio is connected: the call settings are a form
  business: string;
  hipaa: boolean;
  abroad: boolean; // Task C174 (C169): the client's "Allow calls to other countries"
  team: TeamOption[]; // who can be given the number (F2-O)
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [giving, setGiving] = useState(false);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const menu = useRef<HTMLButtonElement>(null);
  const settingsId = useId();
  const spoken = spokenNumber(number.e164);
  const name = number.label ?? spoken;
  // F2-O: who has the number; someone no longer on the team reads as such until the database clears it
  const holder = number.member_user_id ? (team.find((m) => m.userId === number.member_user_id)?.email ?? "someone no longer on this team") : null;
  // Task C174 (C169): a forward number saved before the call rule, or one the switch no longer allows, stays stored and is not rung
  const skipped = number.forward_to.flatMap((e164) => {
    const why = forwardRefusal(e164, abroad);
    return why ? [{ e164, why }] : [];
  });
  const ringing = number.forward_to.filter((e164) => !skipped.some((s) => s.e164 === e164));

  async function makeDefault() {
    setStatus("");
    setProblem("");
    try {
      const done = await makeNumberDefault({ phoneNumberId: number.id });
      if (!done.ok) return setProblem(done.error);
      setStatus(`${name} is the default number now.`);
      router.refresh();
    } catch {
      setProblem("Could not reach the server. Check your connection and try again.");
    }
  }

  return (
    <li className="flex flex-col border-t">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 max-md:px-4">
        <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-2 max-md:hidden">
          <Phone className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold [overflow-wrap:anywhere]">{name}</p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-muted-foreground">
            {number.label && <span className="tabular-nums">{spoken}</span>}
            {number.number_type && TYPE_WORDS[number.number_type] && <span>{TYPE_WORDS[number.number_type]}</span>}
            {number.is_default && (
              <Chip tone="brand">
                <Check aria-hidden="true" />
                Default
              </Chip>
            )}
            <span>{number.voice_on ? "Takes calls here" : "Calls not taken here"}</span>
            {holder && <span className="[overflow-wrap:anywhere]">Given to {holder}</span>}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="sm" aria-expanded={open} aria-controls={settingsId} onClick={() => setOpen(!open)}>
            Call settings
            <ChevronDown aria-hidden="true" className={open ? "rotate-180 motion-reduce:transition-none" : undefined} />
            <span className="sr-only"> for {name}</span>
          </Button>
          {admin && (
            <RowMenu
              label={`More for ${name}`}
              triggerRef={menu}
              items={[
                { label: "Rename", run: () => setRenaming(true), opens: true },
                ...(number.is_default ? [] : [{ label: "Make default", run: () => void makeDefault() }]),
                { label: "Give to a team member", run: () => setGiving(true), opens: true },
              ]}
            />
          )}
        </div>
      </div>
      {number.voice_on &&
        skipped.map(({ e164, why }) => (
          <p key={e164} className="px-5 pb-2 pl-[4.5rem] text-sm max-md:px-4">
            <span className="font-medium">Not rung: {e164}.</span> {why}
          </p>
        ))}
      <p role="status" className="px-5 pl-[4.5rem] text-sm empty:hidden max-md:px-4">
        {status}
      </p>
      {problem && (
        <p role="alert" className="px-5 pb-2 pl-[4.5rem] text-sm text-destructive max-md:px-4">
          {problem}
        </p>
      )}
      {renaming && (
        <RenameForm
          number={number}
          onDone={(saved) => {
            setRenaming(false);
            if (saved !== undefined) setStatus(saved ? `Renamed to ${saved}.` : "Name cleared.");
            menu.current?.focus();
          }}
        />
      )}
      {giving && (
        <GiveForm
          number={number}
          team={team}
          onDone={(words) => {
            setGiving(false);
            if (words) setStatus(words);
            menu.current?.focus();
          }}
        />
      )}
      {open && (
        <div id={settingsId} className="px-5 pb-5 pl-[4.5rem] max-md:px-4">
          <NumberCallSettings clientId={clientId} number={editable ? number : { ...number, forward_to: ringing }} business={business} hipaa={hipaa} admin={editable} />
        </div>
      )}
    </li>
  );
}

/** Task C174 (C169): "Allow calls to other countries" for the client, off by default. Every member reads it; only an owner turns it on or off. */
export function CallsAbroadSwitch({ clientId, on, owner }: { clientId: number; on: boolean; owner: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    if (!(await submit(() => setCallsAbroad({ client_id: clientId, on: !on })))) return;
    setStatus(on ? ABROAD_WORDS.turnedOff : ABROAD_WORDS.turnedOn);
    router.refresh();
  }

  return (
    <section aria-labelledby="calls-abroad-title" className="card flex min-w-0 flex-col gap-2 px-5 py-4 max-md:px-4">
      <h2 id="calls-abroad-title" className="section-title">
        {ABROAD_WORDS.label}
      </h2>
      <p className="text-sm font-medium">{on ? ABROAD_WORDS.isOn : ABROAD_WORDS.isOff}</p>
      <p className="meta max-w-prose">{ABROAD_WORDS.help}</p>
      {owner ? (
        <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
          <div>
            <Button type="submit" variant="outline" disabled={busy} aria-describedby={error ? errorId : undefined}>
              {on ? "Turn off" : "Turn on"}
            </Button>
          </div>
          <FormError id={errorId} message={error} />
          <p role="status" className="min-h-5 text-sm">
            {status}
          </p>
        </form>
      ) : (
        <p className="meta">{ABROAD_WORDS.ownerOnly}</p>
      )}
    </section>
  );
}

// The name, at most 60 characters [A]; blank clears it. Escape or Cancel closes it; focus goes back to the row's menu.
function RenameForm({ number, onDone }: { number: PhoneNumberRow; onDone: (saved?: string) => void }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const id = `label_${number.id}`;
  const errorId = useId();
  useEffect(() => document.getElementById(id)?.focus(), [id]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const label = String(new FormData(event.currentTarget).get(id) ?? "").trim();
    if (!(await submit(() => setNumberLabel({ phoneNumberId: number.id, label })))) return;
    router.refresh();
    onDone(label);
  }

  return (
    <form
      ref={formRef}
      method="post"
      onSubmit={onSubmit}
      onKeyDown={(event) => event.key === "Escape" && onDone()}
      noValidate
      aria-label={`Rename ${spokenNumber(number.e164)}`}
      className="flex flex-wrap items-end gap-2 px-5 pb-4 pl-[4.5rem] max-md:px-4"
    >
      <div className="w-full max-w-80">
        <TextField label="Name" id={id} maxLength={60} autoComplete="off" defaultValue={number.label ?? ""} hint="Up to 60 characters, like Front desk." error={fieldErrors.label} />
      </div>
      <Button type="submit" disabled={busy} aria-describedby={error ? errorId : undefined}>
        Save name
      </Button>
      <Button type="button" variant="ghost" onClick={() => onDone()}>
        Cancel
      </Button>
      <FormError id={errorId} message={error && !fieldErrors.label ? error : null} />
    </form>
  );
}

/** F2-O (EN963): give the number to one team member, or leave it shared; the field takes focus, Save or Cancel gives it back to the menu. */
function GiveForm({ number, team, onDone }: { number: PhoneNumberRow; team: TeamOption[]; onDone: (words?: string) => void }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const id = `member_${number.id}`;
  const errorId = useId();
  useEffect(() => document.getElementById(id)?.focus(), [id]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const userId = String(new FormData(event.currentTarget).get(id) ?? "") || null;
    if (!(await submit(() => setNumberMember({ phoneNumberId: number.id, userId })))) return;
    router.refresh();
    onDone(userId ? `Given to ${team.find((m) => m.userId === userId)?.email ?? "them"}.` : "Shared now.");
  }

  return (
    <form
      ref={formRef}
      method="post"
      onSubmit={onSubmit}
      onKeyDown={(event) => event.key === "Escape" && onDone()}
      noValidate
      aria-label={`Give ${spokenNumber(number.e164)} to a team member`}
      className="flex flex-wrap items-end gap-2 px-5 pb-4 pl-[4.5rem] max-md:px-4"
    >
      <div className="w-full max-w-80">
        <SelectField label="Given to" id={id} defaultValue={number.member_user_id ?? ""} hint="Their calls and the texts they type go out from it first. Calls to it ring them first, and texts to it reach them." error={fieldErrors.userId}>
          <option value="">Shared (no one)</option>
          {team.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.email}
            </option>
          ))}
        </SelectField>
      </div>
      <Button type="submit" disabled={busy} aria-describedby={error ? errorId : undefined}>
        Save
      </Button>
      <Button type="button" variant="ghost" onClick={() => onDone()}>
        Cancel
      </Button>
      <FormError id={errorId} message={error && !fieldErrors.userId ? error : null} />
    </form>
  );
}

/** Add a number: search Twilio's available local numbers in the client's own account, choose one, and buy it after the price question. */
export function AddNumber({ clientId }: { clientId: number }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [found, setFound] = useState<FoundNumbers | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const errorId = useId();
  const questionId = useId();
  const yes = useRef<HTMLButtonElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (chosen) yes.current?.focus();
  }, [chosen]);
  // fix round 1, m5: when the question goes, focus goes back to the number's Choose (Cancel, a refused buy), or to the line that says it
  // was bought (the list goes with the search); never to the page's start
  const [back, setBack] = useState<{ to: string } | null>(null);
  useEffect(() => {
    if (!back) return;
    if (back.to === "said") said.current?.focus();
    else list.current?.querySelector<HTMLButtonElement>(`[data-number="${back.to}"]`)?.focus();
  }, [back]);

  async function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    setChosen(null);
    setFound(null);
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim() || undefined;
    const result = await submit(() => findTwilioNumbers({ client_id: clientId, area_code: field("area_code"), city: field("city"), state: field("state") }));
    setFound(result);
    if (result) setStatus(`Twilio has ${result.numbers.length} ${result.numbers.length === 1 ? "number" : "numbers"}. Twilio's price for a local number: $${result.monthly_price} a month.`);
  }

  async function buy() {
    if (!found || !chosen || busy) return;
    const done = await submit(() => buyTwilioNumber({ client_id: clientId, e164: chosen, monthly_price: found.monthly_price }));
    setChosen(null);
    if (!done) return setBack({ to: chosen });
    setFound(null); // a second buy needs a new search and price
    setStatus(`Bought ${spokenNumber(done.e164)}. It texts for this business now; turn on Take calls here in its call settings to take calls.`);
    setBack({ to: "said" });
    router.refresh();
  }

  return (
    <section aria-labelledby="add-number-title" className="card flex min-w-0 flex-col gap-4 p-5 max-md:p-4">
      <div>
        <h2 id="add-number-title" className="section-title">
          Add a number
        </h2>
        <p className="meta">A new local number from Twilio, bought in this business&apos;s own Twilio account. Twilio bills it there each month.</p>
      </div>
      <form ref={formRef} method="post" onSubmit={onSearch} noValidate aria-label="Search Twilio's numbers" className="flex flex-wrap items-end gap-3">
        <div className="w-36 max-md:w-full">
          <TextField label="Area code" id="area_code" inputMode="numeric" maxLength={3} autoComplete="off" error={fieldErrors.area_code} />
        </div>
        <p className="pb-2 text-[0.8125rem] text-muted-foreground">or</p>
        <div className="w-56 max-md:w-full">
          <TextField label="City" id="city" maxLength={60} autoComplete="off" error={fieldErrors.city} />
        </div>
        <div className="w-24 max-md:w-full">
          <TextField label="State" id="state" maxLength={2} autoComplete="off" hint="Like PA" error={fieldErrors.state} />
        </div>
        <Button type="submit" variant="outline" disabled={busy} className="mb-px">
          <Search aria-hidden="true" />
          Search
        </Button>
      </form>
      <FormError id={errorId} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p ref={said} role="status" tabIndex={-1} className="text-sm outline-none empty:hidden">
        {status}
      </p>
      {found && (
        <ul ref={list} aria-label="Numbers Twilio has" className="flex max-w-2xl flex-col rounded-md border">
          {found.numbers.map((n) => (
            <li key={n.e164} className="flex flex-wrap items-center justify-between gap-3 border-t px-3.5 py-2.5 first:border-t-0">
              <span>
                <span className="block font-semibold tabular-nums">{spokenNumber(n.e164)}</span>
                {n.place && <span className="block text-xs text-muted-foreground">{n.place}</span>}
              </span>
              <Button type="button" variant="outline" size="sm" data-number={n.e164} aria-pressed={chosen === n.e164} className="aria-pressed:bg-accent" onClick={() => setChosen(n.e164)}>
                {chosen === n.e164 && <Check aria-hidden="true" />}
                Choose<span className="sr-only"> {spokenNumber(n.e164)}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {found && chosen && (
        <div role="group" aria-labelledby={questionId} className="flex max-w-2xl flex-col gap-2.5 rounded-md border bg-surface-2 p-4">
          <p id={questionId} className="text-[0.9375rem] font-semibold">
            Buy {spokenNumber(chosen)} for ${found.monthly_price} a month on your Twilio account?
          </p>
          <p className="meta">The price is Twilio&apos;s. The number texts for this business at once; turn on Take calls here in its call settings to take calls.</p>
          <div className="flex flex-wrap gap-2">
            <Button ref={yes} type="button" disabled={busy} onClick={() => void buy()}>
              Yes, buy it
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setBack({ to: chosen });
                setChosen(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
