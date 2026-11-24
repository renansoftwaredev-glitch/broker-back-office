"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { addAiRule, changeAiRule } from "@/lib/actions/ai-rules";
import { RULE_MAX, RULES_MAX } from "@/lib/ai/rule-words";

// Task AIO-1 Part B (B2): Settings, AI's standing rules (owners and admins). Suggested replies, Auto-pilot, its second check and the
// receptionist read the confirmed rules that are on first, before anything else. A rule a team member saved from an edit waits here to be
// confirmed. Add, edit, confirm, turn off or on, and delete (with a second press), each audited; the status line says what changed.

export type RuleRow = { id: number; body: string; status: "proposed" | "confirmed"; active: boolean; proposedBy: string | null };

export function AiRules({ clientId, rules }: { clientId: number; rules: RuleRow[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const confirmed = rules.filter((r) => r.status === "confirmed").length;

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const form = event.currentTarget;
    const body = String(new FormData(form).get("body") ?? "");
    const saved = await submit(() => addAiRule({ clientId, body }));
    if (!saved) return;
    form.reset();
    setStatus(saved.status === "confirmed" ? "Rule added. The AI reads it first from now on." : "Rule saved. It waits for an owner or admin to confirm it.");
    router.refresh();
  }
  async function change(rule: RuleRow, action: "edit" | "confirm" | "off" | "on" | "delete", body?: string) {
    setStatus("");
    if (!(await submit(() => changeAiRule({ clientId, id: rule.id, action, body })))) return;
    setEditing(null);
    setDeleting(null);
    setStatus({ edit: "Rule changed.", confirm: "Rule confirmed. The AI reads it first from now on.", off: "Rule turned off.", on: "Rule turned back on.", delete: "Rule deleted." }[action]);
    router.refresh();
  }

  return (
    <section aria-labelledby="ai-rules-title" className="flex max-w-2xl flex-col gap-3">
      <h3 id="ai-rules-title" className="section-title">Standing rules</h3>
      <p className="meta max-w-prose">
        {`Suggested replies, Auto-pilot, its second check and the receptionist read these first. One line each, at most ${RULE_MAX} characters; up to ${RULES_MAX} in use. A rule a team member saves waits here until an owner or admin confirms it.`}
      </p>
      {rules.length === 0 ? (
        <p className="meta">No rules yet. Add one below, or save one from an edit of a suggested reply in Conversations.</p>
      ) : (
        <ul aria-label="Rules" className="card flex flex-col divide-y p-0">
          {rules.map((rule) => (
            <li key={rule.id} className="flex flex-col gap-2 p-4">
              {editing === rule.id ? (
                <form
                  className="flex flex-col gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void change(rule, "edit", String(new FormData(event.currentTarget).get("body") ?? ""));
                  }}
                >
                  <TextField id={`ai-rule-${rule.id}`} name="body" label="Rule" defaultValue={rule.body} maxLength={RULE_MAX} error={fieldErrors.body ?? null} />
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" size="sm" disabled={busy}>Save</Button>
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="break-words">{rule.body}</p>
                  <p className="meta">
                    {rule.status === "proposed"
                      ? `Waiting for you to confirm${rule.proposedBy ? `, from ${rule.proposedBy}` : ""}. The AI does not read it yet.`
                      : rule.active
                        ? "In use."
                        : "Off. The AI does not read it."}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {rule.status === "proposed" && (
                      <Button type="button" size="sm" disabled={busy || confirmed >= RULES_MAX} aria-label={`Confirm the rule: ${rule.body}`} onClick={() => void change(rule, "confirm")}>
                        Confirm
                      </Button>
                    )}
                    <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`Edit the rule: ${rule.body}`} onClick={() => setEditing(rule.id)}>
                      Edit
                    </Button>
                    {rule.status === "confirmed" && (
                      <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`${rule.active ? "Turn off" : "Turn on"} the rule: ${rule.body}`} onClick={() => void change(rule, rule.active ? "off" : "on")}>
                        {rule.active ? "Turn off" : "Turn on"}
                      </Button>
                    )}
                    {deleting === rule.id ? (
                      <>
                        <Button type="button" size="sm" variant="destructive" disabled={busy} aria-label={`Delete the rule for good: ${rule.body}`} onClick={() => void change(rule, "delete")}>
                          Delete for good
                        </Button>
                        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDeleting(null)}>Keep it</Button>
                      </>
                    ) : (
                      <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`Delete the rule: ${rule.body}`} onClick={() => setDeleting(rule.id)}>
                        Delete
                      </Button>
                    )}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form ref={formRef} onSubmit={add} noValidate className="flex flex-col gap-2">
        <TextField id="ai-rule-new" name="body" label="New rule" maxLength={RULE_MAX} error={editing === null ? (fieldErrors.body ?? null) : null}
          hint={'For example: Call it a visit, never an appointment.'} />
        <div>
          <Button type="submit" disabled={busy}>Add rule</Button>
        </div>
      </form>
      <FormError id="ai-rules-error" message={Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="meta min-h-5">{status}</p>
    </section>
  );
}
