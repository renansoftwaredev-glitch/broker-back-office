"use client";

import { CircleCheck, CircleDashed, CircleX, Copy } from "lucide-react";
import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState, useTransition } from "react";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { useSubmit } from "@/components/use-submit";
import { resumeMailbox } from "@/lib/actions/deliverability";
import { addMailbox, addSenderDomain, checkSenderDomain, connectMailbox, removeMailbox, removeSenderDomain } from "@/lib/actions/sending";
import type { ActionResult } from "@/lib/actions/result";

// Settings → Sending (Task R6c-2; spec "Sending setup"; the approved mockup design/mocks/r6/settings-sending.html): the outreach domains with
// their four records, green or red, and what to add where the domain is registered; the mailboxes with their state in words; "Add a domain"
// and "Connect a mailbox" for owners and admins. Every member who reaches the account reads it. Words and a shape for every state.

export type RecordKey = "mx" | "spf" | "dkim" | "dmarc";
export type DomainRow = {
  id: number;
  domain: string;
  status: "waiting" | "passing" | "failing";
  records: { mx: boolean; spf: boolean; dkim: boolean; dmarc: "none" | "quarantine" | "reject" | null } | null;
  checkedAt: string | null; // already in words, in the account's zone
  mailboxes: number;
  toAdd: Record<RecordKey, { host: string; type: string; value: string | null; note: string | null }>;
  linksAligned: boolean; // Task R6c-3: u.<domain> answered this app's unsubscribe page when last checked
};
export type MailboxRow = {
  id: number;
  address: string | null;
  name: string;
  domain: string;
  status: "connecting" | "connected";
  readable: boolean;
  pausedReason: string | null;
  resumable?: boolean; // false: a gate_stop pause, which only an owner's decision on Sending today lifts (EN466 P2)
  capToday: number;
  // Task R6c-4: the health in words (Warming up, Ramping, Healthy, Slowed, Paused, Broken), today's cap in words and the newest seed test
  health?: { label: string; tone: ChipTone };
  capText?: string;
  lastSeed?: string;
  todayHref?: string; // Sending today, where a paused mailbox's leads move
};
export type Person = { userId: string; email: string };

const RECORD_NAMES: Record<RecordKey, string> = { mx: "MX", spf: "SPF", dkim: "DKIM", dmarc: "DMARC" };
const passes = (records: NonNullable<DomainRow["records"]>, key: RecordKey) => (key === "dmarc" ? records.dmarc !== null : records[key]);

function StateChip({ tone, children }: { tone: ChipTone; children: string }) {
  const Icon = tone === "success" ? CircleCheck : tone === "danger" ? CircleX : CircleDashed;
  return (
    <Chip tone={tone}>
      <Icon aria-hidden="true" />
      {children}
    </Chip>
  );
}

// A record's chip on the domain's line: its name when it passes ("DKIM, 2048-bit", "DMARC: none"), "<name>: not found" when it does not.
function recordWords(records: NonNullable<DomainRow["records"]>, key: RecordKey): string {
  if (!passes(records, key)) return `${RECORD_NAMES[key]}: not found`;
  return key === "dkim" ? "DKIM, 2048-bit" : key === "dmarc" ? `DMARC: ${records.dmarc}` : RECORD_NAMES[key];
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const [said, setSaid] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setSaid("Copied.");
    } catch {
      setSaid("Could not copy. Select the value and copy it.");
    }
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" variant="ghost" size="sm" onClick={copy} aria-label={label}>
        <Copy aria-hidden="true" />
        Copy
      </Button>
      <span role="status" className="meta">
        {said}
      </span>
    </span>
  );
}

function DomainItem({ clientId, row, admin }: { clientId: number; row: DomainRow; admin: boolean }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const errorId = useId();
  const records = row.records;
  const missing = records ? (Object.keys(RECORD_NAMES) as RecordKey[]).filter((key) => !passes(records, key)) : [];

  async function run(action: () => Promise<ActionResult<unknown>>) {
    if ((await submit(action)) !== null) router.refresh();
  }

  return (
    <li className="flex flex-col gap-3 border-t px-5 py-4 first:border-t-0 max-md:px-4" aria-labelledby={`domain-${row.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 id={`domain-${row.id}`} className="font-semibold [overflow-wrap:anywhere]">
            {row.domain}
          </h3>
          {row.status === "passing" ? (
            <StateChip tone="success">Records pass</StateChip>
          ) : row.status === "failing" ? (
            <StateChip tone="danger">{missing.length === 1 ? "1 record missing" : `${missing.length} records missing`}</StateChip>
          ) : (
            <StateChip tone="neutral">Not checked yet</StateChip>
          )}
        </div>
        {admin && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} aria-describedby={error ? errorId : undefined} aria-label={`Check again ${row.domain}`}
              onClick={() => run(() => checkSenderDomain({ client_id: clientId, id: row.id }))}>
              {busy ? "Checking…" : "Check again"}
            </Button>
            {row.mailboxes === 0 && (
              <Button type="button" variant="ghost" size="sm" disabled={busy} aria-label={`Remove ${row.domain}`}
                onClick={() => run(() => removeSenderDomain({ client_id: clientId, id: row.id }))}>
                Remove
              </Button>
            )}
          </div>
        )}
      </div>
      {records && (
        <ul aria-label={`Records of ${row.domain}`} className="flex flex-wrap gap-1.5">
          {(Object.keys(RECORD_NAMES) as RecordKey[]).map((key) => (
            <li key={key}>
              <StateChip tone={passes(records, key) ? "success" : "danger"}>{recordWords(records, key)}</StateChip>
            </li>
          ))}
        </ul>
      )}
      {row.checkedAt && <p className="meta">Checked {row.checkedAt}.</p>}
      {/* Task R6c-3 (spec "Deliverability plan"): the unsubscribe links on u.<domain>, once that link address answers */}
      {row.linksAligned ? (
        <p className="flex items-start gap-1.5 text-sm">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
          <span>Unsubscribe links on this domain: u.{row.domain}.</span>
        </p>
      ) : (
        <p className="flex items-start gap-1.5 text-sm">
          <CircleDashed aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          <span className="max-w-prose">
            <b>Links not aligned yet.</b> Unsubscribe links in its emails use the app&apos;s own address, which filters can read as a mismatch. Add the link
            address u.{row.domain} (a CNAME where the domain is registered, pointing at the app&apos;s hosting, and the same name in the app&apos;s domains),
            then check again.
          </span>
        </p>
      )}
      <FormError id={errorId} message={error} />
      {row.status !== "passing" && (
        <div className="flex flex-col gap-3 rounded-lg border bg-surface-2 p-4 max-md:p-3">
          <p className="text-sm">
            {row.status === "failing" ? (
              <>
                <b>{missing.length === 1 ? "1 record is missing." : `${missing.length} records are missing.`}</b> Mailboxes on this domain can be connected
                once all four pass. Add these where the domain is registered, then check again: changes can take up to an hour to show.
              </>
            ) : (
              "Add these where the domain is registered, then check again: changes can take up to an hour to show."
            )}
          </p>
          <DataList
            caption={`Records to add for ${row.domain}`}
            rows={Object.keys(RECORD_NAMES) as RecordKey[]}
            rowKey={(key) => key}
            className="bg-card"
            columns={[
              { header: "Record", phone: "title", cell: (key) => <b>{RECORD_NAMES[key]}</b> },
              {
                header: "Now",
                phone: "aside",
                cell: (key) =>
                  records === null ? <StateChip tone="neutral">Not checked</StateChip> : passes(records, key) ? <StateChip tone="success">Passing</StateChip> : <StateChip tone="danger">Not found</StateChip>,
              },
              {
                header: "Add this",
                phone: "below",
                cell: (key) => {
                  const add = row.toAdd[key];
                  return (
                    <div className="flex min-w-0 flex-col gap-1">
                      <code className="text-[0.8125rem] [overflow-wrap:anywhere] whitespace-normal">
                        {add.host} {add.type}
                        {add.value && (
                          <>
                            <br />
                            {add.value}
                          </>
                        )}
                      </code>
                      {add.note && <span className="meta max-w-prose whitespace-normal">{add.note}</span>}
                    </div>
                  );
                },
              },
              {
                header: <span className="sr-only">Copy</span>,
                phone: "below",
                cell: (key) => (row.toAdd[key].value ? <CopyValue value={row.toAdd[key].value!} label={`Copy the ${RECORD_NAMES[key]} value`} /> : null),
              },
            ] satisfies DataColumn<RecordKey>[]}
          />
        </div>
      )}
    </li>
  );
}

export function AddDomainForm({ clientId }: { clientId: number }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const domain = String(new FormData(event.currentTarget).get("domain") ?? "");
    const added = await submit(() => addSenderDomain({ client_id: clientId, domain }));
    if (!added) return;
    setStatus(
      added.status === "passing"
        ? "Domain added. Its records pass."
        : added.status === "waiting"
          ? `Domain added. ${added.note ?? ""}`.trim() // the lookup failed: the domain is there, "Not checked yet" (EN456 M8)
          : "Domain added. Some records are missing: see what to add below.",
    );
    formRef.current?.reset();
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2 border-t px-5 py-4 max-md:px-4">
      <div className="w-full max-w-sm">
        <TextField id="domain" label="Add a domain" placeholder="outreach-domain.com" autoComplete="off" spellCheck={false} error={fieldErrors.domain}
          hint="A domain of the separate outreach workspace, never the main one. Its records are checked at once." />
      </div>
      <div>
        <Button type="submit" variant="outline" disabled={busy} aria-describedby={error ? errorId : undefined}>
          {busy ? "Checking the records…" : "Add a domain"}
        </Button>
      </div>
      <FormError id={errorId} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
    </form>
  );
}

export function DomainList({ clientId, domains, admin }: { clientId: number; domains: DomainRow[]; admin: boolean }) {
  if (domains.length === 0) return <p className="border-t px-5 py-4 text-sm max-md:px-4">No outreach domains yet.</p>;
  return (
    <ul aria-label="Outreach domains" className="flex flex-col border-t">
      {domains.map((row) => (
        <DomainItem key={row.id} clientId={clientId} row={row} admin={admin} />
      ))}
    </ul>
  );
}

// A mailbox's state in words (R6c-4 adds warming up, ramping and slowed): not connected yet, connected, paused, or broken (the app cannot
// read it, so it sends nothing until it is reconnected).
function health(row: MailboxRow): { tone: ChipTone; words: string } {
  if (row.status === "connecting") return { tone: "neutral", words: "Not connected yet" };
  if (row.health) return { tone: row.health.tone, words: row.health.label };
  if (!row.readable) return { tone: "danger", words: "Broken: reconnect" };
  if (row.pausedReason) return { tone: "danger", words: "Paused: needs you" };
  return { tone: "success", words: "Connected" };
}

function MailboxActions({ clientId, row }: { clientId: number; row: MailboxRow }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const label = row.address ?? row.name;

  function go(action: () => Promise<ActionResult<unknown>>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      try {
        const answer = await action();
        if (!answer.ok) setError(answer.error);
        else after?.();
      } catch (thrown) {
        unstable_rethrow(thrown); // Connect's redirect to the outreach workspace's sign-in page
        setError("Could not reach the server. Check your connection and try again.");
      }
    });
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap gap-2">
        {(row.status === "connecting" || !row.readable) && (
          <Button type="button" variant="outline" size="sm" disabled={pending} aria-label={`${row.status === "connecting" ? "Connect" : "Reconnect"} ${label}`}
            aria-describedby={error ? errorId : undefined} onClick={() => go(() => connectMailbox({ client_id: clientId, mailbox_id: row.id }))}>
            {row.status === "connecting" ? "Connect" : "Reconnect"}
          </Button>
        )}
        {row.pausedReason && row.status === "connected" && (
          <>
            {row.todayHref && <Link href={row.todayHref} aria-label={`Review ${label} on Sending today`} className="inline-flex h-8 items-center rounded-md border px-3 text-sm font-medium">Review</Link>}
            {row.resumable !== false && (
              <Button type="button" size="sm" disabled={pending} aria-label={`Resume ${label}`} aria-describedby={error ? errorId : undefined}
                onClick={() => go(() => resumeMailbox({ client_id: clientId, mailbox_id: row.id }), () => router.refresh())}>
                Resume
              </Button>
            )}
          </>
        )}
        {row.status === "connecting" && (
          <Button type="button" variant="ghost" size="sm" disabled={pending} aria-label={`Remove ${label}`}
            onClick={() => go(() => removeMailbox({ client_id: clientId, mailbox_id: row.id }), () => router.refresh())}>
            Remove
          </Button>
        )}
      </div>
      <FormError id={errorId} message={error} />
    </div>
  );
}

export function MailboxList({ clientId, mailboxes, admin }: { clientId: number; mailboxes: MailboxRow[]; admin: boolean }) {
  if (mailboxes.length === 0) return <p className="border-t px-5 py-4 text-sm max-md:px-4">No mailboxes yet.</p>;
  const columns: DataColumn<MailboxRow>[] = [
    {
      header: "Mailbox",
      phone: "title",
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold [overflow-wrap:anywhere]">{row.address ?? `Not connected yet, on ${row.domain}`}</span>
          <span className="meta">{row.name}</span>
          {row.pausedReason && row.readable && <span className="meta whitespace-normal">{`Paused: ${row.pausedReason}`}</span>}
        </span>
      ),
    },
    {
      header: "Health",
      phone: "meta", // on a phone the address keeps the whole line
      cell: (row) => {
        const h = health(row);
        return <StateChip tone={h.tone}>{h.words}</StateChip>;
      },
    },
    { header: "Cap today", phone: "meta", cell: (row) => row.capText ?? (row.capToday > 0 ? `${row.capToday} a day` : "None yet") },
    { header: "Last seed test", phone: "meta", cell: (row) => <span className="whitespace-normal">{row.lastSeed ?? "None yet"}</span> },
  ];
  if (admin) columns.push({ header: <span className="sr-only">Actions</span>, phone: "below", cell: (row) => <MailboxActions clientId={clientId} row={row} /> });
  return <DataList caption="Outreach mailboxes, their health and today's cap" rows={mailboxes} rowKey={(row) => row.id} columns={columns} bare className="border-t" />;
}

// The first of the two clicks: the action makes the mailbox and sends the browser to the outreach workspace's sign-in page, or answers in words
// (a name with a word prospecting email never uses, a domain whose records do not pass). Its redirect is Next's to finish, so it is rethrown
// inside the transition rather than read as a failure (as GoogleConnect does).
export function ConnectMailboxForm({ clientId, domains, people, ready }: { clientId: number; domains: { id: number; domain: string }[]; people: Person[]; ready: boolean }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const errorId = useId();
  useEffect(() => {
    if (Object.keys(fieldErrors).length > 0) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [fieldErrors]);

  if (!ready) return <p className="border-t px-5 py-4 text-sm max-md:px-4">Mailboxes cannot be connected yet: the outreach workspace is not connected to this app. Ask whoever runs the app.</p>;
  if (domains.length === 0) return <p className="border-t px-5 py-4 text-sm max-md:px-4">Connect mailboxes once a domain&apos;s records pass.</p>;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = {
      client_id: clientId,
      domain_id: Number(form.get("domain_id")),
      person_id: String(form.get("person_id") ?? ""),
      first_name: String(form.get("first_name") ?? ""),
      last_name: String(form.get("last_name") ?? ""),
    };
    setError(null);
    setFieldErrors({});
    startTransition(async () => {
      try {
        const refused = await addMailbox(input);
        if (!refused.ok) {
          setError(refused.error);
          setFieldErrors(refused.fieldErrors ?? {});
        }
      } catch (thrown) {
        unstable_rethrow(thrown); // the redirect to the outreach workspace's sign-in page
        setError("Could not reach the server. Check your connection and try again.");
      }
    });
  }

  const sending = pending;
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate aria-labelledby="connect-mailbox-title" className="flex flex-col gap-3 border-t px-5 py-4 max-md:px-4">
      <h3 id="connect-mailbox-title" className="font-semibold">
        Connect a mailbox
      </h3>
      <p className="meta max-w-prose">
        A real person&apos;s mailbox in the outreach workspace. You sign in to it next and allow sending and reading. The name is what prospects see.
      </p>
      <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
        <SelectField id="domain_id" label="Domain" defaultValue={String(domains[0]!.id)} error={fieldErrors.domain_id}>
          {domains.map((d) => (
            <option key={d.id} value={d.id}>
              {d.domain}
            </option>
          ))}
        </SelectField>
        <SelectField id="person_id" label="Who writes from it" defaultValue="" error={fieldErrors.person_id}>
          <option value="" disabled>
            Choose a person
          </option>
          {people.map((p) => (
            <option key={p.userId} value={p.userId}>
              {p.email}
            </option>
          ))}
        </SelectField>
        <TextField id="first_name" label="First name" autoComplete="off" error={fieldErrors.first_name} />
        <TextField id="last_name" label="Last name" autoComplete="off" error={fieldErrors.last_name} />
      </div>
      <div>
        <Button type="submit" disabled={sending} aria-describedby={error ? errorId : undefined}>
          {sending ? "Opening the sign-in page…" : "Connect a mailbox"}
        </Button>
      </div>
      <FormError id={errorId} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
    </form>
  );
}
