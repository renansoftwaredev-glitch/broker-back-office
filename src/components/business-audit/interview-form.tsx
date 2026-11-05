"use client";

import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { control, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { clearInterview, finishInterview, saveInterviewDraft } from "@/lib/actions/business-audit-interview";
import type { SavedInterview } from "@/lib/business-audit/interview";
import {
  ANSWER_KEYS, type BusinessType, CHOICES, CONFIRMATIONS, HOW, type InterviewAnswers, QUESTIONS, TASK_KEYS, TASKS, type TaskKey,
} from "@/lib/business-audit/readiness-registry";

// The Owner interview's client parts (Task AR-2; ai-readiness-spec.md revision 2.1, §5, §6, §16): the card's states and the form staff fill
// on the call. Every question, choice, task and confirmation is AR-3a's registry's own words. The form: six fieldsets, the task ticks first
// with an hours field under each ticked task, native radios and checkboxes, a conditional question only when its task is ticked, Save draft
// and Save and finish at the end. A failed save lists every problem at the top, takes focus there and links each to its field.

type Choice = keyof typeof CHOICES;
const question = (key: string) => QUESTIONS.find((q) => q.key === key)!;
const hoursWords = (n: number) => `${n} ${n === 1 ? "hour" : "hours"} a week`;
const fieldId = (key: string) => `interview-field-${key}`;
const TARGETS: Record<string, string> = { how: fieldId("how"), ownerAgreed: fieldId("ownerAgreed"), notHealth: fieldId("notHealth"), businessType: fieldId("business_type") };
const target = (field: string) => TARGETS[field] ?? (field.startsWith("answers.") ? fieldId(field.slice("answers.".length)) : null);

/** The card: not taken, a draft or finished; the form once staff open it. */
export function InterviewCard({ clientId, auditId, industry, industryType, saved, savedWords, finishedWords }: {
  clientId: number;
  auditId: number;
  industry: boolean;
  industryType: BusinessType | null;
  saved: SavedInterview | null;
  savedWords: string | null;
  finishedWords: string | null;
}) {
  const [editing, setEditing] = useState(false);
  // after a finish, Cancel or Clear, focus stays in the card, on its new state line
  const lead = useRef<HTMLParagraphElement>(null);
  const [closed, setClosed] = useState(0);
  useEffect(() => {
    if (closed > 0) lead.current?.focus();
  }, [closed]);
  const close = () => {
    setEditing(false);
    setClosed((n) => n + 1);
  };
  const how = saved?.how === "in_person" ? "in person" : saved?.how ? `by ${CHOICES.how[saved.how].toLowerCase()}` : null;
  const line = !saved ? null : saved.status === "done" && finishedWords
    ? <><Chip tone="success" dot>Finished</Chip>{`${finishedWords}${how ? `, ${how}` : ""}.`}</>
    : <><Chip tone="info" dot>In progress</Chip>{`Saved ${savedWords}.`}</>;

  if (editing) {
    return (
      <>
        {line && <p className="flex flex-wrap items-center gap-2 text-sm">{line}</p>}
        <InterviewForm clientId={clientId} auditId={auditId} industry={industry} industryType={industryType} saved={saved} onDone={close} onCancel={close} />
      </>
    );
  }
  const a = saved?.answers ?? {};
  const tasks = a.tasks ?? [];
  return (
    <>
      <p ref={lead} tabIndex={-1} className="flex flex-wrap items-center gap-2 text-sm">
        {line ?? "About 15 minutes on a call with the owner: the work that takes their week and how ready each part is. It makes page 2 of the report, Your time-back plan."}
      </p>
      {saved?.status === "done" && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
          {a.office_hours_week !== undefined && <><dt className="text-muted-foreground">Office work</dt><dd>{hoursWords(a.office_hours_week)}</dd></>}
          {tasks.length > 0 && (
            <>
              <dt className="text-muted-foreground">Tasks</dt>
              <dd><ul className="flex flex-col gap-0.5">{tasks.map((t) => <li key={t}>{`${TASKS[t].label}${a[`hours_${t}`] === undefined ? "" : ` · ${hoursWords(a[`hours_${t}`]!)}`}`}</li>)}</ul></dd>
            </>
          )}
          {a.goal && <><dt className="text-muted-foreground">Matters most</dt><dd>{CHOICES.goal[a.goal]}</dd></>}
        </dl>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={saved ? "outline" : "default"} onClick={() => setEditing(true)}>
          {!saved ? "Take the owner interview" : saved.status === "done" ? "Edit the answers" : "Continue the interview"}
        </Button>
        {saved && <ClearInterview clientId={clientId} auditId={auditId} onCleared={close} />}
      </div>
    </>
  );
}

/** Clear, after a question: the answers go; the audit and its checks stay. */
function ClearInterview({ clientId, auditId, onCleared }: { clientId: number; auditId: number; onCleared: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { busy, error, submit } = useSubmit();
  async function onClear() {
    if (!(await submit(() => clearInterview({ clientId, auditId })))) return;
    dialog.current?.close();
    onCleared();
  }
  return (
    <>
      <Button type="button" variant="ghost" className="text-destructive hover:bg-destructive-soft hover:text-destructive" onClick={() => dialog.current?.showModal()}>Clear</Button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border bg-popover p-6 text-left text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        <h2 id={titleId} className="section-title">Clear the owner interview?</h2>
        <p className="mt-2 text-sm">Its answers go now. The audit and its other checks stay, and the interview can be taken again.</p>
        <FormError id="clear-interview-error" message={error} />
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={onClear}>Clear the answers</Button>
        </div>
      </dialog>
    </>
  );
}

// One question's native radios (or checkboxes) in a fieldset whose legend is the question; its error is linked to every choice.
function Choices({ name, legend, options, checked, error, multiple = false, hint, onPick }: {
  name: string;
  legend: string;
  options: readonly (readonly [string, string])[];
  checked: readonly string[];
  error: string | undefined;
  multiple?: boolean;
  hint?: string;
  onPick?: (value: string) => void;
}) {
  const described = [error ? `interview-${name}-error` : null, hint ? `interview-${name}-hint` : null].filter(Boolean).join(" ") || undefined;
  return (
    <fieldset id={fieldId(name)} className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      {hint && <p id={`interview-${name}-hint`} className="text-sm text-muted-foreground">{hint}</p>}
      <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-x-5">
        {options.map(([value, label]) => (
          <label key={value} className="flex min-h-6 items-center gap-2 text-sm">
            <input type={multiple ? "checkbox" : "radio"} id={`interview-${name}-${value}`} name={name} value={value} defaultChecked={checked.includes(value)}
              className="size-4 shrink-0" aria-invalid={error ? true : undefined} aria-describedby={described} onChange={onPick ? () => onPick(value) : undefined} />
            {label}
          </label>
        ))}
      </div>
      <FormError id={`interview-${name}-error`} message={error ?? null} live={false} />
    </fieldset>
  );
}

// A number as staff type it (hours or dollars), its unit in the label; `inputMode="decimal"` brings up the number pad with a point.
function NumberField({ name, label, task, unit, money, hint, value, error }: {
  name: string;
  label: string;
  task?: string;
  unit?: string;
  money?: boolean;
  hint?: string;
  value: number | undefined;
  error: string | undefined;
}) {
  const id = `interview-${name}`;
  const described = [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div id={fieldId(name)} className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{task && <span className="sr-only">{`${task}: `}</span>}{label}</label>
      <div className="flex items-center gap-2">
        {money && <span aria-hidden="true" className="text-sm">$</span>}
        <input id={id} name={name} type="text" inputMode="decimal" autoComplete="off" defaultValue={value === undefined ? "" : String(value)}
          className={`h-9 w-28 ${control}`} aria-invalid={error ? true : undefined} aria-describedby={described} />
        {unit && <span aria-hidden="true" className="text-sm text-muted-foreground">{unit}</span>}
      </div>
      {hint && <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p>}
      <FormError id={`${id}-error`} message={error ?? null} live={false} />
    </div>
  );
}

// The answers as the definer stores them: numbers as numbers (text that is not one goes as typed, and the server says so), each shown choice,
// the ticked tasks and their hours only. A question the form does not show sends nothing.
function answersFrom(form: FormData, tasks: readonly TaskKey[], asked: (key: string) => boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const number = (key: string) => {
    const text = String(form.get(key) ?? "").trim();
    if (text) out[key] = Number.isFinite(Number(text)) ? Number(text) : text;
  };
  number("office_hours_week");
  number("wage");
  if (tasks.length > 0) out.tasks = [...tasks];
  for (const t of tasks) number(`hours_${t}`);
  for (const key of ANSWER_KEYS) {
    if (key === "tasks" || key === "office_hours_week" || key === "wage" || key.startsWith("hours_")) continue;
    if (key === "message_channels") {
      if (asked(key)) out[key] = form.getAll(key).map(String);
      continue;
    }
    const value = form.get(key);
    if (typeof value === "string" && value) out[key] = value;
  }
  return out;
}

const SECTIONS: { legend: string; keys: readonly string[] }[] = [
  { legend: "Before we start", keys: ["how", "confirmations", "business_type"] },
  { legend: "Your team's week", keys: ["tasks", "office_hours_week", "wage", "first_task"] },
  { legend: "Customer contact", keys: ["message_channels", "business_line", "price_list", "handover_person", "review_link"] },
  { legend: "Your tools", keys: ["card_payments", "accounting"] },
  { legend: "Your customer records", keys: ["customer_records", "list_export", "marketing_consent"] },
  { legend: "Your team and goal", keys: ["approver", "accountant", "kickoff", "goal"] },
];
// the problems in the form's own order (fix round 1, M1: SECTIONS, each task's hours right after the tasks); any other field goes last
const FIELDS: Record<string, readonly string[]> = {
  how: ["how"], confirmations: ["ownerAgreed", "notHealth"], business_type: ["businessType"],
  tasks: ["answers.tasks", ...TASK_KEYS.map((t) => `answers.hours_${t}`)],
};
const ORDER = [...SECTIONS.flatMap((s) => s.keys.flatMap((k) => FIELDS[k] ?? [`answers.${k}`])), "answers"];

/** The form, filled from the saved interview (answers persist across saves, 3.3.7). */
export function InterviewForm({ clientId, auditId, industry, industryType, saved, onDone, onCancel }: {
  clientId: number;
  auditId: number;
  industry: boolean;
  industryType: BusinessType | null;
  saved: Omit<SavedInterview, "savedAt" | "finishedAt"> | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const a: InterviewAnswers = saved?.answers ?? {};
  const [businessType, setBusinessType] = useState<BusinessType | null>(saved?.businessType ?? null);
  const type = industry ? industryType : businessType;
  const shownTasks = TASK_KEYS.filter((t) => !TASKS[t].only || TASKS[t].only === type);
  const [picked, setPicked] = useState<TaskKey[]>(a.tasks ?? []);
  const ticked = shownTasks.filter((t) => picked.includes(t));
  const asked = (key: string) => {
    const q = QUESTIONS.find((x) => x.key === key);
    return !q?.if_tasks || q.if_tasks.some((t) => ticked.includes(t));
  };
  // no formRef: a failed save's focus goes to the list of problems, not to the first field
  const { busy, error, fieldErrors, submit } = useSubmit();
  const [note, setNote] = useState("");
  // fix round 1 (M5): anything typed or ticked since the form opened or last saved; Cancel asks before throwing it away
  const [dirty, setDirty] = useState(false);
  const leave = useRef<HTMLDialogElement>(null);
  const leaveTitle = useId();
  const summary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) summary.current?.focus();
  }, [error, fieldErrors]);
  // opened by Take, Continue or Edit: focus moves to the form's first question
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("input")?.focus();
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const finishing = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "finish";
    const form = new FormData(event.currentTarget);
    const input = {
      clientId, auditId, businessType: industry ? null : businessType, how: HOW.find((h) => h === form.get("how")) ?? null,
      ownerAgreed: form.get("owner_agreed") === "yes", notHealth: form.get("not_health") === "yes", answers: answersFrom(form, ticked, asked),
    };
    setNote("");
    const wasDone = saved?.status === "done";
    const done = await submit(() => (finishing ? finishInterview(input) : saveInterviewDraft(input)));
    if (done === null) return;
    setDirty(false);
    if (finishing) onDone();
    // fix round 1 (M6): the definer stores a draft as a draft, so a finished interview saved as a draft is not finished any more
    else setNote(wasDone
      ? "Saved as a draft: the interview is not finished any more. Choose Save and finish to finish it again."
      : "Saved. Keep going, or choose Save and finish once every answer is in.");
  }

  const err = (key: string) => fieldErrors[`answers.${key}`];
  const choice = (key: Choice, extra: { multiple?: boolean; hint?: string } = {}) => (
    <Choices key={key} name={key} legend={question(key).text} options={Object.entries(CHOICES[key])} error={err(key)} {...extra}
      checked={[a[key as keyof InterviewAnswers] ?? []].flat().map(String)} />
  );
  const render = (key: string): ReactNode => {
    switch (key) {
      case "how":
        return <Choices key={key} name="how" legend={question("how").text} options={Object.entries(CHOICES.how)} checked={saved?.how ? [saved.how] : []} error={fieldErrors.how} />;
      case "confirmations":
        return (["owner_agreed", "not_health"] as const).map((c) => {
          const field = c === "owner_agreed" ? "ownerAgreed" : "notHealth";
          const message = fieldErrors[field];
          return (
            <div key={c} id={fieldId(field)} className="flex min-w-0 flex-col gap-1">
              <label className="flex min-h-6 items-start gap-2 text-sm">
                <input type="checkbox" id={`interview-${field}`} name={c} value="yes" defaultChecked={c === "owner_agreed" ? saved?.ownerAgreed : saved?.notHealth}
                  className="mt-0.5 size-4 shrink-0" aria-invalid={message ? true : undefined} aria-describedby={message ? `interview-${field}-error` : undefined} />
                {CONFIRMATIONS[c]}
              </label>
              <FormError id={`interview-${field}-error`} message={message ?? null} live={false} />
            </div>
          );
        });
      case "business_type":
        return industry ? null : (
          <Choices key={key} name="business_type" legend={question(key).text} options={Object.entries(CHOICES.business_type)} checked={businessType ? [businessType] : []}
            error={fieldErrors.businessType} onPick={(value) => setBusinessType(value as BusinessType)} />
        );
      case "tasks":
        return (
          <fieldset key={key} id={fieldId("tasks")} className="flex min-w-0 flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">{question("tasks").text}</legend>
            {shownTasks.map((t) => (
              <div key={t} className="flex min-w-0 flex-col gap-2">
                <label className="flex min-h-6 items-start gap-2 text-sm">
                  <input type="checkbox" id={`interview-tasks-${t}`} name="tasks" value={t} checked={ticked.includes(t)} className="mt-0.5 size-4 shrink-0"
                    aria-invalid={err("tasks") ? true : undefined} aria-describedby={err("tasks") ? "interview-tasks-error" : undefined}
                    onChange={(e) => setPicked((list) => (e.target.checked ? [...list, t] : list.filter((x) => x !== t)))} />
                  {TASKS[t].label}
                </label>
                {ticked.includes(t) && (
                  <div className="pl-6">
                    <NumberField name={`hours_${t}`} task={TASKS[t].label} label={question("hours").text} unit="hours a week" value={a[`hours_${t}`]} error={err(`hours_${t}`)} />
                  </div>
                )}
              </div>
            ))}
            <FormError id="interview-tasks-error" message={err("tasks") ?? null} live={false} />
          </fieldset>
        );
      case "office_hours_week":
        return <NumberField key={key} name={key} label={question(key).text} unit="hours a week" value={a.office_hours_week} error={err(key)} />;
      case "wage":
        return <NumberField key={key} name={key} label={question(key).text} money unit="an hour" hint="In dollars, to the nearest 50 cents." value={a.wage} error={err(key)} />;
      case "first_task":
        return ticked.length === 0 ? null : (
          <Choices key={key} name={key} legend={question(key).text} options={ticked.map((t) => [t, TASKS[t].label] as const)}
            checked={a.first_task ? [a.first_task] : []} error={err(key)} />
        );
      case "message_channels":
        return asked(key) ? choice(key, { multiple: true, hint: "Texts and calls are always answered." }) : null;
      default:
        return asked(key) ? choice(key as Choice) : null;
    }
  };

  const problems = Object.entries(fieldErrors).sort(([x], [y]) => (ORDER.indexOf(x) + 1 || 999) - (ORDER.indexOf(y) + 1 || 999));
  return (
    <>
    <form ref={formRef} method="post" onSubmit={onSubmit} onChange={() => setDirty(true)} noValidate className="flex min-w-0 flex-col gap-5" aria-label="The owner's answers">
      {error && (
        <div ref={summary} tabIndex={-1} role="alert" className="flex flex-col gap-1.5 rounded-md border border-destructive bg-destructive-soft px-4 py-3 text-sm">
          <p className="font-medium text-destructive">{problems.length > 0 ? "Fix these to save:" : error}</p>
          {problems.length > 0 && (
            <ul className="list-disc pl-5">
              {problems.map(([field, message]) => {
                const to = target(field);
                return (
                  <li key={field}>
                    {to ? (
                      <a href={`#${to}`} className="inline-flex min-h-6 items-center rounded-sm underline underline-offset-2 hover:no-underline"
                        onClick={(e) => {
                          e.preventDefault();
                          document.getElementById(to)?.querySelector<HTMLElement>("input")?.focus();
                        }}>
                        {message}
                      </a>
                    ) : message}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      <p className="text-sm text-muted-foreground">Read each question to the owner and fill in what they say. Anything they add in their own words goes in a deal note, not here.</p>
      {SECTIONS.map((s, i) => {
        const parts = s.keys.map(render).filter((p) => p !== null);
        return (
          <div key={s.legend} className={i === 0 ? "" : "border-t pt-4"}>
            <fieldset className="flex min-w-0 flex-col gap-4">
              <legend className="section-title mb-3">{s.legend}</legend>
              {parts.length > 0 ? parts : <p className="text-sm text-muted-foreground">No question here for the tasks ticked.</p>}
            </fieldset>
          </div>
        );
      })}
      <p role="status" className="text-sm text-success empty:hidden">{note}</p>
      {/* on a phone Cancel gets its own line, apart from Save and finish (fix round 1, M5) */}
      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Button type="submit" variant="outline" value="draft" disabled={busy}>Save draft</Button><Button type="submit" value="finish" disabled={busy}>Save and finish</Button>
        <Button type="button" variant="ghost" className="mt-2 w-full sm:mt-0 sm:ml-auto sm:w-auto" onClick={() => (dirty ? leave.current?.showModal() : onCancel())}>Cancel</Button>
      </div>
    </form>
    <dialog
      ref={leave}
      aria-labelledby={leaveTitle}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border bg-popover p-6 text-left text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
    >
      <h2 id={leaveTitle} className="section-title">Leave without saving?</h2>
      <p className="mt-2 text-sm">What was typed since the last save goes. Save draft keeps it.</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => leave.current?.close()}>Keep editing</Button>
        <Button type="button" variant="destructive" onClick={() => {
          leave.current?.close();
          onCancel();
        }}>Leave without saving</Button>
      </div>
    </dialog>
    </>
  );
}
