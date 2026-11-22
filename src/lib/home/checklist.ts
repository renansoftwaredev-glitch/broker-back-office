// "Getting started" (Task 96d, direction §3.2): the steps that get a client, and the agency, ready to run on their own. Every step is derived
// from data the app already keeps, so nothing new is stored except "Hide for now" (a cookie per client, holding the user who hid it).
// Pure and client-safe: the Home page reads the facts, this says what they mean.

export type ChecklistStep<K extends string = string> = {
  key: K;
  title: string;
  sentence: string;
  time: string;
  done: boolean;
  action: { label: string; href: string };
};
export type Checklist<K extends string = string> = { steps: ChecklistStep<K>[]; done: number; current: K | null; complete: boolean };

function finish<K extends string>(steps: ChecklistStep<K>[]): Checklist<K> {
  const done = steps.filter((s) => s.done).length;
  return { steps, done, current: steps.find((s) => !s.done)?.key ?? null, complete: done === steps.length };
}

/** What Home needs to know about the client. `business`: its first location has a phone and an address; `texting` and `email`: the sender
 *  works (the workflow engine's own readiness); `leadWorkflow`: the pack's lead workflow when the client has it; `ghlOnly`: texts go
 *  through GoHighLevel only (credit repair, which is never offered Twilio; Ruling EN962: funding is). */
export type ClientFacts = {
  business: boolean;
  contacts: number;
  texting: boolean;
  email: boolean;
  workflowOn: boolean;
  leadWorkflow: { id: number; name: string } | null;
  ghlOnly: boolean;
};

export type ClientStepKey = "business" | "contacts" | "texting" | "email" | "workflow";

export function clientChecklist(clientId: number, facts: ClientFacts): Checklist<ClientStepKey> {
  const base = `/clients/${clientId}`;
  const contacts = `${facts.contacts.toLocaleString("en-US")} contact${facts.contacts === 1 ? "" : "s"} so far.`;
  return finish<ClientStepKey>([
    {
      key: "business",
      title: "Add your business details",
      sentence: "Your phone number and address. Messages and invoices use them.",
      time: "About 2 minutes",
      done: facts.business,
      action: { label: "Add details", href: `${base}/settings/locations` },
    },
    {
      key: "contacts",
      title: "Bring in your contacts",
      sentence: facts.contacts > 0 ? contacts : "Import them from a spreadsheet, or add people one at a time.",
      time: "About 5 minutes",
      done: facts.contacts > 0,
      action: { label: "Import contacts", href: `${base}/contacts/import` },
    },
    {
      key: "texting",
      title: "Set up texting",
      sentence: `${facts.ghlOnly ? "Connect texting through GoHighLevel." : "Connect a Twilio account or texting through GoHighLevel."} Until then, texts go out as emails.`,
      time: "About 10 minutes, then carrier approval",
      done: facts.texting,
      action: { label: "Set up texting", href: `${base}/settings/connections` },
    },
    {
      key: "email",
      title: "Choose who emails come from",
      sentence: "Connect your Google account or another email service so emails come from your business.", // UI-1: no vendor named
      time: "About 5 minutes",
      done: facts.email,
      action: { label: "Choose a sender", href: `${base}/settings/connections` },
    },
    {
      key: "workflow",
      title: "Switch on your first workflow",
      sentence: "A ready-made workflow follows up with your leads on its own. Nothing runs until you switch it on.",
      time: "About 2 minutes",
      done: facts.workflowOn,
      action: facts.leadWorkflow
        ? { label: `Open ${facts.leadWorkflow.name}`, href: `${base}/workflows/${facts.leadWorkflow.id}` }
        : { label: "Choose a workflow", href: `${base}/workflows/new` },
    },
  ]);
}

/** The cookie that holds "Hide for now" for one client. */
export const gettingStartedCookie = (clientId: number) => `getting-started-${clientId}`;
/** Hidden only for the user who hid it: another person on the same browser still sees the card. */
export const isHidden = (cookie: string | undefined, userId: string) => cookie !== undefined && cookie === userId;

/** What HQ needs to know about the agency (owners and admins). `alerts`: a client is chosen to send the agency's alert emails. */
export type AgencyFacts = { offer: boolean; team: number; clients: number; firstClientId: number | null; alerts: boolean };
export type AgencyStepKey = "offer" | "team" | "client" | "alerts";

export function agencyChecklist(facts: AgencyFacts): Checklist<AgencyStepKey> {
  return finish<AgencyStepKey>([
    {
      key: "offer",
      title: "Save your plans and prices",
      sentence: "Proposals with options use them. Until then the launch prices are shown.",
      time: "About 10 minutes",
      done: facts.offer,
      action: { label: "Open plans and prices", href: "/agency/offer" },
    },
    {
      key: "team",
      title: "Invite your team",
      sentence: "Add the people who work your clients, as admins or staff.",
      time: "About 2 minutes each",
      done: facts.team > 1,
      action: { label: "Invite someone", href: "/agency/team" },
    },
    {
      key: "client",
      title: "Create your first client",
      sentence: "Each client gets the ready-made pipelines, fields and workflows of its industry.",
      time: "About 5 minutes",
      done: facts.clients > 0,
      action: { label: "New client", href: "/clients/new" },
    },
    {
      key: "alerts",
      title: "Choose where agency alerts come from",
      sentence: "When a workflow needs a person, owners and admins get one email a day. It goes out from a client's connected email.",
      time: "About 2 minutes",
      done: facts.alerts,
      action: facts.firstClientId === null ? { label: "Open clients", href: "/clients" } : { label: "Choose the email", href: `/clients/${facts.firstClientId}/settings/connections` },
    },
  ]);
}
