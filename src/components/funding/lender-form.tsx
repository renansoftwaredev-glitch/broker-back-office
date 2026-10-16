"use client";

import { Archive, ArrowRight, CircleCheck, CircleDashed, CirclePause, Download, Hourglass, type LucideIcon, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { RecordHeader } from "@/components/record-header";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { type ChipTone, chipClass } from "@/components/ui/chip";
import { DataList } from "@/components/ui/data-list";
import { useSubmit } from "@/components/use-submit";
import { type LenderInput, loadLenderDirectory, saveLender, setLenderStatus } from "@/lib/actions/lenders";
import { LENDER_CLASS_LABELS } from "@/lib/funding/authorizations";
import {
  CHANNEL_LABELS, CHANNELS, CREDENTIALS_HINT, LENDER_CLASSES, LENDER_STATUSES, type LenderClass, type LenderListRow, lenderListWords, lenderStatusWords,
  NOT_STATED, programHref, STATUS_BUTTONS,
} from "@/lib/funding/lenders";
import type { LenderStatus } from "@/lib/funding/match";

// The lenders list, the lender form, the lender page's header and the directory load of the lender screens (Funding Task 21; Task 98-3). Every code shows
// in words (carry 3); each form says its result in a status line, and a failure shows under the form or under the field it names.

const STATUS_ICONS: Record<LenderStatus, LucideIcon> = { prospect: CircleDashed, applying: Hourglass, active: CircleCheck, paused: CirclePause, offboarded: Archive };

const JOIN = "see how to join";

// A lender's status: its icon (decorative) and its words. A lender not applied to yet links "see how to join" to its program's card on the
// program hub (`joinHref`, Task 21 M12), when it has a program.
export function LenderStatusText({ status, hasActiveAgreement, joinHref }: { status: LenderStatus; hasActiveAgreement: boolean; joinHref?: string | null }) {
  const Icon = STATUS_ICONS[status];
  const words = lenderStatusWords(status, hasActiveAgreement);
  return (
    <span className="inline-flex items-start gap-1.5">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {joinHref && words.endsWith(JOIN) ? (
        <span>
          {words.slice(0, -JOIN.length)}
          {/* above a list row's stretched name link (Task 98-3b), so it stays its own link */}
          <AppLink href={joinHref} className="relative">{JOIN}</AppLink>
        </span>
      ) : (
        words
      )}
    </span>
  );
}

// The client's lenders (Task 98-3b, audit S1): a data list, a table on a wide screen and stacked rows on a phone (the name, the kind, then the
// status). The whole row opens the lender; "see how to join" stays its own link. `notApplied` (the Not applied tab, 98-3 review m5): a
// lender not applied to has no channel, turn time or agreement yet, so those columns give way to its program.
export function LendersTable({ clientId, lenders, notApplied = false }: { clientId: number; lenders: LenderListRow[]; notApplied?: boolean }) {
  const words = (l: LenderListRow) => lenderListWords(l);
  return (
    <DataList
      caption="Lenders"
      rows={lenders}
      rowKey={(l) => l.id}
      columns={[
        {
          header: "Lender",
          phone: "title",
          className: "md:min-w-44",
          cell: (l) => (
            <Link href={`/clients/${clientId}/funding/lenders/${l.id}`} className="row-link [overflow-wrap:anywhere]">
              {l.name}
            </Link>
          ),
        },
        { header: "Kind of lender", phone: "meta", cell: (l) => words(l).kind },
        {
          header: "Status",
          phone: "below",
          className: "md:min-w-72",
          cell: (l) => <LenderStatusText status={l.status} hasActiveAgreement={l.hasActiveAgreement} joinHref={l.programKey ? programHref(clientId, l.programKey) : null} />,
        },
        ...(notApplied
          ? [{ header: "Program", phone: "hide" as const, cell: (l: LenderListRow) => l.programName ?? NOT_STATED }]
          : [
              { header: "Channel", phone: "hide" as const, className: "whitespace-nowrap", cell: (l: LenderListRow) => words(l).channel },
              { header: "Turn time", phone: "hide" as const, className: "whitespace-nowrap", cell: (l: LenderListRow) => words(l).turnTime },
              { header: "Active agreement", phone: "hide" as const, cell: (l: LenderListRow) => words(l).agreement },
            ]),
      ]}
    />
  );
}

// The Lenders page's header (Task 98-3b): Add a lender (the primary; its form opens under the header), Load the programs from the research
// (owners and admins), and ⋮ "Show offboarded" (offboarded lenders are kept, out of the tabs).
export function LendersHeader({ clientId, meta, canLoad, addForm, offboarded }: {
  clientId: number;
  meta?: ReactNode;
  canLoad: boolean;
  addForm: ReactNode;
  offboarded: { href: string; count: number } | null;
}) {
  const router = useRouter();
  return (
    <RecordHeader
      title="Lenders"
      meta={meta}
      intro="The lenders you send files to, and the programs from the research you can still apply to."
      extra={canLoad && <LoadLenderDirectory clientId={clientId} compact />}
      primary="add"
      panels={[{ key: "add", label: "Add a lender", title: "Add a lender", icon: <Plus aria-hidden="true" />, content: addForm }]}
      menuLabel="More lender views"
      menu={offboarded ? [{ label: `Show offboarded (${offboarded.count})`, run: () => router.push(offboarded.href) }] : []}
    />
  );
}

// Loads the program directory into the client (owners and admins). Only what is missing is added. `compact` (a page header's secondary
// action, Task 98-3b): the button alone, its hint as its description, and the result under it.
export function LoadLenderDirectory({ clientId, compact = false }: { clientId: number; compact?: boolean }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const result = await submit(() => loadLenderDirectory({ client_id: clientId }));
    if (!result) return;
    setStatus(`${result.added} added; ${result.kept} already loaded, left as they are.`);
    router.refresh();
  }

  const hint = "Adds each program of the lender research as a lender you have not applied to yet, with the criteria the research states and their sources.";
  if (compact)
    return (
      <form method="post" onSubmit={onSubmit} className="flex flex-col items-end gap-1 max-md:items-start">
        <Button type="submit" variant="outline" disabled={busy} aria-describedby="load-lenders-hint">
          <Download aria-hidden="true" />
          Load the programs from the research
        </Button>
        <span id="load-lenders-hint" className="sr-only">{hint}</span>
        <FormError id="load-lenders-error" message={error} />
        <p role="status" className="text-sm empty:sr-only">{status}</p>
      </form>
    );
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
      <p className="meta max-w-prose">{hint}</p>
      <div>
        <Button type="submit" variant="outline" disabled={busy}>
          Load the programs from the research
        </Button>
      </div>
      <FormError id="load-lenders-error" message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
    </form>
  );
}

export type LenderValues = Omit<LenderInput, "client_id" | "id" | "class"> & { id: number; class: LenderClass };
export type ContactOption = { id: number; name: string };

const contactId = (raw: string) => (raw === "" ? null : Number(raw));

// Adds a lender, or saves one (`lender`). The manager and backup are the client's contacts tagged lender_contact.
export function LenderForm({ clientId, lender: l, contacts }: { clientId: number; lender: LenderValues | null; contacts: ContactOption[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const p = l ? `lender-${l.id}-` : "lender-new-";
  const field = (name: string) => ({ id: `${p}${name}`, error: fieldErrors[name] ?? null });
  const contactHint = contacts.length === 0 ? "Tag a contact lender_contact to choose them here." : "Contacts tagged lender_contact";

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "");
    setStatus("");
    const saved = await submit(() =>
      saveLender({
        client_id: clientId,
        ...(l ? { id: l.id } : {}),
        name: text("name"),
        class: text("class") as LenderClass,
        channel: text("channel"),
        portal_url: text("portal_url"),
        credentials_location: text("credentials_location"),
        support_desk: text("support_desk"),
        turn_time_hours: text("turn_time_hours"),
        turn_time_source: text("turn_time_source"),
        bans_double_funding: text("bans_double_funding") as LenderInput["bans_double_funding"],
        conduct_notes: text("conduct_notes"),
        next_review_on: text("next_review_on"),
        manager_contact_id: contactId(text("manager_contact_id")),
        backup_contact_id: contactId(text("backup_contact_id")),
      }),
    );
    if (!saved) return;
    if (!l) form.reset();
    setStatus(l ? "Saved the lender." : `Added ${text("name").trim()}. It starts as not applied yet.`);
    router.refresh();
  }

  const contactSelect = (name: "manager_contact_id" | "backup_contact_id", label: string) => (
    <SelectField label={label} {...field(name)} defaultValue={l?.[name] ?? ""} hint={contactHint}>
      <option value="">None</option>
      {contacts.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </SelectField>
  );

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Lender name" {...field("name")} defaultValue={l?.name ?? ""} maxLength={120} autoComplete="off" />
        <SelectField label="Kind of lender" {...field("class")} defaultValue={l?.class ?? ""}>
          <option value="" disabled>
            Choose a kind
          </option>
          {LENDER_CLASSES.map((cls) => (
            <option key={cls} value={cls}>
              {LENDER_CLASS_LABELS[cls]}
            </option>
          ))}
        </SelectField>
        {contactSelect("manager_contact_id", "Partner manager")}
        {contactSelect("backup_contact_id", "Backup contact")}
        <SelectField label="Submission channel" {...field("channel")} defaultValue={l?.channel ?? ""}>
          <option value="">Not stated</option>
          {CHANNELS.map((c) => (
            <option key={c} value={c}>
              {CHANNEL_LABELS[c]}
            </option>
          ))}
        </SelectField>
        <TextField label="Portal address" type="url" {...field("portal_url")} defaultValue={l?.portal_url ?? ""} maxLength={500} hint="Starts with https://" />
        <TextField label="Login kept in" {...field("credentials_location")} defaultValue={l?.credentials_location ?? ""} maxLength={200} hint={CREDENTIALS_HINT} autoComplete="off" />
        <TextField label="Support desk" {...field("support_desk")} defaultValue={l?.support_desk ?? ""} maxLength={500} hint="Phone or email of the lender's broker support" />
        <TextField label="Turn time in hours" inputMode="numeric" {...field("turn_time_hours")} defaultValue={l?.turn_time_hours ?? ""} hint="As the lender states it; leave blank if not stated" />
        <TextField label="Where the turn time comes from" {...field("turn_time_source")} defaultValue={l?.turn_time_source ?? ""} maxLength={500} />
        <SelectField label="Bans double funding" {...field("bans_double_funding")} defaultValue={l?.bans_double_funding ?? ""}>
          <option value="">Not stated</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </SelectField>
        <TextField label="Next review on" type="date" {...field("next_review_on")} defaultValue={l?.next_review_on ?? ""} />
      </div>
      <TextAreaField label="Conduct notes" {...field("conduct_notes")} defaultValue={l?.conduct_notes ?? ""} maxLength={4000} hint="The lender's conduct rules, such as no stacking" />
      <FormError id={`${p}error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          {l ? "Save lender" : "Add lender"}
        </Button>
      </div>
    </form>
  );
}

// The next step a lender's header offers as its one primary button (Task 98-3c): not applied yet to applying, applying to active, paused to
// active again. An active or offboarded lender has none; every other status is in the ⋮ menu.
const NEXT: Partial<Record<LenderStatus, LenderStatus>> = { prospect: "applying", applying: "active", paused: "active" };
// The two that take a lender out of matching ask first.
const ASK: Partial<Record<LenderStatus, { question: (name: string) => string; yes: string }>> = {
  paused: { question: (name) => `Pause ${name}? It leaves matching; open files continue.`, yes: "Yes, pause" },
  offboarded: { question: (name) => `Offboard ${name}? It leaves matching and keeps every record.`, yes: "Yes, offboard" },
};
const STATUS_TONES: Record<LenderStatus, ChipTone> = { active: "success", applying: "info", prospect: "neutral", paused: "warning", offboarded: "neutral" };

/** A lender's status as a chip (its words exactly, with "see how to join" when it has a program), for its page header. */
export function LenderStatusChip({ status, hasActiveAgreement, joinHref }: { status: LenderStatus; hasActiveAgreement: boolean; joinHref?: string | null }) {
  return (
    <span data-slot="chip" className={`${chipClass(STATUS_TONES[status])} h-auto min-h-6 py-0.5 whitespace-normal`}>
      <LenderStatusText status={status} hasActiveAgreement={hasActiveAgreement} joinHref={joinHref} />
    </span>
  );
}

// A lender's page header (Task 98-3c, audit S5): the status chip, the next step as the one primary button (pinned to the bottom on a
// phone), and ⋮ with every other status. Pause and Offboard ask first in a dialog; Offboard is set apart as destructive. Staff pause or
// offboard a lender; nobody deletes one here (FR39). After a change the pressed control is gone, so focus moves to the result line.
export function LenderHeader({ lenderId, name, status, back, meta }: { lenderId: number; name: string; status: LenderStatus; back: string; meta: ReactNode }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [result, setResult] = useState("");
  const [asking, setAsking] = useState<LenderStatus | null>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const next = NEXT[status];
  const question = asking ? ASK[asking] : undefined;

  // the dialog opens at once, while ⋮ still has focus, so closing it gives focus back to ⋮; its question then draws and Yes takes focus
  const ask = (to: LenderStatus) => {
    setAsking(to);
    dialog.current?.showModal();
  };
  useEffect(() => {
    if (asking) yes.current?.focus();
  }, [asking]);

  async function change(to: LenderStatus) {
    setResult("");
    if (!(await submit(() => setLenderStatus({ id: lenderId, status: to })))) return;
    dialog.current?.close();
    setResult("Status changed.");
    resultRef.current?.focus();
    router.refresh();
  }

  return (
    <>
      <RecordHeader
        back={{ href: back, label: "Lenders" }}
        title={name}
        meta={meta}
        extra={
          next && (
            <Button
              type="button"
              disabled={busy}
              onClick={() => void change(next)}
              aria-describedby="next-status-effect"
              data-pinned-bar
              className="max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md"
            >
              <ArrowRight aria-hidden="true" />
              {STATUS_BUTTONS[next].button}
            </Button>
          )
        }
        panels={[]}
        menuLabel={`More actions for ${name}`}
        menu={LENDER_STATUSES.filter((s) => s !== status && s !== next).map((s) => ({
          label: STATUS_BUTTONS[s].button,
          destructive: s === "offboarded",
          run: () => (ASK[s] ? ask(s) : void change(s)),
        }))}
      />
      {next && <span id="next-status-effect" className="sr-only">{STATUS_BUTTONS[next].effect}</span>}
      {!asking && <FormError id="lender-status-error" message={error} />}
      <p ref={resultRef} role="status" tabIndex={-1} className="text-sm empty:sr-only">
        {result}
      </p>
      <dialog
        ref={dialog}
        aria-labelledby="status-question"
        onClose={() => setAsking(null)}
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        {asking && question && (
          <>
            <h2 id="status-question" className="section-title text-balance">{question.question(name)}</h2>
            <div className="mt-2">
              <FormError id="status-question-error" message={error} />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
                Cancel
              </Button>
              <Button ref={yes} type="button" variant={asking === "offboarded" ? "destructive" : "default"} disabled={busy} onClick={() => void change(asking)}>
                {question.yes}
              </Button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
