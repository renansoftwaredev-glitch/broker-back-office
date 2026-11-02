import {
  Bell, CalendarCheck, Gauge, CalendarClock, CalendarPlus, CalendarX, Calculator, CircleCheck, CircleDollarSign, CircleStop, Clock, CreditCard, FileCheck, FileClock, FilePen, FileText,
  FileX, GitBranch, Hand, HandCoins, Handshake, Kanban, Link, ListChecks, type LucideIcon, Mail, MessageSquare, MessageSquareReply, Newspaper, PhoneCall, PhoneMissed, Receipt, ReceiptText, Redo2,
  RotateCcw, ShieldCheck, Split, Star, StickyNote, Tag, Tags, Timer, Undo2, UserCheck, UserPlus, UserRoundPlus, Webhook, Workflow, Zap,
  Hourglass, PencilLine, Plug, Send, Users, Bot, ListFilter, NotebookPen, Repeat, RefreshCw,
} from "lucide-react";
import { createElement } from "react";
import type { WorkflowNode } from "@/lib/automation/definition";

// One icon per kind of trigger and step (Task 95, direction §4: lucide, stroke 2), the same on the list, the start page's step strips and
// (Task 95f) the flow and the picker. A kind not in the maps gets the generic one.

const TRIGGERS: Record<string, LucideIcon> = {
  "lead.received": Zap,
  "contact.created": UserRoundPlus,
  "contact.tag_added": Tag,
  "contact.tag_removed": Tags,
  "contact.score_changed": Gauge,
  "task.completed": ListChecks,
  "opportunity.stage_entered": Kanban,
  "opportunity.stale": Timer,
  "message.replied": MessageSquareReply,
  "call.missed": PhoneMissed,
  "call.outcome": PhoneCall,
  "appointment.booked": CalendarPlus,
  "appointment.changed": CalendarClock,
  "appointment.no_show": CalendarX,
  "appointment.completed": CalendarCheck,
  "appointment.status_changed": CalendarClock, // Task R5d-4
  "appointment.cancelled": CalendarX,
  "document.sent": FileText,
  "document.viewed": FileClock,
  "document.signed": FileCheck,
  "document.declined": FileX,
  "referral.received": Handshake,
  "partner.commission_earned": HandCoins,
  "payment.received": CircleDollarSign,
  "payment.failed": CreditCard,
  "payment.refunded": RotateCcw,
  "invoice.sent": ReceiptText,
  "invoice.viewed": ReceiptText,
  "invoice.paid": Receipt,
  "invoice.overdue": Receipt,
  "invoice.voided": Receipt,
  "agency.payment_failed": CreditCard,
  "agency.payment_received": CircleDollarSign,
  "subscription.created": Repeat,
  "subscription.cancelled": Repeat,
  "subscription.charge_upcoming": CalendarClock,
  "subscription.renewal_notice": CalendarClock,
  "review.received": Star,
  "webhook.received": Webhook,
  "a2p.status_changed": ShieldCheck,
  schedule: Clock,
  manual: Hand,
};

const ACTIONS: Record<string, LucideIcon> = {
  send_sms: MessageSquare,
  send_email: Mail,
  internal_notice: Bell,
  "signing.send": FilePen,
  "digest.send": Newspaper,
  create_task: ListChecks,
  add_stage_checklist: ListChecks,
  add_note: StickyNote,
  add_tag: Tag,
  remove_tag: Tags,
  "contact.set_dnd": CircleStop,
  set_field: FilePen,
  move_stage: Kanban,
  create_deal: Kanban,
  assign_owner: UserCheck,
  "workflow.start": UserPlus,
  "workflow.remove": Undo2,
  calc: Calculator,
  "webhook.send": Webhook,
  "calendar.create_event": CalendarPlus,
  "gbp.reply": Star,
  ai_draft: MessageSquareReply,
  ai_classify: ListFilter,
  ai_summarize: NotebookPen,
  "payment.create_link": Link,
  "payment.refund": RotateCcw,
  "stripe.invoice_pay_link": Link,
  "payment.cancel_subscription": CircleStop,
  "payment.retry": RefreshCw,
};

export const triggerIcon = (kind: string | undefined): LucideIcon => (kind && TRIGGERS[kind]) || Workflow;

const TYPES: Record<string, LucideIcon> = { wait: Clock, if_else: GitBranch, split: Split, go_to: Redo2, approval: UserCheck, exit: CircleStop };

/** What names a step's icon: an action's kind, else the step's type. A server page passes these to the browser (an icon cannot cross). */
export const stepToken = (node: WorkflowNode): string => (node.type === "action" ? node.kind : node.type);

export const stepIcon = (token: string): LucideIcon => ACTIONS[token] ?? TYPES[token] ?? CircleCheck;

// The groups of the trigger and step pickers (Task 95i; 95-1 review M4: group icons).
const GROUPS: Record<string, LucideIcon> = {
  Contacts: Users,
  Deals: Kanban,
  "Calls and messages": MessageSquare,
  Appointments: CalendarClock,
  Documents: FileText,
  Money: CircleDollarSign,
  "Reviews and connected apps": Plug,
  "Time and by hand": Clock,
  "Send a message": Send,
  "Wait or decide": Hourglass,
  "Update records": PencilLine,
  "Use AI": Bot,
  "Get paid": CircleDollarSign,
  "Connected apps": Plug,
};

// As elements, so a page renders the looked-up icon without making a component during render (react-hooks/static-components).
export const TriggerIcon = ({ kind, className }: { kind: string | undefined; className?: string }) =>
  createElement(triggerIcon(kind), { "aria-hidden": true, className });
export const StepIcon = ({ token, className }: { token: string; className?: string }) => createElement(stepIcon(token), { "aria-hidden": true, className });
export const GroupIcon = ({ group, className }: { group: string; className?: string }) => createElement(GROUPS[group] ?? Workflow, { "aria-hidden": true, className });
