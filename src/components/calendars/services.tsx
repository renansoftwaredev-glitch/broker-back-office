"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { type DataColumn, DataList } from "@/components/ui/data-list";
import { RowMenu } from "@/components/ui/row-menu";
import { useReorder } from "@/components/use-reorder";
import { useSubmit } from "@/components/use-submit";
import { deleteService, reorderServices, saveService } from "@/lib/actions/calendars";
import { CALENDAR_WORDS, DEPOSIT_KINDS, depositDueWords, priceWords } from "@/lib/calendars/words";
import { dollarsText, toCents } from "@/lib/money";
import { type CalendarRow, ConfirmDelete, Modal, openModal, type ServiceRow } from "./shared";

// The Services tab (Task R5a-2, the approved mockup): what customers can book, in the order a service menu shows them. Add, Edit, Archive
// (a service menu stops offering it), Delete, and Move up or down in each row's ⋮. A price is optional (none is free), typed in dollars and
// kept in cents. Task R5d-1: what a booking pays to hold its time (nothing, a fixed deposit, a percent, the full price), only while a provider
// takes it and the client's state is known (else the field says why); the database checks both again. EN505 (2): the row and the dialog say
// what is actually due at booking after the state's cap, never only the rule.

type Deposits = { ready: boolean; state: string | null };
type Rule = { kind: "none" | "fixed" | "percent" | "full"; amount: string };
const ruleOf = (s: ServiceRow | null): Rule =>
  s?.deposit_cents ? { kind: "fixed", amount: dollarsText(s.deposit_cents) }
  : s?.deposit_percent_bp === 10_000 ? { kind: "full", amount: "" }
  : s?.deposit_percent_bp ? { kind: "percent", amount: String(s.deposit_percent_bp / 100) }
  : { kind: "none", amount: "" };
const depositShort = (s: ServiceRow, state: string | null) => {
  const r = ruleOf(s);
  const rule = r.kind === "fixed" ? `${priceWords(s.deposit_cents)} deposit` : r.kind === "percent" ? `${r.amount}% deposit` : r.kind === "full" ? "paid at booking" : null;
  const due = rule && depositDueWords(s.price_cents, s.deposit_cents, s.deposit_percent_bp, state);
  return rule && (due ? `${rule}, ${due}` : rule);
};
// What the dialog's fields would take at booking now (the rule as typed, under the state's cap)
function typedDue(form: HTMLFormElement | null, kind: Rule["kind"], state: string | null): string | null {
  if (!form || kind === "none") return null;
  const f = new FormData(form);
  const price = toCents(String(f.get("svc-price") ?? "").replace(/^\$/, "").replaceAll(",", ""));
  const typed = String(f.get("svc-deposit") ?? "").trim();
  const fixed = kind === "fixed" ? toCents(typed.replace(/^\$/, "").replaceAll(",", "")) : null;
  const bp = kind === "full" ? 10_000 : kind === "percent" ? toCents(typed.replace(/%$/, "").trim()) : null;
  if (price === null || (fixed === null && bp === null)) return null;
  return depositDueWords(price, fixed, bp, state);
}

export function Services({ clientId, services, calendars, deposits }: { clientId: number; services: ServiceRow[]; calendars: CalendarRow[]; deposits: Deposits }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<{ service: ServiceRow | null; n: number } | null>(null);
  const [deleting, setDeleting] = useState<ServiceRow | null>(null);
  const [said, setSaid] = useState("");
  const { error, submit } = useSubmit();
  const { move, error: moveError, announcement } = useReorder("service", services.map((s) => ({ id: s.id, name: s.name })), (ids) => reorderServices({ clientId, ids }));

  useEffect(() => {
    if (editing) openModal(dialog);
  }, [editing]);
  const edit = (service: ServiceRow | null) => {
    setSaid("");
    setEditing({ service, n: (editing?.n ?? 0) + 1 });
  };
  async function archive(s: ServiceRow) {
    setSaid("");
    const saved = await submit(() =>
      saveService({
        clientId, id: s.id, name: s.name, description: s.description ?? "", durationMin: s.duration_min, price: dollarsText(s.price_cents), active: !s.active, sort: s.sort,
        depositKind: ruleOf(s).kind, deposit: ruleOf(s).amount,
      }),
    );
    if (saved) setSaid(s.active ? `Archived ${s.name}. Service menus no longer offer it.` : `${s.name} is offered again.`);
  }
  const offeredOn = (s: ServiceRow) =>
    calendars.filter((c) => c.service_id === s.id || (c.type === "service_menu" && s.active)).map((c) => c.name).join(", ") || "No calendar yet";

  const columns: DataColumn<ServiceRow>[] = [
    {
      header: "Service",
      phone: "title",
      cell: (s) => (
        <button type="button" className="row-link min-h-6 text-left [overflow-wrap:anywhere]" onClick={() => edit(s)}>
          {s.name}
        </button>
      ),
    },
    { header: "Length", phone: "meta", num: true, className: "whitespace-nowrap", cell: (s) => `${s.duration_min} min` },
    { header: "Price", phone: "aside", num: true, className: "whitespace-nowrap", cell: (s) => [priceWords(s.price_cents), depositShort(s, deposits.state)].filter(Boolean).join(", ") },
    { header: "Offered on", phone: "below", className: "meta [overflow-wrap:anywhere]", cell: offeredOn },
    {
      header: "Status",
      phone: "meta",
      cell: (s) => (
        <Chip tone={s.active ? "success" : "neutral"} dot>
          {s.active ? "Active" : "Archived"}
        </Chip>
      ),
    },
    {
      header: <span className="sr-only">Actions</span>,
      phone: "below",
      cell: (s) => {
        const at = services.indexOf(s);
        const more = `service-${s.id}-more`;
        return (
          <div className="relative z-10 flex items-center justify-end gap-0.5 max-md:justify-start">
            <Button variant="outline" size="sm" className="mr-1" aria-label={`Edit ${s.name}`} onClick={() => edit(s)}>
              Edit
            </Button>
            <RowMenu
              id={more}
              label={`More for ${s.name}`}
              items={[
                { label: "Move up", disabled: at === 0, run: () => void move(at, -1, more) },
                { label: "Move down", disabled: at === services.length - 1, run: () => void move(at, 1, more) },
                { label: s.active ? "Archive" : "Offer again", run: () => void archive(s) },
                { label: "Delete", destructive: true, opens: true, run: () => setDeleting(s) },
              ]}
            />
          </div>
        );
      },
    },
  ];

  return (
    <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="meta max-w-prose">{CALENDAR_WORDS.servicesIntro}</p>
          <Button variant="outline" className="max-md:h-11 max-md:w-full" onClick={() => edit(null)}>
            <Plus aria-hidden="true" />
            {CALENDAR_WORDS.newService}
          </Button>
        </div>
        {services.length === 0 ? (
          <EmptyState icon={Plus} title={CALENDAR_WORDS.noServices}>{CALENDAR_WORDS.servicesIntro}</EmptyState>
        ) : (
          <DataList caption="Services" rows={services} rowKey={(s) => s.id} columns={columns} />
        )}
        <p role="status" className="meta min-h-5">{said || announcement}</p>
        <FormError id="service-row-error" message={error ?? moveError} />
        {editing && (
          <ServiceDialog
            key={editing.n}
            dialog={dialog}
            clientId={clientId}
            service={editing.service}
            nextSort={Math.min(1000, Math.max(-1, ...services.map((s) => s.sort)) + 1)}
            deposits={deposits}
            onClose={() => setEditing(null)}
            onDone={(message) => {
              setSaid(message);
              router.refresh();
            }}
          />
        )}
        {deleting && (
          <ConfirmDelete
            title={`Delete ${deleting.name}?`}
            body="Calendars that offer it keep going without it. Booked appointments keep their times. To stop offering it for now, archive it instead."
            action="Delete service"
            run={() => deleteService({ id: deleting.id })}
            onClosed={() => setDeleting(null)}
            onDeleted={() => setSaid(`Deleted ${deleting.name}.`)}
          />
        )}
    </>
  );
}

function ServiceDialog({ dialog, clientId, service, nextSort, deposits, onClose, onDone }: {
  dialog: RefObject<HTMLDialogElement | null>; clientId: number; service: ServiceRow | null; nextSort: number; deposits: Deposits; onClose: () => void; onDone: (message: string) => void;
}) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const kept = ruleOf(service);
  const [kind, setKind] = useState<Rule["kind"]>(kept.kind);
  // no provider takes deposits, or the client's state is not known yet (EN505 (2)): the rule a service already has stays as it is (the
  // database keeps it), and no new one is offered
  const locked = !deposits.ready || deposits.state === null;
  const [due, setDue] = useState<string | null>(() => (service ? depositDueWords(service.price_cents, service.deposit_cents, service.deposit_percent_bp, deposits.state) : null));
  const reread = (next: Rule["kind"] = kind) => setDue(typedDue(formRef.current, next, deposits.state));
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const name = text("svc-name").trim();
    const saved = await submit(() =>
      saveService({
        clientId, id: service?.id ?? null, name, description: text("svc-description"), durationMin: Number(text("svc-duration")), price: text("svc-price"),
        active: service?.active ?? true, sort: service?.sort ?? nextSort, depositKind: kind, deposit: text("svc-deposit"),
      }),
    );
    if (!saved) return;
    dialog.current?.close();
    onDone(service ? `Saved ${name}.` : `Added ${name}.`);
  }
  const err = (field: string) => fieldErrors[field] ?? null;
  return (
    <Modal dialog={dialog} title={service ? `Edit ${service.name}` : CALENDAR_WORDS.newService} onClose={onClose}>
      <form ref={formRef} noValidate onSubmit={onSubmit} onInput={() => reread()} className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
        <TextField label="Name" id="svc-name" autoComplete="off" maxLength={80} defaultValue={service?.name ?? ""} error={err("name")} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Length in minutes" id="svc-duration" type="number" inputMode="numeric" min={5} max={720} defaultValue={service?.duration_min ?? 60} error={err("durationMin")} />
          <TextField label="Price in dollars (optional)" id="svc-price" inputMode="decimal" autoComplete="off" defaultValue={dollarsText(service?.price_cents)} error={err("price")} hint={CALENDAR_WORDS.priceHint} />
        </div>
        <TextAreaField label="Description (optional)" id="svc-description" maxLength={500} defaultValue={service?.description ?? ""} error={err("description")} />
        <SelectField label={CALENDAR_WORDS.depositKind} id="svc-deposit-kind" value={kind} disabled={locked}
          onChange={(e) => {
            const next = e.target.value as Rule["kind"];
            setKind(next);
            setTimeout(() => reread(next)); // once its amount field is in the form
          }}
          hint={!deposits.ready ? CALENDAR_WORDS.depositOff : deposits.state === null ? CALENDAR_WORDS.depositNoState : CALENDAR_WORDS.depositCap} error={err("depositKind")}>
          {(Object.keys(DEPOSIT_KINDS) as Rule["kind"][]).map((k) => (
            <option key={k} value={k}>{DEPOSIT_KINDS[k]}</option>
          ))}
        </SelectField>
        {(kind === "fixed" || kind === "percent") && (
          <TextField label={kind === "fixed" ? CALENDAR_WORDS.depositFixed : CALENDAR_WORDS.depositPercent} id="svc-deposit" inputMode="decimal" autoComplete="off"
            readOnly={locked} defaultValue={kept.kind === kind ? kept.amount : ""} error={err("deposit")} />
        )}
        {kind !== "none" && due && (
          <p role="status" className="text-sm font-medium">
            {due}
          </p>
        )}
        <FormError id="svc-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            Save service
          </Button>
        </div>
      </form>
    </Modal>
  );
}
