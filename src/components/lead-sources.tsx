"use client";

import { ChevronDown, CircleAlert, CircleCheck, Clock } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { CopyField, type Say, SecretBox, type Shown } from "@/components/webhook-endpoints";
import { createWebhookEndpoint, rotateWebhookSecret } from "@/lib/actions/connections";

// "Bring in leads from other tools" on a client's Connections page (Tasks 45, 47): one row per tool, each opening its setup in plain words —
// the steps in that tool, the address and the key (each with Copy), the header name, the sample lead, and whether the last post came
// through. "Make the address and key" makes an inbound endpoint with the tool's preset; the key is shown once, then only a new one can be
// made. The endpoint is an ordinary inbound webhook, so its mapping, switch and delete stay under Webhooks.

export type LeadSourceRow = {
  key: string; // the preset
  endpoint: { id: number; address: string | null; enabled: boolean } | null;
  status: { tone: "wait" | "ok" | "bad"; chip: string; title: string; text: string | null } | null;
  headerName: string | null; // where the key goes: a header (Zapier, Make, n8n) or, when null, the payload (Google Ads)
  sample: string; // the preset's sample lead, as JSON
};

// between: what happens to leads sent between making a new key and pasting it in (M6)
type Tool = { title: string; into: string; does: string; note: string; where: string; steps: ReactNode[]; waiting: string; keyLabel: string; addressLabel: string; between: string };
const b = (text: string) => <strong className="font-semibold">{text}</strong>;
const code = (text: string) => <code className="rounded bg-muted px-1 font-mono text-[0.8125rem]">{text}</code>;
// the names a tool sends, as code so they are copied exactly (M4); message only lands in a custom field keyed message (deviation 5)
const names = (
  <>
    {code("first_name")}, {code("last_name")}, {code("email")}, {code("phone")} and {code("source")} (add {code("message")} too if you have a contact
    field named message)
  </>
);
// a tool's own test sends a real record (M5)
const realLead = (
  <>
    It sends a real lead: it becomes a contact and starts your New lead workflows. To try it without that, add {code("test")} with the value{" "}
    {code("true")}.
  </>
);
const TOOL_BETWEEN = "Leads sent with the old key in between are refused.";
// how long an open card keeps checking for the test lead on its own (I4)
const CHECK_EVERY_MS = 5_000;
const CHECK_FOR_MS = 10 * 60_000;

const TOOLS: Readonly<Record<string, Tool>> = {
  zapier: {
    title: "Zapier",
    into: "your Zap",
    does: "Send leads from any of Zapier's apps: forms, ads, spreadsheets.",
    note: "Webhooks by Zapier needs a paid Zapier plan. Zapier bills you for it, not Trifecta.",
    where: "In Zapier",
    steps: [
      <>Add an action step: {b("Webhooks by Zapier")}, event {b("POST")}.</>,
      <>Paste the address into {b("URL")} and set {b("Payload Type")} to {b("JSON")}.</>,
      <>Under {b("Data")}, add {names}, and map each to your form&apos;s answer.</>,
      <>Under {b("Headers")}, add {code("x-trifecta-key")} with your key as its value. Never put the key in the address.</>,
      <>Press {b("Test step")}. {realLead} The status below changes within a few seconds.</>,
    ],
    waiting: "Press “Test step” in Zapier.",
    keyLabel: "Key",
    addressLabel: "Address",
    between: TOOL_BETWEEN,
  },
  make: {
    title: "Make",
    into: "your scenario",
    does: "Send leads from a Make scenario with its HTTP module.",
    note: "Make bills you for its own plan, not Trifecta.",
    where: "In Make",
    steps: [
      <>Add the module {b("HTTP")}, then {b("Make a request")}. Paste the address into {b("URL")} and choose {b("POST")}.</>,
      <>Under {b("Headers")}, add {code("x-trifecta-key")} with your key as its value.</>,
      <>Set {b("Body content type")} to {b("application/json")} and send {names}.</>,
      <>
        In the scenario settings, turn on {b("Store incomplete executions")}, then add a {b("Break")} error handler to the HTTP module. Make
        switches a webhook-started scenario off at its first error; this keeps a refused post to try again instead.
      </>,
      <>Press {b("Run once")}. {realLead} The status below changes within a few seconds.</>,
    ],
    waiting: "Press “Run once” in Make.",
    keyLabel: "Key",
    addressLabel: "Address",
    between: TOOL_BETWEEN,
  },
  n8n: {
    title: "n8n",
    into: "your n8n workflow",
    does: "Send leads from an n8n workflow with its HTTP Request node.",
    note: "Trifecta does not run n8n for you; your n8n plan or server does.",
    where: "In n8n",
    steps: [
      <>Add an {b("HTTP Request")} node. Choose {b("POST")} and paste the address into {b("URL")}.</>,
      <>Turn on {b("Send Headers")}: name {code("x-trifecta-key")}, value your key.</>,
      <>Turn on {b("Send Body")} as {b("JSON")} with {names}.</>,
      <>Press {b("Execute step")}. {realLead} The status below changes within a few seconds.</>,
    ],
    waiting: "Press “Execute step” in n8n.",
    keyLabel: "Key",
    addressLabel: "Address",
    between: TOOL_BETWEEN,
  },
  google_ads: {
    title: "Google Ads lead forms",
    into: "your lead form",
    does: "Leads from your Google Ads lead forms arrive within a minute.",
    note: "A test lead is saved with the tag test_lead and starts no workflow. Real leads get the source “Google Ads” and start your New lead workflows. Google sends the name, email and phone the form asked for; a lead sent twice is saved once.",
    where: "In Google Ads",
    steps: [
      <>Open the campaign&apos;s {b("lead form")} and find its {b("webhook integration")}, under lead delivery.</>,
      <>Paste the {b("Webhook URL")} and the {b("Key")} from here. The key goes in the form&apos;s Key field, never in the address.</>,
      <>Press {b("Send test data")}, then save the form. The status below changes within a few seconds.</>,
    ],
    waiting: "Press “Send test data” in Google Ads.",
    keyLabel: "Key",
    addressLabel: "Webhook URL",
    between: "Leads sent with the old key in between are refused, and Google does not send them again.",
  },
};

const CHIP_TONE: Record<"wait" | "ok" | "bad", ChipTone> = { wait: "warning", ok: "success", bad: "danger" };
const STATUS_STYLE = { wait: "bg-warning-soft text-warning", ok: "bg-success-soft text-success", bad: "bg-destructive-soft text-destructive" } as const;
const STATUS_ICON = { wait: Clock, ok: CircleCheck, bad: CircleAlert } as const;

export function LeadSources({ sources, admin, clientId }: { sources: LeadSourceRow[]; admin: boolean; clientId: number }) {
  const [notice, setNotice] = useState("");
  const say: Say = (message) => {
    setNotice("");
    setTimeout(() => setNotice(message), 50); // cleared first, so the same words twice are announced twice
  };
  return (
    <section aria-labelledby="lead-sources-title" className="card flex min-w-0 flex-col gap-2 p-5">
      <h2 id="lead-sources-title" className="section-title">Bring in leads from other tools</h2>
      <p className="meta max-w-prose">
        Each tool gets its own address and key. A lead it sends becomes a contact and starts your New lead workflows. Texts go out only to leads
        who agreed to them.
      </p>
      <p role="status" className="min-h-5 text-sm">{notice}</p>
      <ul className="flex flex-col border-t">
        {sources.filter((s) => Object.hasOwn(TOOLS, s.key)).map((source) => (
          <Source key={source.key} source={source} tool={TOOLS[source.key]!} admin={admin} clientId={clientId} say={say} />
        ))}
      </ul>
    </section>
  );
}

function Source({ source: s, tool, admin, clientId, say }: { source: LeadSourceRow; tool: Tool; admin: boolean; clientId: number; say: Say }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const id = useId();
  const e = s.endpoint;
  const chip = !e ? { tone: "neutral" as ChipTone, words: "Not set up" } : !e.enabled ? { tone: "neutral" as ChipTone, words: "Switched off" } : { tone: CHIP_TONE[s.status!.tone], words: s.status!.chip };
  const show = (secret: string, title: string) => setShown({ title, address: e?.address ?? null, secret, addressLabel: tool.addressLabel, secretLabel: tool.keyLabel });

  return (
    <li className="flex min-w-0 flex-col border-b">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <div className="min-w-0">
          <h3 id={`${id}-name`} className="text-[0.9375rem] leading-5 font-semibold">{tool.title}</h3>
          <p className="meta">{tool.does}</p>
        </div>
        <Chip tone={chip.tone} dot className="col-start-1 row-start-2 justify-self-start sm:col-start-2 sm:row-start-1">{chip.words}</Chip>
        <Button
          type="button"
          variant="outline"
          className="col-start-2 row-span-2 row-start-1 self-start sm:col-start-3 sm:row-span-1 sm:self-center"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          aria-describedby={`${id}-name`}
          onClick={() => setOpen(!open)}
        >
          {open ? "Hide setup" : e ? "Show setup" : "Set up"}
          <ChevronDown aria-hidden="true" className={`size-4 transition-transform motion-reduce:transition-none${open ? " rotate-180" : ""}`} />
        </Button>
      </div>
      <div id={`${id}-body`} hidden={!open} className="flex min-w-0 flex-col gap-4 pb-5">
        {shown && <SecretBox shown={shown} say={say} onDone={() => setShown(null)} />}
        <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
          <div className="min-w-0">
            <h4 className="mb-2 text-sm font-semibold">{tool.where}</h4>
            <ol className="mb-3 flex max-w-prose list-decimal flex-col gap-2 pl-5 text-sm marker:text-muted-foreground">
              {tool.steps.map((step, i) => <li key={i} className="pl-1">{step}</li>)}
            </ol>
            <p className="meta">{tool.note}</p>
          </div>
          <div className="flex min-w-0 flex-col gap-3.5 rounded-lg border bg-surface-2 p-4">
            {e ? (
              <>
                {shown ? null : e.address ? (
                  <CopyField id={`${id}-address`} label={tool.addressLabel} labelSuffix={`for ${tool.title}`} value={e.address} say={say} />
                ) : (
                  <p className="text-sm">The address is not available: this app&apos;s web address is not set up yet.</p>
                )}
                {s.headerName && <CopyField id={`${id}-header`} label="Header name" labelSuffix={`for ${tool.title}`} value={s.headerName} say={say} />}
                <div className="flex flex-col gap-1.5 text-sm">
                  <span className="font-medium">{tool.keyLabel}</span>
                  <p>Shown once, when it was made. {admin ? "Lost it? Make a new one below and paste it in again." : "Lost it? An owner or admin can make a new one."}</p>
                  {admin && (
                    <Collapsible flat title={`Make a new ${tool.keyLabel.toLowerCase()}`} label={`Make a new ${tool.keyLabel.toLowerCase()} for ${tool.title}`}>
                      <NewKey endpointId={e.id} tool={tool} onMade={(secret) => show(secret, `New ${tool.keyLabel.toLowerCase()} for ${tool.title}.`)} />
                    </Collapsible>
                  )}
                </div>
              </>
            ) : admin ? (
              <MakeEndpoint clientId={clientId} preset={s.key} tool={tool} onMade={(made) => setShown({ title: `${tool.title} is set up. Copy these into ${tool.into} now.`, address: made.address, secret: made.secret, addressLabel: tool.addressLabel, secretLabel: tool.keyLabel })} />
            ) : (
              <p className="text-sm">Not set up yet. An owner or admin makes the address and key here.</p>
            )}
            <Sample json={s.sample} say={say} />
          </div>
        </div>
        {e && s.status && <Status status={s.status} waiting={tool.waiting} watching={open && e.enabled} />}
      </div>
    </li>
  );
}

// The last post, in words. While the card is open and no lead has come through, it checks again every 5 s for up to 10 minutes (the page's
// data is fetched again; a key on screen stays), and "Check again" starts another 10 minutes (I4). A live region, so the change is heard.
function Status({ status, waiting, watching }: { status: NonNullable<LeadSourceRow["status"]>; waiting: string; watching: boolean }) {
  const router = useRouter();
  const [round, setRound] = useState(0); // "Check again" starts a new round of checks
  const checking = watching && status.tone !== "ok";
  useEffect(() => {
    if (!checking) return;
    const start = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - start > CHECK_FOR_MS) clearInterval(timer);
      else router.refresh();
    }, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [checking, round, router]);
  const Icon = STATUS_ICON[status.tone];
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md px-3 py-2.5 text-sm ${STATUS_STYLE[status.tone]}`}>
      <p role="status" className="flex min-w-0 flex-1 items-start gap-2">
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="text-foreground">
          <strong className="font-semibold">{status.title}</strong> {status.text ?? waiting}
        </span>
      </p>
      {status.tone !== "ok" && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setRound(round + 1);
            router.refresh();
          }}
        >
          Check again
        </Button>
      )}
    </div>
  );
}

function Sample({ json, say }: { json: string; say: Say }) {
  return (
    <details className="group">
      <summary className="inline-flex min-h-6 cursor-pointer list-none items-center gap-1.5 rounded-sm text-sm font-medium [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" className="size-4 -rotate-90 transition-transform group-open:rotate-0 motion-reduce:transition-none" />
        Sample lead
      </summary>
      <pre className="my-2 overflow-x-auto rounded-md border bg-card p-3 font-mono text-xs leading-[1.125rem]"><code>{json}</code></pre>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(json);
            say("Copied the sample lead.");
          } catch {
            say("Could not copy. Select the sample lead and copy it yourself.");
          }
        }}
      >
        Copy<span className="sr-only"> the sample lead</span>
      </Button>
    </details>
  );
}

function MakeEndpoint({ clientId, preset, tool, onMade }: { clientId: number; preset: string; tool: Tool; onMade: (made: { address: string | null; secret: string }) => void }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const made = await submit(() => createWebhookEndpoint({ client_id: clientId, direction: "in", name: `${tool.title} leads`, preset, lead_source: true }));
    if (!made) return;
    onMade(made);
    router.refresh();
  }
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
      <p className="text-sm">Make the address and key {tool.title} sends leads to. The key is shown once.</p>
      <div>
        <Button type="submit" disabled={busy}>Make the address and key</Button>
      </div>
      <FormError id={`make-${preset}-error`} message={error} />
    </form>
  );
}

function NewKey({ endpointId, tool, onMade }: { endpointId: number; tool: Tool; onMade: (secret: string) => void }) {
  const close = useCloseCollapsible();
  const { busy, error, submit } = useSubmit();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const made = await submit(() => rotateWebhookSecret({ id: endpointId }));
    if (!made) return;
    close();
    onMade(made.secret);
  }
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
      <p className="text-sm">The old {tool.keyLabel.toLowerCase()} stops working at once: paste the new one into {tool.title} straight after. {tool.between}</p>
      <div>
        <Button type="submit" variant="outline" disabled={busy}>Make a new {tool.keyLabel.toLowerCase()}</Button>
      </div>
      <FormError id={`key-${endpointId}-error`} message={error} />
    </form>
  );
}
