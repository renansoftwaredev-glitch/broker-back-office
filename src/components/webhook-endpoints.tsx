"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { Switch } from "@/components/workflow-list";
import { createWebhookEndpoint, deleteWebhookEndpoint, rotateWebhookSecret, saveWebhookMapping, updateWebhookEndpoint } from "@/lib/actions/connections";
import { OPTION_WORDS } from "@/lib/automation/registry";
import type { AuthMode, Mapping } from "@/lib/automation/webhooks";
import { STATUS_ONLY_REFUSED, WEBHOOK_FIELDS } from "@/lib/connectors/webhooks/spec";

// The client's webhook endpoints (engine Task 15): every member sees each one, its address and its last delivery; owners and admins add,
// edit, switch, re-key and delete them. A secret is shown once, right after it is made, in a read-only field with a Copy button; it lives
// only in this component's state, so a reload never shows it again.

export type EndpointRow = {
  id: number;
  name: string;
  direction: "in" | "out";
  address: string | null; // inbound: the address senders post to (null while APP_URL is not set)
  host: string | null; // outbound: where it sends, by its domain only (EN60: a host name can hold a token)
  url: string | null; // outbound, owners and admins only: the full address, to edit
  enabled: boolean;
  lastDelivery: string;
  leadSource: boolean;
  mapping: Mapping; // its own, or its preset's while it has none (or while its own no longer reads)
  mappingProblem: string | null; // its own mapping no longer reads: what is wrong, in words
  authMode: AuthMode;
  headerName: string | null;
  payloadKeyPath: string | null;
  idPath: string | null;
  fieldList: string[];
};

// secretLabel: what the receiving tool calls it ("Key" for a lead source, Tasks 45 and 47); "Secret" when not given
export type Shown = { title: string; address: string | null; secret: string; addressLabel?: string; secretLabel?: string };
export type Say = (message: string) => void;

const OFFLINE = "Could not reach the server. Check your connection and try again.";
const AUTH_WORDS: Record<AuthMode, string> = {
  standard: "Signed with the secret (Standard Webhooks)",
  header_key: "The secret in a header",
  payload_key: "The secret in the payload",
};
const PURPOSES = [
  ["", "Not recorded"],
  ["marketing", "Marketing"],
  ["transactional", "Transactional"],
] as const;
const box = "size-4 shrink-0 accent-primary";
// The Webhooks card's heading (the page's), where focus goes when what had it is gone.
const focusList = () => document.getElementById("webhooks-title")?.focus();

export function WebhookEndpoints({
  endpoints, admin, clientId, presets, statusOnly,
}: { endpoints: EndpointRow[]; admin: boolean; clientId: number; presets: { key: string; label: string }[]; statusOnly: boolean }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [notice, setNotice] = useState("");
  const say: Say = (message) => {
    setNotice("");
    setTimeout(() => setNotice(message), 50); // cleared first, so the same words twice are announced twice
  };
  const fields = WEBHOOK_FIELDS.filter((field) => !statusOnly || !STATUS_ONLY_REFUSED.includes(field));
  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="min-h-5 text-sm">{notice}</p>
      {shown && (
        <SecretBox
          shown={shown}
          say={say}
          onDone={() => {
            setShown(null);
            focusList();
          }}
        />
      )}
      {endpoints.length === 0 ? (
        <p className="meta">No webhooks yet.</p>
      ) : (
        endpoints.map((endpoint) => <EndpointCard key={endpoint.id} endpoint={endpoint} admin={admin} fields={fields} say={say} show={setShown} />)
      )}
      {admin && (
        <div className="flex flex-col gap-3">
          <Collapsible title="Add inbound webhook">
            <AddInbound clientId={clientId} presets={presets} show={setShown} />
          </Collapsible>
          <Collapsible title="Add outbound webhook">
            <AddOutbound clientId={clientId} fields={fields} show={setShown} />
          </Collapsible>
        </div>
      )}
    </div>
  );
}

// A value to copy (an address, a secret): a read-only field, so it can also be selected by hand, and one Copy button.
export function CopyField({ id, label, labelSuffix, value, say }: { id: string; label: string; labelSuffix?: string; value: string; say: Say }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
        {labelSuffix && <span className="sr-only"> {labelSuffix}</span>}
      </label>
      <div className="flex min-w-0 items-center gap-2">
        <input id={id} readOnly value={value} onFocus={(event) => event.currentTarget.select()} className="h-9 min-w-0 flex-1 rounded-md border border-input bg-muted px-3 font-mono text-sm" />
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              say(`Copied the ${label.toLowerCase()}.`);
            } catch {
              say(`Could not copy. Select the ${label.toLowerCase()} and copy it yourself.`);
            }
          }}
        >
          Copy<span className="sr-only"> the {label.toLowerCase()}{labelSuffix ? ` ${labelSuffix}` : ""}</span>
        </Button>
      </div>
    </div>
  );
}

// The secret, right after it was made: the only time it is ever shown.
export function SecretBox({ shown, say, onDone }: { shown: Shown; say: Say; onDone: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  const label = shown.secretLabel ?? "Secret";
  const word = label.toLowerCase();
  useEffect(() => ref.current?.focus(), [shown]);
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3 rounded-md border border-primary p-4">
      <h3 id={`${id}-title`} className="font-medium">{shown.title}</h3>
      {shown.address && <CopyField id={`${id}-address`} label={shown.addressLabel ?? "Address"} value={shown.address} say={say} />}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-secret`} className="text-sm font-medium">{label}</label>
        <div className="flex min-w-0 items-center gap-2">
          <input ref={ref} id={`${id}-secret`} readOnly value={shown.secret} aria-describedby={`${id}-once`} onFocus={(event) => event.currentTarget.select()}
            className="h-9 min-w-0 flex-1 rounded-md border border-input bg-muted px-3 font-mono text-sm" />
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(shown.secret);
                say(`Copied the ${word}.`);
              } catch {
                say(`Could not copy. Select the ${word} and copy it yourself.`);
              }
            }}
          >
            Copy<span className="sr-only"> the {word}</span>
          </Button>
        </div>
        <p id={`${id}-once`} className="text-sm font-medium">Copy it now: it will not be shown again.</p>
      </div>
      {/* C124: a real button, as strong as Copy beside it, so the box is closed on purpose */}
      <div>
        <Button type="button" variant="secondary" onClick={onDone}>
          <Check aria-hidden="true" />
          I have copied it
        </Button>
      </div>
    </section>
  );
}

function AddInbound({ clientId, presets, show }: { clientId: number; presets: { key: string; label: string }[]; show: (shown: Shown) => void }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("in-name") ?? "");
    const made = await submit(() =>
      createWebhookEndpoint({ client_id: clientId, direction: "in", name, preset: String(data.get("in-preset") ?? "generic"), lead_source: data.get("in-leads") === "on" }),
    );
    if (!made) return;
    form.reset();
    close();
    show({ title: `Added ${name.trim()}. Give the sender this address and secret.`, address: made.address, secret: made.secret });
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id="in-name" label="Name" autoComplete="off" maxLength={80} error={fieldErrors.name} hint="Like Website form" />
        <SelectField id="in-preset" label="Sender" defaultValue="generic" error={fieldErrors.preset}>
          {presets.map((preset) => <option key={preset.key} value={preset.key}>{preset.label}</option>)}
        </SelectField>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="in-leads" defaultChecked className={box} />
        These are leads (they start “New lead” workflows)
      </label>
      <FormError id="in-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>Create</Button>
      </div>
    </form>
  );
}

function ValueBoxes({ prefix, fields, checked, error }: { prefix: string; fields: readonly string[]; checked: string[]; error?: string }) {
  return (
    <fieldset aria-describedby={error ? `${prefix}fields-error` : undefined} className="flex min-w-0 flex-col gap-1.5">
      <legend className="text-sm font-medium">Values to send</legend>
      <p className="text-sm text-muted-foreground">Only the values ticked here may leave this workspace: a workflow step sends the values ticked both here and on the step.</p>
      <div className="grid gap-1 sm:grid-cols-2">
        {fields.map((field) => (
          <label key={field} className="flex min-h-6 items-center gap-2 text-sm">
            <input type="checkbox" name={`${prefix}fields`} value={field} defaultChecked={checked.includes(field)} className={box} />
            {OPTION_WORDS[field] ?? field}
          </label>
        ))}
      </div>
      <FormError id={`${prefix}fields-error`} message={error ?? null} />
    </fieldset>
  );
}

function AddOutbound({ clientId, fields, show }: { clientId: number; fields: readonly string[]; show: (shown: Shown) => void }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("out-name") ?? "");
    const made = await submit(() =>
      createWebhookEndpoint({
        client_id: clientId,
        direction: "out",
        name,
        url: String(data.get("out-url") ?? ""),
        field_list: data.getAll("out-fields").map(String),
      }),
    );
    if (!made) return;
    form.reset();
    close();
    show({ title: `Added ${name.trim()}. Give the receiving tool this secret so it can check each delivery came from here.`, address: null, secret: made.secret });
    router.refresh();
  }

  const listError = Object.entries(fieldErrors).find(([key]) => key.startsWith("field_list"))?.[1];
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id="out-name" label="Name" autoComplete="off" maxLength={80} error={fieldErrors.name} hint="Like Zapier" />
        <TextField id="out-url" label="Address" type="url" autoComplete="off" error={fieldErrors.url} hint="The https address the tool gives you" />
      </div>
      <ValueBoxes prefix="out-" fields={fields} checked={[]} error={listError} />
      <FormError id="out-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>Create</Button>
      </div>
    </form>
  );
}

function EndpointCard({ endpoint: e, admin, fields, say, show }: { endpoint: EndpointRow; admin: boolean; fields: readonly string[]; say: Say; show: (shown: Shown) => void }) {
  const router = useRouter();
  const titleId = useId();
  const [on, setOn] = useState<{ from: boolean; to: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const isOn = on && on.from === e.enabled ? on.to : e.enabled; // fresh server data wins once it arrives
  const kind = e.direction === "out" ? "Sends data" : e.leadSource ? "Receives leads" : "Receives data";

  async function toggle() {
    setBusy(true);
    const result = await updateWebhookEndpoint({ id: e.id, enabled: !isOn }).catch(() => ({ ok: false as const, error: OFFLINE }));
    setBusy(false);
    if (!result.ok) return say(`${e.name} is still ${isOn ? "on" : "off"}: ${result.error}`);
    setOn({ from: e.enabled, to: !isOn });
    say(`${e.name} is ${isOn ? "off" : "on"}.`);
    router.refresh();
  }

  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3 rounded-md border p-4">
      <h3 id={titleId} className="font-medium [overflow-wrap:anywhere]">{e.name}</h3>
      <dl className="grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-2 text-sm sm:grid-cols-[130px_minmax(0,1fr)]">
        <dt className="text-muted-foreground">Kind</dt>
        <dd>{kind}</dd>
        {e.direction === "in" ? (
          <>
            <dt className="text-muted-foreground">Address</dt>
            <dd className="min-w-0">
              {e.address ? (
                <CopyField id={`ep-${e.id}-address`} label="Address" labelSuffix={`of ${e.name}`} value={e.address} say={say} />
              ) : (
                "Not available: this app's web address is not set up yet."
              )}
            </dd>
          </>
        ) : (
          <>
            <dt className="text-muted-foreground">Sends to</dt>
            <dd className="[overflow-wrap:anywhere]">{e.host ?? "—"}</dd>
          </>
        )}
        {e.mappingProblem && (
          <>
            <dt className="text-muted-foreground">Field mapping</dt>
            <dd className="font-medium text-destructive">
              The saved mapping no longer reads ({e.mappingProblem}). Until it is saved again, leads use the usual names and no consent is recorded.
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Last delivery</dt>
        <dd>{e.lastDelivery}</dd>
        <dt className="text-muted-foreground">On or off</dt>
        <dd>{admin ? <Switch name={e.name} on={isOn} busy={busy} onClick={() => void toggle()} /> : isOn ? "On" : "Off"}</dd>
      </dl>
      {admin && (
        <div className="flex flex-col gap-2">
          <Collapsible flat title={`Edit ${e.name}`}>
            {e.direction === "in" ? <MappingForm endpoint={e} say={say} /> : <OutboundForm endpoint={e} fields={fields} say={say} />}
          </Collapsible>
          <Collapsible flat title={`New secret for ${e.name}`}>
            <RotateForm endpoint={e} show={show} />
          </Collapsible>
          <Collapsible flat title={`Delete ${e.name}`}>
            <DeleteForm endpoint={e} say={say} />
          </Collapsible>
        </div>
      )}
    </section>
  );
}

// An inbound endpoint: its name, whether its deliveries are leads, where each value is in the payload, the consent it records, and how
// its sender proves it is them. Tags, custom fields and a fixed source already in its mapping are kept as they are.
function MappingForm({ endpoint: e, say }: { endpoint: EndpointRow; say: Say }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [mode, setMode] = useState<AuthMode>(e.authMode);
  const p = `ep-${e.id}-`;
  const field = (name: string, errorKey = name) => ({ id: `${p}${name}`, error: fieldErrors[errorKey] ?? null });
  const { fields, consent } = e.mapping;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "").trim();
    // several paths, separated by commas, are tried in order (Google's EMAIL, then WORK_EMAIL)
    const pathsOf = (key: string) => {
      const list = text(key).split(",").map((part) => part.trim()).filter(Boolean);
      return list.length > 1 ? list : list[0];
    };
    const paths = Object.fromEntries((["first_name", "last_name", "full_name", "email", "phone"] as const).flatMap((key) => (pathsOf(key) ? [[key, pathsOf(key)]] : [])));
    const source = text("source") ? text("source") : typeof fields.source === "object" ? fields.source : undefined;
    const sms = text("consent_sms");
    const email = text("consent_email");
    const mapping = {
      fields: { ...paths, ...(source === undefined ? {} : { source }), ...(fields.tags ? { tags: fields.tags } : {}), ...(fields.custom ? { custom: fields.custom } : {}) },
      ...(sms || email || text("evidence_path")
        ? { consent: { ...(sms ? { sms } : {}), ...(email ? { email } : {}), ...(text("evidence_path") ? { evidence_path: text("evidence_path") } : {}) } }
        : {}),
    };
    const saved = await submit(() =>
      saveWebhookMapping({
        id: e.id,
        name: text("name"),
        mapping,
        id_path: text("id_path"),
        auth_mode: mode,
        header_name: text("header_name"),
        payload_key_path: text("payload_key_path"),
        lead_source: data.get(`${p}leads`) === "on",
      }),
    );
    if (!saved) return;
    close();
    say(`Saved ${text("name")}.`);
    router.refresh();
  }

  // "Map at least a first name, last name, email or phone" belongs to the paths as a group: said in their fieldset, each path marked with it
  const groupError = fieldErrors["mapping.fields"] ?? null;
  const pathField = (key: string) => ({ ...field(key, `mapping.fields.${key}`), errorId: groupError ? `${p}paths-error` : undefined });
  const path = (key: "first_name" | "last_name" | "full_name" | "email" | "phone", label: string) => (
    <TextField label={label} autoComplete="off" {...pathField(key)} defaultValue={[fields[key] ?? []].flat().join(", ")} />
  );
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Name" autoComplete="off" maxLength={80} {...field("name")} defaultValue={e.name} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name={`${p}leads`} defaultChecked={e.leadSource} className={box} />
        These are leads (they start “New lead” workflows)
      </label>
      <fieldset aria-describedby={groupError ? `${p}paths-error` : undefined} className="flex min-w-0 flex-col gap-3">
        <legend className="text-sm font-medium">Where each value is</legend>
        <FormError id={`${p}paths-error`} message={groupError} />
        <p className="text-sm text-muted-foreground">The name of the value in what the sender posts, like email or contact.email. Several, separated by commas, are tried in order, so a path with a comma in it cannot be entered here. Leave one empty to skip it.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {path("first_name", "First name")}
          {path("last_name", "Last name")}
          {path("full_name", "Full name (used when there is no first or last name)")}
          {path("email", "Email")}
          {path("phone", "Phone")}
          <TextField label="Source" autoComplete="off" {...pathField("source")} defaultValue={typeof fields.source === "string" ? fields.source : ""} />
        </div>
      </fieldset>
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="text-sm font-medium">Consent</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Text consent" {...field("consent_sms", "mapping.consent.sms")} defaultValue={consent?.sms ?? ""}>
            {PURPOSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </SelectField>
          <SelectField label="Email consent" {...field("consent_email", "mapping.consent.email")} defaultValue={consent?.email ?? ""}>
            {PURPOSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </SelectField>
        </div>
        <TextField
          label="Consent field"
          autoComplete="off"
          {...field("evidence_path", "mapping.consent.evidence_path")}
          defaultValue={consent?.evidence_path ?? ""}
          hint="The value that shows they ticked the box. Needed for marketing consent. Consent counts only when it says yes, true, on, 1, checked, agree or agreed."
        />
      </fieldset>
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="text-sm font-medium">Sender check</legend>
        <SelectField label="How the sender proves it is them" {...field("auth_mode")} value={mode} onChange={(event) => setMode(event.target.value as AuthMode)}>
          {(Object.keys(AUTH_WORDS) as AuthMode[]).map((key) => <option key={key} value={key}>{AUTH_WORDS[key]}</option>)}
        </SelectField>
        {mode === "header_key" && <TextField label="Header name" autoComplete="off" {...field("header_name")} defaultValue={e.headerName ?? ""} hint="Like X-Api-Key" />}
        {mode === "payload_key" && <TextField label="Where the secret is in the payload" autoComplete="off" {...field("payload_key_path")} defaultValue={e.payloadKeyPath ?? ""} />}
        <TextField
          label="Where the sender's own id is (optional)"
          autoComplete="off"
          {...field("id_path")}
          defaultValue={e.idPath ?? ""}
          hint="So a lead sent twice is counted once. Signed senders already send one."
        />
      </fieldset>
      <FormError id={`${p}error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>Save changes</Button>
      </div>
    </form>
  );
}

function OutboundForm({ endpoint: e, fields, say }: { endpoint: EndpointRow; fields: readonly string[]; say: Say }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const p = `ep-${e.id}-`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get(`${p}name`) ?? "");
    const saved = await submit(() =>
      updateWebhookEndpoint({ id: e.id, name, url: String(data.get(`${p}url`) ?? ""), field_list: data.getAll(`${p}fields`).map(String) }),
    );
    if (!saved) return;
    close();
    say(`Saved ${name.trim()}.`);
    router.refresh();
  }

  const listError = Object.entries(fieldErrors).find(([key]) => key.startsWith("field_list"))?.[1];
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id={`${p}name`} label="Name" autoComplete="off" maxLength={80} error={fieldErrors.name} defaultValue={e.name} />
        <TextField id={`${p}url`} label="Address" type="url" autoComplete="off" error={fieldErrors.url} defaultValue={e.url ?? ""} />
      </div>
      <ValueBoxes prefix={p} fields={fields} checked={e.fieldList} error={listError} />
      <FormError id={`${p}error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>Save changes</Button>
      </div>
    </form>
  );
}

function RotateForm({ endpoint: e, show }: { endpoint: EndpointRow; show: (shown: Shown) => void }) {
  const close = useCloseCollapsible();
  const { busy, error, submit } = useSubmit();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const made = await submit(() => rotateWebhookSecret({ id: e.id }));
    if (!made) return;
    close();
    show({ title: `New secret for ${e.name}.`, address: e.address, secret: made.secret });
  }
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
      <p className="text-sm">The old secret stops working at once: {e.direction === "in" ? "a sender still using it is refused" : "the receiving tool must be given the new one"}.</p>
      <div>
        <Button type="submit" variant="outline" disabled={busy}>Make a new secret</Button>
      </div>
      <FormError id={`ep-${e.id}-rotate-error`} message={error} />
    </form>
  );
}

function DeleteForm({ endpoint: e, say }: { endpoint: EndpointRow; say: Say }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(await submit(() => deleteWebhookEndpoint({ id: e.id })))) return;
    say(`Deleted ${e.name}.`);
    focusList(); // the card, and the button that had focus, are gone
    router.refresh();
  }
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
      <p className="text-sm">
        {e.direction === "in" ? "Anything still posting to its address gets “Not found”." : "Workflow steps that send to it stop with a reason in their run log."} Its secret is deleted too.
      </p>
      <div>
        <Button type="submit" variant="outline" disabled={busy}>Delete webhook</Button>
      </div>
      <FormError id={`ep-${e.id}-delete-error`} message={error} />
    </form>
  );
}
