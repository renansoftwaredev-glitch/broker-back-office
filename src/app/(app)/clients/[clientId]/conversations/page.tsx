import { MessageSquareText } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { AppLink } from "@/components/app-link";
import { BookButton, type BookContext } from "@/components/calendars/book-dialog";
import { DetailsPane, InboxDetails } from "@/components/conversations/details";
import { InboxList } from "@/components/conversations/inbox-list";
import type { ComposerProps } from "@/components/conversations/composer";
import { ConversationThread } from "@/components/conversations/thread";
import { NotInPlan } from "@/components/not-in-plan";
import { OwnerForm } from "@/components/owner-form";
import { PageHeader } from "@/components/page-header";
import { Chip } from "@/components/ui/chip";
import { type AiFacts, aiConfigured } from "@/lib/ai/step";
import { aiOff, isStatusOnly } from "@/lib/automation/content";
import { callReadiness } from "@/lib/calls/ready";
import { getOwnAgencyClient } from "@/lib/clients/own-agency";
import { sendingReady } from "@/lib/automation/needs";
import { contactName, formatPhone } from "@/lib/contacts/phone";
import { COMPOSE_WORDS } from "@/lib/conversations/compose";
import { readComposer, readCounts, readInbox, readThread, type Thread } from "@/lib/conversations/inbox";
import { replyBlocked, suggestionProof } from "@/lib/conversations/suggest";
import { EMPTY_WORDS, inboxHref, INTRO, readFilters } from "@/lib/conversations/words";
import { canManageBilling, getClient, getDemoClient, getMemberRoles, getUserId, one, param, parseId, row } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { getBookingCalendars } from "@/lib/data/calendar-board";
import { formatDateTime, humanize } from "@/lib/format";
import { positiveInt } from "@/lib/ids";
import { moduleOn } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { scopedDb } from "@/lib/sync/scoped-db";

export const metadata = { title: "Conversations" };

// The Conversations inbox (Task R4a-1, r4-conversations-spec.md "R4a"; GHL-PARITY §E): one thread per contact across texts, emails and
// calls. From 1280 px three panes (the list, the thread, the contact); from 768 px the list and the thread, the contact behind Details; on
// a phone the list fills the screen and a conversation opens on its own with a back link. The open conversation is the address (?c=<id>),
// so a link opens it; the tabs and chips are in the address too, never the search text. Every read is the member's own (row-level security
// and invoker functions). The inbox is a core module (Ruling EN260): every client has it, plan or no plan; the module check stays, as on
// every gated page.
export default async function ConversationsPage({ params, searchParams }: PageProps<"/clients/[clientId]/conversations">) {
  const client = await getClient(parseId((await params).clientId));
  if (!(await moduleOn(client.id, "inbox"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const query = await searchParams;
  const filters = readFilters(query);
  const selected = positiveInt(param(query.c));
  const base = `/clients/${client.id}/conversations`;
  const supabase = await createServerSupabase();
  const now = new Date();
  const [list, counts, thread, team, roles, sending, userId, callReady, aiReplies, bookingCalendars, typedDemo] = await Promise.all([
    readInbox(supabase, client.id, filters, { timeZone: client.timezone, now }),
    readCounts(supabase, client.id),
    selected ? readThread(supabase, client.id, selected) : null,
    getClientTeam(client.id),
    getMemberRoles(),
    supabase
      .from("clients")
      .select("messaging_settings(email_provider, sms_provider), connections(provider, status, scopes), agencies!clients_agency_id_fkey(is_demo)")
      .eq("id", client.id)
      .single(),
    getUserId(),
    selected ? callReadiness(supabase, client.id) : null, // the Call button (Task R4b-1)
    supabase.from("client_ai_replies").select("auto_pilot").eq("client_id", client.id).maybeSingle(), // Auto-pilot's pause note and menu (Task R4c-2)
    selected ? getBookingCalendars(client.id) : [], // Book appointment in the contact pane (Task R5a-3)
    getDemoClient(client.id), // DS-9 fix round 1 (EN846 I1): a typed demo client's thread calls and sends nothing; the reason in its place
  ]);
  // texting set up and connected, as the Workflows list reads it (sendingReady): otherwise the inbox says so, with the way to connect it
  const setup = row(sending, "load the texting setup");
  const settings = one(setup?.messaging_settings);
  const demo = one(setup?.agencies)?.is_demo === true;
  const ready = sendingReady(settings ? { email_provider: settings.email_provider, sms_provider: settings.sms_provider } : null, setup?.connections ?? []);
  const texting = ready.sms;
  const admin = canManageBilling(roles, client.agency_id);
  const teamOptions = team.map((m) => ({ userId: m.userId, email: m.email }));
  const listHref = inboxHref(base, filters, {});
  // the composer's own reads (Task R4a-2), for the open conversation only; texting is on when the notice above is not shown
  // fix round 1 (review m1): the button's check beside the composer's reads, not after them
  // Ruling EN970 (F2-P): a funding client of Trifecta's own agency has it too
  const aiExcluded = async () => demo || aiOff(client.pack_key, client.pack_key === "funding" && (await getOwnAgencyClient(client.id)));
  const [composerData, suggest] = thread
    ? await Promise.all([readComposer(supabase, client.id, thread.contact.id, settings?.email_provider ?? null, userId), aiExcluded().then((excluded) => suggestOn(client.id, excluded))])
    : [null, false];
  const composer = thread
    ? composerProps(thread, composerData!, {
        userId,
        timeZone: client.timezone,
        // Ruling EN283 (fix round 2): a demo agency's sends are recorded "Demo: not sent" and never sent, so it texts and emails as if
        // connected; the notices above still say what is not connected, and every gate still runs
        texting: texting || demo,
        emailing: ready.email || demo, // fix round 1, M5: Email is off, with why, when no email account is connected
        demo,
        statusOnly: isStatusOnly(client.pack_key),
        funding: client.pack_key === "funding",
        business: client.name,
        team: teamOptions.filter((m) => m.userId !== userId), // a note mentions others (Task R4a-3)
        suggest,
      })
    : null;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* on a phone an open conversation has the screen to itself: its own back link says where it sits */}
      <PageHeader title="Conversations" intro={INTRO} className={cn(selected && "max-md:hidden")} />
      {!texting && (
        <p data-slot="texting-notice" className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-sm", selected && "max-md:hidden")}>
          <span className="font-medium">{EMPTY_WORDS.texting.title}.</span>
          <span className="text-muted-foreground">{EMPTY_WORDS.texting.text}</span>
          {admin ? <AppLink href={`/clients/${client.id}/settings/connections`}>Open Settings, Connections</AppLink> : <span className="text-muted-foreground">An owner or admin can connect it.</span>}
        </p>
      )}
      <InboxDetails>
        <div
          className={cn(
            "card relative grid min-w-0 grid-cols-[minmax(0,1fr)] overflow-hidden",
            "md:h-[calc(100dvh-15rem)] md:min-h-[32rem] md:grid-cols-[18rem_minmax(0,1fr)] lg:grid-cols-[21rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)_19rem]",
          )}
        >
          <section aria-label="Conversations list" className={cn("flex min-h-0 min-w-0 flex-col", selected && "max-md:hidden")}>
            <InboxList
              clientId={client.id}
              base={base}
              filters={filters}
              rows={list.rows}
              more={list.more}
              counts={counts}
              selected={selected}
              tags={client.tag_options}
              team={teamOptions}
              drawnAt={new Date(now.getTime() - 5_000).toISOString()} // 5 s [A] early: the app's and the database's clocks may differ a little
            />
          </section>
          <section aria-labelledby={thread ? "thread-name" : undefined} aria-label={thread ? undefined : "Conversation"} className={cn("flex min-h-0 min-w-0 flex-col md:overflow-y-auto md:border-l", !selected && "max-md:hidden")}>
            {thread ? (
              // keyed by conversation: nothing (the Star, a message, the reply form) carries over to the next one (review M3)
              <ConversationThread
                key={thread.conversation.id}
                clientId={client.id}
                userId={userId}
                timeZone={client.timezone}
                now={now}
                thread={thread}
                team={teamOptions}
                listHref={listHref}
                composer={composer!}
                calling={{ ready: callReady!, admin }}
                autoPilot={row(aiReplies, "load AI replies")?.auto_pilot === true}
                typedDemo={typedDemo}
              />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
                {selected && (
                  <Link href={listHref} className="inline-flex min-h-6 items-center text-sm text-muted-foreground underline underline-offset-4 md:hidden">
                    Back to Conversations
                  </Link>
                )}
                <span aria-hidden="true" className="flex size-9 items-center justify-center rounded-md bg-muted text-muted-foreground">
                  <MessageSquareText className="size-5" />
                </span>
                <p className="font-medium">{selected ? "This conversation was not found" : "Choose a conversation"}</p>
                <p className="meta max-w-xs">{selected ? "It may have been removed with its contact. Choose another from the list." : "Its texts, emails and calls show here, with a reply box under them."}</p>
              </div>
            )}
          </section>
          {thread && (
            <DetailsPane label={`About ${contactName(thread.contact)}`}>
              <ContactPane
                key={thread.conversation.id}
                clientId={client.id}
                thread={thread}
                team={teamOptions}
                timeZone={client.timezone}
                now={now}
                book={{ ctx: { clientId: client.id, timeZone: client.timezone, business: client.name, calendars: bookingCalendars, contact: { id: thread.contact.id, name: contactName(thread.contact) }, demo: typedDemo }, admin }}
              />
            </DetailsPane>
          )}
        </div>
      </InboxDetails>
    </div>
  );
}

// What the composer starts from (Task R4a-2): the last channel (a call counts as a text), why a channel is off, the number this contact last
// texted with, "Re: <last subject>" on a reply.
function composerProps(
  thread: Thread,
  data: Awaited<ReturnType<typeof readComposer>>,
  { userId, timeZone, texting, emailing, statusOnly, funding, business, demo, team, suggest }: {
    userId: string;
    timeZone: string;
    texting: boolean;
    emailing: boolean;
    statusOnly: boolean;
    funding: boolean;
    business: string;
    demo: boolean;
    team: ComposerProps["team"];
    suggest: boolean;
  },
): ComposerProps {
  const { contact, conversation, messages, suggestion } = thread;
  const sms = !contact.phone
    ? COMPOSE_WORDS.noPhone
    : !texting
      ? COMPOSE_WORDS.textingOff
      : data.stopped
        ? COMPOSE_WORDS.textsStopped
        : data.dnd.includes("sms")
          ? COMPOSE_WORDS.textsDnd
          : null;
  const email = !contact.email ? COMPOSE_WORDS.noEmail : !emailing ? COMPOSE_WORDS.emailingOff : data.dnd.includes("email") ? COMPOSE_WORDS.emailDnd : null;
  // the gate's first-text rule (EN189): no text to this contact went yet (sent, delivered or demo); the thread holds the newest 200
  const first = !messages.some((m) => m.channel === "sms" && m.direction === "out" && ["sent", "delivered", "demo"].includes(m.status));
  const subject = messages.find((m) => m.channel === "email" && m.subject?.trim())?.subject?.trim() ?? ""; // newest first
  return {
    contactId: contact.id,
    conversationId: conversation.id,
    userId,
    timeZone,
    defaultChannel: conversation.last_channel === "email" ? "email" : "sms",
    off: { sms, email },
    numbers: data.numbers,
    // F2-O (EN963): the person's own number first, then the conversation's, then the default
    defaultNumber: data.ownNumber ?? messages.find((m) => m.channel === "sms" && m.client_number)?.client_number ?? data.defaultNumber,
    emailFrom: data.emailFrom,
    replySubject: (subject && !/^re:/i.test(subject) ? `Re: ${subject}` : subject).slice(0, 200),
    snippets: data.snippets,
    statusOnly,
    funding,
    name: contactName(contact),
    firstFrom: first ? business : null,
    demo,
    team,
    suggest,
    // Task R4c-2: the waiting auto-suggestion while it is newer than the newest message, with this member's proof (its own nonce)
    waiting:
      suggestion && (!messages[0] || Date.parse(suggestion.created_at) > Date.parse(messages[0].created_at))
        ? { text: suggestion.body, proof: suggestionProof({ userId, contactId: contact.id, channel: "sms", text: suggestion.body, nonce: suggestion.nonce }) }
        : null,
  };
}

// Suggest reply (Task R4c-1) shows when the AI guards pass for this client (the one the member's own read above reached): never for a
// funding or credit client, a demo agency (`excluded`), a healthcare pack or a client without AI, nor with no key; past the month's AI it
// shows and says so. Fix round 1 (review m1): a failed read hides the button (its code logged) and never fails the page.
async function suggestOn(clientId: number, excluded: boolean): Promise<boolean> {
  if (excluded || !aiConfigured()) return false;
  const facts = await scopedDb(createAdminSupabase(), clientId).rpc("ai_step_facts", {});
  if (facts.error) {
    console.error("suggest reply: the AI add-on was not read", { code: facts.error.code, clientId });
    return false;
  }
  return replyBlocked(false, facts.data as AiFacts | null) !== "off";
}

// The contact (GHL's right pane): phone, email, tags, the owner (the contact page's OwnerForm, which is how a conversation is assigned), the
// open deals with their stages, the open tasks, and the way to the contact page.
function ContactPane({ clientId, thread, team, timeZone, now, book }: {
  clientId: number;
  thread: Thread;
  team: { userId: string; email: string }[];
  timeZone: string;
  now: Date;
  book: { ctx: BookContext; admin: boolean };
}) {
  const { contact } = thread;
  const contactHref = `/clients/${clientId}/contacts/${contact.id}`;
  return (
    <div className="flex flex-col gap-5 p-5">
      <div>
        <h2 className="font-heading text-lg font-semibold [overflow-wrap:anywhere]">{contactName(contact)}</h2>
        {contact.source && <p className="meta">From {contact.source}</p>}
      </div>
      <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Phone</dt>
        <dd>{formatPhone(contact.phone) || "No phone"}</dd>
        <dt className="text-muted-foreground">Email</dt>
        <dd className="[overflow-wrap:anywhere]">{contact.email || "No email"}</dd>
        <dt className="text-muted-foreground">Tags</dt>
        <dd>
          {contact.tags.length === 0 ? (
            "No tags"
          ) : (
            <span className="flex flex-wrap gap-1">
              {contact.tags.map((tag) => (
                <Chip key={tag}>{humanize(tag)}</Chip>
              ))}
            </span>
          )}
        </dd>
      </dl>
      <OwnerForm clientId={clientId} record={{ contactId: contact.id }} owner={contact.owner_user_id} team={team} />
      <section aria-labelledby="pane-deals" className="flex flex-col gap-2">
        <h3 id="pane-deals" className="text-xs font-semibold text-muted-foreground">
          {thread.deals.length > 1 ? "Open deals" : "Open deal"}
        </h3>
        {thread.deals.length === 0 ? (
          <p className="meta">No open deal.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {thread.deals.map((d) => (
              <li key={d.id} className="flex flex-col gap-0.5 rounded-md border px-3 py-2">
                <AppLink href={`/clients/${clientId}/opportunities/${d.id}`} className="font-semibold [overflow-wrap:anywhere]">
                  {d.name}
                </AppLink>
                <span className="meta">{[one(d.pipelines)?.name, one(d.pipeline_stages)?.name].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {/* Task R5a-3: book for this contact, from the thread */}
      <BookButton ctx={book.ctx} admin={book.admin} />
      <section aria-labelledby="pane-tasks" className="flex flex-col gap-2">
        <h3 id="pane-tasks" className="text-xs font-semibold text-muted-foreground">
          Open tasks
        </h3>
        {thread.tasks.length === 0 ? (
          <p className="meta">No open tasks.</p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {thread.tasks.map((t) => (
              <li key={t.id} className="flex flex-col">
                <span className="[overflow-wrap:anywhere]">{t.title}</span>
                {t.due_at && <span className={cn("meta", new Date(t.due_at) < now && "text-destructive")}>Due {formatDateTime(t.due_at, timeZone)}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <AppLink href={contactHref} className="w-fit text-sm font-medium">
        Open the contact page
      </AppLink>
    </div>
  );
}
